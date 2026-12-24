//! X.509 peer certificate parsing, PEM encoding, and TLS parameter formatting.

use std::net::{Ipv4Addr, Ipv6Addr};

use base64ct::{Base64, Encoding};
use cfms_core::{
    CertificateRole, DistinguishedNameInfo, ServerCertificateInfo, SubjectAltNameEntry,
};
use rustls::pki_types::CertificateDer;
use sha2::{Digest, Sha256};
use x509_parser::extensions::{DistributionPointName, GeneralName, ParsedExtension};
use x509_parser::prelude::{FromDer, X509Certificate, X509Name, X509Version};
use x509_parser::public_key::PublicKey;
use x509_parser::x509::SubjectPublicKeyInfo;

/// Parse the DER-encoded peer certificate chain received during a TLS handshake.
pub(crate) fn parse_peer_certificates(chain: &[CertificateDer<'_>]) -> Vec<ServerCertificateInfo> {
    let total = chain.len();
    chain
        .iter()
        .enumerate()
        .filter_map(|(index, cert)| parse_single_certificate(cert.as_ref(), index, total))
        .collect()
}

/// Encode raw DER certificate bytes into standard 64-column PEM format.
pub fn encode_certificate_pem(der: &[u8]) -> String {
    let encoded = Base64::encode_string(der);
    let mut pem = String::with_capacity(encoded.len() + encoded.len() / 64 + 64);
    pem.push_str("-----BEGIN CERTIFICATE-----\n");
    for chunk in encoded.as_bytes().chunks(64) {
        if let Ok(line) = std::str::from_utf8(chunk) {
            pem.push_str(line);
            pem.push('\n');
        }
    }
    pem.push_str("-----END CERTIFICATE-----\n");
    pem
}

/// Format a negotiated `rustls::ProtocolVersion` into a concise display label.
pub(crate) fn format_protocol_version(version: Option<rustls::ProtocolVersion>) -> Option<String> {
    version.map(|value| match value {
        rustls::ProtocolVersion::TLSv1_3 => "TLS 1.3".to_string(),
        rustls::ProtocolVersion::TLSv1_2 => "TLS 1.2".to_string(),
        rustls::ProtocolVersion::TLSv1_1 => "TLS 1.1".to_string(),
        rustls::ProtocolVersion::TLSv1_0 => "TLS 1.0".to_string(),
        other => format!("{other:?}"),
    })
}

/// Format a negotiated `rustls::SupportedCipherSuite` into its IANA suite name.
pub(crate) fn format_cipher_suite(suite: Option<rustls::SupportedCipherSuite>) -> Option<String> {
    suite.map(|value| format!("{:?}", value.suite()))
}

fn parse_single_certificate(
    der: &[u8],
    index: usize,
    total: usize,
) -> Option<ServerCertificateInfo> {
    let (_, cert) = X509Certificate::from_der(der).ok()?;
    let is_ca = cert.is_ca();
    let is_self_signed = cert.subject().as_raw() == cert.issuer().as_raw();
    let role = if index == 0 {
        CertificateRole::Leaf
    } else if is_ca && is_self_signed && index + 1 == total {
        CertificateRole::Root
    } else {
        CertificateRole::Intermediate
    };

    let version = match cert.version() {
        X509Version::V1 => 1,
        X509Version::V2 => 2,
        X509Version::V3 => 3,
        other => u8::try_from(other.0.saturating_add(1)).unwrap_or(3),
    };

    let (public_key_algorithm, public_key_bits) = describe_public_key(cert.public_key());

    Some(ServerCertificateInfo {
        index,
        role,
        is_ca,
        is_self_signed,
        version,
        serial_number: format_colon_hex(cert.raw_serial()),
        subject: parse_distinguished_name(cert.subject()),
        issuer: parse_distinguished_name(cert.issuer()),
        not_before: cert.validity().not_before.timestamp(),
        not_after: cert.validity().not_after.timestamp(),
        subject_alt_names: extract_subject_alt_names(&cert),
        signature_algorithm: describe_signature_algorithm(
            &cert.signature_algorithm.algorithm.to_id_string(),
        ),
        public_key_algorithm,
        public_key_bits,
        key_usage: extract_key_usage(&cert),
        extended_key_usage: extract_extended_key_usage(&cert),
        crl_distribution_points: extract_crl_distribution_points(&cert),
        sha256_fingerprint: format_colon_hex(&Sha256::digest(der)),
    })
}

fn parse_distinguished_name(name: &X509Name<'_>) -> DistinguishedNameInfo {
    let first_str =
        |mut iter: Box<dyn Iterator<Item = &x509_parser::x509::AttributeTypeAndValue<'_>> + '_>| {
            iter.find_map(|attr| {
                attr.as_str()
                    .ok()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
            })
        };

    DistinguishedNameInfo {
        common_name: first_str(Box::new(name.iter_common_name())),
        organization: first_str(Box::new(name.iter_organization())),
        organizational_unit: first_str(Box::new(name.iter_organizational_unit())),
        country: first_str(Box::new(name.iter_country())),
        state_or_province: first_str(Box::new(name.iter_state_or_province())),
        locality: first_str(Box::new(name.iter_locality())),
        formatted: name.to_string(),
    }
}

fn extract_subject_alt_names(cert: &X509Certificate<'_>) -> Vec<SubjectAltNameEntry> {
    let Ok(Some(san)) = cert.subject_alternative_name() else {
        return Vec::new();
    };
    san.value
        .general_names
        .iter()
        .filter_map(|entry| match entry {
            GeneralName::DNSName(dns) => Some(SubjectAltNameEntry {
                kind: "dns".to_string(),
                value: (*dns).to_string(),
            }),
            GeneralName::IPAddress(bytes) => {
                format_ip_bytes(bytes).map(|value| SubjectAltNameEntry {
                    kind: "ip".to_string(),
                    value,
                })
            }
            GeneralName::RFC822Name(email) => Some(SubjectAltNameEntry {
                kind: "email".to_string(),
                value: (*email).to_string(),
            }),
            GeneralName::URI(uri) => Some(SubjectAltNameEntry {
                kind: "uri".to_string(),
                value: (*uri).to_string(),
            }),
            GeneralName::DirectoryName(dir) => Some(SubjectAltNameEntry {
                kind: "other".to_string(),
                value: dir.to_string(),
            }),
            GeneralName::RegisteredID(oid) => Some(SubjectAltNameEntry {
                kind: "other".to_string(),
                value: oid.to_id_string(),
            }),
            _ => None,
        })
        .collect()
}

fn format_ip_bytes(bytes: &[u8]) -> Option<String> {
    match bytes.len() {
        4 => {
            let octets: [u8; 4] = bytes.try_into().ok()?;
            Some(Ipv4Addr::from(octets).to_string())
        }
        16 => {
            let octets: [u8; 16] = bytes.try_into().ok()?;
            Some(Ipv6Addr::from(octets).to_string())
        }
        _ => None,
    }
}

fn describe_signature_algorithm(oid: &str) -> String {
    match oid {
        "1.2.840.113549.1.1.5" => "SHA-1 with RSA".to_string(),
        "1.2.840.113549.1.1.10" => "RSASSA-PSS".to_string(),
        "1.2.840.113549.1.1.11" => "SHA-256 with RSA".to_string(),
        "1.2.840.113549.1.1.12" => "SHA-384 with RSA".to_string(),
        "1.2.840.113549.1.1.13" => "SHA-512 with RSA".to_string(),
        "1.2.840.10045.4.1" => "ECDSA with SHA-1".to_string(),
        "1.2.840.10045.4.3.2" => "ECDSA with SHA-256".to_string(),
        "1.2.840.10045.4.3.3" => "ECDSA with SHA-384".to_string(),
        "1.2.840.10045.4.3.4" => "ECDSA with SHA-512".to_string(),
        "1.3.101.112" => "Ed25519".to_string(),
        "1.3.101.113" => "Ed448".to_string(),
        other => other.to_string(),
    }
}

fn describe_public_key(spki: &SubjectPublicKeyInfo<'_>) -> (String, Option<u32>) {
    let oid = spki.algorithm.algorithm.to_id_string();
    match oid.as_str() {
        "1.3.101.112" => return ("Ed25519".to_string(), Some(256)),
        "1.3.101.113" => return ("Ed448".to_string(), Some(456)),
        _ => {}
    }

    match spki.parsed() {
        Ok(PublicKey::RSA(rsa)) => {
            let trimmed = rsa
                .modulus
                .iter()
                .position(|&b| b != 0)
                .map(|start| &rsa.modulus[start..])
                .unwrap_or(&[]);
            let bits = if let Some(&first) = trimmed.first() {
                let leading = first.leading_zeros() as usize;
                u32::try_from(trimmed.len() * 8 - leading).ok()
            } else {
                None
            };
            ("RSA".to_string(), bits)
        }
        Ok(PublicKey::EC(ec)) => {
            let curve_oid = spki
                .algorithm
                .parameters
                .as_ref()
                .and_then(|param| param.as_oid().ok())
                .map(|value| value.to_id_string());
            match curve_oid.as_deref() {
                Some("1.2.840.10045.3.1.7") => ("ECDSA (P-256)".to_string(), Some(256)),
                Some("1.3.132.0.34") => ("ECDSA (P-384)".to_string(), Some(384)),
                Some("1.3.132.0.35") => ("ECDSA (P-521)".to_string(), Some(521)),
                _ => {
                    let bits = u32::try_from(ec.key_size()).ok().filter(|&b| b > 0);
                    ("ECDSA".to_string(), bits)
                }
            }
        }
        Ok(PublicKey::DSA(dsa)) => ("DSA".to_string(), u32::try_from(dsa.len() * 8).ok()),
        _ => (oid, None),
    }
}

fn extract_key_usage(cert: &X509Certificate<'_>) -> Vec<String> {
    let Ok(Some(ku)) = cert.key_usage() else {
        return Vec::new();
    };
    let mut values = Vec::new();
    let v = ku.value;
    if v.digital_signature() {
        values.push("digital_signature".to_string());
    }
    if v.non_repudiation() {
        values.push("content_commitment".to_string());
    }
    if v.key_encipherment() {
        values.push("key_encipherment".to_string());
    }
    if v.data_encipherment() {
        values.push("data_encipherment".to_string());
    }
    if v.key_agreement() {
        values.push("key_agreement".to_string());
    }
    if v.key_cert_sign() {
        values.push("key_cert_sign".to_string());
    }
    if v.crl_sign() {
        values.push("crl_sign".to_string());
    }
    if v.encipher_only() {
        values.push("encipher_only".to_string());
    }
    if v.decipher_only() {
        values.push("decipher_only".to_string());
    }
    values
}

fn extract_extended_key_usage(cert: &X509Certificate<'_>) -> Vec<String> {
    let Ok(Some(eku)) = cert.extended_key_usage() else {
        return Vec::new();
    };
    let mut values = Vec::new();
    let v = eku.value;
    if v.server_auth {
        values.push("server_auth".to_string());
    }
    if v.client_auth {
        values.push("client_auth".to_string());
    }
    if v.code_signing {
        values.push("code_signing".to_string());
    }
    if v.email_protection {
        values.push("email_protection".to_string());
    }
    if v.time_stamping {
        values.push("time_stamping".to_string());
    }
    if v.ocsp_signing {
        values.push("ocsp_signing".to_string());
    }
    if v.any {
        values.push("any".to_string());
    }
    for oid in &v.other {
        values.push(oid.to_id_string());
    }
    values
}

pub(crate) fn extract_crl_distribution_points(cert: &X509Certificate<'_>) -> Vec<String> {
    let mut urls = Vec::new();
    for ext in cert.extensions() {
        if let ParsedExtension::CRLDistributionPoints(points) = ext.parsed_extension() {
            for point in &points.points {
                if let Some(DistributionPointName::FullName(names)) = &point.distribution_point {
                    for name in names {
                        if let GeneralName::URI(uri) = name {
                            let trimmed = uri.trim();
                            if !trimmed.is_empty()
                                && !urls.iter().any(|existing| existing == trimmed)
                            {
                                urls.push(trimmed.to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    urls
}

fn format_colon_hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

#[cfg(test)]
mod tests {
    use super::*;
    use rcgen::{
        BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose,
        IsCa, Issuer, KeyPair, KeyUsagePurpose, PKCS_ECDSA_P256_SHA256, SanType,
    };

    #[test]
    fn parses_leaf_and_ca_chain_with_sans_usages_fingerprint_and_pem() {
        let mut root_params = CertificateParams::default();
        let mut root_dn = DistinguishedName::new();
        root_dn.push(DnType::CommonName, "CFMS Test Root CA");
        root_dn.push(DnType::OrganizationName, "CFMS Security");
        root_params.distinguished_name = root_dn;
        root_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        root_params.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
        let root_key = KeyPair::generate().unwrap();
        let root_cert = root_params.self_signed(&root_key).unwrap();
        let root_issuer = Issuer::from_params(&root_params, &root_key);

        let mut leaf_params = CertificateParams::default();
        let mut leaf_dn = DistinguishedName::new();
        leaf_dn.push(DnType::CommonName, "cfms.example.com");
        leaf_dn.push(DnType::OrganizationName, "CFMS Ops");
        leaf_params.distinguished_name = leaf_dn;
        leaf_params.is_ca = IsCa::NoCa;
        leaf_params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
        leaf_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        leaf_params.subject_alt_names = vec![
            SanType::DnsName("cfms.example.com".try_into().unwrap()),
            SanType::IpAddress(std::net::IpAddr::V4(Ipv4Addr::new(10, 0, 0, 5))),
        ];
        let leaf_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256).unwrap();
        let leaf_cert = leaf_params.signed_by(&leaf_key, &root_issuer).unwrap();

        let chain = vec![leaf_cert.der().clone(), root_cert.der().clone()];
        let parsed = parse_peer_certificates(&chain);
        assert_eq!(parsed.len(), 2);

        let leaf = &parsed[0];
        assert_eq!(leaf.role, CertificateRole::Leaf);
        assert!(!leaf.is_ca);
        assert!(!leaf.is_self_signed);
        assert_eq!(leaf.version, 3);
        assert_eq!(
            leaf.subject.common_name.as_deref(),
            Some("cfms.example.com")
        );
        assert_eq!(leaf.subject.organization.as_deref(), Some("CFMS Ops"));
        assert_eq!(
            leaf.issuer.common_name.as_deref(),
            Some("CFMS Test Root CA")
        );
        assert!(leaf.not_after > leaf.not_before);
        assert_eq!(leaf.subject_alt_names.len(), 2);
        assert_eq!(leaf.subject_alt_names[0].kind, "dns");
        assert_eq!(leaf.subject_alt_names[0].value, "cfms.example.com");
        assert_eq!(leaf.subject_alt_names[1].kind, "ip");
        assert_eq!(leaf.subject_alt_names[1].value, "10.0.0.5");
        assert!(leaf.key_usage.contains(&"digital_signature".to_string()));
        assert!(leaf.extended_key_usage.contains(&"server_auth".to_string()));
        assert_eq!(leaf.sha256_fingerprint.split(':').count(), 32);
        assert_eq!(leaf.public_key_algorithm, "ECDSA (P-256)");
        assert_eq!(leaf.public_key_bits, Some(256));

        let root = &parsed[1];
        assert_eq!(root.role, CertificateRole::Root);
        assert!(root.is_ca);
        assert!(root.is_self_signed);
        assert_eq!(
            root.subject.common_name.as_deref(),
            Some("CFMS Test Root CA")
        );

        let pem = encode_certificate_pem(leaf_cert.der().as_ref());
        assert!(pem.starts_with("-----BEGIN CERTIFICATE-----\n"));
        assert!(pem.ends_with("-----END CERTIFICATE-----\n"));
        let decoded = rustls::pki_types::pem::PemObject::from_pem_slice(pem.as_bytes())
            .map(|der: CertificateDer<'static>| der)
            .unwrap();
        assert_eq!(decoded.as_ref(), leaf_cert.der().as_ref());
    }

    #[test]
    fn skips_malformed_der_without_panicking() {
        let chain = vec![CertificateDer::from(vec![0x01, 0x02, 0x03])];
        assert!(parse_peer_certificates(&chain).is_empty());
    }
}
