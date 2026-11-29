//! Serializable TLS connection and X.509 server certificate metadata.
//!
//! These types cross the transport → service → IPC boundary so the UI can
//! inspect the active server's peer certificate chain without depending on
//! TLS or ASN.1 crates.

use serde::{Deserialize, Serialize};

use crate::RevocationStatus;

/// Which trust store validated the TLS server certificate chain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TlsTrustStore {
    CustomCa,
    WebPkiRoots,
    Disabled,
}

/// Position of a certificate within the peer's presented chain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CertificateRole {
    Leaf,
    Intermediate,
    Root,
}

/// Structured X.509 Distinguished Name fields with a formatted fallback.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DistinguishedNameInfo {
    pub common_name: Option<String>,
    pub organization: Option<String>,
    pub organizational_unit: Option<String>,
    pub country: Option<String>,
    pub state_or_province: Option<String>,
    pub locality: Option<String>,
    pub formatted: String,
}

/// Single Subject Alternative Name (SAN) entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubjectAltNameEntry {
    pub kind: String,
    pub value: String,
}

/// Parsed fields for a single certificate in the server's presented chain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerCertificateInfo {
    pub index: usize,
    pub role: CertificateRole,
    pub is_ca: bool,
    pub is_self_signed: bool,
    pub version: u8,
    pub serial_number: String,
    pub subject: DistinguishedNameInfo,
    pub issuer: DistinguishedNameInfo,
    pub not_before: i64,
    pub not_after: i64,
    pub subject_alt_names: Vec<SubjectAltNameEntry>,
    pub signature_algorithm: String,
    pub public_key_algorithm: String,
    pub public_key_bits: Option<u32>,
    pub key_usage: Vec<String>,
    pub extended_key_usage: Vec<String>,
    pub crl_distribution_points: Vec<String>,
    pub sha256_fingerprint: String,
}

/// TLS handshake metadata captured directly on a live transport connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectionTlsDetails {
    pub verification_disabled: bool,
    pub trust_store: TlsTrustStore,
    pub protocol_version: Option<String>,
    pub cipher_suite: Option<String>,
    pub certificates: Vec<ServerCertificateInfo>,
}

/// Complete server certificate inspection snapshot returned over IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerCertificateSnapshot {
    pub connection_id: u64,
    pub server_address: String,
    pub server_name: Option<String>,
    pub verification_disabled: bool,
    pub trust_store: TlsTrustStore,
    pub protocol_version: Option<String>,
    pub cipher_suite: Option<String>,
    pub revocation: RevocationStatus,
    pub certificates: Vec<ServerCertificateInfo>,
}
