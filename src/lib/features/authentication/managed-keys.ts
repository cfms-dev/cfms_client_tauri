import type {
  AuthPurpose,
  InspectedManagedAuthKey,
  ManagedAuthKeyBackend,
  ManagedAuthKeyDeleteTarget,
  ManagedAuthKeyInspection,
  ManagedAuthKeyInventory,
  ManagedAuthKeyStorageState,
  ManagedAuthKeySummary,
  UserAuthentication,
} from '#lib/api.ts';
import { AUTH_PURPOSES, type AuthCredential } from '#lib/features/authentication/auth-policy-editor.ts';

export type ManagedKeyHealthStatus =
  | 'removed_from_server'
  | 'storage_invalidated'
  | 'unindexed_hardware'
  | 'active'
  | 'other_server'
  | 'other_account'
  | 'unverified';

export type ManagedKeyFilter = 'all' | 'cleanup' | 'current_server' | 'other';

export type ManagedKeyServerVerificationState =
  | 'verified'
  | 'signed_out'
  | 'no_permission'
  | 'unavailable';

export interface ManagedKeyItem {
  keyId: string;
  backend: ManagedAuthKeyBackend;
  hardwareBacked: boolean;
  indexed: boolean;
  label: string | null;
  algorithm: string | null;
  fingerprint: string | null;
  publicKey: string | null;
  serverAddress: string | null;
  credentialId: string | null;
  createdAt: number | null;
  storageState: ManagedAuthKeyStorageState;
  matchesCurrentServer: boolean;
  matchesCurrentUser: boolean;
  status: ManagedKeyHealthStatus;
  recommendedCleanup: boolean;
  usedPurposes: AuthPurpose[];
  credentialActive: boolean | null;
}

export interface ManagedKeyClassificationContext {
  connected: boolean;
  isLoggedIn: boolean;
  serverVerification: ManagedKeyServerVerificationState;
  serverInventory: UserAuthentication | null;
}

const STATUS_PRIORITY: Record<ManagedKeyHealthStatus, number> = {
  removed_from_server: 0,
  storage_invalidated: 1,
  unindexed_hardware: 2,
  active: 3,
  unverified: 4,
  other_account: 5,
  other_server: 6,
};

function findMatchingServerCredential(
  key: Pick<InspectedManagedAuthKey | ManagedAuthKeySummary, 'credentialId' | 'fingerprint'>,
  serverCredentials: readonly AuthCredential[],
): AuthCredential | undefined {
  if (key.credentialId) {
    return serverCredentials.find((credential) => credential.credential_id === key.credentialId);
  }
  return serverCredentials.find(
    (credential) => Boolean(credential.key_identity) && credential.key_identity === key.fingerprint,
  );
}

function purposesUsingCredential(
  inventory: UserAuthentication,
  credentialId: string,
): AuthPurpose[] {
  return AUTH_PURPOSES.filter((purpose) =>
    inventory.policies[purpose].chains.some((chain) =>
      chain.some((step) => step.credential_ids.includes(credentialId)),
    ),
  );
}

export function isRecommendedForCleanup(status: ManagedKeyHealthStatus): boolean {
  return (
    status === 'removed_from_server'
    || status === 'storage_invalidated'
    || status === 'unindexed_hardware'
  );
}

export function requiresElevatedDeletionWarning(items: readonly ManagedKeyItem[]): boolean {
  return items.some((item) => !item.recommendedCleanup);
}

export function hasActiveServerKey(items: readonly ManagedKeyItem[]): boolean {
  return items.some((item) => item.status === 'active');
}

export function toDeleteTargets(items: readonly ManagedKeyItem[]): ManagedAuthKeyDeleteTarget[] {
  return items.map((item) => ({
    keyId: item.keyId,
    backend: item.backend,
  }));
}

export function classifyManagedKeys(
  inspection: ManagedAuthKeyInspection,
  context: ManagedKeyClassificationContext,
): ManagedKeyItem[] {
  const serverPublicKeys = (context.serverInventory?.credentials ?? []).filter(
    (credential) => credential.method === 'publickey',
  );
  const canVerifyCurrentAccount =
    context.serverVerification === 'verified' && context.serverInventory !== null;

  const items: ManagedKeyItem[] = inspection.indexedKeys.map((record) => {
    let status: ManagedKeyHealthStatus;
    let usedPurposes: AuthPurpose[] = [];
    let credentialActive: boolean | null = null;

    if (record.storageState === 'invalidated') {
      status = 'storage_invalidated';
    } else if (context.connected && !record.matchesCurrentServer) {
      status = 'other_server';
    } else if (context.connected && context.isLoggedIn && !record.matchesCurrentUser) {
      status = 'other_account';
    } else if (
      context.connected
      && context.isLoggedIn
      && record.matchesCurrentServer
      && record.matchesCurrentUser
      && canVerifyCurrentAccount
    ) {
      const matched = findMatchingServerCredential(record, serverPublicKeys);
      if (matched) {
        status = 'active';
        credentialActive = matched.active;
        usedPurposes = purposesUsingCredential(context.serverInventory!, matched.credential_id);
      } else {
        status = 'removed_from_server';
      }
    } else {
      status = 'unverified';
    }

    return {
      keyId: record.keyId,
      backend: record.backend,
      hardwareBacked: record.hardwareBacked,
      indexed: true,
      label: record.label,
      algorithm: record.algorithm,
      fingerprint: record.fingerprint,
      publicKey: record.publicKey,
      serverAddress: record.serverAddress,
      credentialId: record.credentialId,
      createdAt: record.createdAt,
      storageState: record.storageState,
      matchesCurrentServer: record.matchesCurrentServer,
      matchesCurrentUser: record.matchesCurrentUser,
      status,
      recommendedCleanup: isRecommendedForCleanup(status),
      usedPurposes,
      credentialActive,
    };
  });

  for (const orphan of inspection.unindexedKeys) {
    items.push({
      keyId: orphan.keyId,
      backend: orphan.backend,
      hardwareBacked: orphan.hardwareBacked,
      indexed: false,
      label: null,
      algorithm: orphan.algorithm,
      fingerprint: orphan.fingerprint,
      publicKey: null,
      serverAddress: null,
      credentialId: null,
      createdAt: null,
      storageState: 'usable',
      matchesCurrentServer: false,
      matchesCurrentUser: false,
      status: 'unindexed_hardware',
      recommendedCleanup: true,
      usedPurposes: [],
      credentialActive: null,
    });
  }

  return items.sort((left, right) => {
    const priorityDiff = STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status];
    if (priorityDiff !== 0) return priorityDiff;
    const createdDiff = (right.createdAt ?? 0) - (left.createdAt ?? 0);
    if (createdDiff !== 0) return createdDiff;
    return left.keyId.localeCompare(right.keyId);
  });
}

export function filterManagedKeys(
  items: readonly ManagedKeyItem[],
  filter: ManagedKeyFilter,
): ManagedKeyItem[] {
  if (filter === 'all') return [...items];
  if (filter === 'cleanup') return items.filter((item) => item.recommendedCleanup);
  if (filter === 'current_server') {
    return items.filter((item) => item.indexed && item.matchesCurrentServer);
  }
  return items.filter(
    (item) =>
      item.status === 'other_server'
      || item.status === 'other_account'
      || item.status === 'unverified',
  );
}

/**
 * Counts local managed keys bound to the current server & current user that no longer
 * match any public key registered in the server authentication inventory.
 */
export function countOrphanedKeysForCurrentAccount(
  managedKeys: ManagedAuthKeyInventory | null | undefined,
  serverInventory: UserAuthentication | null | undefined,
): number {
  if (!managedKeys || !serverInventory) return 0;
  const serverPublicKeys = serverInventory.credentials.filter(
    (credential) => credential.method === 'publickey',
  );
  return managedKeys.boundKeys.filter(
    (key) => key.usernameMatches && !findMatchingServerCredential(key, serverPublicKeys),
  ).length;
}
