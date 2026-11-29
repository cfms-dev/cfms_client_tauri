import { describe, expect, it } from 'vitest';
import {
  displayServerEndpoint,
  formatPublicKeySummary,
  getCertificateValidityState,
  primaryDistinguishedName,
} from '#lib/features/connection/certificate-format.ts';

describe('certificate-format', () => {
  it('classifies validity windows accurately against current time', () => {
    expect(getCertificateValidityState({ not_before: 100, not_after: 200 }, 150)).toBe('valid');
    expect(getCertificateValidityState({ not_before: 100, not_after: 200 }, 50)).toBe('not_yet_valid');
    expect(getCertificateValidityState({ not_before: 100, not_after: 200 }, 250)).toBe('expired');
  });

  it('prefers CN, then O, then OU, then formatted DN', () => {
    expect(primaryDistinguishedName({
      common_name: 'cfms.example.com',
      organization: 'CFMS Ops',
      organizational_unit: 'Security',
      country: 'CN',
      state_or_province: null,
      locality: null,
      formatted: 'CN=cfms.example.com, O=CFMS Ops',
    })).toBe('cfms.example.com');

    expect(primaryDistinguishedName({
      common_name: null,
      organization: 'CFMS Ops',
      organizational_unit: 'Security',
      country: null,
      state_or_province: null,
      locality: null,
      formatted: 'O=CFMS Ops',
    })).toBe('CFMS Ops');

    expect(primaryDistinguishedName({
      common_name: null,
      organization: null,
      organizational_unit: null,
      country: null,
      state_or_province: null,
      locality: null,
      formatted: 'L=Shanghai',
    })).toBe('L=Shanghai');
  });

  it('formats public key summary without duplicating curve bit sizes', () => {
    expect(formatPublicKeySummary({ public_key_algorithm: 'RSA', public_key_bits: 2048 })).toBe('RSA (2048-bit)');
    expect(formatPublicKeySummary({ public_key_algorithm: 'ECDSA (P-256)', public_key_bits: 256 })).toBe('ECDSA (P-256)');
    expect(formatPublicKeySummary({ public_key_algorithm: 'Ed25519', public_key_bits: null })).toBe('Ed25519');
  });

  it('strips websocket schemes for compact server endpoint display', () => {
    expect(displayServerEndpoint('wss://cfms.example.com:5104/')).toBe('cfms.example.com:5104');
    expect(displayServerEndpoint('cfms.example.com')).toBe('cfms.example.com');
  });
});
