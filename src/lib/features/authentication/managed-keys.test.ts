import { describe, expect, it } from 'vitest';
import type { ManagedAuthKeyInspection, ManagedAuthKeyInventory, UserAuthentication } from '#lib/api.ts';
import {
  classifyManagedKeys,
  countOrphanedKeysForCurrentAccount,
  filterManagedKeys,
  requiresElevatedDeletionWarning,
} from '#lib/features/authentication/managed-keys.ts';

const baseServerInventory: UserAuthentication = {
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
      label: 'Primary TPM',
      key_identity: 'fp-active',
    },
  ],
  policies: {
    login: { revision: 1, chains: [[{ method: 'publickey', credential_ids: ['cred-active'] }]] },
    mfa: { revision: 0, chains: [] },
    escalation: { revision: 2, chains: [[{ method: 'publickey', credential_ids: ['cred-active'] }]] },
  },
};

const fullInspection: ManagedAuthKeyInspection = {
  storageAvailable: true,
  hardwareBacked: true,
  indexCorrupted: false,
  currentServerAddress: 'alpha.example.com:443',
  indexedKeys: [
    {
      keyId: 'k-other-server',
      backend: 'os_secure_store',
      hardwareBacked: false,
      algorithm: 'ssh-ed25519',
      fingerprint: 'fp-other-server',
      publicKey: 'ssh-ed25519 AAAA-other',
      label: 'Old Lab',
      serverAddress: 'old.example.com:443',
      credentialId: 'cred-old',
      createdAt: 100,
      storageState: 'usable',
      matchesCurrentServer: false,
      matchesCurrentUser: true,
    },
    {
      keyId: 'k-active',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'fp-active',
      publicKey: 'ecdsa-sha2-nistp256 AAAA-active',
      label: 'Primary TPM',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-active',
      createdAt: 300,
      storageState: 'usable',
      matchesCurrentServer: true,
      matchesCurrentUser: true,
    },
    {
      keyId: 'k-removed',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'fp-removed',
      publicKey: 'ecdsa-sha2-nistp256 AAAA-removed',
      label: 'Revoked On Other PC',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-deleted',
      createdAt: 200,
      storageState: 'usable',
      matchesCurrentServer: true,
      matchesCurrentUser: true,
    },
    {
      keyId: 'k-invalidated',
      backend: 'os_secure_store',
      hardwareBacked: false,
      algorithm: 'ssh-ed25519',
      fingerprint: 'fp-invalid',
      publicKey: 'ssh-ed25519 AAAA-invalid',
      label: 'Wiped Keychain',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-active',
      createdAt: 250,
      storageState: 'invalidated',
      matchesCurrentServer: true,
      matchesCurrentUser: true,
    },
    {
      keyId: 'k-other-user',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'fp-bob',
      publicKey: 'ecdsa-sha2-nistp256 AAAA-bob',
      label: 'Bob Key',
      serverAddress: 'alpha.example.com:443',
      credentialId: 'cred-bob',
      createdAt: 150,
      storageState: 'usable',
      matchesCurrentServer: true,
      matchesCurrentUser: false,
    },
  ],
  unindexedKeys: [
    {
      keyId: 'k-orphan-hw',
      backend: 'hardware_tpm',
      hardwareBacked: true,
      algorithm: 'ecdsa-sha2-nistp256',
      fingerprint: 'fp-orphan',
    },
  ],
};

describe('managed key classification and cleanup helpers', () => {
  it('classifies and prioritizes cleanup candidates ahead of active and cross-context keys', () => {
    const items = classifyManagedKeys(fullInspection, {
      connected: true,
      isLoggedIn: true,
      serverVerification: 'verified',
      serverInventory: baseServerInventory,
    });

    expect(items.map((item) => [item.keyId, item.status, item.recommendedCleanup])).toEqual([
      ['k-removed', 'removed_from_server', true],
      ['k-invalidated', 'storage_invalidated', true],
      ['k-orphan-hw', 'unindexed_hardware', true],
      ['k-active', 'active', false],
      ['k-other-user', 'other_account', false],
      ['k-other-server', 'other_server', false],
    ]);

    const active = items.find((item) => item.keyId === 'k-active')!;
    expect(active.usedPurposes).toEqual(['login', 'escalation']);

    const cleanupOnly = filterManagedKeys(items, 'cleanup');
    expect(cleanupOnly.map((item) => item.keyId)).toEqual(['k-removed', 'k-invalidated', 'k-orphan-hw']);
    expect(requiresElevatedDeletionWarning(cleanupOnly)).toBe(false);
    expect(requiresElevatedDeletionWarning([cleanupOnly[0], active])).toBe(true);
  });

  it('marks usable keys as unverified when signed out while still surfacing invalidated and hardware orphans', () => {
    const items = classifyManagedKeys(fullInspection, {
      connected: false,
      isLoggedIn: false,
      serverVerification: 'signed_out',
      serverInventory: null,
    });

    const byId = Object.fromEntries(items.map((item) => [item.keyId, item.status]));
    expect(byId['k-invalidated']).toBe('storage_invalidated');
    expect(byId['k-orphan-hw']).toBe('unindexed_hardware');
    expect(byId['k-active']).toBe('unverified');
    expect(byId['k-removed']).toBe('unverified');
    expect(byId['k-other-server']).toBe('unverified');
    expect(requiresElevatedDeletionWarning([items.find((item) => item.keyId === 'k-active')!])).toBe(true);
  });

  it('counts orphaned managed keys for the signed-in account without falsely flagging other accounts', () => {
    const inventory: ManagedAuthKeyInventory = {
      storageAvailable: true,
      hardwareBacked: true,
      boundKeys: [
        {
          keyId: 'k-active',
          label: 'Primary',
          algorithm: 'ecdsa-sha2-nistp256',
          fingerprint: 'fp-active',
          hardwareBacked: true,
          serverAddress: 'alpha.example.com:443',
          usernameMatches: true,
          credentialId: 'cred-active',
          createdAt: 1,
        },
        {
          keyId: 'k-orphan',
          label: 'Old Key',
          algorithm: 'ecdsa-sha2-nistp256',
          fingerprint: 'fp-old',
          hardwareBacked: true,
          serverAddress: 'alpha.example.com:443',
          usernameMatches: true,
          credentialId: 'cred-missing',
          createdAt: 2,
        },
        {
          keyId: 'k-bob',
          label: 'Bob',
          algorithm: 'ssh-ed25519',
          fingerprint: 'fp-bob',
          hardwareBacked: false,
          serverAddress: 'alpha.example.com:443',
          usernameMatches: false,
          credentialId: 'cred-bob',
          createdAt: 3,
        },
      ],
      rescueKeys: [],
    };

    expect(countOrphanedKeysForCurrentAccount(inventory, baseServerInventory)).toBe(1);
    expect(countOrphanedKeysForCurrentAccount(null, baseServerInventory)).toBe(0);
  });
});
