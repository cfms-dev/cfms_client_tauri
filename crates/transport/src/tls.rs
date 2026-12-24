//! TLS configuration for WSS connections.
//!
//! Builds a [`rustls::ClientConfig`] from PEM-encoded CA certificates found
//! in a local directory.  Supports:
//!
//! - **Certificate pinning**: trust only the CAs in the given directory.
//! - **Enforcement disable**: optional flag to skip verification (dev only).
//! - **mTLS**: optional client certificate + private key.

use cfms_core::{Result, TlsTrustStore};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{
    CertificateDer, PrivateKeyDer, PrivatePkcs1KeyDer, PrivatePkcs8KeyDer, PrivateSec1KeyDer,
    ServerName, UnixTime,
};
use rustls::{ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme};
use std::path::Path;
use std::sync::{Arc, OnceLock};
use std::{fs, io};

/// Return the process-default rustls [`CryptoProvider`], or a shared `aws-lc-rs`
/// provider when no process default has been installed.
pub fn crypto_provider() -> Arc<CryptoProvider> {
    if let Some(provider) = CryptoProvider::get_default() {
        return Arc::clone(provider);
    }
    static FALLBACK_PROVIDER: OnceLock<Arc<CryptoProvider>> = OnceLock::new();
    Arc::clone(
        FALLBACK_PROVIDER.get_or_init(|| Arc::new(rustls::crypto::aws_lc_rs::default_provider())),
    )
}

/// Create a [`rustls::ClientConfig`] builder with [`crypto_provider`] and safe
/// default TLS protocol versions.
pub fn client_config_builder() -> rustls::ConfigBuilder<ClientConfig, rustls::WantsVerifier> {
    ClientConfig::builder_with_provider(crypto_provider())
        .with_safe_default_protocol_versions()
        .expect("default crypto provider supports safe default TLS protocol versions")
}

#[derive(Debug)]
struct NoOpVerifier {
    provider: Arc<CryptoProvider>,
}

impl ServerCertVerifier for NoOpVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> std::result::Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
            .to_vec()
    }
}

/// TLS and revocation must travel together: production callers cannot accidentally
/// pass a rustls configuration that omits the CRL gate.
#[derive(Debug, Clone)]
pub struct TlsConfig {
    pub(crate) client: Arc<ClientConfig>,
    pub(crate) roots: Arc<RootCertStore>,
    pub(crate) crl: Arc<crate::crl::CrlService>,
    pub(crate) trust_store: TlsTrustStore,
    pub(crate) disabled: bool,
}

impl TlsConfig {
    /// A plaintext test transport. It is rejected for wss:// connections.
    pub fn plaintext() -> Self {
        Self {
            client: Arc::new(
                client_config_builder()
                    .with_root_certificates(RootCertStore::empty())
                    .with_no_client_auth(),
            ),
            roots: Arc::new(RootCertStore::empty()),
            crl: Arc::new(crate::crl::CrlService::new()),
            trust_store: TlsTrustStore::Disabled,
            disabled: false,
        }
    }
}

pub fn build_config_with_identity(
    ca_dir: &Path,
    disable_enforcement: bool,
    client_cert_path: Option<&Path>,
    client_key_path: Option<&Path>,
    crl: Arc<crate::crl::CrlService>,
) -> Result<TlsConfig> {
    let identity = match (client_cert_path, client_key_path) {
        (Some(cert), Some(key)) if !cert.as_os_str().is_empty() && !key.as_os_str().is_empty() => {
            Some(load_client_identity_pair(cert, key)?)
        }
        _ => None,
    };

    if disable_enforcement {
        let builder = client_config_builder();
        let provider = Arc::clone(builder.crypto_provider());
        let builder = builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(NoOpVerifier { provider }));
        let config = match identity {
            Some((certs, key)) => builder
                .with_client_auth_cert(certs, key)
                .map_err(|e| cfms_core::Error::Connection(format!("client identity error: {e}"))),
            None => Ok(builder.with_no_client_auth()),
        }?;
        return Ok(TlsConfig {
            client: Arc::new(config),
            roots: Arc::new(RootCertStore::empty()),
            crl,
            trust_store: TlsTrustStore::Disabled,
            disabled: true,
        });
    }

    let mut root_store = load_trust_store(ca_dir)?;

    let trust_store = if root_store.is_empty() {
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        TlsTrustStore::WebPkiRoots
    } else {
        TlsTrustStore::CustomCa
    };

    let roots = Arc::new(root_store);
    let builder = client_config_builder().with_root_certificates(Arc::clone(&roots));

    let config = match identity {
        Some((certs, key)) => builder
            .with_client_auth_cert(certs, key)
            .map_err(|e| cfms_core::Error::Connection(format!("client identity error: {e}"))),
        None => Ok(builder.with_no_client_auth()),
    }?;
    Ok(TlsConfig {
        client: Arc::new(config),
        roots,
        crl,
        trust_store,
        disabled: false,
    })
}

/// Check whether a filename matches the OpenSSL `c_rehash` convention:
/// 8 lowercase hex digits, a dot, and a single digit (e.g. "8a5a09f0.0").
///
/// This is used to distinguish actual CA certificate files from other
/// extensionless files (dotfiles, README, etc.) in the CA directory.
pub fn is_openssl_hash_filename(path: &Path) -> bool {
    let name = match path.file_name().and_then(|n| n.to_str()) {
        Some(n) => n,
        None => return false,
    };

    if name.len() < 10 {
        return false;
    }

    let bytes = name.as_bytes();

    let is_hex = bytes[..8]
        .iter()
        .all(|&b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));

    let has_dot = bytes[8] == b'.';

    let is_suffix_numeric = bytes[9..].iter().all(|b| b.is_ascii_digit());

    is_hex && has_dot && is_suffix_numeric
}

/// Load all PEM certificates from `ca_dir` into a [`RootCertStore`].
///
/// Accepts files with `.pem`, `.crt`, and `.cer` extensions.  Also
/// accepts extensionless files (like the reference CA store which uses
/// bare hash filenames).
fn load_trust_store(ca_dir: &Path) -> Result<RootCertStore> {
    let mut store = RootCertStore::empty();

    let entries = match fs::read_dir(ca_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            // Directory doesn't exist — return an empty store; the caller
            // may fall back to webpki-roots.
            return Ok(store);
        }
        Err(e) => return Err(cfms_core::Error::Io(e)),
    };

    for entry in entries {
        let entry = entry?;
        let path = entry.path();

        // Skip directories and dotfiles (e.g. .git, .gitignore).
        if path.is_dir() {
            continue;
        }

        // Only process files that look like certificates.
        let is_cert = match path.extension().and_then(|e| e.to_str()) {
            Some("pem") | Some("crt") | Some("cer") => true,
            // For files without a recognised extension (including files
            // like "8a5a09f0.0" whose final component after the last '.'
            // is a digit, not a textual extension), fall back to the
            // OpenSSL c_rehash naming convention:
            // 8 lowercase hex digits + "." + digit(s).
            // This also naturally skips dotfiles like .git and .gitignore.
            _ => is_openssl_hash_filename(&path),
        };

        if !is_cert {
            continue;
        }

        let pem_bytes = fs::read(&path)?;

        // Try loading as PEM first.
        let certs: Vec<CertificateDer> = CertificateDer::pem_slice_iter(&pem_bytes)
            .filter_map(|r| r.ok())
            .collect();

        if !certs.is_empty() {
            for cert in certs {
                store.add(cert).map_err(|e| {
                    cfms_core::Error::Connection(format!(
                        "failed to add certificate from {}: {e}",
                        path.display()
                    ))
                })?;
            }
        } else {
            // Not valid PEM — try raw DER.
            let cert = CertificateDer::from(pem_bytes);
            store.add(cert).map_err(|e| {
                cfms_core::Error::Connection(format!(
                    "failed to add DER certificate from {}: {e}",
                    path.display()
                ))
            })?;
        }
    }

    Ok(store)
}

fn load_client_identity_pair(
    cert_path: &Path,
    key_path: &Path,
) -> Result<(Vec<CertificateDer<'static>>, PrivateKeyDer<'static>)> {
    let cert_pem = fs::read(cert_path)?;
    let certs: Vec<CertificateDer> = CertificateDer::pem_slice_iter(&cert_pem)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;

    if certs.is_empty() {
        return Err(cfms_core::Error::Connection(format!(
            "no certificates found in {}",
            cert_path.display()
        )));
    }

    let key_pem = fs::read(key_path)?;

    // Try PKCS#8 first, then RSA (PKCS#1), then SEC1 (EC).
    let private_key: PrivateKeyDer = 'key: {
        // PKCS#8
        if let Some(key) = PrivatePkcs8KeyDer::pem_slice_iter(&key_pem).next() {
            break 'key PrivateKeyDer::Pkcs8(
                key.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?,
            );
        }

        // RSA (PKCS#1)
        if let Some(key) = PrivatePkcs1KeyDer::pem_slice_iter(&key_pem).next() {
            break 'key PrivateKeyDer::Pkcs1(
                key.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?,
            );
        }

        // SEC1 (EC)
        if let Some(key) = PrivateSec1KeyDer::pem_slice_iter(&key_pem).next() {
            break 'key PrivateKeyDer::Sec1(
                key.map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?,
            );
        }

        return Err(cfms_core::Error::Connection(format!(
            "no valid private key found in {}",
            key_path.display()
        )));
    };

    Ok((certs, private_key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_config_no_directory() {
        // Non-existent directory should return an empty store, not an error.
        let store = load_trust_store(Path::new("/tmp/nonexistent_ca_dir_12345"));
        assert!(store.is_ok());
        assert_eq!(store.unwrap().len(), 0);
    }

    #[test]
    fn client_identity_loads_certificate_chains_and_all_private_key_formats() {
        let dir = tempfile::tempdir().unwrap();
        let cert_path = dir.path().join("client.pem");
        let key_path = dir.path().join("client.key");
        // Synthetic DER bytes exercise PEM decoding without requiring valid signing keys.
        fs::write(
            &cert_path,
            "-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n\
             -----BEGIN CERTIFICATE-----\nBAUG\n-----END CERTIFICATE-----\n",
        )
        .unwrap();

        for label in ["PRIVATE KEY", "RSA PRIVATE KEY", "EC PRIVATE KEY"] {
            fs::write(
                &key_path,
                format!("-----BEGIN {label}-----\nBwgJ\n-----END {label}-----\n"),
            )
            .unwrap();
            let (certs, key) = load_client_identity_pair(&cert_path, &key_path).unwrap();
            assert_eq!(certs.len(), 2);
            assert_eq!(certs[0].as_ref(), &[1, 2, 3]);
            assert_eq!(certs[1].as_ref(), &[4, 5, 6]);
            assert_eq!(key.secret_der(), &[7, 8, 9]);
            assert!(match label {
                "PRIVATE KEY" => matches!(key, PrivateKeyDer::Pkcs8(_)),
                "RSA PRIVATE KEY" => matches!(key, PrivateKeyDer::Pkcs1(_)),
                "EC PRIVATE KEY" => matches!(key, PrivateKeyDer::Sec1(_)),
                _ => unreachable!(),
            });
        }
    }

    #[test]
    fn client_identity_preserves_key_precedence_and_rejects_malformed_pem() {
        let dir = tempfile::tempdir().unwrap();
        let cert_path = dir.path().join("client.pem");
        let key_path = dir.path().join("client.key");
        fs::write(
            &cert_path,
            "-----BEGIN CERTIFICATE-----\nAQID\n-----END CERTIFICATE-----\n",
        )
        .unwrap();
        fs::write(
            &key_path,
            "-----BEGIN EC PRIVATE KEY-----\nBAUG\n-----END EC PRIVATE KEY-----\n\
             -----BEGIN RSA PRIVATE KEY-----\nBwgJ\n-----END RSA PRIVATE KEY-----\n\
             -----BEGIN PRIVATE KEY-----\nCgsM\n-----END PRIVATE KEY-----\n",
        )
        .unwrap();
        let (_, key) = load_client_identity_pair(&cert_path, &key_path).unwrap();
        assert!(matches!(key, PrivateKeyDer::Pkcs8(_)));
        assert_eq!(key.secret_der(), &[10, 11, 12]);

        fs::write(&key_path, "no private key").unwrap();
        assert!(load_client_identity_pair(&cert_path, &key_path).is_err());
        fs::write(
            &key_path,
            "-----BEGIN PRIVATE KEY-----\n!!!!\n-----END PRIVATE KEY-----\n",
        )
        .unwrap();
        assert!(matches!(
            load_client_identity_pair(&cert_path, &key_path),
            Err(cfms_core::Error::Io(error)) if error.kind() == io::ErrorKind::InvalidData
        ));

        fs::write(
            &cert_path,
            "-----BEGIN CERTIFICATE-----\n!!!!\n-----END CERTIFICATE-----\n",
        )
        .unwrap();
        assert!(matches!(
            load_client_identity_pair(&cert_path, &key_path),
            Err(cfms_core::Error::Io(error)) if error.kind() == io::ErrorKind::InvalidData
        ));
    }
}
