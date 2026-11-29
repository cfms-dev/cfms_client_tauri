import {
  deleteDirectory,
  deleteDocument,
  deleteRevision,
  getDirectoryInfo,
  getDocument,
  getDocumentInfo,
  getNodeDacl,
  getRevision,
  listRevisions,
  loadUserPreference,
  moveDirectory,
  moveDocument,
  parseCaclSaveError,
  renameDirectory,
  renameDocument,
  setCurrentRevision,
  setDocumentTags,
  setNodeDacl,
  uploadNewRevision,
  type RevisionEntry,
  type SearchDirectoryEntry,
  type SearchDocumentEntry,
  type ServerCaclDiagnostic,
  type ServerDirectoryEntry,
  type ServerDocumentEntry,
  type ServerObjectType,
  type UploadRevisionProgressEvent,
  type UserPreference,
} from '#lib/api.ts';
import { isAccessDeniedError } from '#lib/api/server-errors.ts';
import { accessRulesTemplateKey } from '#lib/features/access/access-rules-edit.ts';
import {
  batchRulesSessionProblem,
  type BatchRulesIdentity,
  type BatchRulesProblem,
  type BatchRulesTarget,
} from '#lib/features/access/batch-access-rules.ts';
import {
  canDeleteRevision as canDeleteRevisionMask,
  canDownloadRevision as canDownloadRevisionMask,
  canReadDacl,
  canWriteDacl,
  EFFECTIVE_OP,
  hasEffectiveOp,
} from '#lib/features/access/effective-permissions.ts';
import {
  normalizeDirectoryId,
  type DirectoryBreadcrumbSegment,
} from '#lib/features/files/file-browser.ts';
import {
  buildDirectoryContextMenuItems,
  buildDocumentContextMenuItems,
  searchDirectoryToEntry,
  searchDocumentToEntry,
  type TranslateFn,
} from '#lib/features/files/file-object-context-menu.ts';
import {
  directoryToRecord,
  documentToRecord,
  rememberVisit,
  setFavoriteRecord,
  type FilePreferenceScope,
  type FileRecord,
  type RecentFileRecord,
} from '#lib/features/files/file-preferences.ts';
import { buildRevisionRows, graphWidth } from '#lib/features/files/revision-graph.ts';
import { normalizeSearchParentId } from '#lib/features/files/search-grouping.ts';
import type { ParentDirectoryResolution } from '#lib/features/files/search-parent-directory-resolver.svelte.ts';
import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
import { formatBytes, formatDate, isPickerCancel } from '#lib/shared/format/values.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import { open } from '#lib/shared/platform/native-dialog.ts';
import { listen, type UnlistenFn } from '#lib/shared/platform/native-events.ts';
import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
import { dialogStore } from '#lib/shared/ui/dialogs.svelte.ts';
import { keyboardMenuAnchor } from '#lib/shared/ui/keyboard.ts';

export type FileObjectMutationKind =
  | 'rename'
  | 'move'
  | 'delete'
  | 'tags'
  | 'access-rules'
  | 'revision';

export interface FileObjectRefreshEvent {
  kind: FileObjectMutationKind;
  context?: unknown;
  targetFolderId?: string | null;
  originalParentId?: string | null;
}

export interface FileObjectSessionContext {
  server: string | null;
  userId: string | null;
  loggedIn: boolean;
  connected: boolean;
  lockdown: boolean;
  permissions: readonly string[];
}

export interface FileObjectMoveLocation {
  initialFolderId: string | null;
  navigationRootId: string | null;
  initialBreadcrumb: DirectoryBreadcrumbSegment[];
}

export interface FileObjectActionsOptions {
  translate: TranslateFn;
  getScope: () => FilePreferenceScope;
  getSessionContext: () => FileObjectSessionContext;
  getDefaultMoveLocation?: () => FileObjectMoveLocation;
  downloadDirectoryItems: (
    items: Array<{ id: string; name: string; kind: 'document' | 'directory' }>,
    label: string,
    parentFolderId: string | null,
  ) => Promise<unknown>;
  onStatus: (message: string) => void;
  onError: (message: string) => void;
  onRefresh?: (event: FileObjectRefreshEvent) => Promise<boolean | void> | boolean | void;
  onAfterAccessRulesRefresh?: () => Promise<void> | void;
  onUserPreferenceChange?: (preference: UserPreference | null) => void;
  onVisitRecorded?: (visits: RecentFileRecord[]) => void;
  getBusy?: () => boolean;
  setBusy?: (busy: boolean) => void;
  canOpenBatchAccessRules?: () => boolean;
}

function normalizeTags(tags: string[]) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const rawTag of tags) {
    const tag = rawTag.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/** Shared single-object file/directory operations, context menus, and modal states. */
export function createFileObjectActions(options: FileObjectActionsOptions) {
  const { translate } = options;

  let userPreference = $state<UserPreference | null>(null);
  let internalBusy = $state(false);
  let documentAccessDenied = $state<{ name: string; id: string; accessedAt: number } | null>(null);
  let detailTitle = $state<string | null>(null);
  let detailRows = $state<Array<{ label: string; value: string }>>([]);
  let accessRulesDialog = $state<{
    title: string;
    objectType: ServerObjectType;
    objectId: string;
    dacl: string;
    annotatedDacl: string | null;
    fingerprint: string | null;
    readOnly: boolean;
    saving: boolean;
    serverDiagnostics: ServerCaclDiagnostic[];
    refreshContext?: unknown;
  } | null>(null);
  let batchAccessRulesDialog = $state<{
    targets: BatchRulesTarget[];
    identity: BatchRulesIdentity;
    initialTemplateKey: string;
    refreshContext?: unknown;
  } | null>(null);
  let moveTargetDialog = $state<{
    objectType: ServerObjectType;
    objectId: string;
    objectName: string;
    originalParentId: string | null;
    initialFolderId: string | null;
    navigationRootId: string | null;
    initialBreadcrumb: DirectoryBreadcrumbSegment[];
    excludedDirectoryIds: string[];
    saving: boolean;
    refreshContext?: unknown;
  } | null>(null);
  let revisionsDialog = $state<{
    title: string;
    documentId: string;
    filename: string;
    entries: RevisionEntry[];
    effectiveMask: number | null;
    refreshContext?: unknown;
  } | null>(null);
  let documentTagsDialog = $state<{
    documentId: string;
    title: string;
    tags: string[];
    refreshContext?: unknown;
  } | null>(null);
  let uploadProgress = $state<{
    documentId: string;
    taskId: string;
    currentBytes: number;
    totalBytes: number;
    progress: number;
  } | null>(null);

  let disposed = false;
  let unlistenUploadProgress: UnlistenFn | null = null;

  const isBusy = () => (options.getBusy ? options.getBusy() : internalBusy);
  const setBusy = (value: boolean) => {
    if (options.setBusy) options.setBusy(value);
    else internalBusy = value;
  };

  const revisionRows = $derived(
    revisionsDialog ? buildRevisionRows(revisionsDialog.entries) : [],
  );

  const revisionGraphWidth = $derived(
    revisionRows.reduce((width, row) => Math.max(width, graphWidth(row)), 40),
  );

  const canSetCurrentRevision = $derived(
    hasEffectiveOp(revisionsDialog?.effectiveMask, EFFECTIVE_OP.SET_CURRENT_REVISION),
  );

  const canDeleteRevision = $derived(
    canDeleteRevisionMask(revisionsDialog?.effectiveMask, options.getSessionContext().permissions),
  );

  const hasOpenDialog = $derived(
    Boolean(
      detailTitle
      || accessRulesDialog
      || batchAccessRulesDialog
      || moveTargetDialog
      || revisionsDialog
      || documentTagsDialog,
    ),
  );

  function formatList(value: string[] | undefined | null) {
    return value?.length ? value.join(', ') : translate('common.none');
  }

  async function runFileAction(action: () => Promise<void>) {
    try {
      await action();
    } catch (err) {
      options.onError(formatUserFacingError(err));
    }
  }

  function startUploadProgressListener() {
    if (disposed || unlistenUploadProgress) return;
    try {
      void listen<UploadRevisionProgressEvent>('cfms:upload-revision-progress', (event) => {
        if (disposed) return;
        uploadProgress = {
          documentId: event.payload.document_id,
          taskId: event.payload.task_id,
          currentBytes: event.payload.current_bytes,
          totalBytes: event.payload.total_bytes,
          progress: event.payload.progress,
        };
      })
        .then((fn) => {
          if (disposed) fn();
          else unlistenUploadProgress = fn;
        })
        .catch(() => {
          /* Ignore when native event runtime is unavailable (e.g. non-Tauri test envs). */
        });
    } catch {
      /* Ignore synchronous errors outside Tauri runtime. */
    }
  }

  function dispose() {
    disposed = true;
    if (unlistenUploadProgress) {
      unlistenUploadProgress();
      unlistenUploadProgress = null;
    }
  }

  function setUserPreference(next: UserPreference | null) {
    userPreference = next;
  }

  async function reloadUserPreference() {
    try {
      const loaded = await loadUserPreference();
      userPreference = loaded;
      options.onUserPreferenceChange?.(loaded);
    } catch {
      userPreference = null;
      options.onUserPreferenceChange?.(null);
    }
  }

  async function handleToggleFavorite(record: FileRecord, favorite: boolean) {
    await runFileAction(async () => {
      const next = await setFavoriteRecord(options.getScope(), record, favorite);
      userPreference = next;
      options.onUserPreferenceChange?.(next);
      options.onStatus(favorite ? translate('files.favoriteAdded') : translate('files.favoriteRemoved'));
    });
  }

  async function handleDownload(doc: ServerDocumentEntry, parentId: string | null) {
    try {
      await getDocument(doc.id, doc.title);
      const visits = await rememberVisit(options.getScope(), documentToRecord(doc, parentId));
      options.onVisitRecorded?.(visits);
    } catch (err) {
      if (isAccessDeniedError(err)) {
        documentAccessDenied = { name: doc.title, id: doc.id, accessedAt: Date.now() };
      } else {
        options.onError(formatUserFacingError(err));
      }
    }
  }

  async function handleDownloadFolder(folder: ServerDirectoryEntry) {
    if (isBusy()) return;
    setBusy(true);
    try {
      await options.downloadDirectoryItems(
        [{ id: folder.id, name: folder.name, kind: 'directory' }],
        folder.name || translate('tasks.folderBatch'),
        folder.id,
      );
    } catch (err) {
      options.onError(formatUserFacingError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSingle(
    kind: 'folder' | 'document',
    item: ServerDirectoryEntry | ServerDocumentEntry,
    refreshContext?: unknown,
  ) {
    await runFileAction(async () => {
      if (kind === 'folder') {
        await deleteDirectory((item as ServerDirectoryEntry).id);
      } else {
        await deleteDocument((item as ServerDocumentEntry).id);
      }
      options.onStatus(translate('files.deleted'));
      await options.onRefresh?.({ kind: 'delete', context: refreshContext });
    });
  }

  async function handleRenameDocument(doc: ServerDocumentEntry, refreshContext?: unknown) {
    const next = await dialogStore.prompt({
      title: translate('files.rename'),
      message: translate('files.renamePrompt'),
      defaultValue: doc.title,
      confirmLabel: translate('common.save'),
      cancelLabel: translate('common.cancel'),
    });
    if (next === null || !next.trim() || next.trim() === doc.title) return;
    await runFileAction(async () => {
      await renameDocument(doc.id, next.trim());
      options.onStatus(translate('files.renamed'));
      await options.onRefresh?.({ kind: 'rename', context: refreshContext });
    });
  }

  async function handleRenameFolder(folder: ServerDirectoryEntry, refreshContext?: unknown) {
    const next = await dialogStore.prompt({
      title: translate('files.rename'),
      message: translate('files.renamePrompt'),
      defaultValue: folder.name,
      confirmLabel: translate('common.save'),
      cancelLabel: translate('common.cancel'),
    });
    if (next === null || !next.trim() || next.trim() === folder.name) return;
    await runFileAction(async () => {
      await renameDirectory(folder.id, next.trim());
      options.onStatus(translate('files.renamed'));
      await options.onRefresh?.({ kind: 'rename', context: refreshContext });
    });
  }

  function openMoveTargetDialog(params: {
    objectType: ServerObjectType;
    objectId: string;
    objectName: string;
    originalParentId: string | null;
    excludedDirectoryIds?: string[];
    location?: FileObjectMoveLocation;
    refreshContext?: unknown;
  }) {
    const location = params.location ?? options.getDefaultMoveLocation?.() ?? {
      initialFolderId: null,
      navigationRootId: null,
      initialBreadcrumb: [],
    };
    moveTargetDialog = {
      objectType: params.objectType,
      objectId: params.objectId,
      objectName: params.objectName,
      originalParentId: normalizeDirectoryId(params.originalParentId),
      initialFolderId: location.initialFolderId,
      navigationRootId: location.navigationRootId,
      initialBreadcrumb: location.initialBreadcrumb,
      excludedDirectoryIds: params.excludedDirectoryIds ?? [],
      saving: false,
      refreshContext: params.refreshContext,
    };
  }

  async function handleMoveToTarget(targetFolderId: string | null) {
    if (!moveTargetDialog) return;
    const dialog = moveTargetDialog;
    const target = normalizeDirectoryId(targetFolderId);

    if (dialog.objectType === 'directory' && target === dialog.objectId) {
      options.onError(translate('files.moveSelfError'));
      return;
    }

    moveTargetDialog = { ...dialog, saving: true };

    try {
      if (dialog.objectType === 'document') {
        await moveDocument(dialog.objectId, target);
      } else {
        await moveDirectory(dialog.objectId, target);
      }
      moveTargetDialog = null;
      options.onStatus(translate('files.moved'));
      await options.onRefresh?.({
        kind: 'move',
        targetFolderId: target,
        originalParentId: dialog.originalParentId,
        context: dialog.refreshContext,
      });
    } catch (err) {
      options.onError(formatUserFacingError(err));
      moveTargetDialog = { ...dialog, saving: false };
    }
  }

  async function handleDocumentProperties(doc: ServerDocumentEntry) {
    await runFileAction(async () => {
      const info = await getDocumentInfo(doc.id);
      detailTitle = translate('files.documentDetails');
      detailRows = [
        { label: translate('files.documentId'), value: info.document_id ?? doc.id },
        { label: translate('files.documentTitle'), value: info.title ?? doc.title },
        { label: translate('files.size'), value: formatBytes(info.size ?? doc.size) },
        { label: translate('files.created'), value: formatDate(info.created_time ?? null) },
        { label: translate('files.modified'), value: formatDate(info.last_modified ?? doc.last_modified) },
        { label: translate('files.parentId'), value: info.parent_id ?? '-' },
        { label: translate('files.creator'), value: info.metadata?.creator ?? '-' },
        { label: translate('files.lastModifiedBy'), value: info.metadata?.last_modified_by ?? '-' },
        { label: translate('files.tags'), value: formatList(info.metadata?.tags) },
      ];
    });
  }

  async function handleFolderProperties(folder: ServerDirectoryEntry) {
    await handleDirectoryProperties(folder.id, folder.name, folder.created_time);
  }

  async function handleDirectoryProperties(
    directoryId: string,
    fallbackName: string,
    fallbackCreatedTime: number | null,
  ) {
    await runFileAction(async () => {
      const info = await getDirectoryInfo(directoryId);
      detailTitle = translate('files.directoryDetails');
      detailRows = [
        { label: translate('files.directoryId'), value: info.directory_id ?? directoryId },
        { label: translate('files.directoryName'), value: info.name ?? fallbackName },
        { label: translate('files.childCount'), value: String(info.count_of_child ?? '-') },
        { label: translate('files.created'), value: formatDate(info.created_time ?? fallbackCreatedTime) },
        { label: translate('files.parentId'), value: info.parent_id ?? '-' },
      ];
    });
  }

  async function handleEditDocumentTags(doc: ServerDocumentEntry, refreshContext?: unknown) {
    if (!hasEffectiveOp(doc.effective_mask, EFFECTIVE_OP.READ_METADATA)) {
      documentTagsDialog = {
        documentId: doc.id,
        title: doc.title,
        tags: [],
        refreshContext,
      };
      return;
    }
    await runFileAction(async () => {
      const info = await getDocumentInfo(doc.id);
      documentTagsDialog = {
        documentId: doc.id,
        title: info.title ?? doc.title,
        tags: normalizeTags(info.metadata?.tags ?? []),
        refreshContext,
      };
    });
  }

  async function refreshDocumentTagsEditorData() {
    if (!documentTagsDialog) return { items: [], selected: [] };
    const info = await getDocumentInfo(documentTagsDialog.documentId);
    const tags = normalizeTags(info.metadata?.tags ?? []);
    documentTagsDialog = {
      ...documentTagsDialog,
      title: info.title ?? documentTagsDialog.title,
      tags,
    };
    return {
      items: tags.map((tag) => ({ id: tag, label: tag })),
      selected: tags,
    };
  }

  async function saveDocumentTags(selected: string[]) {
    if (!documentTagsDialog) return;
    const dialog = documentTagsDialog;
    const tags = normalizeTags(selected);
    await setDocumentTags(dialog.documentId, tags);
    options.onStatus(translate('files.tagsUpdated', { values: { name: dialog.title } }));
    documentTagsDialog = null;
    await options.onRefresh?.({ kind: 'tags', context: dialog.refreshContext });
  }

  function openBatchAccessRules(
    targets: BatchRulesTarget[],
    contextItemKey: string | null = null,
    refreshContext?: unknown,
    focusedItemKey: string | null = null,
  ) {
    if (
      !targets.length
      || isBusy()
      || (options.canOpenBatchAccessRules && !options.canOpenBatchAccessRules())
    ) {
      return;
    }
    const session = options.getSessionContext();
    batchAccessRulesDialog = {
      targets,
      identity: { server: session.server, userId: session.userId },
      initialTemplateKey: accessRulesTemplateKey(targets, focusedItemKey, contextItemKey),
      refreshContext,
    };
    setBusy(true);
  }

  function batchAccessRulesGuard(): BatchRulesProblem | null {
    if (!batchAccessRulesDialog) return { kind: 'stopped' };
    const session = options.getSessionContext();
    return batchRulesSessionProblem(batchAccessRulesDialog.identity, {
      server: session.server,
      userId: session.userId,
      loggedIn: session.loggedIn,
      connected: session.connected,
      lockdown: session.lockdown,
      bypassLockdown: session.permissions.includes('bypass_lockdown'),
    });
  }

  function closeBatchAccessRules() {
    batchAccessRulesDialog = null;
    setBusy(false);
  }

  async function refreshAfterBatchAccessRules() {
    if (batchAccessRulesGuard()) return;
    const context = batchAccessRulesDialog!.refreshContext;
    const loaded = await options.onRefresh?.({ kind: 'access-rules', context });
    if (loaded === false) {
      throw new Error(translate('files.batchRules.refreshFailed'));
    }
    await options.onAfterAccessRulesRefresh?.();
  }

  async function handleSetAccessRules(
    objectType: ServerObjectType,
    objectId: string,
    objectName: string,
    effectiveMask?: number | null,
    refreshContext?: unknown,
  ) {
    if (objectType === 'directory') {
      openBatchAccessRules(
        [
          {
            objectType,
            objectId,
            name: objectName,
            ...(typeof effectiveMask === 'number' ? { effectiveMask } : {}),
          },
        ],
        null,
        refreshContext,
      );
      return;
    }
    if (!canReadDacl(effectiveMask) && canWriteDacl(effectiveMask)) {
      accessRulesDialog = {
        title: translate('files.ruleManagerTitle', { values: { name: objectName } }),
        objectType,
        objectId,
        dacl: 'inherit on;\n',
        annotatedDacl: null,
        fingerprint: null,
        readOnly: false,
        saving: false,
        serverDiagnostics: [],
        refreshContext,
      };
      return;
    }
    await runFileAction(async () => {
      const current = await getNodeDacl(objectType, objectId, true);
      const resolvedMask = typeof current.effective_mask === 'number'
        ? current.effective_mask
        : effectiveMask;
      accessRulesDialog = {
        title: translate('files.ruleManagerTitle', { values: { name: objectName } }),
        objectType,
        objectId,
        dacl: current.dacl ?? '',
        annotatedDacl: current.annotated_dacl ?? null,
        fingerprint: current.fingerprint ?? null,
        readOnly: !canWriteDacl(resolvedMask),
        saving: false,
        serverDiagnostics: [],
        refreshContext,
      };
    });
  }

  async function handleSaveAccessRules(dacl: string, _intent?: 'ok' | 'apply') {
    if (!accessRulesDialog) return;
    const dialog = accessRulesDialog;
    accessRulesDialog = { ...dialog, saving: true, serverDiagnostics: [] };

    const commitDacl = async (allowSelfLockout: boolean) => {
      const result = await setNodeDacl(dialog.objectType, dialog.objectId, dacl, allowSelfLockout);
      const warningDiags = result.diagnostics?.filter((d) => d.severity !== 'error') ?? [];
      if (warningDiags.length > 0) {
        notificationStore.warning(warningDiags.map((d) => d.message).join('; '));
      }
      accessRulesDialog = null;
      options.onStatus(translate('files.accessRulesSaved'));
      await options.onRefresh?.({ kind: 'access-rules', context: dialog.refreshContext });
    };

    try {
      await commitDacl(false);
    } catch (err) {
      const parsed = parseCaclSaveError(err);
      if (parsed?.isSelfLockout) {
        const confirmed = await dialogStore.confirm({
          title: translate('files.cacl.selfLockoutTitle'),
          message: translate('files.cacl.selfLockoutMessage'),
          confirmLabel: translate('files.cacl.selfLockoutConfirm'),
          cancelLabel: translate('common.cancel'),
          danger: true,
        });
        if (!confirmed) {
          accessRulesDialog = {
            ...dialog,
            dacl,
            saving: false,
            serverDiagnostics: parsed.diagnostics,
          };
          return;
        }
        try {
          await commitDacl(true);
          return;
        } catch (retryErr) {
          const retryParsed = parseCaclSaveError(retryErr);
          options.onError(formatUserFacingError(retryErr));
          accessRulesDialog = {
            ...dialog,
            dacl,
            saving: false,
            serverDiagnostics: retryParsed?.diagnostics ?? [],
          };
          return;
        }
      }
      if (!parsed || parsed.diagnostics.length === 0) {
        options.onError(formatUserFacingError(err));
      }
      accessRulesDialog = {
        ...dialog,
        dacl,
        saving: false,
        serverDiagnostics: parsed?.diagnostics ?? [],
      };
    }
  }

  async function handleUploadNewVersion(doc: ServerDocumentEntry, refreshContext?: unknown) {
    let selected: string | null;
    try {
      selected = await open({
        multiple: false,
        directory: false,
        pickerMode: 'document',
        fileAccessMode: 'scoped',
        title: translate('files.selectRevisionFile'),
      });
    } catch (err) {
      const message = formatUserFacingError(err);
      if (!isPickerCancel(message)) {
        options.onError(message);
      }
      return;
    }
    if (!selected || Array.isArray(selected)) return;

    await runFileAction(async () => {
      uploadProgress = {
        documentId: doc.id,
        taskId: '',
        currentBytes: 0,
        totalBytes: 0,
        progress: 0,
      };
      try {
        notificationStore.info(translate('files.uploadRevisionStarted'), 2500);
        await uploadNewRevision(doc.id, selected);
        await options.onRefresh?.({ kind: 'revision', context: refreshContext });
        if (revisionsDialog?.documentId === doc.id) {
          const result = await listRevisions(doc.id);
          revisionsDialog = {
            ...revisionsDialog,
            entries: result.revisions,
            effectiveMask: result.effective_mask ?? revisionsDialog.effectiveMask,
          };
        }
      } finally {
        uploadProgress = null;
      }
    });
  }

  async function handleViewRevisions(doc: ServerDocumentEntry, refreshContext?: unknown) {
    await runFileAction(async () => {
      const result = await listRevisions(doc.id);
      revisionsDialog = {
        title: translate('files.revisionsFor', { values: { name: doc.title } }),
        documentId: doc.id,
        filename: doc.title,
        entries: result.revisions,
        effectiveMask: result.effective_mask ?? doc.effective_mask ?? null,
        refreshContext,
      };
    });
  }

  async function refreshRevisionsDialog() {
    if (!revisionsDialog) return;
    const result = await listRevisions(revisionsDialog.documentId);
    revisionsDialog = {
      ...revisionsDialog,
      entries: result.revisions,
      effectiveMask: result.effective_mask ?? revisionsDialog.effectiveMask,
    };
  }

  function canDownloadRevision(revision: RevisionEntry): boolean {
    return canDownloadRevisionMask(
      revisionsDialog?.effectiveMask,
      Boolean(revision.is_current),
    );
  }

  async function handleDownloadRevision(revision: RevisionEntry) {
    if (!revisionsDialog) return;
    await runFileAction(async () => {
      await getRevision(
        revision.id,
        revisionsDialog!.filename,
        revision.is_current ?? false,
      );
      options.onStatus(translate('files.revisionDownloaded'));
    });
  }

  async function handleSetCurrentRevision(revision: RevisionEntry) {
    if (!revisionsDialog || revision.is_current) return;
    const dialog = revisionsDialog;
    await runFileAction(async () => {
      await setCurrentRevision(dialog.documentId, revision.id);
      await refreshRevisionsDialog();
      await options.onRefresh?.({ kind: 'revision', context: dialog.refreshContext });
      options.onStatus(translate('files.setCurrentRevisionSuccess'));
    });
  }

  async function handleDeleteRevision(revision: RevisionEntry) {
    if (!revisionsDialog || revision.is_current) return;
    const dialog = revisionsDialog;
    if (!(await dialogStore.confirm({
      title: translate('files.deleteRevision'),
      message: translate('files.deleteRevisionConfirm', {
        values: { revision: shortIdentifier(revision.id) },
      }),
      confirmLabel: translate('common.delete'),
      cancelLabel: translate('common.cancel'),
      danger: true,
    }))) return;

    await runFileAction(async () => {
      await deleteRevision(revision.id);
      await refreshRevisionsDialog();
      await options.onRefresh?.({ kind: 'revision', context: dialog.refreshContext });
      options.onStatus(translate('files.deleteRevisionSuccess'));
    });
  }

  function getDocumentContextMenuItems(
    doc: ServerDocumentEntry,
    config: {
      parentId: string | null;
      includeShortcuts?: boolean;
      canOpenParentDirectory?: boolean;
      onOpenParentDirectory?: (doc: ServerDocumentEntry, parentId: string | null) => void | Promise<void>;
      moveLocation?: FileObjectMoveLocation;
      refreshContext?: unknown;
    },
  ): ContextMenuItem[] {
    return buildDocumentContextMenuItems({
      doc,
      parentId: config.parentId,
      userPreference,
      translate,
      includeShortcuts: config.includeShortcuts,
      canOpenParentDirectory: config.canOpenParentDirectory,
      handlers: {
        onOpenParentDirectory: config.onOpenParentDirectory,
        onDownload: handleDownload,
        onToggleFavorite: handleToggleFavorite,
        onRename: (entry) => handleRenameDocument(entry, config.refreshContext),
        onMove: (entry, originalParentId) =>
          openMoveTargetDialog({
            objectType: 'document',
            objectId: entry.id,
            objectName: entry.title,
            originalParentId,
            location: config.moveLocation,
            refreshContext: config.refreshContext,
          }),
        onDelete: (entry) => handleDeleteSingle('document', entry, config.refreshContext),
        onAccessRules: (entry) =>
          handleSetAccessRules('document', entry.id, entry.title, entry.effective_mask, config.refreshContext),
        onEditTags: (entry) => handleEditDocumentTags(entry, config.refreshContext),
        onUploadNewVersion: (entry) => handleUploadNewVersion(entry, config.refreshContext),
        onViewRevisions: (entry) => handleViewRevisions(entry, config.refreshContext),
        onProperties: handleDocumentProperties,
      },
    });
  }

  function getDirectoryContextMenuItems(
    folder: ServerDirectoryEntry,
    config: {
      parentId: string | null;
      includeShortcuts?: boolean;
      onOpen: (folder: ServerDirectoryEntry) => void | Promise<void>;
      moveLocation?: FileObjectMoveLocation;
      refreshContext?: unknown;
    },
  ): ContextMenuItem[] {
    return buildDirectoryContextMenuItems({
      folder,
      parentId: config.parentId,
      userPreference,
      batchBusy: isBusy(),
      translate,
      includeShortcuts: config.includeShortcuts,
      handlers: {
        onOpen: config.onOpen,
        onDownload: handleDownloadFolder,
        onToggleFavorite: handleToggleFavorite,
        onRename: (entry) => handleRenameFolder(entry, config.refreshContext),
        onMove: (entry, originalParentId) =>
          openMoveTargetDialog({
            objectType: 'directory',
            objectId: entry.id,
            objectName: entry.name,
            originalParentId,
            excludedDirectoryIds: [entry.id],
            location: config.moveLocation,
            refreshContext: config.refreshContext,
          }),
        onDelete: (entry) => handleDeleteSingle('folder', entry, config.refreshContext),
        onAccessRules: (entry) =>
          handleSetAccessRules('directory', entry.id, entry.name, entry.effective_mask, config.refreshContext),
        onProperties: handleFolderProperties,
      },
    });
  }

  return {
    get userPreference() { return userPreference; },
    setUserPreference,
    reloadUserPreference,
    startUploadProgressListener,
    dispose,
    get documentAccessDenied() { return documentAccessDenied; },
    set documentAccessDenied(value) { documentAccessDenied = value; },
    get detailTitle() { return detailTitle; },
    set detailTitle(value) { detailTitle = value; },
    get detailRows() { return detailRows; },
    set detailRows(value) { detailRows = value; },
    get accessRulesDialog() { return accessRulesDialog; },
    set accessRulesDialog(value) { accessRulesDialog = value; },
    get batchAccessRulesDialog() { return batchAccessRulesDialog; },
    set batchAccessRulesDialog(value) { batchAccessRulesDialog = value; },
    get moveTargetDialog() { return moveTargetDialog; },
    set moveTargetDialog(value) { moveTargetDialog = value; },
    get revisionsDialog() { return revisionsDialog; },
    set revisionsDialog(value) { revisionsDialog = value; },
    get documentTagsDialog() { return documentTagsDialog; },
    set documentTagsDialog(value) { documentTagsDialog = value; },
    get uploadProgress() { return uploadProgress; },
    get revisionRows() { return revisionRows; },
    get revisionGraphWidth() { return revisionGraphWidth; },
    get canSetCurrentRevision() { return canSetCurrentRevision; },
    get canDeleteRevision() { return canDeleteRevision; },
    get hasOpenDialog() { return hasOpenDialog; },
    canDownloadRevision,
    handleDownload,
    handleDownloadFolder,
    handleToggleFavorite,
    handleDeleteSingle,
    handleRenameDocument,
    handleRenameFolder,
    openMoveTargetDialog,
    handleMoveToTarget,
    handleDocumentProperties,
    handleFolderProperties,
    handleDirectoryProperties,
    handleEditDocumentTags,
    refreshDocumentTagsEditorData,
    saveDocumentTags,
    openBatchAccessRules,
    batchAccessRulesGuard,
    closeBatchAccessRules,
    refreshAfterBatchAccessRules,
    handleSetAccessRules,
    handleSaveAccessRules,
    handleUploadNewVersion,
    handleViewRevisions,
    handleDownloadRevision,
    handleSetCurrentRevision,
    handleDeleteRevision,
    getDocumentContextMenuItems,
    getDirectoryContextMenuItems,
  };
}

export type FileObjectActions = ReturnType<typeof createFileObjectActions>;

export function canOpenSearchParentDirectory(
  parentId: string | null | undefined,
  resolutions?: Readonly<Record<string, ParentDirectoryResolution>>,
): boolean {
  if (!resolutions) return true;
  return resolutions[normalizeSearchParentId(parentId)]?.status !== 'inaccessible';
}

/** Context menu state and handlers for search result rows (directories and documents). */
export function createSearchContextMenu(
  actions: FileObjectActions,
  handlers: {
    onOpenDirectory: (folder: ServerDirectoryEntry) => void | Promise<void>;
    onOpenDocumentParent: (doc: ServerDocumentEntry, parentId: string | null) => void | Promise<void>;
    getParentDirectoryResolutions?: () => Readonly<Record<string, ParentDirectoryResolution>>;
  },
) {
  let state = $state<{
    open: boolean;
    x: number;
    y: number;
    kind: 'folder' | 'document' | null;
    item: ServerDirectoryEntry | ServerDocumentEntry | null;
    parentId: string | null;
    sourceElement: HTMLElement | null;
  }>({
    open: false,
    x: 0,
    y: 0,
    kind: null,
    item: null,
    parentId: null,
    sourceElement: null,
  });

  const items = $derived.by<ContextMenuItem[]>(() => {
    if (!state.kind || !state.item) return [];
    if (state.kind === 'document') {
      return actions.getDocumentContextMenuItems(state.item as ServerDocumentEntry, {
        parentId: state.parentId,
        includeShortcuts: false,
        canOpenParentDirectory: canOpenSearchParentDirectory(
          state.parentId,
          handlers.getParentDirectoryResolutions?.(),
        ),
        onOpenParentDirectory: handlers.onOpenDocumentParent,
      });
    }
    return actions.getDirectoryContextMenuItems(state.item as ServerDirectoryEntry, {
      parentId: state.parentId,
      includeShortcuts: false,
      onOpen: handlers.onOpenDirectory,
    });
  });

  function hide() {
    state = {
      open: false,
      x: 0,
      y: 0,
      kind: null,
      item: null,
      parentId: null,
      sourceElement: null,
    };
  }

  function showDirectory(e: MouseEvent | KeyboardEvent, directory: SearchDirectoryEntry) {
    e.preventDefault();
    state = {
      open: true,
      ...keyboardMenuAnchor(e),
      kind: 'folder',
      item: searchDirectoryToEntry(directory),
      parentId: normalizeDirectoryId(directory.parent_id),
    };
  }

  function showDocument(e: MouseEvent | KeyboardEvent, doc: SearchDocumentEntry) {
    e.preventDefault();
    state = {
      open: true,
      ...keyboardMenuAnchor(e),
      kind: 'document',
      item: searchDocumentToEntry(doc),
      parentId: normalizeDirectoryId(doc.parent_id),
    };
  }

  return {
    get open() { return state.open; },
    get x() { return state.x; },
    get y() { return state.y; },
    get sourceElement() { return state.sourceElement; },
    get items() { return items; },
    hide,
    showDirectory,
    showDocument,
  };
}
