import { extractErrorMessage } from '#lib/api.ts';
import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

const keys = new Set(['invalidFile', 'unsupportedAlgorithm', 'wrongPassphrase', 'signingFailed', 'selectAgain', 'cancelled', 'busy', 'expired', 'invalidChallenge', 'storageUnavailable', 'storageInvalidated', 'migrationFailed', 'missingRecoveryKey', 'discardFailed', 'invalidLabel']);
export function publicKeyError(error: unknown, translate: (key: string) => string): string {
  const value = extractErrorMessage(error);
  return value.startsWith('publicKey.') && keys.has(value.slice(10)) ? translate(value) : formatUserFacingError(error);
}
