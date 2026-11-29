// @vitest-environment jsdom

import { stubInstantAnimations } from '../../../test/dom-fixtures';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManagedAuthKeyInspection, UserAuthentication } from '#lib/api.ts';
import ManagedKeysSettingsPage from '#lib/app/settings/ManagedKeysSettingsPage.svelte';
import { authStore } from '#lib/features/authentication/auth-state.svelte.ts';
import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';

const mocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  remove: vi.fn(),
  inventory: vi.fn(),
}));

vi.mock('$app/state', () => ({
  page: { url: new URL('https://example.test/home/settings/managed-keys') },
}));
vi.mock('#lib/api.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('#lib/api.ts')>(),
  inspectManagedAuthKeys: mocks.inspect,
  deleteManagedAuthKeys: mocks.remove,
  getUserAuthentication: mocks.inventory,
}));
vi.mock('#lib/shared/motion/transitions.ts', () => ({ flyScale: () => ({ duration: 0 }) }));
vi.mock('svelte-i18n', () => ({
  _: {
    subscribe(run: (translate: (key: string) => string) => void) {
      run((key) => key);
      return () => undefined;
    },
  },
}));

const sampleInspection = (): ManagedAuthKeyInspection => ({
  storageAvailable: true,
  hardwareBacked: true,
  indexCorrupted: false,
  currentServerAddress: 'alpha.example.com:443',
  indexedKeys: [
    {
      keyId: 'k-active-01',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'SHA256:activefp1234567890',
      publicKey: 'ecdsa-sha2-nistp256 AAAA-active',
      label: 'Workstation TPM',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-active',
      createdAt: 1_700_000_000,
      storageState: 'usable',
      matchesCurrentServer: true,
      matchesCurrentUser: true,
    },
    {
      keyId: 'k-removed-02',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'SHA256:removedfp1234567890',
      publicKey: 'ecdsa-sha2-nistp256 AAAA-removed',
      label: 'Old Laptop Key',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-deleted',
      createdAt: 1_690_000_000,
      storageState: 'usable',
      matchesCurrentServer: true,
      matchesCurrentUser: true,
    },
  ],
  unindexedKeys: [
    {
      keyId: 'k-orphan-03',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'SHA256:orphanfp1234567890',
    },
  ],
});

const sampleServerInventory = (): UserAuthentication => ({
  user_id: 'uid-alice',
  methods: {
    publickey: {
      purposes: ['login', 'mfa', 'escalation'],
      schema: null,
      category: 'possession',
      throttle_factor: 'publickey',
    },
  },
  credentials: [
    {
      method: 'publickey',
      credential_id: 'cred-active',
      active: true,
      label: 'Workstation TPM',
      key_identity: 'SHA256:activefp1234567890',
    },
  ],
  policies: {
    login: { revision: 1, chains: [[{ method: 'publickey', credential_ids: ['cred-active'] }]] },
    mfa: { revision: 0, chains: [] },
    escalation: { revision: 0, chains: [] },
  },
});

beforeEach(() => {
  stubInstantAnimations();
  authStore.clear();
  serverStateStore.clear();
  authStore.apply({
    user_id: 'uid-alice',
    username: 'alice',
    nickname: 'Alice',
    has_token: true,
    token_exp: 2e9,
    permissions: [],
    groups: [],
  });
  serverStateStore.connected = true;
  serverStateStore.remoteAddress = 'wss://alpha.example.com:443';
  mocks.inspect.mockResolvedValue(sampleInspection());
  mocks.inventory.mockResolvedValue(sampleServerInventory());
  mocks.remove.mockResolvedValue({ deletedKeyIds: ['k-removed-02', 'k-orphan-03'], failed: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  authStore.clear();
  serverStateStore.clear();
});

describe('managed keys settings page', () => {
  it('cleans up only orphaned keys via the quick cleanup action without requiring elevated risk acknowledgement', async () => {
    const success = vi.spyOn(notificationStore, 'success');
    const afterCleanup: ManagedAuthKeyInspection = {
      ...sampleInspection(),
      indexedKeys: [sampleInspection().indexedKeys[0]],
      unindexedKeys: [],
    };
    mocks.inspect.mockResolvedValueOnce(sampleInspection()).mockResolvedValueOnce(afterCleanup);

    render(ManagedKeysSettingsPage);

    const cleanupButton = await screen.findByRole('button', {
      name: /settings\.managedKeys\.cleanOrphanedAction/,
    });
    expect(screen.getByText('settings.managedKeys.status.removed_from_server')).toBeTruthy();
    expect(screen.getByText('settings.managedKeys.status.unindexed_hardware')).toBeTruthy();
    expect(screen.getByText('settings.managedKeys.status.active')).toBeTruthy();

    await fireEvent.click(cleanupButton);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('settings.managedKeys.deleteDialog.cleanupNoticeTitle')).toBeTruthy();
    expect(within(dialog).queryByText('settings.managedKeys.deleteDialog.acknowledgeLabel')).toBeNull();

    const confirmBtn = within(dialog).getByRole('button', {
      name: /settings\.managedKeys\.deleteDialog\.confirmMultiple/,
    }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
    await fireEvent.click(confirmBtn);

    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith([
      { keyId: 'k-removed-02', backend: 'hardware_tpm' },
      { keyId: 'k-orphan-03', backend: 'hardware_tpm' },
    ]));
    await waitFor(() => expect(success).toHaveBeenCalledWith('settings.managedKeys.removedMultiple'));
  });

  it('requires explicit risk acknowledgement before deleting an active server key', async () => {
    mocks.remove.mockResolvedValue({ deletedKeyIds: ['k-active-01'], failed: [] });
    render(ManagedKeysSettingsPage);

    const activeRow = (await screen.findByText('Workstation TPM')).closest('li')!;
    await fireEvent.click(within(activeRow).getByRole('button', { name: /settings\.managedKeys\.removeSingle/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('settings.managedKeys.deleteDialog.activeWarningTitle')).toBeTruthy();

    const confirmBtn = within(dialog).getByRole('button', {
      name: /settings\.managedKeys\.deleteDialog\.confirmSingle/,
    }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const ackCheckbox = within(dialog).getByRole('checkbox');
    (ackCheckbox as HTMLInputElement).checked = true;
    await fireEvent(ackCheckbox, new Event('change', { bubbles: true }));

    await waitFor(() => expect(confirmBtn.disabled).toBe(false));
    await fireEvent.click(confirmBtn);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith([
      { keyId: 'k-active-01', backend: 'hardware_tpm' },
    ]));
  });

  it('works while signed out without calling server authentication inventory', async () => {
    authStore.clear();
    serverStateStore.clear();
    render(ManagedKeysSettingsPage);

    expect(await screen.findByText('settings.managedKeys.verification.signed_out')).toBeTruthy();
    expect(mocks.inventory).not.toHaveBeenCalled();
    expect(screen.getAllByText('settings.managedKeys.status.unverified')).toHaveLength(2);
    expect(screen.getByText('settings.managedKeys.status.unindexed_hardware')).toBeTruthy();
  });

  it('reports partial deletion failures cleanly', async () => {
    const warning = vi.spyOn(notificationStore, 'warning');
    mocks.remove.mockResolvedValue({
      deletedKeyIds: ['k-removed-02'],
      failed: [{ keyId: 'k-orphan-03', error: 'publicKey.storageUnavailable' }],
    });

    render(ManagedKeysSettingsPage);
    await fireEvent.click(await screen.findByRole('button', {
      name: /settings\.managedKeys\.cleanOrphanedAction/,
    }));
    const dialog = await screen.findByRole('dialog');
    await fireEvent.click(within(dialog).getByRole('button', {
      name: /settings\.managedKeys\.deleteDialog\.confirmMultiple/,
    }));

    await waitFor(() => expect(warning).toHaveBeenCalledWith('settings.managedKeys.removedPartial'));
  });
});
