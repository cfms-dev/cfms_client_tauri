//! Managed authentication keypairs backed by hardware security modules (TPM 2.0 / Android Keystore)
//! with fallback to the OS credential store (`SecretStore`).
#[cfg(target_os = "android")]
mod android_keystore;
mod os_store;
mod store;
mod types;
#[cfg(windows)]
mod windows_tpm;

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

pub use store::ManagedKeyIndex;
pub use types::{
    DeleteManagedKeysResult, GeneratedManagedKey, InspectedManagedKey, ManagedKeyBackend,
    ManagedKeyDeleteFailure, ManagedKeyDeleteTarget, ManagedKeyInspection, ManagedKeyInventory,
    ManagedKeyRecord, ManagedKeyStorageState, UnindexedManagedKey, display_server_address,
    validate_key_id,
};

#[derive(Default)]
pub struct ManagedAuthKeys {
    pub operation: Mutex<()>,
}

fn app_index<R: Runtime>(app: &AppHandle<R>) -> Result<ManagedKeyIndex, String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| crate::secure_store::UNAVAILABLE)?;
    Ok(ManagedKeyIndex::new(app_data_dir))
}

pub fn probe_capability<R: Runtime>(app: &AppHandle<R>) -> (bool, bool) {
    #[cfg(windows)]
    if windows_tpm::is_available() {
        return (true, true);
    }
    #[cfg(target_os = "android")]
    {
        let (available, hardware_backed) = android_keystore::probe_support(app);
        if available {
            return (true, hardware_backed);
        }
    }
    (os_store::is_available(app), false)
}

pub fn load_records_and_capability<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<(bool, bool, Vec<ManagedKeyRecord>), String> {
    let (storage_available, hardware_backed) = probe_capability(app);
    let records = match app_index(app)?.read_records() {
        Ok(records) => records,
        Err(err) => {
            tracing::warn!("Failed to read managed auth key index: {err}");
            Vec::new()
        }
    };
    Ok((storage_available, hardware_backed, records))
}

pub fn build_inventory(
    storage_available: bool,
    hardware_backed: bool,
    records: &[ManagedKeyRecord],
    current_server: Option<&str>,
    username: Option<&str>,
) -> ManagedKeyInventory {
    let current_hash = current_server.map(cfms_core::get_server_hash);
    let (bound_keys, rescue_keys) =
        store::partition_records_for_server(records, current_hash.as_deref(), username);
    ManagedKeyInventory {
        storage_available,
        hardware_backed,
        bound_keys,
        rescue_keys,
    }
}

pub fn migrate_legacy_index<R: Runtime>(app: &AppHandle<R>) {
    let Ok(index) = app_index(app) else {
        return;
    };
    if !index.path().exists() {
        return;
    }
    if let Err(err) = index.read_records() {
        tracing::warn!("Failed to migrate managed auth key index: {err}");
    }
}

pub fn find_record<R: Runtime>(
    app: &AppHandle<R>,
    key_id: &str,
) -> Result<Option<ManagedKeyRecord>, String> {
    validate_key_id(key_id)?;
    app_index(app)?.find_record(key_id)
}

pub fn verify_key_usable<R: Runtime>(
    app: &AppHandle<R>,
    record: &ManagedKeyRecord,
) -> Result<(), String> {
    validate_key_id(&record.key_id)?;
    match record.backend {
        ManagedKeyBackend::HardwareTpm => {
            #[cfg(windows)]
            {
                windows_tpm::verify_exists(&record.key_id)
            }
            #[cfg(not(windows))]
            {
                let _ = app;
                Err(crate::secure_store::UNAVAILABLE.into())
            }
        }
        ManagedKeyBackend::HardwareAndroidKeystore => {
            #[cfg(target_os = "android")]
            {
                android_keystore::verify_exists(app, &record.key_id)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = app;
                Err(crate::secure_store::UNAVAILABLE.into())
            }
        }
        ManagedKeyBackend::OsSecureStore => os_store::verify_exists(app, record),
    }
}

pub fn generate_keypair<R: Runtime>(app: &AppHandle<R>) -> Result<GeneratedManagedKey, String> {
    let key_id = crate::public_key_auth::random_id();
    validate_key_id(&key_id)?;

    #[cfg(windows)]
    match windows_tpm::generate_p256(&key_id) {
        Ok((public_key, fingerprint)) => {
            return Ok(GeneratedManagedKey {
                key_id,
                backend: ManagedKeyBackend::HardwareTpm,
                hardware_backed: true,
                algorithm: "ecdsa-sha2-nistp256".into(),
                public_key,
                fingerprint,
            });
        }
        Err(err) => {
            tracing::warn!(
                "Windows TPM P-256 key generation failed, falling back to OS secure store: {err}"
            );
        }
    }

    #[cfg(target_os = "android")]
    match android_keystore::generate_p256(app, &key_id) {
        Ok((public_key, fingerprint, hardware_backed)) => {
            return Ok(GeneratedManagedKey {
                key_id,
                backend: ManagedKeyBackend::HardwareAndroidKeystore,
                hardware_backed,
                algorithm: "ecdsa-sha2-nistp256".into(),
                public_key,
                fingerprint,
            });
        }
        Err(err) => {
            tracing::warn!(
                "Android Keystore P-256 key generation failed, falling back to OS secure store: {err}"
            );
        }
    }

    os_store::generate_ed25519(app, key_id)
}

pub fn delete_secret_material<R: Runtime>(
    app: &AppHandle<R>,
    key_id: &str,
    backend: ManagedKeyBackend,
) -> Result<(), String> {
    validate_key_id(key_id)?;
    match backend {
        ManagedKeyBackend::HardwareTpm => {
            #[cfg(windows)]
            {
                windows_tpm::delete_key(key_id)
            }
            #[cfg(not(windows))]
            {
                let _ = (app, key_id);
                Ok(())
            }
        }
        ManagedKeyBackend::HardwareAndroidKeystore => {
            #[cfg(target_os = "android")]
            {
                android_keystore::delete_key(app, key_id)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, key_id);
                Ok(())
            }
        }
        ManagedKeyBackend::OsSecureStore => os_store::delete_key(app, key_id),
    }
}

pub fn save_record<R: Runtime>(app: &AppHandle<R>, record: ManagedKeyRecord) -> Result<(), String> {
    validate_key_id(&record.key_id)?;
    app_index(app)?.save_record(record)
}

pub fn sign_challenge<R: Runtime>(
    app: &AppHandle<R>,
    key_id: &str,
    backend: ManagedKeyBackend,
    challenge: &[u8],
) -> Result<String, String> {
    validate_key_id(key_id)?;
    match backend {
        ManagedKeyBackend::HardwareTpm => {
            #[cfg(windows)]
            {
                windows_tpm::sign_p256(key_id, challenge)
            }
            #[cfg(not(windows))]
            {
                let _ = (app, key_id, challenge);
                Err("publicKey.signingFailed".into())
            }
        }
        ManagedKeyBackend::HardwareAndroidKeystore => {
            #[cfg(target_os = "android")]
            {
                android_keystore::sign_p256(app, key_id, challenge)
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, key_id, challenge);
                Err("publicKey.signingFailed".into())
            }
        }
        ManagedKeyBackend::OsSecureStore => os_store::sign_challenge(app, key_id, challenge),
    }
}

pub fn rebind_keys_to_server<R: Runtime>(
    app: &AppHandle<R>,
    key_ids: &[String],
    new_server_address: &str,
    user_id: Option<&str>,
    username: &str,
) -> Result<bool, String> {
    app_index(app)?.rebind_records(key_ids, new_server_address, user_id, username)
}

pub fn update_label_by_credential_id<R: Runtime>(
    app: &AppHandle<R>,
    server_hash: &str,
    target_user_id: Option<&str>,
    credential_id: &str,
    label: Option<String>,
) -> Result<bool, String> {
    app_index(app)?.update_label_by_credential_id(server_hash, target_user_id, credential_id, label)
}

pub fn delete_by_credential_id<R: Runtime>(
    app: &AppHandle<R>,
    server_hash: &str,
    target_user_id: Option<&str>,
    credential_id: &str,
) -> Result<bool, String> {
    let index = app_index(app)?;
    let records = index.read_records()?;
    let mut kept = Vec::with_capacity(records.len());
    let mut removed_any = false;
    let mut first_error = None;

    for record in records {
        if store::record_matches_credential(&record, server_hash, target_user_id, credential_id) {
            if let Err(err) = delete_secret_material(app, &record.key_id, record.backend) {
                tracing::warn!(
                    "Failed to delete secret material for managed key {}: {err}",
                    record.key_id
                );
                if first_error.is_none() {
                    first_error = Some(err);
                }
                kept.push(record);
            } else {
                removed_any = true;
            }
        } else {
            kept.push(record);
        }
    }

    if removed_any {
        index.write_records(&kept)?;
    }
    if let Some(err) = first_error {
        return Err(err);
    }
    Ok(removed_any)
}

fn is_supported_unindexed_hardware_backend(backend: ManagedKeyBackend) -> bool {
    #[cfg(windows)]
    {
        matches!(backend, ManagedKeyBackend::HardwareTpm)
    }
    #[cfg(target_os = "android")]
    {
        matches!(backend, ManagedKeyBackend::HardwareAndroidKeystore)
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = backend;
        false
    }
}

fn enumerate_hardware_keys<R: Runtime>(app: &AppHandle<R>) -> Vec<UnindexedManagedKey> {
    #[cfg(windows)]
    {
        let _ = app;
        match windows_tpm::list_persisted_keys() {
            Ok(keys) => keys
                .into_iter()
                .map(|(key_id, fingerprint)| UnindexedManagedKey {
                    key_id,
                    backend: ManagedKeyBackend::HardwareTpm,
                    hardware_backed: true,
                    algorithm: Some("ecdsa-sha2-nistp256".into()),
                    fingerprint,
                })
                .collect(),
            Err(err) => {
                tracing::debug!("Skipping Windows TPM key enumeration: {err}");
                Vec::new()
            }
        }
    }
    #[cfg(target_os = "android")]
    {
        match android_keystore::list_keys(app) {
            Ok(key_ids) => key_ids
                .into_iter()
                .map(|key_id| UnindexedManagedKey {
                    key_id,
                    backend: ManagedKeyBackend::HardwareAndroidKeystore,
                    hardware_backed: true,
                    algorithm: Some("ecdsa-sha2-nistp256".into()),
                    fingerprint: None,
                })
                .collect(),
            Err(err) => {
                tracing::debug!("Skipping Android Keystore key enumeration: {err}");
                Vec::new()
            }
        }
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = app;
        Vec::new()
    }
}

fn classify_storage_result(result: Result<(), String>) -> ManagedKeyStorageState {
    match result {
        Ok(()) => ManagedKeyStorageState::Usable,
        Err(err) if err == "publicKey.storageInvalidated" => ManagedKeyStorageState::Invalidated,
        Err(_) => ManagedKeyStorageState::Unavailable,
    }
}

fn record_matches_current_user(
    record: &ManagedKeyRecord,
    current_user_id: Option<&str>,
    current_username: Option<&str>,
) -> bool {
    if let Some(uid) = current_user_id.filter(|value| !value.trim().is_empty()) {
        if !record.user_id.is_empty() {
            return record.user_id == uid;
        }
    }
    current_username
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some_and(|candidate| cfms_crypto::verify_username(&record.username_hash, candidate))
}

fn build_inspection_from_parts<F>(
    storage_available: bool,
    hardware_backed: bool,
    index_corrupted: bool,
    records: &[ManagedKeyRecord],
    hardware_keys: Vec<UnindexedManagedKey>,
    current_server: Option<&str>,
    current_user_id: Option<&str>,
    current_username: Option<&str>,
    mut probe_record: F,
) -> ManagedKeyInspection
where
    F: FnMut(&ManagedKeyRecord) -> ManagedKeyStorageState,
{
    let current_hash = current_server.map(cfms_core::get_server_hash);
    let current_server_address = current_server.map(display_server_address);
    let mut indexed_ids = HashSet::with_capacity(records.len());
    let mut indexed_keys = Vec::with_capacity(records.len());

    for record in records {
        indexed_ids.insert(record.key_id.clone());
        let storage_state = probe_record(record);
        let matches_current_server = current_hash
            .as_deref()
            .is_some_and(|hash| hash == record.server_hash);
        let matches_current_user =
            record_matches_current_user(record, current_user_id, current_username);
        indexed_keys.push(InspectedManagedKey {
            key_id: record.key_id.clone(),
            backend: record.backend,
            hardware_backed: record.hardware_backed,
            algorithm: record.algorithm.clone(),
            fingerprint: record.fingerprint.clone(),
            public_key: record.public_key.clone(),
            label: record.label.clone(),
            server_address: record.server_address.clone(),
            credential_id: record.credential_id.clone(),
            created_at: record.created_at,
            storage_state,
            matches_current_server,
            matches_current_user,
        });
    }

    let unindexed_keys = hardware_keys
        .into_iter()
        .filter(|entry| !indexed_ids.contains(&entry.key_id))
        .collect();

    ManagedKeyInspection {
        storage_available,
        hardware_backed,
        index_corrupted,
        current_server_address,
        indexed_keys,
        unindexed_keys,
    }
}

pub fn inspect_all<R: Runtime>(
    app: &AppHandle<R>,
    current_server: Option<&str>,
    current_user_id: Option<&str>,
    current_username: Option<&str>,
) -> Result<ManagedKeyInspection, String> {
    let (storage_available, hardware_backed) = probe_capability(app);
    let index = app_index(app)?;
    let (index_corrupted, records) = match index.read_records() {
        Ok(records) => (false, records),
        Err(err) => {
            tracing::warn!("Failed to read managed auth key index during inspection: {err}");
            (true, Vec::new())
        }
    };
    let hardware_keys = enumerate_hardware_keys(app);
    Ok(build_inspection_from_parts(
        storage_available,
        hardware_backed,
        index_corrupted,
        &records,
        hardware_keys,
        current_server,
        current_user_id,
        current_username,
        |record| classify_storage_result(verify_key_usable(app, record)),
    ))
}

fn delete_keys_with<F, G>(
    index: &ManagedKeyIndex,
    targets: &[ManagedKeyDeleteTarget],
    allow_unindexed_backend: G,
    mut delete_material: F,
) -> Result<DeleteManagedKeysResult, String>
where
    G: Fn(ManagedKeyBackend) -> bool,
    F: FnMut(&str, ManagedKeyBackend) -> Result<(), String>,
{
    let mut unique_targets = Vec::with_capacity(targets.len());
    let mut seen = HashSet::with_capacity(targets.len());
    for target in targets {
        validate_key_id(&target.key_id)?;
        if seen.insert(target.key_id.as_str()) {
            unique_targets.push(target);
        }
    }

    if unique_targets.is_empty() {
        return Ok(DeleteManagedKeysResult {
            deleted_key_ids: Vec::new(),
            failed: Vec::new(),
        });
    }

    let (index_readable, records) = match index.read_records() {
        Ok(records) => (true, records),
        Err(err) => {
            tracing::warn!("Managed auth key index unreadable during targeted deletion: {err}");
            (false, Vec::new())
        }
    };

    let indexed_by_id: HashMap<&str, &ManagedKeyRecord> = records
        .iter()
        .map(|record| (record.key_id.as_str(), record))
        .collect();

    let mut deleted_key_ids = Vec::new();
    let mut deleted_indexed_ids = HashSet::new();
    let mut failed = Vec::new();

    for target in unique_targets {
        if let Some(record) = indexed_by_id.get(target.key_id.as_str()) {
            match delete_material(&record.key_id, record.backend) {
                Ok(()) => {
                    deleted_indexed_ids.insert(record.key_id.clone());
                    deleted_key_ids.push(record.key_id.clone());
                }
                Err(error) => {
                    failed.push(ManagedKeyDeleteFailure {
                        key_id: record.key_id.clone(),
                        error,
                    });
                }
            }
        } else if allow_unindexed_backend(target.backend) {
            match delete_material(&target.key_id, target.backend) {
                Ok(()) => deleted_key_ids.push(target.key_id.clone()),
                Err(error) => {
                    failed.push(ManagedKeyDeleteFailure {
                        key_id: target.key_id.clone(),
                        error,
                    });
                }
            }
        } else {
            failed.push(ManagedKeyDeleteFailure {
                key_id: target.key_id.clone(),
                error: "publicKey.selectAgain".into(),
            });
        }
    }

    if index_readable && !deleted_indexed_ids.is_empty() {
        let kept: Vec<ManagedKeyRecord> = records
            .into_iter()
            .filter(|record| !deleted_indexed_ids.contains(&record.key_id))
            .collect();
        index.write_records(&kept)?;
    }

    Ok(DeleteManagedKeysResult {
        deleted_key_ids,
        failed,
    })
}

pub fn delete_keys<R: Runtime>(
    app: &AppHandle<R>,
    targets: &[ManagedKeyDeleteTarget],
) -> Result<DeleteManagedKeysResult, String> {
    let index = app_index(app)?;
    delete_keys_with(
        &index,
        targets,
        is_supported_unindexed_hardware_backend,
        |key_id, backend| delete_secret_material(app, key_id, backend),
    )
}

pub fn clear<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let index = app_index(app)?;
    let (index_readable, records) = match index.read_records() {
        Ok(records) => (true, records),
        Err(err) => {
            tracing::warn!(
                "Managed auth key index was unreadable during reset; scanning hardware keys before removing index: {err}"
            );
            (false, Vec::new())
        }
    };
    let mut indexed_ids = HashSet::with_capacity(records.len());
    let mut remaining = Vec::new();
    let mut first_error = None;
    for record in records {
        indexed_ids.insert(record.key_id.clone());
        if let Err(err) = delete_secret_material(app, &record.key_id, record.backend) {
            if first_error.is_none() {
                first_error = Some(err);
            }
            remaining.push(record);
        }
    }
    for orphan in enumerate_hardware_keys(app) {
        if indexed_ids.contains(&orphan.key_id) {
            continue;
        }
        if let Err(err) = delete_secret_material(app, &orphan.key_id, orphan.backend)
            && first_error.is_none()
        {
            first_error = Some(err);
        }
    }
    if let Some(err) = first_error {
        if index_readable {
            let _ = index.write_records(&remaining);
        }
        return Err(err);
    }
    index.remove_index_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_record(
        key_id: &str,
        backend: ManagedKeyBackend,
        server: &str,
        user_id: &str,
        username: &str,
    ) -> ManagedKeyRecord {
        ManagedKeyRecord {
            key_id: key_id.into(),
            backend,
            hardware_backed: !matches!(backend, ManagedKeyBackend::OsSecureStore),
            algorithm: if matches!(backend, ManagedKeyBackend::OsSecureStore) {
                "ssh-ed25519".into()
            } else {
                "ecdsa-sha2-nistp256".into()
            },
            fingerprint: format!("fp-{key_id}"),
            public_key: format!("ssh-ed25519 AAAA-{key_id}"),
            label: Some(format!("Label {key_id}")),
            server_hash: cfms_core::get_server_hash(server),
            server_address: display_server_address(server),
            user_id: user_id.into(),
            username_hash: cfms_crypto::hash_username(username),
            credential_id: Some(format!("cred-{key_id}")),
            created_at: 1_700_000_000,
        }
    }

    #[test]
    fn inspection_classifies_storage_matches_and_unindexed_hardware_keys() {
        let records = vec![
            sample_record(
                "indexed_ok_01",
                ManagedKeyBackend::HardwareTpm,
                "wss://alpha.example.com:443",
                "uid-alice",
                "alice",
            ),
            sample_record(
                "indexed_broken_02",
                ManagedKeyBackend::OsSecureStore,
                "wss://beta.example.com:443",
                "uid-bob",
                "bob",
            ),
        ];
        let hardware = vec![
            UnindexedManagedKey {
                key_id: "indexed_ok_01".into(),
                backend: ManagedKeyBackend::HardwareTpm,
                hardware_backed: true,
                algorithm: Some("ecdsa-sha2-nistp256".into()),
                fingerprint: Some("fp-indexed_ok_01".into()),
            },
            UnindexedManagedKey {
                key_id: "orphan_hw_03".into(),
                backend: ManagedKeyBackend::HardwareTpm,
                hardware_backed: true,
                algorithm: Some("ecdsa-sha2-nistp256".into()),
                fingerprint: Some("fp-orphan".into()),
            },
        ];

        let inspection = build_inspection_from_parts(
            true,
            true,
            false,
            &records,
            hardware,
            Some("wss://alpha.example.com:443"),
            Some("uid-alice"),
            Some("alice"),
            |rec| {
                if rec.key_id == "indexed_ok_01" {
                    ManagedKeyStorageState::Usable
                } else {
                    ManagedKeyStorageState::Invalidated
                }
            },
        );

        assert_eq!(
            inspection.current_server_address.as_deref(),
            Some("alpha.example.com:443")
        );
        assert_eq!(inspection.indexed_keys.len(), 2);
        assert!(inspection.indexed_keys[0].matches_current_server);
        assert!(inspection.indexed_keys[0].matches_current_user);
        assert_eq!(
            inspection.indexed_keys[0].storage_state,
            ManagedKeyStorageState::Usable
        );
        assert!(!inspection.indexed_keys[1].matches_current_server);
        assert!(!inspection.indexed_keys[1].matches_current_user);
        assert_eq!(
            inspection.indexed_keys[1].storage_state,
            ManagedKeyStorageState::Invalidated
        );
        assert_eq!(inspection.unindexed_keys.len(), 1);
        assert_eq!(inspection.unindexed_keys[0].key_id, "orphan_hw_03");
    }

    #[test]
    fn targeted_delete_deduplicates_keeps_failures_and_guards_unindexed_backends() {
        let dir = tempfile::tempdir().unwrap();
        let index = ManagedKeyIndex::new(dir.path());
        let r1 = sample_record(
            "key_delete_ok_01",
            ManagedKeyBackend::OsSecureStore,
            "wss://alpha.example.com:443",
            "uid-alice",
            "alice",
        );
        let r2 = sample_record(
            "key_delete_fail_02",
            ManagedKeyBackend::HardwareTpm,
            "wss://alpha.example.com:443",
            "uid-alice",
            "alice",
        );
        index.write_records(&[r1, r2]).unwrap();

        let targets = vec![
            ManagedKeyDeleteTarget {
                key_id: "key_delete_ok_01".into(),
                backend: ManagedKeyBackend::HardwareTpm, // Index backend must win over caller hint.
            },
            ManagedKeyDeleteTarget {
                key_id: "key_delete_ok_01".into(),
                backend: ManagedKeyBackend::OsSecureStore,
            },
            ManagedKeyDeleteTarget {
                key_id: "key_delete_fail_02".into(),
                backend: ManagedKeyBackend::HardwareTpm,
            },
            ManagedKeyDeleteTarget {
                key_id: "unindexed_tpm_03".into(),
                backend: ManagedKeyBackend::HardwareTpm,
            },
            ManagedKeyDeleteTarget {
                key_id: "unindexed_os_04".into(),
                backend: ManagedKeyBackend::OsSecureStore,
            },
        ];

        let mut deleted_calls = Vec::new();
        let result = delete_keys_with(
            &index,
            &targets,
            |backend| matches!(backend, ManagedKeyBackend::HardwareTpm),
            |key_id, backend| {
                deleted_calls.push((key_id.to_string(), backend));
                if key_id == "key_delete_fail_02" {
                    Err(crate::secure_store::UNAVAILABLE.into())
                } else {
                    Ok(())
                }
            },
        )
        .unwrap();

        assert_eq!(
            deleted_calls,
            vec![
                (
                    "key_delete_ok_01".to_string(),
                    ManagedKeyBackend::OsSecureStore
                ),
                (
                    "key_delete_fail_02".to_string(),
                    ManagedKeyBackend::HardwareTpm
                ),
                (
                    "unindexed_tpm_03".to_string(),
                    ManagedKeyBackend::HardwareTpm
                ),
            ]
        );
        assert_eq!(
            result.deleted_key_ids,
            vec![
                "key_delete_ok_01".to_string(),
                "unindexed_tpm_03".to_string()
            ]
        );
        assert_eq!(result.failed.len(), 2);
        assert_eq!(result.failed[0].key_id, "key_delete_fail_02");
        assert_eq!(result.failed[1].key_id, "unindexed_os_04");

        let remaining = index.read_records().unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].key_id, "key_delete_fail_02");
    }

    #[test]
    fn targeted_delete_rejects_invalid_key_ids_before_mutating_anything() {
        let dir = tempfile::tempdir().unwrap();
        let index = ManagedKeyIndex::new(dir.path());
        let r1 = sample_record(
            "key_valid_01",
            ManagedKeyBackend::OsSecureStore,
            "wss://alpha.example.com:443",
            "uid-alice",
            "alice",
        );
        index.write_records(&[r1]).unwrap();

        let targets = vec![
            ManagedKeyDeleteTarget {
                key_id: "key_valid_01".into(),
                backend: ManagedKeyBackend::OsSecureStore,
            },
            ManagedKeyDeleteTarget {
                key_id: "../escape".into(),
                backend: ManagedKeyBackend::OsSecureStore,
            },
        ];

        let mut called = false;
        let res = delete_keys_with(
            &index,
            &targets,
            |_| true,
            |_, _| {
                called = true;
                Ok(())
            },
        );
        assert!(res.is_err());
        assert!(!called);
        assert_eq!(index.read_records().unwrap().len(), 1);
    }
}
