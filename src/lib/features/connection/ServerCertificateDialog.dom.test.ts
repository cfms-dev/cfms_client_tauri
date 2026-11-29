// @vitest-environment jsdom
import '#lib/shared/i18n.ts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { locale } from 'svelte-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerCertificateSnapshot } from '#lib/api/types/connection.ts';
import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
import ServerCertificateDialog from '#lib/features/connection/ServerCertificateDialog.svelte';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import { stubInstantAnimations } from '../../../test/dom-fixtures';

const mocks = vi.hoisted(() => ({
  getServerCertificateInfo: vi.fn<() => Promise<ServerCertificateSnapshot | null>>(),
  exportServerCertificatePem: vi.fn<(connectionId: number, certificateIndex: number) => Promise<string | null>>(),
}));

vi.mock('#lib/api.ts', async (original) => ({
  ...await original<typeof import('#lib/api.ts')>(),
  getServerCertificateInfo: mocks.getServerCertificateInfo,
  exportServerCertificatePem: mocks.exportServerCertificatePem,
}));
vi.mock('#lib/shared/motion/transitions.ts', () => ({ flyScale: () => ({ duration: 0 }) }));
vi.mock('svelte/transition', () => ({ fade: () => ({ duration: 0 }) }));

function sampleSnapshot(overrides: Partial<ServerCertificateSnapshot> = {}): ServerCertificateSnapshot {
  const now = Math.floor(Date.now() / 1000);
  return {
    connection_id: 7,
    server_address: 'wss://cfms.example.com:5104',
    server_name: 'Confidential HQ',
    verification_disabled: false,
    trust_store: 'custom_ca',
    protocol_version: 'TLS 1.3',
    cipher_suite: 'TLS13_AES_256_GCM_SHA384',
    revocation: { state: 'checked', reasons: [], checked_at: now - 60, valid_until: now + 3600 },
    certificates: [
      {
        index: 0,
        role: 'leaf',
        is_ca: false,
        is_self_signed: false,
        version: 3,
        serial_number: '12:34:56:78',
        subject: {
          common_name: 'cfms.example.com',
          organization: 'CFMS Ops',
          organizational_unit: null,
          country: 'CN',
          state_or_province: null,
          locality: null,
          formatted: 'CN=cfms.example.com, O=CFMS Ops, C=CN',
        },
        issuer: {
          common_name: 'CFMS Internal CA',
          organization: 'CFMS Security',
          organizational_unit: null,
          country: 'CN',
          state_or_province: null,
          locality: null,
          formatted: 'CN=CFMS Internal CA, O=CFMS Security, C=CN',
        },
        not_before: now - 86_400,
        not_after: now + 86_400 * 90,
        subject_alt_names: [
          { kind: 'dns', value: 'cfms.example.com' },
          { kind: 'ip', value: '10.0.0.5' },
        ],
        signature_algorithm: 'ECDSA with SHA-256',
        public_key_algorithm: 'ECDSA (P-256)',
        public_key_bits: 256,
        key_usage: ['digital_signature'],
        extended_key_usage: ['server_auth'],
        crl_distribution_points: ['http://ca.internal/crl.pem'],
        sha256_fingerprint: 'AA:BB:CC:DD',
      },
      {
        index: 1,
        role: 'root',
        is_ca: true,
        is_self_signed: true,
        version: 3,
        serial_number: '99:88:77:66',
        subject: {
          common_name: 'CFMS Internal CA',
          organization: 'CFMS Security',
          organizational_unit: null,
          country: 'CN',
          state_or_province: null,
          locality: null,
          formatted: 'CN=CFMS Internal CA, O=CFMS Security, C=CN',
        },
        issuer: {
          common_name: 'CFMS Internal CA',
          organization: 'CFMS Security',
          organizational_unit: null,
          country: 'CN',
          state_or_province: null,
          locality: null,
          formatted: 'CN=CFMS Internal CA, O=CFMS Security, C=CN',
        },
        not_before: now - 86_400 * 365,
        not_after: now + 86_400 * 3650,
        subject_alt_names: [],
        signature_algorithm: 'ECDSA with SHA-256',
        public_key_algorithm: 'ECDSA (P-256)',
        public_key_bits: 256,
        key_usage: ['key_cert_sign', 'crl_sign'],
        extended_key_usage: [],
        crl_distribution_points: [],
        sha256_fingerprint: '11:22:33:44',
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  stubInstantAnimations();
  locale.set('en');
  notificationStore.clear();
  serverStateStore.clear();
  serverStateStore.updateConnection(true, 'wss://cfms.example.com:5104', false);
  serverStateStore.connectionId = 7;
  serverStateStore.serverName = 'Confidential HQ';
  mocks.getServerCertificateInfo.mockReset();
  mocks.exportServerCertificatePem.mockReset();
});

afterEach(() => {
  cleanup();
  notificationStore.clear();
  serverStateStore.clear();
});

describe('ServerCertificateDialog', () => {
  it('renders verified TLS summary, switches chain certificates, and exports selected PEM', async () => {
    mocks.getServerCertificateInfo.mockResolvedValue(sampleSnapshot());
    mocks.exportServerCertificatePem.mockResolvedValue('/tmp/cfms-ca.pem');

    render(ServerCertificateDialog, { props: { onClose: vi.fn() } });

    expect(await screen.findByText('Verified by local trusted CA store')).toBeTruthy();
    expect(screen.getByText('TLS 1.3')).toBeTruthy();
    expect(screen.getByText('AA:BB:CC:DD')).toBeTruthy();
    expect(screen.getByText('10.0.0.5')).toBeTruthy();

    const rootTab = screen.getByRole('tab', { name: /CFMS Internal CA/ });
    await fireEvent.click(rootTab);
    expect(screen.getByText('11:22:33:44')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Export PEM' }));
    await waitFor(() => {
      expect(mocks.exportServerCertificatePem).toHaveBeenCalledWith(7, 1);
    });
    expect(notificationStore.entries.some((entry) => entry.text.includes('/tmp/cfms-ca.pem'))).toBe(true);
  });

  it('shows an explicit warning when certificate verification is disabled and localizes in Chinese', async () => {
    locale.set('zh_CN');
    mocks.getServerCertificateInfo.mockResolvedValue(
      sampleSnapshot({
        verification_disabled: true,
        trust_store: 'disabled',
        certificates: [sampleSnapshot().certificates[0]],
      }),
    );

    render(ServerCertificateDialog, { props: { onClose: vi.fn() } });

    expect(await screen.findByText('证书验证已禁用')).toBeTruthy();
    expect(screen.getByText(/未经受信任 CA 存储校验/)).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('stays quiet when the user cancels PEM export', async () => {
    mocks.getServerCertificateInfo.mockResolvedValue(sampleSnapshot());
    mocks.exportServerCertificatePem.mockResolvedValue(null);

    render(ServerCertificateDialog, { props: { onClose: vi.fn() } });
    await screen.findByText('AA:BB:CC:DD');

    await fireEvent.click(screen.getByRole('button', { name: 'Export PEM' }));
    await waitFor(() => {
      expect(mocks.exportServerCertificatePem).toHaveBeenCalledWith(7, 0);
    });
    expect(notificationStore.entries).toHaveLength(0);
  });

  it('shows a disconnected state without fetching when not connected', async () => {
    serverStateStore.clear();
    render(ServerCertificateDialog, { props: { onClose: vi.fn() } });
    expect(screen.getByText('Not connected to a server.')).toBeTruthy();
    expect(mocks.getServerCertificateInfo).not.toHaveBeenCalled();
  });
});
