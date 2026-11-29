import type {
  DistinguishedNameInfo,
  ServerCertificateInfo,
} from '#lib/api/types/connection.ts';

export type CertificateValidityState = 'valid' | 'expired' | 'not_yet_valid';

/** Classify a certificate's validity window against `nowSeconds`. */
export function getCertificateValidityState(
  cert: Pick<ServerCertificateInfo, 'not_before' | 'not_after'>,
  nowSeconds = Math.floor(Date.now() / 1000),
): CertificateValidityState {
  if (nowSeconds < cert.not_before) return 'not_yet_valid';
  if (nowSeconds > cert.not_after) return 'expired';
  return 'valid';
}

/** Return the most readable short display name for an X.509 Distinguished Name. */
export function primaryDistinguishedName(dn: DistinguishedNameInfo): string {
  return (
    dn.common_name?.trim()
    || dn.organization?.trim()
    || dn.organizational_unit?.trim()
    || dn.formatted.trim()
  );
}

/** Format public key algorithm and bit length concisely without duplication. */
export function formatPublicKeySummary(
  cert: Pick<ServerCertificateInfo, 'public_key_algorithm' | 'public_key_bits'>,
): string {
  const algo = cert.public_key_algorithm.trim();
  if (!cert.public_key_bits) return algo;
  if (algo.includes(String(cert.public_key_bits))) return algo;
  return `${algo} (${cert.public_key_bits}-bit)`;
}

/** Strip a `wss://` prefix for compact host:port presentation. */
export function displayServerEndpoint(address: string): string {
  return address.trim().replace(/^wss?:\/\//i, '').replace(/\/+$/, '');
}
