//! Windows CNG Platform Key Storage Provider (TPM 2.0) backend for non-exportable P-256 keys.
use windows_sys::Win32::Foundation::{NTE_BAD_KEYSET, NTE_NO_MORE_ITEMS, NTE_NOT_FOUND};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_ECCKEY_BLOB, BCRYPT_ECCPUBLIC_BLOB, BCRYPT_ECDSA_P256_ALGORITHM,
    BCRYPT_ECDSA_PUBLIC_P256_MAGIC, MS_PLATFORM_KEY_STORAGE_PROVIDER, NCRYPT_HANDLE,
    NCRYPT_KEY_HANDLE, NCRYPT_PROV_HANDLE, NCRYPT_SILENT_FLAG, NCryptCreatePersistedKey,
    NCryptDeleteKey, NCryptEnumKeys, NCryptExportKey, NCryptFinalizeKey, NCryptFreeBuffer,
    NCryptFreeObject, NCryptKeyName, NCryptOpenKey, NCryptOpenStorageProvider, NCryptSignHash,
};

const KEY_NAME_PREFIX: &str = "cfms_auth_key_";

struct HandleGuard(NCRYPT_HANDLE);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if self.0 != 0 {
            unsafe {
                let _ = NCryptFreeObject(self.0);
            }
        }
    }
}

struct EnumStateGuard(*mut std::ffi::c_void);

impl Drop for EnumStateGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = NCryptFreeBuffer(self.0);
            }
        }
    }
}

struct KeyNameGuard(*mut NCryptKeyName);

impl Drop for KeyNameGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = NCryptFreeBuffer(self.0.cast());
            }
        }
    }
}

/// Deletes an unconfirmed persisted TPM key on drop unless `commit()` is called.
struct PendingTpmKey(HandleGuard);

impl PendingTpmKey {
    fn handle(&self) -> NCRYPT_KEY_HANDLE {
        self.0.0
    }

    fn commit(mut self) {
        // Release without deleting the persisted key; HandleGuard still frees the handle.
        let handle = self.0.0;
        self.0.0 = 0;
        drop(HandleGuard(handle));
    }
}

impl Drop for PendingTpmKey {
    fn drop(&mut self) {
        if self.0.0 != 0 {
            unsafe {
                // MS_PLATFORM_KEY_STORAGE_PROVIDER rejects NCRYPT_SILENT_FLAG on NCryptDeleteKey (NTE_BAD_FLAGS).
                if NCryptDeleteKey(self.0.0, 0) == 0 {
                    // NCryptDeleteKey frees the key handle upon success.
                    self.0.0 = 0;
                }
            }
        }
    }
}

enum OpenKeyError {
    NotFound,
    Unavailable,
}

impl OpenKeyError {
    fn into_error_code(self) -> String {
        match self {
            Self::NotFound => "publicKey.storageInvalidated".into(),
            Self::Unavailable => crate::secure_store::UNAVAILABLE.into(),
        }
    }
}

fn wide_key_name(key_id: &str) -> Vec<u16> {
    format!("{KEY_NAME_PREFIX}{key_id}\0")
        .encode_utf16()
        .collect()
}

unsafe fn utf16_ptr_to_string(ptr: *const u16) -> String {
    let mut len = 0usize;
    while unsafe { *ptr.add(len) } != 0 {
        len += 1;
    }
    let slice = unsafe { std::slice::from_raw_parts(ptr, len) };
    String::from_utf16_lossy(slice)
}

fn open_tpm_provider() -> Result<HandleGuard, String> {
    let mut provider: NCRYPT_PROV_HANDLE = 0;
    let status =
        unsafe { NCryptOpenStorageProvider(&mut provider, MS_PLATFORM_KEY_STORAGE_PROVIDER, 0) };
    if status != 0 || provider == 0 {
        tracing::warn!(
            "NCryptOpenStorageProvider(Platform KSP) failed with status 0x{:08x}",
            status as u32
        );
        return Err(crate::secure_store::UNAVAILABLE.into());
    }
    Ok(HandleGuard(provider))
}

fn open_persisted_key(
    provider: NCRYPT_PROV_HANDLE,
    key_id: &str,
) -> Result<HandleGuard, OpenKeyError> {
    let name = wide_key_name(key_id);
    let mut key: NCRYPT_KEY_HANDLE = 0;
    let status = unsafe { NCryptOpenKey(provider, &mut key, name.as_ptr(), 0, NCRYPT_SILENT_FLAG) };
    if status == 0 && key != 0 {
        return Ok(HandleGuard(key));
    }
    if status == NTE_BAD_KEYSET || status == NTE_NOT_FOUND {
        Err(OpenKeyError::NotFound)
    } else {
        tracing::warn!(
            "NCryptOpenKey failed for managed key {} with status 0x{:08x}",
            key_id,
            status as u32
        );
        Err(OpenKeyError::Unavailable)
    }
}

pub fn is_available() -> bool {
    open_tpm_provider().is_ok()
}

pub fn verify_exists(key_id: &str) -> Result<(), String> {
    let provider = open_tpm_provider()?;
    let _key = open_persisted_key(provider.0, key_id).map_err(OpenKeyError::into_error_code)?;
    Ok(())
}

pub fn list_persisted_keys() -> Result<Vec<(String, Option<String>)>, String> {
    let provider = open_tpm_provider()?;
    let mut enum_state = EnumStateGuard(std::ptr::null_mut());
    let mut keys = Vec::new();
    loop {
        let mut raw_name: *mut NCryptKeyName = std::ptr::null_mut();
        let status = unsafe {
            NCryptEnumKeys(
                provider.0,
                std::ptr::null(),
                &mut raw_name,
                &mut enum_state.0,
                NCRYPT_SILENT_FLAG,
            )
        };
        if status == NTE_NO_MORE_ITEMS {
            break;
        }
        if status != 0 || raw_name.is_null() {
            return Err(crate::secure_store::UNAVAILABLE.into());
        }
        let key_name = KeyNameGuard(raw_name);
        let psz_name = unsafe { (*key_name.0).pszName };
        if psz_name.is_null() {
            continue;
        }
        let name = unsafe { utf16_ptr_to_string(psz_name) };
        if let Some(key_id) = name.strip_prefix(KEY_NAME_PREFIX)
            && super::types::validate_key_id(key_id).is_ok()
        {
            let fingerprint = open_persisted_key(provider.0, key_id)
                .ok()
                .and_then(|key| export_sec1_public_point(key.0).ok())
                .and_then(|sec1| {
                    cfms_service::public_key_auth::p256_public_key_from_sec1(&sec1).ok()
                })
                .map(|(_, fp)| fp);
            keys.push((key_id.to_string(), fingerprint));
        }
    }
    Ok(keys)
}

pub fn generate_p256(key_id: &str) -> Result<(String, String), String> {
    let provider = open_tpm_provider()?;
    let name = wide_key_name(key_id);
    let mut key: NCRYPT_KEY_HANDLE = 0;
    let status = unsafe {
        NCryptCreatePersistedKey(
            provider.0,
            &mut key,
            BCRYPT_ECDSA_P256_ALGORITHM,
            name.as_ptr(),
            0,
            NCRYPT_SILENT_FLAG,
        )
    };
    if status != 0 || key == 0 {
        return Err(crate::secure_store::UNAVAILABLE.into());
    }
    let pending = PendingTpmKey(HandleGuard(key));
    let finalize_status = unsafe { NCryptFinalizeKey(pending.handle(), NCRYPT_SILENT_FLAG) };
    if finalize_status != 0 {
        return Err(crate::secure_store::UNAVAILABLE.into());
    }

    let sec1 = export_sec1_public_point(pending.handle())?;
    let pair = cfms_service::public_key_auth::p256_public_key_from_sec1(&sec1)?;
    pending.commit();
    Ok(pair)
}

fn export_sec1_public_point(key: NCRYPT_KEY_HANDLE) -> Result<[u8; 65], String> {
    let mut blob_len: u32 = 0;
    let size_status = unsafe {
        NCryptExportKey(
            key,
            0,
            BCRYPT_ECCPUBLIC_BLOB,
            std::ptr::null(),
            std::ptr::null_mut(),
            0,
            &mut blob_len,
            NCRYPT_SILENT_FLAG,
        )
    };
    let header_size = std::mem::size_of::<BCRYPT_ECCKEY_BLOB>();
    if size_status != 0 || (blob_len as usize) < header_size + 64 {
        return Err(crate::secure_store::UNAVAILABLE.into());
    }
    let mut blob = vec![0u8; blob_len as usize];
    let mut exported_len: u32 = 0;
    let export_status = unsafe {
        NCryptExportKey(
            key,
            0,
            BCRYPT_ECCPUBLIC_BLOB,
            std::ptr::null(),
            blob.as_mut_ptr(),
            blob_len,
            &mut exported_len,
            NCRYPT_SILENT_FLAG,
        )
    };
    if export_status != 0
        || (exported_len as usize) < header_size + 64
        || blob.len() < header_size + 64
    {
        return Err(crate::secure_store::UNAVAILABLE.into());
    }
    let header = unsafe { std::ptr::read_unaligned(blob.as_ptr() as *const BCRYPT_ECCKEY_BLOB) };
    if header.dwMagic != BCRYPT_ECDSA_PUBLIC_P256_MAGIC || header.cbKey != 32 {
        return Err(crate::secure_store::UNAVAILABLE.into());
    }
    let mut sec1 = [0u8; 65];
    sec1[0] = 0x04;
    sec1[1..65].copy_from_slice(&blob[header_size..header_size + 64]);
    Ok(sec1)
}

pub fn sign_p256(key_id: &str, challenge: &[u8]) -> Result<String, String> {
    let provider = open_tpm_provider()?;
    let key = open_persisted_key(provider.0, key_id).map_err(OpenKeyError::into_error_code)?;
    let digest = cfms_service::public_key_auth::sha256_digest(challenge);
    let mut sig = [0u8; 64];
    let mut written: u32 = 0;
    let sign_status = unsafe {
        NCryptSignHash(
            key.0,
            std::ptr::null(),
            digest.as_ptr(),
            digest.len() as u32,
            sig.as_mut_ptr(),
            sig.len() as u32,
            &mut written,
            NCRYPT_SILENT_FLAG,
        )
    };
    if sign_status != 0 || written != 64 {
        return Err("publicKey.signingFailed".into());
    }
    cfms_service::public_key_auth::encode_p256_raw_signature(&sig)
}

pub fn delete_key(key_id: &str) -> Result<(), String> {
    let provider = open_tpm_provider()?;
    let mut key = match open_persisted_key(provider.0, key_id) {
        Ok(key) => key,
        Err(OpenKeyError::NotFound) => return Ok(()),
        Err(OpenKeyError::Unavailable) => return Err(crate::secure_store::UNAVAILABLE.into()),
    };
    // MS_PLATFORM_KEY_STORAGE_PROVIDER rejects NCRYPT_SILENT_FLAG on NCryptDeleteKey (NTE_BAD_FLAGS).
    let delete_status = unsafe { NCryptDeleteKey(key.0, 0) };
    if delete_status == 0 {
        // NCryptDeleteKey frees the key handle upon success.
        key.0 = 0;
        Ok(())
    } else {
        tracing::warn!(
            "NCryptDeleteKey failed for managed key {} with status 0x{:08x}",
            key_id,
            delete_status as u32
        );
        Err(crate::secure_store::UNAVAILABLE.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestKeyCleanup(String);

    impl Drop for TestKeyCleanup {
        fn drop(&mut self) {
            let _ = delete_key(&self.0);
        }
    }

    #[test]
    fn tpm_key_roundtrip_generate_enum_and_delete() {
        if !is_available() {
            return;
        }
        let key_id = format!("test_{}", crate::public_key_auth::random_id());
        let _cleanup = TestKeyCleanup(key_id.clone());

        let (_, fingerprint) = match generate_p256(&key_id) {
            Ok(pair) => pair,
            // Skip in environments where the provider opens but TPM key creation is disabled.
            Err(_) => return,
        };

        verify_exists(&key_id).expect("generated TPM key should be verifiable");
        let enumerated = list_persisted_keys().expect("TPM key enumeration should succeed");
        assert!(
            enumerated
                .iter()
                .any(|(id, fp)| id == &key_id && fp.as_deref() == Some(fingerprint.as_str())),
            "generated TPM key should appear in NCryptEnumKeys output with matching fingerprint"
        );

        delete_key(&key_id).expect("TPM key deletion should succeed with dwFlags = 0");
        assert_eq!(
            verify_exists(&key_id).unwrap_err(),
            "publicKey.storageInvalidated"
        );
        // Deleting an already-absent key must succeed idempotently.
        delete_key(&key_id).expect("deleting an absent TPM key should be idempotent");
    }
}
