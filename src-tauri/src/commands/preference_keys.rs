use super::session::get_connection_auth;
use super::shared_helpers::decrypt_preference_dek;
use crate::AppHandleState;
use crate::UploadInterruption;
use tauri::Manager;
use tauri::Runtime;

struct ActiveAccountScope {
    server_hash: String,
    user_id: String,
    account: String,
}

async fn active_account_scope(state: &AppHandleState) -> Result<ActiveAccountScope, String> {
    let user_id = state
        .inner
        .user_id
        .read()
        .await
        .clone()
        .ok_or("Not logged in")?;
    let server = state
        .inner
        .server_address
        .read()
        .await
        .clone()
        .ok_or("Not connected")?;
    let server_hash = cfms_core::get_server_hash(&server);
    let account = crate::preference_keys::account(&server, &user_id);
    Ok(ActiveAccountScope {
        server_hash,
        user_id,
        account,
    })
}

async fn run_with_preference_vault<R: Runtime, T: Send + 'static>(
    app: &tauri::AppHandle<R>,
    reject_during_reset: bool,
    join_error: &'static str,
    f: impl FnOnce(&tauri::AppHandle<R>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        let vault = app.state::<crate::preference_keys::PreferenceKeys>();
        let _guard = vault.operation.lock().unwrap();
        if reject_during_reset
            && app
                .state::<crate::local_data_reset::LocalDataResetRuntime>()
                .in_progress
                .load(std::sync::atomic::Ordering::SeqCst)
        {
            return Err("publicKey.storageUnavailable".into());
        }
        f(&app)
    })
    .await
    .map_err(|_| join_error)?
}

fn local_encrypted_paths(
    state: &AppHandleState,
    server_hash: &str,
    user_id: &str,
    username: &str,
) -> Vec<std::path::PathBuf> {
    cfms_service::account_storage::encrypted_paths(
        &state.app_data_dir,
        server_hash,
        user_id,
        username,
    )
}

fn verify_local_preference_key(
    paths: &[std::path::PathBuf],
    key: &cfms_service::sensitive::SecretKey,
) -> Result<(), String> {
    for path in paths.iter().filter(|path| path.exists()) {
        let bytes = std::fs::read(path).map_err(|_| "publicKey.migrationFailed")?;
        let plaintext = zeroize::Zeroizing::new(
            cfms_crypto::decrypt_config(&bytes, key).map_err(|_| "publicKey.migrationFailed")?,
        );
        let _verified = cfms_service::sensitive::SensitiveJson::new(
            serde_json::from_slice(&plaintext).map_err(|_| "publicKey.migrationFailed")?,
        );
    }
    Ok(())
}

pub(super) async fn store_session_dek(
    inner: &cfms_service::state::AppState,
    key: Option<cfms_service::sensitive::SecretKey>,
    local_only: bool,
) {
    *inner.dek.write().await = key;
    inner
        .preference_dek_local_only
        .store(local_only, std::sync::atomic::Ordering::SeqCst);
}

pub(super) fn read_or_create_local_key<FRead, FSave>(
    paths: &[std::path::PathBuf],
    allow_invalidated_reset: bool,
    read_vault: FRead,
    save_vault: FSave,
) -> Result<Option<(cfms_service::sensitive::SecretKey, bool)>, String>
where
    FRead: FnOnce() -> Result<Option<(cfms_service::sensitive::SecretKey, bool)>, String>,
    FSave: FnOnce(&cfms_service::sensitive::SecretKey, bool) -> Result<(), String>,
{
    let has_local_encrypted_state = paths.iter().any(|path| path.exists());
    match read_vault() {
        Ok(Some((key, local_only))) => {
            if verify_local_preference_key(paths, &key).is_ok() {
                return Ok(Some((key, local_only)));
            }
            if !allow_invalidated_reset {
                return Err("publicKey.migrationFailed".into());
            }
            // Cached key no longer matches existing local encrypted files; let password login try
            // legacy server recovery or prompt the user.
            return Ok(None);
        }
        Ok(None) => {}
        Err(err) if allow_invalidated_reset && err == "publicKey.storageInvalidated" => {}
        Err(err) => return Err(err),
    }
    if has_local_encrypted_state {
        return Ok(None);
    }
    let key = cfms_crypto::generate_dek();
    save_vault(&key, true)?;
    Ok(Some((key, true)))
}

/// Read or create the device DEK only after GENERAL authentication succeeded.
#[tauri::command]
pub async fn prepare_preference_unlock<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, AppHandleState>,
) -> Result<String, String> {
    let _update = state.inner.auth_update.lock().await;
    let (_, username, _) = get_connection_auth(&state).await?;
    let scope = active_account_scope(&state).await?;
    let paths = local_encrypted_paths(&state, &scope.server_hash, &scope.user_id, &username);
    let account = scope.account;
    let stored =
        run_with_preference_vault(&app, true, "publicKey.storageUnavailable", move |app| {
            read_or_create_local_key(
                &paths,
                false,
                || crate::preference_keys::read(app, &account),
                |key, local_only| crate::preference_keys::save(app, &account, key, local_only),
            )
        })
        .await?;
    if let Some((key, local_only)) = stored {
        store_session_dek(&state.inner, Some(key), local_only).await;
        Ok("ready".into())
    } else {
        Ok("password_required".into())
    }
}

pub(super) async fn unlock_server_dek_into_vault<R: Runtime>(
    app: &tauri::AppHandle<R>,
    state: &AppHandleState,
    password: &str,
    local_only: bool,
    missing_error: &'static str,
    decrypt_error: &'static str,
    verify_error: &'static str,
) -> Result<(), String> {
    let (_, username, _) = get_connection_auth(state).await?;
    let scope = active_account_scope(state).await?;
    let encrypted = state
        .inner
        .server_preference_dek
        .read()
        .await
        .clone()
        .ok_or(missing_error)?;
    let key = decrypt_preference_dek(&encrypted, password)
        .await
        .map_err(|_| decrypt_error)?;
    let paths = local_encrypted_paths(state, &scope.server_hash, &scope.user_id, &username);
    let account = scope.account;
    let key = run_with_preference_vault(app, true, "publicKey.storageUnavailable", move |app| {
        verify_local_preference_key(&paths, &key).map_err(|_| verify_error)?;
        crate::preference_keys::save(app, &account, &key, local_only)?;
        Ok::<_, String>(key)
    })
    .await?;
    store_session_dek(&state.inner, Some(key), local_only).await;
    Ok(())
}

/// Set up device-local preference encryption during the post-login loading flow.
///
/// Uses the OS vault when available (or creates a fresh device-local DEK when no
/// local encrypted files exist) without uploading or setting any key on the server.
/// Only when encrypted local files exist without a valid vault key does it attempt
/// read-only decryption of an existing `server_preference_dek` for migration.
pub(super) async fn setup_local_or_legacy_preference_dek<R: Runtime>(
    app: &tauri::AppHandle<R>,
    state: &AppHandleState,
    current_password: &str,
) -> Result<&'static str, String> {
    let (_, username, _) = get_connection_auth(state).await?;
    let scope = active_account_scope(state).await?;
    let paths = local_encrypted_paths(state, &scope.server_hash, &scope.user_id, &username);
    let account = scope.account;
    let stored = run_with_preference_vault(app, true, "publicKey.storageUnavailable", move |app| {
        read_or_create_local_key(
            &paths,
            true,
            || crate::preference_keys::read(app, &account),
            |key, local_only| crate::preference_keys::save(app, &account, key, local_only),
        )
    })
    .await?;
    if let Some((key, local_only)) = stored {
        store_session_dek(&state.inner, Some(key), local_only).await;
        return Ok("ready");
    }

    if !current_password.is_empty() && state.inner.server_preference_dek.read().await.is_some() {
        match unlock_server_dek_into_vault(
            app,
            state,
            current_password,
            false,
            "publicKey.missingRecoveryKey",
            "publicKey.migrationFailed",
            "publicKey.migrationFailed",
        )
        .await
        {
            Ok(()) => return Ok("ready"),
            Err(err)
                if err == crate::secure_store::UNAVAILABLE
                    || err == "publicKey.storageInvalidated" =>
            {
                return Err(err);
            }
            Err(_) => {}
        }
    }

    store_session_dek(&state.inner, None, false).await;
    Ok("recovery_required")
}

/// One-time migration: decrypt and validate without uploading or rewrapping any server key.
#[tauri::command]
pub async fn unlock_preference_dek<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, AppHandleState>,
    password: String,
) -> Result<(), String> {
    let password = zeroize::Zeroizing::new(password);
    let _update = state.inner.auth_update.lock().await;
    unlock_server_dek_into_vault(
        &app,
        &state,
        &password,
        false,
        "publicKey.missingRecoveryKey",
        "publicKey.migrationFailed",
        "publicKey.migrationFailed",
    )
    .await
}

pub(super) fn discard_encrypted_account_files(
    app_data: &std::path::Path,
    server_hash: &str,
    user_id: &str,
) -> cfms_core::Result<()> {
    cfms_service::user_preferences::discard(app_data, server_hash, user_id)?;
    cfms_service::transfers::task_persistence::discard(app_data, server_hash, user_id)?;
    cfms_service::transfers::upload_task_persistence::discard(app_data, server_hash, user_id)
}

/// Start fresh after authenticated users explicitly discard data they cannot unlock.
/// The replacement key stays on this device; server recovery keys are untouched.
#[tauri::command]
pub async fn discard_locked_preference_data<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, AppHandleState>,
) -> Result<(), String> {
    let _update = state.inner.auth_update.lock().await;
    let (_, _, _) = get_connection_auth(&state).await?;
    let scope = active_account_scope(&state).await?;
    let app_data = state.app_data_dir.clone();
    let key = run_with_preference_vault(&app, true, "publicKey.discardFailed", move |app| {
        cfms_service::account_storage::finish_legacy_import(
            &app_data,
            &scope.server_hash,
            &scope.user_id,
        )?;
        discard_encrypted_account_files(&app_data, &scope.server_hash, &scope.user_id)
            .map_err(|_| "publicKey.discardFailed")?;
        let key = cfms_crypto::generate_dek();
        crate::preference_keys::save(app, &scope.account, &key, true)?;
        Ok::<_, String>(key)
    })
    .await?;
    state.tasks.clear();
    state
        .active_uploads
        .interrupt_all(UploadInterruption::Cancelled);
    state.upload_tasks.clear();
    store_session_dek(&state.inner, Some(key), true).await;
    Ok(())
}

#[cfg(test)]
mod preference_migration_tests {
    use super::*;
    #[test]
    fn discard_is_scoped_to_the_current_account_and_preserves_downloaded_files() {
        let root = tempfile::tempdir().unwrap();
        let paths_for = |server: &str, user: &str| {
            vec![
                cfms_service::user_preferences::file_path(root.path(), server, user),
                cfms_service::transfers::task_persistence::file_path(root.path(), server, user),
                cfms_service::transfers::upload_task_persistence::file_path(
                    root.path(),
                    server,
                    user,
                ),
            ]
        };
        let target = paths_for("server-a", "alice");
        let preserved: Vec<_> = paths_for("server-a", "bob")
            .into_iter()
            .chain(paths_for("server-b", "alice"))
            .chain([root.path().join("downloaded.txt")])
            .collect();
        for path in target.iter().chain(&preserved) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, b"unreadable data").unwrap();
        }
        discard_encrypted_account_files(root.path(), "server-a", "alice").unwrap();
        assert!(target.iter().all(|path| !path.exists()));
        for path in &preserved {
            assert_eq!(std::fs::read(path).unwrap(), b"unreadable data");
        }
        // Retrying after a partial failure or a completed cleanup is safe.
        discard_encrypted_account_files(root.path(), "server-a", "alice").unwrap();
    }

    #[test]
    fn validates_all_three_encrypted_files_without_mutating_any_of_them() {
        let root = tempfile::tempdir().unwrap();
        let key = cfms_crypto::generate_dek();
        let other = cfms_crypto::generate_dek();
        let paths: Vec<_> = ["preferences", "downloads", "uploads"]
            .map(|name| root.path().join(name))
            .into();
        for path in &paths {
            std::fs::write(path, cfms_crypto::encrypt_config(b"{}", &key).unwrap()).unwrap();
        }
        assert!(verify_local_preference_key(&paths, &key).is_ok());
        assert!(verify_local_preference_key(&paths, &other).is_err());
        let corrupt = cfms_crypto::encrypt_config(b"{}", &other).unwrap();
        std::fs::write(&paths[2], &corrupt).unwrap();
        assert!(verify_local_preference_key(&paths, &key).is_err());
        assert_eq!(std::fs::read(&paths[2]).unwrap(), corrupt);
    }

    #[test]
    fn read_or_create_local_key_generates_local_only_key_without_local_files() {
        let root = tempfile::tempdir().unwrap();
        let paths = vec![root.path().join("user_preferences.json")];
        let mut saved: Option<(cfms_service::sensitive::SecretKey, bool)> = None;
        let result = read_or_create_local_key(
            &paths,
            true,
            || Ok(None),
            |key, local_only| {
                saved = Some((key.clone(), local_only));
                Ok(())
            },
        )
        .unwrap();
        let (returned_key, returned_local_only) = result.unwrap();
        assert!(returned_local_only);
        assert_eq!(saved.unwrap().0.as_slice(), returned_key.as_slice());
    }

    #[test]
    fn read_or_create_local_key_recovers_invalidated_vault_when_no_local_files_exist() {
        let root = tempfile::tempdir().unwrap();
        let paths = vec![root.path().join("user_preferences.json")];
        let mut save_count = 0;
        let result = read_or_create_local_key(
            &paths,
            true,
            || Err("publicKey.storageInvalidated".into()),
            |_, local_only| {
                save_count += 1;
                assert!(local_only);
                Ok(())
            },
        )
        .unwrap();
        assert!(result.is_some());
        assert_eq!(save_count, 1);

        let unavailable = read_or_create_local_key(
            &paths,
            true,
            || Err("publicKey.storageUnavailable".into()),
            |_, _| unreachable!(),
        );
        assert_eq!(unavailable.unwrap_err(), "publicKey.storageUnavailable");
    }

    #[test]
    fn read_or_create_local_key_defers_to_legacy_recovery_when_local_files_exist() {
        let root = tempfile::tempdir().unwrap();
        let pref_path = root.path().join("user_preferences.json");
        let existing_key = cfms_crypto::generate_dek();
        let wrong_key = cfms_crypto::generate_dek();
        std::fs::write(
            &pref_path,
            cfms_crypto::encrypt_config(b"{}", &existing_key).unwrap(),
        )
        .unwrap();
        let paths = vec![pref_path];

        let missing_vault = read_or_create_local_key(
            &paths,
            true,
            || Ok(None),
            |_, _| unreachable!("must not overwrite local files with a fresh DEK"),
        )
        .unwrap();
        assert!(missing_vault.is_none());

        let mismatched_vault = read_or_create_local_key(
            &paths,
            true,
            || Ok(Some((wrong_key.clone(), true))),
            |_, _| unreachable!("must not generate a fresh DEK when local files exist"),
        )
        .unwrap();
        assert!(mismatched_vault.is_none());
    }
}
