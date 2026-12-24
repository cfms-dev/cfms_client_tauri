//! JSON-file persistence for the download task list.
//!
//! - Task metadata is stored in per-user encrypted JSON files:
//!   `{app_data}/download_tasks/accounts/{server_hash}/{user_id_hash}.json`
//! - Files are encrypted with the DEK (AES-256-GCM) via
//!   [`cfms_crypto::config`].

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use cfms_core::constants::KEY_LEN;
use cfms_core::{DownloadTaskDto, DownloadTaskStatus, Result};

const STORAGE_KIND: &str = "download_tasks";
const STORAGE_LABEL: &str = "task file";

/// Build the persistence file path.
pub fn file_path(app_data: &Path, server_hash: &str, user_id: &str) -> PathBuf {
    crate::account_storage::file_path(app_data, STORAGE_KIND, server_hash, user_id)
}

/// Return whether a persisted task file exists for a user.
#[cfg(test)]
pub fn exists(app_data: &Path, server_hash: &str, user_id: &str) -> bool {
    file_path(app_data, server_hash, user_id).exists()
}

/// Delete the persisted task file for a user, if one exists.
pub fn discard(app_data: &Path, server_hash: &str, user_id: &str) -> Result<()> {
    let path = file_path(app_data, server_hash, user_id);
    crate::account_storage::discard_file(&path, STORAGE_LABEL)
}

fn parse_persisted_task(mut raw: serde_json::Value) -> Result<DownloadTaskDto> {
    if let Some(obj) = raw.as_object_mut()
        && let Some(status_val) = obj.get("status")
        && serde_json::from_value::<DownloadTaskStatus>(status_val.clone()).is_err()
    {
        obj.insert("status".into(), serde_json::Value::String("pending".into()));
    }
    serde_json::from_value(raw).map_err(|error| {
        cfms_core::Error::Other(format!("Invalid persisted download task: {error}"))
    })
}

/// Load the task list from the encrypted JSON persistence file.
///
/// Tasks that were `downloading` or `decrypting` when the app last exited are
/// reset to `pending`.
pub fn load(
    app_data: &Path,
    server_hash: &str,
    user_id: &str,
    dek: Option<&[u8; KEY_LEN]>,
) -> Result<Vec<DownloadTaskDto>> {
    let path = file_path(app_data, server_hash, user_id);
    let raw_map: HashMap<String, serde_json::Value> =
        crate::account_storage::load_encrypted_map(&path, dek, STORAGE_LABEL)?;

    raw_map
        .into_values()
        .map(|raw| {
            let mut task = parse_persisted_task(raw)?;
            if matches!(
                task.status,
                DownloadTaskStatus::Downloading | DownloadTaskStatus::Decrypting
            ) {
                task.status = DownloadTaskStatus::Pending;
                task.started_at = None;
            }
            Ok(task)
        })
        .collect()
}

/// Save the task list to the encrypted JSON persistence file.
pub fn save(
    app_data: &Path,
    server_hash: &str,
    user_id: &str,
    dek: Option<&[u8; KEY_LEN]>,
    tasks: &[DownloadTaskDto],
) -> Result<()> {
    let path = file_path(app_data, server_hash, user_id);
    crate::account_storage::save_encrypted_map(&path, dek, tasks, STORAGE_LABEL, |task| {
        task.task_id.as_str()
    })
}

pub(crate) fn validate(bytes: &[u8]) -> std::result::Result<(), String> {
    let raw_map: HashMap<String, serde_json::Value> =
        serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    for raw in raw_map.into_values() {
        parse_persisted_task(raw).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SERVER_HASH: &str = "server";
    const USERNAME: &str = "alice";

    #[test]
    fn discard_missing_task_file_is_ok() {
        let temp = tempfile::tempdir().unwrap();

        assert!(!exists(temp.path(), SERVER_HASH, USERNAME));
        discard(temp.path(), SERVER_HASH, USERNAME).unwrap();
    }

    #[test]
    fn discard_removes_task_file() {
        let temp = tempfile::tempdir().unwrap();
        let path = file_path(temp.path(), SERVER_HASH, USERNAME);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"stale encrypted task state").unwrap();

        assert!(exists(temp.path(), SERVER_HASH, USERNAME));
        discard(temp.path(), SERVER_HASH, USERNAME).unwrap();
        assert!(!exists(temp.path(), SERVER_HASH, USERNAME));
        assert!(!path.exists());
    }
}
