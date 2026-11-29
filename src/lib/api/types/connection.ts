

export interface RevocationStatus {
  state: 'checking' | 'checked' | 'unknown' | 'revoked' | 'skipped';
  reasons: string[];
  checked_at: number | null;
  valid_until: number | null;
}

export interface ServerState {
  connection_id?: number | null;
  revocation?: RevocationStatus | null;
  connected: boolean;
  server_address: string | null;
  /** Human-readable display name reported by the server via server_info. */
  server_name: string | null;
  /** Wire-protocol version the connected server speaks. */
  protocol_version: number | null;
  lockdown: boolean;
  lockdown_reason: string | null;
  extension_flags: string[];
}

/** Metadata returned by the connect command after a successful server_info
 *  handshake.  Mirrors cfms_core::ServerInfo on the Rust side. */
export interface ServerInfo {
  server_name: string;
  protocol_version: number;
  lockdown: boolean;
  lockdown_reason: string | null;
  extension_flags: string[];
}

export interface ConnectionSettings {
  crl_allowed_hosts: string[];
  enable_proxy: boolean;
  follow_system_proxy: boolean;
  custom_proxy: string;
  force_ipv4: boolean;
  client_cert_path: string;
  client_key_path: string;
  remember_connection_addresses: boolean;
  recent_connection_addresses: string[];
}

export interface CaCertificateStatus {
  caDir: string;
  certificateCount: number;
  lastChecked: number | null;
}

export interface CaCertificateUpdateResult {
  added: string[];
  updated: string[];
  removed: string[];
  unchanged: string[];
  errors: string[];
  lastChecked: number | null;
}

export type TlsTrustStore = 'custom_ca' | 'web_pki_roots' | 'disabled';

export type CertificateRole = 'leaf' | 'intermediate' | 'root';

export interface DistinguishedNameInfo {
  common_name: string | null;
  organization: string | null;
  organizational_unit: string | null;
  country: string | null;
  state_or_province: string | null;
  locality: string | null;
  formatted: string;
}

export interface SubjectAltNameEntry {
  kind: string;
  value: string;
}

export interface ServerCertificateInfo {
  index: number;
  role: CertificateRole;
  is_ca: boolean;
  is_self_signed: boolean;
  version: number;
  serial_number: string;
  subject: DistinguishedNameInfo;
  issuer: DistinguishedNameInfo;
  not_before: number;
  not_after: number;
  subject_alt_names: SubjectAltNameEntry[];
  signature_algorithm: string;
  public_key_algorithm: string;
  public_key_bits: number | null;
  key_usage: string[];
  extended_key_usage: string[];
  crl_distribution_points: string[];
  sha256_fingerprint: string;
}

export interface ServerCertificateSnapshot {
  connection_id: number;
  server_address: string;
  server_name: string | null;
  verification_disabled: boolean;
  trust_store: TlsTrustStore;
  protocol_version: string | null;
  cipher_suite: string | null;
  revocation: RevocationStatus;
  certificates: ServerCertificateInfo[];
}
