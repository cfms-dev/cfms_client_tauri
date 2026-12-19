import { getDirectoryInfo, getDocumentInfo, listDirectoryPage } from '#lib/api.ts';
import { isAccessDeniedError, serverErrorStatus } from '#lib/api/server-errors.ts';
import { EFFECTIVE_OP, hasEffectiveOp } from '#lib/features/access/effective-permissions.ts';
import { normalizeDirectoryId } from './file-browser.ts';

export interface JumpDocument {
  kind: 'document';
  id: string;
  name?: string;
  size?: number | null;
  // null is the root. An unknown parent must never be treated as the root.
  parentId?: string | null;
  canDownload: boolean;
}

export type JumpResult = (JumpDocument | {
  kind: 'directory';
  id: string;
  name?: string;
  canDownload: boolean;
}) & { canJump: boolean };

export async function resolveJumpDocument(id: string): Promise<JumpDocument> {
  try {
    const info = await getDocumentInfo(id);
    return {
      kind: 'document', id,
      name: info.title?.trim() || undefined,
      size: info.size,
      parentId: info.parent_id === undefined ? undefined : normalizeDirectoryId(info.parent_id),
      canDownload: hasEffectiveOp(info.effective_mask, EFFECTIVE_OP.READ_CONTENT),
    };
  } catch (error) {
    if (!isAccessDeniedError(error)) throw error;
    // No mask is available. Only an explicit download can test READ_CONTENT,
    // because core.document.get issues a transfer task on success.
    return { kind: 'document', id, canDownload: true };
  }
}

export function isUnavailableLocation(error: unknown): boolean {
  return isAccessDeniedError(error) || serverErrorStatus(error) === 404;
}

async function canOpenParent(doc: JumpDocument): Promise<boolean> {
  if (doc.parentId === undefined) return false;
  try {
    await listDirectoryPage(doc.parentId, null, 1);
    return true;
  } catch (error) {
    if (isUnavailableLocation(error)) return false;
    throw error;
  }
}

export async function resolveJumpResult(id: string, signal: AbortSignal): Promise<JumpResult> {
  let canList = false;
  let canReadName = true;
  try {
    const page = await listDirectoryPage(id, null, 1);
    canList = true;
    canReadName = hasEffectiveOp(page.effective_mask, EFFECTIVE_OP.READ_METADATA);
  } catch (error) {
    if (serverErrorStatus(error) === 404) {
      signal.throwIfAborted();
      const doc = await resolveJumpDocument(id);
      signal.throwIfAborted();
      return { ...doc, canJump: await canOpenParent(doc) };
    }
    if (!isAccessDeniedError(error)) throw error;
  }

  let name: string | undefined;
  if (canReadName) {
    signal.throwIfAborted();
    try {
      name = (await getDirectoryInfo(id)).name?.trim() || undefined;
    } catch (error) {
      if (!isAccessDeniedError(error)) throw error;
    }
  }
  return { kind: 'directory', id, name, canJump: canList, canDownload: canList };
}
