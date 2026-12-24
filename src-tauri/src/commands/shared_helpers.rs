use cfms_core::constants;
use cfms_crypto::dek;

// DEK setup helpers
// ---------------------------------------------------------------------------

/// Send an action request over the connection and return the parsed response.
///
/// Creates a short-lived stream, sends the JSON payload, reads the response,
/// and closes the stream with a conclusion frame.
pub(super) async fn send_action_request(
    conn: &cfms_transport::Connection,
    action: &str,
    data: serde_json::Value,
    username: &str,
    token: &str,
) -> Result<cfms_core::Response, String> {
    send_typed_action_request(conn, action, data, username, token).await
}

pub(super) fn format_rpc_error(action: &str, error: cfms_service::rpc::RpcError) -> String {
    use cfms_service::rpc::RpcError;
    match error {
        RpcError::Encode(error) => format!("Failed to encode {action} request: {error}"),
        RpcError::Open(error) => format!("Failed to create stream for {action}: {error}"),
        RpcError::Send(error) => format!("Failed to send {action} request: {error}"),
        RpcError::Closed(Some(close)) if close.code == 1013 => format_server_error_parts(
            503,
            &close.reason,
            &serde_json::json!({"close_code": close.code}),
        ),
        RpcError::Closed(_) => format!("Connection closed before {action} response"),
        RpcError::Decode(error) => format!("Invalid {action} response: {error}"),
    }
}

async fn send_typed_action_request<T: serde::de::DeserializeOwned>(
    conn: &cfms_transport::Connection,
    action: &str,
    data: serde_json::Value,
    username: &str,
    token: &str,
) -> Result<cfms_core::Response<T>, String> {
    cfms_service::rpc::send_typed_action_request(conn, action, data, username, token)
        .await
        .map_err(|error| format_rpc_error(action, error))
}

pub(super) async fn run_blocking_vault_op<R, S, T, F>(
    app: &tauri::AppHandle<R>,
    lock_of: impl FnOnce(&S) -> &std::sync::Mutex<()> + Send + 'static,
    reject_during_reset: bool,
    reset_error: &'static str,
    join_error: &'static str,
    op: F,
) -> Result<T, String>
where
    R: tauri::Runtime,
    S: Send + Sync + 'static,
    T: Send + 'static,
    F: FnOnce(&tauri::AppHandle<R>) -> Result<T, String> + Send + 'static,
{
    use tauri::Manager;
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        let state = app.state::<S>();
        let _guard = lock_of(&state).lock().unwrap_or_else(|e| e.into_inner());
        if reject_during_reset
            && app
                .state::<crate::local_data_reset::LocalDataResetRuntime>()
                .in_progress
                .load(std::sync::atomic::Ordering::SeqCst)
        {
            return Err(reset_error.to_string());
        }
        op(&app)
    })
    .await
    .map_err(|_| join_error.to_string())?
}

pub(super) async fn remember_server_preference_dek(
    inner: &cfms_service::state::AppState,
    encrypted_dek: Option<String>,
) {
    let mut stored = inner.server_preference_dek.write().await;
    *stored = encrypted_dek;
}

/// Preserve the server status and structured response data across the Tauri
/// string-error boundary so the frontend can route semantic states (such as
/// lockdown) without displaying transport details to the user.
pub(super) fn format_server_response_error(response: &cfms_core::Response) -> String {
    format_server_error_parts(response.code, &response.message, &response.data)
}

pub(super) fn format_server_error_parts(
    code: impl std::fmt::Display,
    message: &str,
    data: &serde_json::Value,
) -> String {
    cfms_core::error::format_server_error_parts(code, message, data)
}

pub(super) fn format_transport_error(error: &cfms_core::Error) -> String {
    match error {
        cfms_core::Error::CertificateRevoked(_) => "certificate_revoked".to_string(),
        cfms_core::Error::ConnectionRejected {
            status,
            message,
            retry_after_seconds,
        } => {
            let mut data = serde_json::Map::new();
            if let Some(seconds) = retry_after_seconds {
                data.insert("retry_after_seconds".into(), (*seconds).into());
            }
            format_server_error_parts(*status, message, &serde_json::Value::Object(data))
        }
        cfms_core::Error::Server {
            code,
            message,
            scope,
            limit,
            retry_after_seconds,
            task_status,
            retryable,
        } => {
            let mut data = serde_json::Map::new();
            if let Some(scope) = scope {
                data.insert("scope".into(), scope.clone().into());
            }
            if let Some(limit) = limit {
                data.insert("limit".into(), (*limit).into());
            }
            if let Some(seconds) = retry_after_seconds {
                data.insert("retry_after_seconds".into(), (*seconds).into());
            }
            if let Some(task_status) = task_status {
                data.insert("task_status".into(), task_status.clone().into());
            }
            if let Some(retryable) = retryable {
                data.insert("retryable".into(), (*retryable).into());
            }
            format_server_error_parts(*code, message, &serde_json::Value::Object(data))
        }
        _ => format!("Connection failed: {error}"),
    }
}

pub(super) fn is_transient_connection_error(error: &str) -> bool {
    if error.contains("certificate_revoked") {
        return false;
    }
    let lower = error.to_ascii_lowercase();
    lower.contains("connection closed")
        || lower.contains("connection failed")
        || lower.contains("failed to create stream")
        || lower.contains("failed to send")
        || lower.contains("send failed")
        || lower.contains("websocket")
        || lower.contains("tcp connect")
        || lower.contains("stream closed")
        || lower.contains("no response")
}

pub(super) async fn decrypt_preference_dek(
    encrypted_dek: &str,
    password: &str,
) -> Result<zeroize::Zeroizing<[u8; constants::KEY_LEN]>, String> {
    let encrypted = encrypted_dek.to_owned();
    let password = zeroize::Zeroizing::new(password.to_owned());
    tokio::task::spawn_blocking(move || {
        dek::decrypt_dek(&encrypted, &password).map_err(|e| format!("DEK decryption failed: {e}"))
    })
    .await
    .map_err(|e| format!("DEK decryption task panicked: {e}"))?
}

async fn encrypt_preference_dek(
    dek_bytes: cfms_service::sensitive::SecretKey,
    password: &str,
) -> Result<String, String> {
    let password = zeroize::Zeroizing::new(password.to_owned());
    tokio::task::spawn_blocking(move || {
        dek::encrypt_dek(&dek_bytes, &password).map_err(|e| format!("DEK encryption failed: {e}"))
    })
    .await
    .map_err(|e| format!("DEK encryption task panicked: {e}"))?
}

pub(super) async fn upload_and_select_preference_dek(
    conn: &cfms_transport::Connection,
    encrypted_dek: &str,
    username: &str,
    token: &str,
) -> Result<(), String> {
    let upload_resp = send_action_request(
        conn,
        "core.user.key.upload",
        serde_json::json!({"content": encrypted_dek, "label": "preference_dek"}),
        username,
        token,
    )
    .await?;

    if upload_resp.code != 200 {
        return Err(format_server_response_error(&upload_resp));
    }

    let key_id = upload_resp.data["id"]
        .as_str()
        .ok_or_else(|| "upload_user_key response missing id".to_string())?
        .to_string();

    let set_resp = send_action_request(
        conn,
        "core.user.preferred_dek.set",
        serde_json::json!({"id": key_id}),
        username,
        token,
    )
    .await?;

    if set_resp.code != 200 {
        return Err(format_server_response_error(&set_resp));
    }

    Ok(())
}

pub(super) async fn rewrap_and_upload_preference_dek(
    conn: &cfms_transport::Connection,
    dek_bytes: cfms_service::sensitive::SecretKey,
    password: &str,
    username: &str,
    token: &str,
) -> Result<String, String> {
    let encrypted = encrypt_preference_dek(dek_bytes, password).await?;
    upload_and_select_preference_dek(conn, &encrypted, username, token).await?;
    Ok(encrypted)
}

pub(super) fn extract_preference_dek_content(
    login_data: &serde_json::Value,
) -> Result<Option<&str>, String> {
    match login_data.get("preference_dek") {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(preference_dek) => preference_dek
            .get("key_content")
            .and_then(|key_content| key_content.as_str())
            .filter(|key_content| !key_content.trim().is_empty())
            .map(Some)
            .ok_or_else(|| "preference_dek missing key_content".to_string()),
    }
}

#[cfg(test)]
mod response_error_tests {
    use super::{format_server_response_error, format_transport_error};

    #[test]
    fn preserves_lockdown_status_and_reason() {
        let response = cfms_core::Response {
            code: 999,
            message: "lockdown".to_string(),
            data: serde_json::json!({
                "status": true,
                "reason": "Emergency maintenance",
            }),
            timestamp: 0.0,
        };

        assert_eq!(
            format_server_response_error(&response),
            "Server returned 999: lockdown\nCFMS_ERROR_DATA:{\"reason\":\"Emergency maintenance\",\"status\":true}"
        );
    }

    #[test]
    fn omits_empty_structured_data() {
        let response = cfms_core::Response {
            code: 500,
            message: "failure".to_string(),
            data: serde_json::json!({}),
            timestamp: 0.0,
        };

        assert_eq!(
            format_server_response_error(&response),
            "Server returned 500: failure"
        );
    }

    #[test]
    fn preserves_all_protocol_twenty_two_error_metadata() {
        let response = cfms_core::Response {
            code: 429,
            message: "slow down".to_string(),
            data: serde_json::json!({
                "scope": "search:user:alice",
                "limit": 12,
                "retry_after_seconds": 6,
            }),
            timestamp: 0.0,
        };

        let formatted = format_server_response_error(&response);
        assert!(formatted.starts_with("Server returned 429: slow down\nCFMS_ERROR_DATA:"));
        assert!(formatted.contains("\"scope\":\"search:user:alice\""));
        assert!(formatted.contains("\"limit\":12"));
        assert!(formatted.contains("\"retry_after_seconds\":6"));
    }

    #[test]
    fn preserves_rejected_handshake_retry_delay() {
        let error = cfms_core::Error::ConnectionRejected {
            status: 429,
            message: "connection limit reached".to_string(),
            retry_after_seconds: Some(8),
        };

        assert_eq!(
            format_transport_error(&error),
            "Server returned 429: connection limit reached\nCFMS_ERROR_DATA:{\"retry_after_seconds\":8}"
        );
    }

    #[test]
    fn preserves_transfer_server_error_metadata() {
        let error = cfms_core::Error::Server {
            code: 503,
            message: "busy".to_string(),
            scope: Some("server_concurrency".to_string()),
            limit: Some(4),
            retry_after_seconds: Some(2),
            task_status: None,
            retryable: None,
        };

        let formatted = format_transport_error(&error);
        assert!(formatted.starts_with("Server returned 503: busy\nCFMS_ERROR_DATA:"));
        assert!(formatted.contains("\"scope\":\"server_concurrency\""));
        assert!(formatted.contains("\"limit\":4"));
        assert!(formatted.contains("\"retry_after_seconds\":2"));
    }

    #[test]
    fn preserves_protocol_twenty_five_claim_metadata() {
        let error = cfms_core::Error::Server {
            code: 46_001,
            message: "Task is already in progress".to_string(),
            scope: None,
            limit: None,
            retry_after_seconds: None,
            task_status: Some("in_progress".to_string()),
            retryable: Some(true),
        };

        let formatted = format_transport_error(&error);
        assert!(formatted.starts_with("Server returned 46001: Task is already in progress"));
        assert!(formatted.contains("\"task_status\":\"in_progress\""));
        assert!(formatted.contains("\"retryable\":true"));
    }
}
