//! Device-local GitHub API credential storage.
//!
//! The webview only sees a status value. The token stays in the native process
//! and is read from the operating system's credential store for each request.

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use zeroize::Zeroizing;

const SERVICE: &str = "org.crpteam.cfms_client_tauri.github-api";
const ACCOUNT: &str = "personal-access-token";
const MAX_TOKEN_LEN: usize = 4096;
const STORAGE_UNAVAILABLE: &str = "GitHub credential storage is unavailable on this device.";

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GithubAuthMode {
    None,
    Configured,
    NeedsAttention,
    Unavailable,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub struct GithubAuthStatus {
    pub mode: GithubAuthMode,
}

enum StoredCredential {
    Missing,
    Present(Zeroizing<String>),
    #[cfg(target_os = "android")]
    NeedsAttention,
}

trait CredentialBackend: Send + Sync {
    fn read(&self) -> Result<StoredCredential, ()>;
    fn save(&self, token: &str) -> Result<(), ()>;
    fn delete(&self) -> Result<(), ()>;
}

pub struct GithubCredentialState {
    backend: Arc<dyn CredentialBackend>,
    operation_lock: Arc<Mutex<()>>,
    control: Arc<Mutex<CredentialControl>>,
    resetting: Arc<AtomicBool>,
}

#[derive(Default)]
struct CredentialControl {
    generation: u64,
    needs_attention: bool,
}

impl GithubCredentialState {
    pub fn new<R: Runtime>(app: &AppHandle<R>) -> Self {
        Self {
            backend: backend_for_app(app),
            operation_lock: Arc::new(Mutex::new(())),
            control: Arc::new(Mutex::new(CredentialControl::default())),
            resetting: Arc::new(AtomicBool::new(false)),
        }
    }

    pub async fn status(&self) -> GithubAuthStatus {
        let mode = match self.read().await {
            Ok(StoredCredential::Missing) => GithubAuthMode::None,
            Ok(StoredCredential::Present(_)) if self.control.lock().unwrap().needs_attention => {
                GithubAuthMode::NeedsAttention
            }
            Ok(StoredCredential::Present(_)) => GithubAuthMode::Configured,
            #[cfg(target_os = "android")]
            Ok(StoredCredential::NeedsAttention) => GithubAuthMode::NeedsAttention,
            Err(()) => GithubAuthMode::Unavailable,
        };
        GithubAuthStatus { mode }
    }

    /// Only native GitHub API callers may receive the token. A failed
    /// authentication attempt disables it until the user replaces or removes it.
    pub async fn token_for_request(&self) -> Option<(Zeroizing<String>, u64)> {
        if self.resetting.load(Ordering::SeqCst) {
            return None;
        }
        let generation = {
            let control = self.control.lock().unwrap();
            if control.needs_attention {
                return None;
            }
            control.generation
        };
        let read = self.read().await;
        let control = self.control.lock().unwrap();
        if control.generation != generation
            || control.needs_attention
            || self.resetting.load(Ordering::SeqCst)
        {
            return None;
        }
        match read {
            Ok(StoredCredential::Present(token)) => Some((token, generation)),
            _ => None,
        }
    }

    pub fn mark_needs_attention_if_generation(&self, generation: u64) {
        let mut control = self.control.lock().unwrap();
        if control.generation == generation {
            control.needs_attention = true;
        }
    }

    pub fn generation(&self) -> u64 {
        self.control.lock().unwrap().generation
    }

    async fn run_mutation(
        &self,
        check_reset: bool,
        mutate: impl FnOnce(&dyn CredentialBackend) -> Result<(), String> + Send + 'static,
    ) -> Result<(), String> {
        let backend = Arc::clone(&self.backend);
        let operation_lock = Arc::clone(&self.operation_lock);
        let control = Arc::clone(&self.control);
        let resetting = Arc::clone(&self.resetting);
        tokio::task::spawn_blocking(move || {
            let _operation = operation_lock.lock().unwrap();
            if check_reset && resetting.load(Ordering::SeqCst) {
                return Err("A local data reset is in progress.".to_owned());
            }
            mutate(backend.as_ref())?;
            let mut control = control.lock().unwrap();
            control.generation = control.generation.wrapping_add(1);
            control.needs_attention = false;
            Ok(())
        })
        .await
        .map_err(|_| STORAGE_UNAVAILABLE.to_string())?
    }

    pub async fn save(&self, token: String) -> Result<(), String> {
        let token = Zeroizing::new(token);
        let token = Zeroizing::new(token.trim().to_owned());
        if token.is_empty() || token.len() > MAX_TOKEN_LEN || token.chars().any(char::is_control) {
            return Err("Enter a valid GitHub personal access token.".into());
        }
        self.run_mutation(true, move |backend| {
            backend
                .save(&token)
                .map_err(|()| STORAGE_UNAVAILABLE.to_string())
        })
        .await
    }

    pub async fn delete(&self) -> Result<(), String> {
        self.run_mutation(true, |backend| {
            backend
                .delete()
                .map_err(|()| STORAGE_UNAVAILABLE.to_string())
        })
        .await
    }

    async fn read(&self) -> Result<StoredCredential, ()> {
        let backend = Arc::clone(&self.backend);
        let operation_lock = Arc::clone(&self.operation_lock);
        tokio::task::spawn_blocking(move || {
            let _operation = operation_lock.lock().unwrap();
            backend.read()
        })
        .await
        .map_err(|_| ())?
    }

    pub fn begin_reset(&self) {
        self.resetting.store(true, Ordering::SeqCst);
    }

    pub fn cancel_reset(&self) {
        self.resetting.store(false, Ordering::SeqCst);
    }

    pub async fn delete_for_reset(&self) -> Result<(), String> {
        self.run_mutation(false, clear_backend_for_reset).await
    }
}

fn clear_backend_for_reset(backend: &dyn CredentialBackend) -> Result<(), String> {
    backend
        .delete()
        .map_err(|()| STORAGE_UNAVAILABLE.to_string())
}

fn backend_for_app<R: Runtime>(app: &AppHandle<R>) -> Arc<dyn CredentialBackend> {
    Arc::new(SystemBackend(crate::secure_store::SecretStore::new(
        app, SERVICE, ACCOUNT,
    )))
}

struct SystemBackend<R: Runtime>(crate::secure_store::SecretStore<R>);
impl<R: Runtime> CredentialBackend for SystemBackend<R> {
    fn read(&self) -> Result<StoredCredential, ()> {
        match self.0.read() {
            Ok(value) => Ok(value.map_or(StoredCredential::Missing, StoredCredential::Present)),
            #[cfg(target_os = "android")]
            Err(error) if error == "publicKey.storageInvalidated" => {
                Ok(StoredCredential::NeedsAttention)
            }
            Err(_) => Err(()),
        }
    }
    fn save(&self, value: &str) -> Result<(), ()> {
        self.0.save(value).map_err(|_| ())
    }
    fn delete(&self) -> Result<(), ()> {
        self.0.delete().map_err(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{Receiver, Sender};

    #[derive(Default)]
    struct FakeStore {
        token: Mutex<Option<String>>,
        unavailable: AtomicBool,
        save_gate: Mutex<Option<(Sender<()>, Receiver<()>)>>,
    }

    impl CredentialBackend for FakeStore {
        fn read(&self) -> Result<StoredCredential, ()> {
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(());
            }
            Ok(match self.token.lock().unwrap().clone() {
                Some(token) => StoredCredential::Present(Zeroizing::new(token)),
                None => StoredCredential::Missing,
            })
        }

        fn save(&self, token: &str) -> Result<(), ()> {
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(());
            }
            if let Some((started, release)) = self.save_gate.lock().unwrap().take() {
                let _ = started.send(());
                let _ = release.recv();
            }
            *self.token.lock().unwrap() = Some(token.to_owned());
            Ok(())
        }

        fn delete(&self) -> Result<(), ()> {
            if self.unavailable.load(Ordering::SeqCst) {
                return Err(());
            }
            *self.token.lock().unwrap() = None;
            Ok(())
        }
    }

    fn state(backend: Arc<FakeStore>) -> GithubCredentialState {
        GithubCredentialState {
            backend,
            operation_lock: Arc::new(Mutex::new(())),
            control: Arc::new(Mutex::new(CredentialControl::default())),
            resetting: Arc::new(AtomicBool::new(false)),
        }
    }

    #[tokio::test]
    async fn save_replace_delete_and_fresh_state_read() {
        let store = Arc::new(FakeStore::default());
        let credentials = state(Arc::clone(&store));
        assert_eq!(credentials.status().await.mode, GithubAuthMode::None);

        credentials.save("  first  ".into()).await.unwrap();
        assert_eq!(store.token.lock().unwrap().as_deref(), Some("first"));

        let restarted = state(Arc::clone(&store));
        assert_eq!(restarted.status().await.mode, GithubAuthMode::Configured);
        assert_eq!(
            restarted.token_for_request().await.unwrap().0.as_str(),
            "first"
        );

        restarted.save("second".into()).await.unwrap();
        assert_eq!(
            credentials.token_for_request().await.unwrap().0.as_str(),
            "second"
        );
        restarted.delete().await.unwrap();
        assert_eq!(credentials.status().await.mode, GithubAuthMode::None);
        assert!(credentials.token_for_request().await.is_none());
    }

    #[tokio::test]
    async fn auth_failure_disables_token_until_replaced() {
        let store = Arc::new(FakeStore::default());
        let credentials = state(store);
        credentials.save("first".into()).await.unwrap();
        let (_, generation) = credentials.token_for_request().await.unwrap();
        credentials.mark_needs_attention_if_generation(generation);

        assert_eq!(
            credentials.status().await.mode,
            GithubAuthMode::NeedsAttention
        );
        assert!(credentials.token_for_request().await.is_none());

        credentials.save("replacement".into()).await.unwrap();
        assert_eq!(credentials.status().await.mode, GithubAuthMode::Configured);
        assert_eq!(
            credentials.token_for_request().await.unwrap().0.as_str(),
            "replacement"
        );
    }

    #[tokio::test]
    async fn old_request_cannot_invalidate_replacement() {
        let store = Arc::new(FakeStore::default());
        let credentials = state(store);
        credentials.save("first".into()).await.unwrap();
        let (_, old_generation) = credentials.token_for_request().await.unwrap();

        credentials.save("replacement".into()).await.unwrap();
        credentials.mark_needs_attention_if_generation(old_generation);
        assert_eq!(credentials.status().await.mode, GithubAuthMode::Configured);
        assert_eq!(
            credentials.token_for_request().await.unwrap().0.as_str(),
            "replacement"
        );
    }

    #[tokio::test]
    async fn aborted_in_flight_save_cannot_restore_token_after_reset() {
        let store = Arc::new(FakeStore::default());
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        *store.save_gate.lock().unwrap() = Some((started_tx, release_rx));
        let credentials = Arc::new(state(Arc::clone(&store)));

        let save = tokio::spawn({
            let credentials = Arc::clone(&credentials);
            async move { credentials.save("in-flight".into()).await }
        });
        tokio::task::spawn_blocking(move || {
            started_rx
                .recv_timeout(std::time::Duration::from_secs(2))
                .unwrap()
        })
        .await
        .unwrap();

        save.abort();
        credentials.begin_reset();
        let reset = tokio::spawn({
            let credentials = Arc::clone(&credentials);
            async move { credentials.delete_for_reset().await }
        });
        let late_save = tokio::spawn({
            let credentials = Arc::clone(&credentials);
            async move { credentials.save("too-late".into()).await }
        });

        release_tx.send(()).unwrap();
        assert!(save.await.unwrap_err().is_cancelled());
        reset.await.unwrap().unwrap();
        assert!(late_save.await.unwrap().is_err());
        assert!(store.token.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn unavailable_store_never_falls_back_to_plaintext() {
        let store = Arc::new(FakeStore::default());
        store.unavailable.store(true, Ordering::SeqCst);
        let credentials = state(Arc::clone(&store));
        assert_eq!(credentials.status().await.mode, GithubAuthMode::Unavailable);
        assert!(credentials.token_for_request().await.is_none());
        assert!(credentials.save("abc".into()).await.is_err());
        assert!(credentials.delete().await.is_err());
        assert!(store.token.lock().unwrap().is_none());
    }

    #[test]
    fn reset_requires_credential_deletion_before_restart() {
        let store = FakeStore::default();
        store.save("secret").unwrap();
        clear_backend_for_reset(&store).unwrap();
        assert!(store.token.lock().unwrap().is_none());

        store.unavailable.store(true, Ordering::SeqCst);
        assert!(clear_backend_for_reset(&store).is_err());
    }
}
