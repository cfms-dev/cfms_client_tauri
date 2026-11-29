//! Frontend-safe session snapshots; tokens and key material stay native.

use crate::authentication::AUTH;

pub async fn build_auth_status(inner: &crate::state::AppState) -> serde_json::Value {
    let pending = inner.pending_auth.read().await.as_ref().map(|p| {
        (
            p.username.clone(),
            p.issued.claims.purpose,
            p.methods.clone(),
        )
    });
    let username = inner
        .username
        .read()
        .await
        .clone()
        .or_else(|| pending.as_ref().map(|p| p.0.clone()));
    let nickname = inner.nickname.read().await.clone();
    let has_token = inner.token.read().await.is_some();
    let token_exp = *inner.token_exp.read().await;
    let escalation_exp = inner
        .escalation
        .read()
        .await
        .as_ref()
        .filter(|issued| issued.claims.exp > crate::authentication::unix_now())
        .map(|issued| issued.claims.exp);
    let permissions = inner.permissions.read().await.clone();
    let groups = inner.groups.read().await.clone();
    let has_server_preference_dek = inner.server_preference_dek.read().await.is_some();
    let has_preference_dek = inner.dek.read().await.is_some();

    let mut status = serde_json::json!({
        "username": username,
        "user_id": inner.user_id.read().await.clone(),
        "nickname": nickname,
        "has_token": has_token,
        "token_exp": token_exp,
        "escalation_exp": escalation_exp,
        "permissions": permissions,
        "groups": groups,
        "avatar_path": inner.avatar_path.read().await.clone(),
        "has_server_preference_dek": has_server_preference_dek,
        "has_preference_dek": has_preference_dek,
    });

    if let Some(pending) = pending.as_ref().filter(|p| p.1 == AUTH) {
        status["requires_2fa"] = serde_json::Value::Bool(true);
        status["authentication_methods"] = serde_json::json!(pending.2);
    }

    status
}

pub async fn build_server_state(inner: &crate::state::AppState) -> serde_json::Value {
    let (security, connected) = {
        let connection = inner.conn.read().await;
        (
            connection
                .as_ref()
                .map(|conn| (conn.id(), conn.revocation_status())),
            connection.as_ref().is_some_and(|conn| !conn.is_closed()),
        )
    };
    let server_address = inner.server_address.read().await.clone();
    let server_name = inner.server_name.read().await.clone();
    let protocol_version = inner.server_protocol_version.read().await;
    let extension_flags = inner.server_extension_flags.read().await.clone();
    let lockdown = inner.app_lockdown.load(std::sync::atomic::Ordering::SeqCst);
    let lockdown_reason = inner.lockdown_reason.read().await.clone();

    serde_json::json!({
        "connected": connected,
        "connection_id": security.as_ref().map(|(id, _)| id),
        "revocation": security.map(|(_, status)| status),
        "server_address": server_address,
        "server_name": server_name,
        "protocol_version": *protocol_version,
        "lockdown": lockdown,
        "lockdown_reason": lockdown_reason,
        "extension_flags": extension_flags,
    })
}

/// Build a frontend-safe snapshot of the active connection's TLS certificate chain.
pub async fn build_server_certificate_snapshot(
    inner: &crate::state::AppState,
) -> Option<cfms_core::ServerCertificateSnapshot> {
    let conn = {
        let connection = inner.conn.read().await;
        connection.as_ref().filter(|c| !c.is_closed()).cloned()
    }?;
    let tls = conn.tls_info();
    let server_address = inner
        .server_address
        .read()
        .await
        .clone()
        .unwrap_or_default();
    let server_name = inner.server_name.read().await.clone();

    Some(cfms_core::ServerCertificateSnapshot {
        connection_id: conn.id(),
        server_address,
        server_name,
        verification_disabled: tls.verification_disabled,
        trust_store: tls.trust_store,
        protocol_version: tls.protocol_version.clone(),
        cipher_suite: tls.cipher_suite.clone(),
        revocation: conn.revocation_status(),
        certificates: tls.certificates.clone(),
    })
}

/// Extract a suggested PEM filename and PEM body for a certificate on the active connection.
///
/// Requires `connection_id` to match the live primary connection so a silent reconnect
/// never exports a certificate from a different session than the one being inspected.
pub async fn exportable_server_certificate_pem(
    inner: &crate::state::AppState,
    connection_id: u64,
    certificate_index: usize,
) -> Result<(String, String), String> {
    let conn = {
        let connection = inner.conn.read().await;
        connection.as_ref().filter(|c| !c.is_closed()).cloned()
    }
    .ok_or_else(|| "Not connected to a server".to_string())?;

    if conn.id() != connection_id {
        return Err(
            "The server connection changed; reload certificate details and try again".into(),
        );
    }

    let der = conn
        .peer_certificate_der(certificate_index)
        .ok_or_else(|| "Certificate is no longer available on the active connection".to_string())?;

    let pem = cfms_transport::certificate::encode_certificate_pem(der);
    let server_address = inner.server_address.read().await.clone();
    let cert_meta = conn
        .tls_info()
        .certificates
        .iter()
        .find(|entry| entry.index == certificate_index);
    let filename =
        suggested_certificate_filename(server_address.as_deref(), cert_meta, certificate_index);

    Ok((filename, pem))
}

fn extract_server_host(address: &str) -> Option<&str> {
    let authority = address
        .trim()
        .strip_prefix("wss://")
        .or_else(|| address.trim().strip_prefix("ws://"))
        .unwrap_or(address.trim());
    let authority = authority.split('/').next().unwrap_or(authority);
    if let Some(rest) = authority.strip_prefix('[') {
        rest.split(']').next().filter(|value| !value.is_empty())
    } else {
        authority
            .split(':')
            .next()
            .filter(|value| !value.is_empty())
    }
}

fn suggested_certificate_filename(
    server_address: Option<&str>,
    cert: Option<&cfms_core::ServerCertificateInfo>,
    index: usize,
) -> String {
    let host_part = server_address
        .and_then(extract_server_host)
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| "server".to_string());
    let label_part = cert
        .and_then(|entry| {
            entry
                .subject
                .common_name
                .as_deref()
                .or(entry.subject.organization.as_deref())
        })
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| match cert.map(|entry| entry.role) {
            Some(cfms_core::CertificateRole::Leaf) => "server".to_string(),
            Some(cfms_core::CertificateRole::Root) => "root-ca".to_string(),
            Some(cfms_core::CertificateRole::Intermediate) => format!("intermediate-{index}"),
            None => format!("certificate-{index}"),
        });

    let stem = if label_part.eq_ignore_ascii_case(&host_part) {
        host_part
    } else {
        format!("{host_part}-{label_part}")
    };
    let sanitized = crate::files::download_paths::sanitize_name(&stem)
        .replace(' ', "-")
        .trim_matches('-')
        .to_string();
    let base = if sanitized.is_empty() {
        "server-certificate".to_string()
    } else {
        sanitized
    };
    format!("{base}.pem")
}

/// Convenience helper: extract (connection, username, token) from app state.
pub async fn get_connection_auth(
    state: &crate::state::AppState,
) -> Result<
    (
        cfms_transport::Connection,
        String,
        crate::sensitive::SecretString,
    ),
    String,
> {
    let conn = crate::connection::ensure_connected(
        state,
        crate::connection::DEFAULT_RECONNECT_ATTEMPTS,
        false,
    )
    .await
    .map_err(|e| format!("Not connected to a server: {e}"))?;
    let username = state
        .username
        .read()
        .await
        .clone()
        .ok_or_else(|| "Not logged in".to_string())?;
    let token = state.request_token().await.ok_or("Not logged in")?;
    Ok((conn, username, token))
}

pub async fn close_primary_connection(state: &crate::state::AppState) {
    let conn = {
        let mut c = state.conn.write().await;
        c.take()
    };

    if let Some(conn) = conn {
        tokio::spawn(async move { conn.close().await });
    }
}

pub async fn clear_connection_state(state: &crate::state::AppState) {
    {
        let mut addr = state.server_address.write().await;
        *addr = None;
    }
    {
        let mut name = state.server_name.write().await;
        *name = None;
    }
    {
        let mut pv = state.server_protocol_version.write().await;
        *pv = None;
    }
    state.server_extension_flags.write().await.clear();
    state
        .app_lockdown
        .store(false, std::sync::atomic::Ordering::SeqCst);
    *state.lockdown_reason.write().await = None;
    {
        let mut ca = state.ca_dir.write().await;
        *ca = None;
    }
    {
        let mut force_ipv4 = state.force_ipv4.write().await;
        *force_ipv4 = false;
    }
    {
        let mut proxy = state.proxy_addr.write().await;
        *proxy = None;
    }
    {
        let mut cert = state.client_cert_path.write().await;
        *cert = None;
    }
    {
        let mut key = state.client_key_path.write().await;
        *key = None;
    }
}

#[cfg(test)]
mod certificate_tests {
    use super::*;
    use crate::state::AppState;

    #[tokio::test]
    async fn snapshot_and_export_require_an_active_connection() {
        let state = AppState::new();
        assert!(build_server_certificate_snapshot(&state).await.is_none());
        let error = exportable_server_certificate_pem(&state, 1, 0)
            .await
            .unwrap_err();
        assert!(error.contains("Not connected"));
    }

    #[test]
    fn builds_safe_certificate_filenames_from_server_address_and_subject() {
        let leaf = cfms_core::ServerCertificateInfo {
            index: 0,
            role: cfms_core::CertificateRole::Leaf,
            is_ca: false,
            is_self_signed: false,
            version: 3,
            serial_number: "01".into(),
            subject: cfms_core::DistinguishedNameInfo {
                common_name: Some("cfms.example.com".into()),
                organization: None,
                organizational_unit: None,
                country: None,
                state_or_province: None,
                locality: None,
                formatted: "CN=cfms.example.com".into(),
            },
            issuer: cfms_core::DistinguishedNameInfo {
                common_name: Some("Example CA".into()),
                organization: None,
                organizational_unit: None,
                country: None,
                state_or_province: None,
                locality: None,
                formatted: "CN=Example CA".into(),
            },
            not_before: 100,
            not_after: 200,
            subject_alt_names: vec![],
            signature_algorithm: "SHA-256 with RSA".into(),
            public_key_algorithm: "RSA".into(),
            public_key_bits: Some(2048),
            key_usage: vec![],
            extended_key_usage: vec![],
            crl_distribution_points: vec![],
            sha256_fingerprint: "AA".into(),
        };

        assert_eq!(
            suggested_certificate_filename(Some("wss://cfms.example.com:5104"), Some(&leaf), 0),
            "cfms.example.com.pem"
        );
        assert_eq!(
            suggested_certificate_filename(Some("wss://[::1]:5104"), None, 1),
            "1-certificate-1.pem"
        );
    }
}
