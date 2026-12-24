use crate::AppHandleState;
use crate::UploadInterruption;

// Download task reload (mirrors reference/src/include/classes/services/download.py)
// ---------------------------------------------------------------------------

/// Reload download tasks for the current user.
///
/// Loads tasks from the per-user encrypted JSON file into the in-memory queue.
/// Must be called after login (when user_id, server_address, and DEK are set).
///
/// Mirrors [`reload_tasks_for_user`] in the Python reference.
#[tauri::command]
pub async fn reload_tasks_for_user(
    state: tauri::State<'_, AppHandleState>,
) -> Result<usize, String> {
    super::preferences::ensure_account_storage(&state).await?;
    let scope = super::session::active_account_storage_scope(&state).await?;
    let (server_hash, user_id, dek) = (scope.server_hash, scope.user_id, scope.dek);

    let count = state
        .tasks
        .load_for_user(&state.app_data_dir, &server_hash, &user_id, dek.as_deref())
        .map_err(|e| format!("Failed to load download tasks: {e}"))?;

    state
        .active_uploads
        .interrupt_all(UploadInterruption::Cancelled);
    let upload_count = state
        .upload_tasks
        .load_for_user(&state.app_data_dir, &server_hash, &user_id, dek.as_deref())
        .map_err(|e| format!("Failed to load upload tasks: {e}"))?;

    tracing::info!("Reloaded {count} download tasks and {upload_count} upload tasks");
    Ok(count)
}

// ---------------------------------------------------------------------------
