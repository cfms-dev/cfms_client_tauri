import { _ as t } from 'svelte-i18n';
import { onMount, tick, untrack } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { listen, type UnlistenFn } from '#lib/shared/platform/native-events.ts';
import { getCurrentWebview } from '#lib/shared/platform/native-webview.ts';
import { open } from '#lib/shared/platform/native-dialog.ts';
import {
  listDirectory,
  listDirectoryPage,
  classifyUploadPath,
  inspectUploadDirectoryConflicts,
  createDirectory,
  deleteDirectory,
  deleteDocument,
  getDirectoryInfo,
  getDocument,
  getDocumentInfo,
  moveDirectory,
  moveDocument,
  resolveNodeTarget,
  type ListDirectoryResponse,
  type DirectoryFileConflictResolution,
  type SearchDirectoryEntry,
  type SearchDocumentEntry,
  type UploadConflictStrategy,
  type UploadEnqueueRequest,
  type UploadTaskDto,
} from '#lib/api.ts';
import type { ServerDirectoryEntry, ServerDocumentEntry } from '#lib/api.ts';
import { type BatchRulesTarget } from '#lib/features/access/batch-access-rules.ts';
import {
  canAccessDacl,
  canWriteDacl,
  EFFECTIVE_OP,
  hasAllEffectiveOps,
  hasEffectiveOp,
  requiredMoveDestinationMask,
} from '#lib/features/access/effective-permissions.ts';
import {
  canOpenSearchParentDirectory,
  createFileObjectActions,
  type FileObjectMoveLocation,
  type FileObjectRefreshEvent,
} from '#lib/features/files/file-object-actions.svelte.ts';
import {
  searchDirectoryToEntry,
  searchDocumentToEntry,
} from '#lib/features/files/file-object-context-menu.ts';

import { type FileTableDragItems, type FileTableRow, type FileTableViewportAnchor } from '#lib/features/files/FileTable.svelte';
import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
import { dialogStore } from '#lib/shared/ui/dialogs.svelte.ts';
import { pickDirectory, type SelectedDirectory } from '#lib/shared/platform/directory-picker.ts';
import { normalizeDirectoryId, ROOT_DIRECTORY_ID, sameDirectoryId, type DirectoryBreadcrumbSegment } from '#lib/features/files/file-browser.ts';
import {
  directoryToRecord,
  type FilePreferenceScope,
  rememberVisit,
} from '#lib/features/files/file-preferences.ts';
import {
  formatBytes,
  formatDate,
  isPickerCancel,
} from '#lib/shared/format/values.ts';
import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
import {
  fileManagerNavigationStore,
  recordDirectoryVisit,
  resolveDirectoryVisit,
  directoryHistoryTarget,
  type DirectoryNavigationTimeline,
  type DirectoryNavigationSnapshot,
} from '#lib/features/files/file-manager-navigation.ts';
import type { SortDirection, SortField } from '#lib/features/files/sorting.ts';
import { createProgressiveDirectorySorter, type ProgressiveDirectorySorter, type ProgressiveSortSnapshot } from '#lib/features/files/sort-worker-client.ts';
import { DIRECTORY_PAGE_SIZE } from '#lib/features/files/progressive-listing.ts';
import { DirectoryLoadController, DirectoryRequestTimeoutError } from '#lib/features/files/directory-load-controller.ts';
import { DirectoryRefreshController } from '#lib/features/files/directory-refresh-controller.ts';
import { canSearchFiles } from '#lib/features/files/search-permissions.ts';
import {
  toSearchResultRows,
  type SearchResultRow,
} from '#lib/features/files/search-grouping.ts';
import {
  createSearchPreviewController,
} from '#lib/features/files/search-preview-controller.svelte.ts';
import {
  createServerSearchController,
} from '#lib/features/files/server-search-controller.svelte.ts';
import { isAccessDeniedError, serverErrorStatus } from '#lib/api/server-errors.ts';
import { isUnavailableLocation, resolveJumpDocument, type JumpDocument } from '#lib/features/files/object-jump.ts';
import {
  FILE_SHORTCUTS,
  isFindShortcut,
  registerKeyboardCommands,
  keyboardMenuAnchor,
} from '#lib/shared/ui/keyboard.ts';
import { isAndroidTreeUri, uploadDisplayName } from '#lib/shared/platform/upload-names.ts';
import {
  createUploadConflictResolver,
  partitionUploadConflicts,
  type UploadCandidate,
  type UploadConflictAction,
  type UploadConflictDecision,
} from '#lib/features/files/upload-conflicts.ts';
import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
import { knownAbsoluteNodePath, type ResolvedNodePathSegment } from '#lib/features/files/node-path.ts';
import type { IconName } from '#lib/shared/ui/icons.ts';
import type { CommandAction, FileDetailModel } from '#lib/features/files/explorer-types.ts';
import {
  fileSelectionKey,
  isAllVisibleSelected,
  parseFileSelectionKey,
  selectedDocumentSize as sumDocumentSelectionSize,
  selectFileRangeByIndex,
} from '#lib/features/files/file-selection.ts';
import { isMobilePlatform } from '#lib/shared/platform/platform.ts';
import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { floatingProgressStore } from "#lib/shared/notifications/progress.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
import { uploadStore } from "#lib/features/transfers/upload-state.svelte.ts";
import { startDirectoryDownload } from '#lib/features/transfers/directory-download-controller.ts';
import { fromStore } from 'svelte/store';

export type { SearchResultRow };

export type PendingUploadConflict = UploadCandidate & {
  directoryPath?: string;
  relativePath?: string;
};

export type DirectoryLoadPhase = 'idle' | 'initial-loading' | 'loading-more' | 'complete' | 'partial-error';

export type DirectoryAccessDeniedState = {
  folderId: string | null;
  returnNavigation: DirectoryNavigationSnapshot;
};

export type DirectoryRefreshTarget = FilePreferenceScope & { folderId: string | null };

export type FileListIndex = {
  folderById: Map<string, ServerDirectoryEntry>;
  documentById: Map<string, ServerDocumentEntry>;
  folderIds: string[];
  documentIds: string[];
  keyToIndex: Map<string, number>;
  documentSizeById: Map<string, number>;
  totalDocumentSize: number;
};

/** Per-view workflow; reusable business rules live in features. */
export function createFileWorkspace() {
  const translator = fromStore(t);

  const SORT_FIELDS: SortField[] = ['name', 'modified', 'size'];

  let currentFolderId = $state<string | null>(null);

  let folders = $state<ServerDirectoryEntry[]>([]);

  let documents = $state<ServerDocumentEntry[]>([]);

  let parentId = $state<string | null>(null);

  let currentDirectoryEffectiveMask = $state<number | null>(null);

  let loading = $state(false);

  let directoryLoadPhase = $state<DirectoryLoadPhase>('idle');

  let directoryLoadError = $state<string | null>(null);

  let directoryLoadedCount = $state(0);

  let directoryNextCursor = $state<string | null>(null);

  let directoryAccessDenied = $state<DirectoryAccessDeniedState | null>(null);

  let fileTableResetKey = $state(0);

  let error = $state<string | null>(null);

  let status = $state<string | null>(null);



  let searchQuery = $state('');

  let searchInput = $state<HTMLInputElement | null>(null);

  let searchViewInput = $state<HTMLInputElement | null>(null);

  let searchPreviewRoot = $state<HTMLDivElement | null>(null);

  let searchPreviewPanelStyle = $state('');

  let searchPreviewListMaxHeight = $state('min(364px, 52vh)');

  let searchBoxFocused = $state(false);

  let searchPreviewDismissed = $state(false);

  let navigationRootId = $state<string | null>(null);

  let navigationRootLabel = $state<string | null>(null);

  let navigationStateReady = $state(false);

  let navigationScope = $state<FilePreferenceScope | null>(null);

  let navigationTimeline = $state<DirectoryNavigationTimeline>({ entries: [], cursor: -1 });

  let navigationBusy = $state(false);

  let batchBusy = $state(false);

  let dropMoveBusy = $state(false);

  let selectMode = $state(false);

  let selectedFolderIds = $state<Set<string>>(new Set());

  let selectedDocumentIds = $state<Set<string>>(new Set());

  let selectedDocumentSize = $state(0);

  let selectionRevision = $state(0);

  let sortField = $state<SortField>('name');

  let sortDirection = $state<SortDirection>('asc');

  let sortRevision = 0;

  let directoryGeneration = 0;

  let activeDirectoryReturnNavigation: DirectoryNavigationSnapshot | null = null;

  const directoryLoader = new DirectoryLoadController(listDirectoryPage);

  let directorySorter: ProgressiveDirectorySorter | null = null;

  const directoryRefresh = new DirectoryRefreshController(
    listDirectoryPage,
    applyBackgroundDirectory,
    handleBackgroundDirectoryError,
  );

  let refreshLocation: DirectoryRefreshTarget | null = null;

  let refreshErrorNotification: number | null = null;

  let fileTable: {
    captureViewportAnchor: () => FileTableViewportAnchor | null;
    restoreViewportAnchor: (index: number, offset: number) => Promise<void>;
    revealRow: (selectionKey: string, focus?: boolean) => Promise<boolean>;
  } | null = null;

  let fileListIndex = $state<FileListIndex>(createFileListIndex([], []));

  let resolveFirstDirectorySnapshot: ((value: boolean) => void) | null = null;

  let firstDirectorySnapshotGeneration = 0;

  let focusedItemKey = $state<string | null>(null);

  let selectionAnchorKey = $state<string | null>(null);

  let coarsePointer = $state(false);

  let marqueeSelectionEnabled = $state(false);

  let detailsOpen = $state(false);

  let detailModel = $state<FileDetailModel | null>(null);

  let detailRequestId = 0;

  let addressBar = $state<{
    beginEdit: () => Promise<void>;
    finishEdit: () => void;
  } | null>(null);

  let addressLookupBusy = $state(false);

  let addressLookupError = $state<string | null>(null);

  let addressLookupRunId = 0;

  let pendingAddressDocument = $state<{
    id: string;
    label: string;
    parentId: string | null;
  } | null>(null);

  let contextMenu = $state<{
    open: boolean;
    x: number;
    y: number;
    kind: 'folder' | 'document' | 'selection' | 'current-directory' | null;
    item: ServerDirectoryEntry | ServerDocumentEntry | null;
    parentId?: string | null;
    fromSearch?: boolean;
    targetKey?: string;
    sourceElement: HTMLElement | null;
  }>({ open: false, x: 0, y: 0, kind: null, item: null, sourceElement: null });

  let batchMoveDialog = $state<{
    excludedDirectoryIds: string[];
    saving: boolean;
  } | null>(null);

  let searchPreviewActiveIndex = $state(-1);

  let searchPreviewPositionFrame: number | null = null;

  let searchDeniedByServer = $state(false);

  let previousPermissionSnapshotRevision = -1;

  let dragUploadActive = $state(false);

  let dragUploadDepth = $state(0);

  let nativeDragDropAvailable = false;

  let lastDropBatchSignature = '';

  let lastDropBatchAt = 0;

  let navHistory = $state<Array<{ label: string; id: string }>>([]);

  function captureDirectoryNavigation(): DirectoryNavigationSnapshot {
    return {
      folderId: currentFolderId,
      navigationRootId,
      navigationRootLabel,
      navHistory: navHistory.map((entry) => ({ ...entry })),
    };
  }

  function applyDirectoryNavigation(snapshot: DirectoryNavigationSnapshot) {
    currentFolderId = snapshot.folderId;
    navigationRootId = snapshot.navigationRootId;
    navigationRootLabel = snapshot.navigationRootLabel;
    navHistory = snapshot.navHistory.map((entry) => ({ ...entry }));
  }

  function captureDeniedReturnNavigation(folderId: string | null): DirectoryNavigationSnapshot {
    const snapshot = captureDirectoryNavigation();
    if (!sameDirectoryId(folderId, currentFolderId)) return snapshot;

    if (parentTargetId !== undefined) {
      return {
        ...snapshot,
        folderId: parentTargetId,
        navHistory: navHistory.slice(0, -1),
      };
    }

    if (navigationRootId !== null && sameDirectoryId(currentFolderId, navigationRootId)) {
      return {
        folderId: null,
        navigationRootId: null,
        navigationRootLabel: null,
        navHistory: [],
      };
    }

    return snapshot;
  }

  function isDeniedDirectory(folderId: string | null): boolean {
    return directoryAccessDenied !== null
      && sameDirectoryId(directoryAccessDenied.folderId, normalizeDirectoryId(folderId));
  }

  const breadcrumbSegments = $derived(
    [
      ...(navigationRootId !== null
        ? [{ label: navigationRootLabel ?? shortIdentifier(navigationRootId), path: navigationRootId }]
        : []),
      ...navHistory.map((h) => ({ label: h.label, path: h.id })),
    ],
  );

  const nodeLookupEnabled = $derived(
    serverStateStore.extensionFlags.includes('node_lookup'),
  );

  const knownAddressPath = $derived(
    knownAbsoluteNodePath(
      navigationRootId,
      breadcrumbSegments.map((segment) => segment.label),
    ),
  );

  const moveInitialBreadcrumb = $derived<DirectoryBreadcrumbSegment[]>(
    breadcrumbSegments
      .filter((segment) => segment.path !== ROOT_DIRECTORY_ID)
      .map((segment) => ({ label: segment.label, id: segment.path })),
  );

  const objectActions = createFileObjectActions({
    translate: (key, values) => translator.current(key, values),
    getScope: currentFilePreferenceScope,
    getSessionContext: () => ({
      server: serverStateStore.remoteAddress,
      userId: authStore.userId,
      loggedIn: authStore.isLoggedIn,
      connected: serverStateStore.connected,
      lockdown: serverStateStore.lockdown,
      permissions: authStore.permissions,
    }),
    getDefaultMoveLocation: directoryMoveLocation,
    downloadDirectoryItems: startDirectoryDownload,
    onStatus: (message) => { status = message; },
    onError: (message) => { error = message; },
    onRefresh: handleObjectRefresh,
    onAfterAccessRulesRefresh: loadSelectionDetails,
    getBusy: () => batchBusy,
    setBusy: (value) => { batchBusy = value; },
    canOpenBatchAccessRules: () => searchView.open || !loading,
  });

  const contextMenuItems = $derived.by<ContextMenuItem[]>(() => getContextMenuItems());

  const searchPreviewHasQuery = $derived(searchQuery.trim().length > 0);

  const directorySearchPlaceholder = $derived(
    translator.current('files.directorySearchPlaceholder', { values: { directory: currentDirectoryName() } }),
  );

  const hasSearchPermission = $derived(canSearchFiles(authStore.permissions));

  const canUseServerSearch = $derived(hasSearchPermission && !searchDeniedByServer);

  const searchPreviewController = createSearchPreviewController({
    isEnabled: () => canUseServerSearch,
    getQuery: () => searchQuery,
    onDisabled: () => closeSearchPreview(),
    onPermissionDenied: () => {
      searchDeniedByServer = true;
      closeSearchPreview();
      closeSearchView(false);
      notificationStore.warning(translator.current('files.searchPermissionRequired'), 5000);
    },
  });

  const searchPreviewRows = $derived.by<SearchResultRow[]>(() =>
    toSearchResultRows(searchPreviewController.state.results),
  );

  const searchView = createServerSearchController({
    canSearch: () => canUseServerSearch,
    onEmptyQuery: () => {
      error = translator.current('files.searchQueryRequired');
    },
    onError: (err) => {
      error = formatUserFacingError(err);
    },
    onPermissionDenied: () => {
      searchDeniedByServer = true;
      closeSearchPreview();
      notificationStore.warning(translator.current('files.searchPermissionRequired'), 5000);
    },
  });

  const searchPreviewOpen = $derived(
    canUseServerSearch
    && searchBoxFocused
    && searchPreviewHasQuery
    && !searchPreviewDismissed,
  );

  const parentTargetId = $derived.by<string | null | undefined>(() => {
    if (
      navigationRootId !== null
      && navHistory.length === 0
      && sameDirectoryId(currentFolderId, navigationRootId)
    ) {
      return undefined;
    }

    if (parentId !== null) return parentId;

    const currentHistoryEntry = navHistory[navHistory.length - 1];
    if (currentHistoryEntry && sameDirectoryId(currentFolderId, currentHistoryEntry.id)) {
      return navHistory[navHistory.length - 2]?.id ?? null;
    }

    return undefined;
  });

  const canGoToParent = $derived(directoryAccessDenied !== null || parentTargetId !== undefined);

  $effect(() => {
    if (!status) return;
    notificationStore.success(status);
    status = null;
  });

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  $effect(() => {
    const allowedBySnapshot = hasSearchPermission;
    const snapshotRevision = authStore.permissionSnapshotRevision;
    const deniedByServer = searchDeniedByServer;

    untrack(() => {
      if (allowedBySnapshot && snapshotRevision !== previousPermissionSnapshotRevision) {
        searchDeniedByServer = false;
      }
      previousPermissionSnapshotRevision = snapshotRevision;

      if (allowedBySnapshot && !deniedByServer) return;
      clearSearchPreviewPanelPosition();
      searchView.cancel();
      searchView.closeSearch();
      searchBoxFocused = false;
      searchPreviewDismissed = false;
      searchPreviewController.resetAll();
      searchPreviewActiveIndex = -1;
    });
  });

  $effect(() => {
    if (searchPreviewOpen) {
      queueSearchPreviewPanelPosition();
    } else {
      clearSearchPreviewPanelPosition();
    }
  });

  $effect(() => {
    if (!navigationStateReady || !navigationScope) return;
    fileManagerNavigationStore.rememberTimeline(
      navigationScope.serverAddress,
      navigationScope.userId,
      navigationTimeline,
    );
  });

  $effect(() => {
    const target = captureDirectoryRefreshTarget();
    const blocked = loading || navigationBusy || addressLookupBusy
      || directoryLoadPhase === 'initial-loading' || directoryLoadPhase === 'loading-more';
    untrack(() => {
      if (refreshLocation && !sameRefreshTarget(refreshLocation, target)) {
        directoryRefresh.invalidate();
        clearRefreshErrorNotification();
      }
      refreshLocation = target;
      directoryRefresh.setBlocked(blocked);
    });
  });

  function captureDirectoryRefreshTarget(): DirectoryRefreshTarget {
    return { ...currentFilePreferenceScope(), folderId: currentFolderId };
  }

  function sameRefreshTarget(left: DirectoryRefreshTarget, right: DirectoryRefreshTarget) {
    return sameDirectoryId(left.folderId, right.folderId)
      && left.serverAddress === right.serverAddress && left.userId === right.userId;
  }

  function isCurrentRefreshTarget(target: DirectoryRefreshTarget) {
    return directorySorter !== null && !directoryAccessDenied
      && sameRefreshTarget(target, captureDirectoryRefreshTarget());
  }

  function refreshDirectory(target: DirectoryRefreshTarget): Promise<boolean> {
    if (!isCurrentRefreshTarget(target)) return Promise.resolve(false);
    return directoryRefresh.request(target.folderId, () => isCurrentRefreshTarget(target));
  }

  function clearRefreshErrorNotification() {
    if (refreshErrorNotification !== null) notificationStore.remove(refreshErrorNotification);
    refreshErrorNotification = null;
  }

  function handleBackgroundDirectoryError(folderId: string | null, cause: unknown) {
    if (!sameDirectoryId(folderId, currentFolderId)) return;
    if (isAccessDeniedError(cause)) {
      directoryRefresh.invalidate();
      directoryGeneration = directoryLoader.invalidate();
      clearRefreshErrorNotification();
      clearSelection();
      showDirectoryAccessDenied(folderId, activeDirectoryReturnNavigation ?? captureDirectoryNavigation());
      return;
    }
    clearRefreshErrorNotification();
    const target = captureDirectoryRefreshTarget();
    refreshErrorNotification = notificationStore.warning(
      translator.current('workspace.backgroundRefreshFailed', { values: { error: formatDirectoryLoadError(cause) } }),
      undefined,
      { action: { label: translator.current('common.retry'), onClick: () => { void refreshDirectory(target); } } },
    );
  }

  function applyBackgroundDirectory(listing: ListDirectoryResponse, signal: AbortSignal): Promise<void> {
    const target = captureDirectoryRefreshTarget();
    const generation = directoryGeneration;
    return new Promise((resolve, reject) => {
      let committed = false;
      const cancel = () => { sorter.dispose(); resolve(); };
      const sorter = createProgressiveDirectorySorter((snapshot) => {
        if (committed) {
          handleDirectorySnapshot(snapshot);
          return;
        }
        if (signal.aborted || generation !== directoryGeneration || !isCurrentRefreshTarget(target)) {
          signal.removeEventListener('abort', cancel);
          cancel();
          return;
        }
        if (snapshot.revision !== sortRevision) {
          sorter.resort(generation, sortRevision, sortField, sortDirection);
          return;
        }
        committed = true;
        signal.removeEventListener('abort', cancel);
        directorySorter?.dispose();
        directorySorter = sorter;
        parentId = normalizeDirectoryId(listing.parent_id);
        currentDirectoryEffectiveMask = typeof listing.effective_mask === 'number' ? listing.effective_mask : null;
        directoryLoadError = null;
        clearRefreshErrorNotification();
        handleDirectorySnapshot(snapshot, true);
        resolve();
      }, (cause) => {
        if (committed) handleDirectorySorterError(cause);
        else {
          signal.removeEventListener('abort', cancel);
          sorter.dispose();
          reject(cause);
        }
      });
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) { cancel(); return; }
      sorter.reset(generation, sortRevision, sortField, sortDirection);
      sorter.append(generation, sortRevision, listing.folders, listing.documents, true);
    });
  }

  function createFileListIndex(
    nextFolders: ServerDirectoryEntry[],
    nextDocuments: ServerDocumentEntry[],
  ): FileListIndex {
    const folderById = new Map<string, ServerDirectoryEntry>();
    const documentById = new Map<string, ServerDocumentEntry>();
    const folderIds = new Array<string>(nextFolders.length);
    const documentIds = new Array<string>(nextDocuments.length);
    const keyToIndex = new Map<string, number>();
    const documentSizeById = new Map<string, number>();
    let totalDocumentSize = 0;
    nextFolders.forEach((folder, index) => {
      folderById.set(folder.id, folder);
      folderIds[index] = folder.id;
      keyToIndex.set(fileSelectionKey('folder', folder.id), index);
    });
    nextDocuments.forEach((document, index) => {
      const size = document.size ?? 0;
      documentById.set(document.id, document);
      documentIds[index] = document.id;
      documentSizeById.set(document.id, size);
      keyToIndex.set(fileSelectionKey('document', document.id), nextFolders.length + index);
      totalDocumentSize += size;
    });
    return {
      folderById,
      documentById,
      folderIds,
      documentIds,
      keyToIndex,
      documentSizeById,
      totalDocumentSize,
    };
  }

  function markFilePerformance(name: string) {
    if (typeof performance === 'undefined') return;
    performance.mark(name);
  }

  function handleDirectorySnapshot(snapshot: ProgressiveSortSnapshot, preserveSelection = false) {
    if (snapshot.generation !== directoryGeneration || snapshot.revision !== sortRevision) return;
    const viewportAnchor = directoryLoadedCount > 0 ? fileTable?.captureViewportAnchor() ?? null : null;
    folders = snapshot.folders;
    documents = snapshot.documents;
    fileListIndex = createFileListIndex(snapshot.folders, snapshot.documents);
    if (preserveSelection) {
      commitSelection(
        new Set([...selectedFolderIds].filter((id) => fileListIndex.folderById.has(id))),
        new Set([...selectedDocumentIds].filter((id) => fileListIndex.documentById.has(id))),
      );
      if (focusedItemKey && !fileListIndex.keyToIndex.has(focusedItemKey)) focusedItemKey = null;
      if (selectionAnchorKey && !fileListIndex.keyToIndex.has(selectionAnchorKey)) selectionAnchorKey = null;
    }
    directoryLoadedCount = snapshot.loadedCount;
    loading = false;
    markFilePerformance('files:sort-snapshot-applied');
    if (snapshot.complete) {
      directoryLoadPhase = 'complete';
      directoryNextCursor = null;
      markFilePerformance('files:list-complete');
    } else if (directoryLoadPhase !== 'partial-error') {
      directoryLoadPhase = 'loading-more';
    }
    if (snapshot.loadedCount <= DIRECTORY_PAGE_SIZE) {
      void tick().then(() => markFilePerformance('files:first-batch-visible'));
    }

    if (firstDirectorySnapshotGeneration === snapshot.generation) {
      resolveFirstDirectorySnapshot?.(true);
      resolveFirstDirectorySnapshot = null;
    }
    if (viewportAnchor) {
      const anchorIndex = fileListIndex.keyToIndex.get(viewportAnchor.key);
      if (anchorIndex !== undefined) {
        void tick().then(() => {
          if (snapshot.generation === directoryGeneration && snapshot.revision === sortRevision) {
            return fileTable?.restoreViewportAnchor(anchorIndex, viewportAnchor.offset);
          }
        });
      }
    }
    void revealPendingAddressDocument(snapshot.complete);
  }

  function handleDirectorySorterError(sortError: unknown) {
    directoryLoadError = formatDirectoryLoadError(sortError);
    directoryLoadPhase = 'partial-error';
    loading = false;
    resolveFirstDirectorySnapshot?.(false);
    resolveFirstDirectorySnapshot = null;
  }

  async function continueDirectoryLoad(generation: number, cursor: string | null) {
    if (!cursor || generation !== directoryGeneration) return;
    directoryLoadPhase = 'loading-more';
    directoryNextCursor = cursor;
    const result = await directoryLoader.continue(
      generation,
      currentFolderId,
      cursor,
      DIRECTORY_PAGE_SIZE,
      (pageResponse) => {
        const complete = !pageResponse.has_more;
        directorySorter?.append(
          generation,
          sortRevision,
          pageResponse.folders,
          pageResponse.documents,
          complete,
        );
        if (typeof pageResponse.effective_mask === 'number') {
          currentDirectoryEffectiveMask = pageResponse.effective_mask;
        }
        directoryNextCursor = pageResponse.next_cursor;
      },
    );
    if (result.status !== 'partial-error' || generation !== directoryGeneration) return;
    if (isAccessDeniedError(result.error)) {
      showDirectoryAccessDenied(
        currentFolderId,
        activeDirectoryReturnNavigation ?? captureDirectoryNavigation(),
      );
      return;
    }
    directoryNextCursor = result.cursor;
    directoryLoadError = formatUserFacingError(result.error);
    directoryLoadPhase = 'partial-error';
    directorySorter?.resort(generation, sortRevision, sortField, sortDirection);
  }

  function retryDirectoryLoad() {
    if (directoryLoadPhase !== 'partial-error') return;
    directoryLoadError = null;
    if (directoryNextCursor && directoryLoadedCount > 0) {
      void continueDirectoryLoad(directoryGeneration, directoryNextCursor);
      return;
    }
    void loadDirectory(
      currentFolderId,
      true,
      activeDirectoryReturnNavigation ?? undefined,
    );
  }

  function formatDirectoryLoadError(loadError: unknown) {
    return loadError instanceof DirectoryRequestTimeoutError
      ? translator.current('workspace.directoryRequestTimedOut')
      : formatUserFacingError(loadError);
  }

  function showDirectoryAccessDenied(
    folderId: string | null,
    returnNavigation: DirectoryNavigationSnapshot,
  ) {
    currentFolderId = normalizeDirectoryId(folderId);
    folders = [];
    documents = [];
    fileListIndex = createFileListIndex([], []);
    parentId = null;
    currentDirectoryEffectiveMask = 0;
    directoryLoadedCount = 0;
    directoryNextCursor = null;
    directoryLoadPhase = 'idle';
    loading = false;
    directoryAccessDenied = { folderId: currentFolderId, returnNavigation };
  }

  async function loadDirectory(
    folderId: string | null,
    preserveOnError = false,
    returnNavigation?: DirectoryNavigationSnapshot,
    suppressError?: (cause: unknown) => boolean,
  ): Promise<boolean> {
    if (!directorySorter) return false;
    directoryRefresh.setBlocked(true);
    directoryRefresh.invalidate();
    clearRefreshErrorNotification();
    resolveFirstDirectorySnapshot?.(false);
    resolveFirstDirectorySnapshot = null;
    pendingAddressDocument = null;
    const normalizedFolderId = normalizeDirectoryId(folderId);
    const deniedReturnNavigation = returnNavigation
      ?? (isDeniedDirectory(normalizedFolderId)
        ? directoryAccessDenied!.returnNavigation
        : captureDeniedReturnNavigation(normalizedFolderId));
    const generation = directoryLoader.begin();
    directoryGeneration = generation;
    activeDirectoryReturnNavigation = deniedReturnNavigation;
    const revision = ++sortRevision;
    const previousLoadedCount = directoryLoadedCount;
    const previousNextCursor = directoryNextCursor;
    const previousPhase = directoryLoadPhase;
    const previousFolders = folders;
    const previousDocuments = documents;
    const previousEffectiveMask = currentDirectoryEffectiveMask;
    const previousSelectedFolders = new Set(selectedFolderIds);
    const previousSelectedDocuments = new Set(selectedDocumentIds);
    loading = true;
    directoryLoadPhase = 'initial-loading';
    directoryLoadError = null;
    directoryLoadedCount = 0;
    directoryNextCursor = null;
    fileTableResetKey += 1;
    error = null;
    directoryAccessDenied = null;
    commitSelection(new Set(), new Set());
    try {
      markFilePerformance('files:list-request-start');
      const resp = await directoryLoader.requestPage(generation, normalizedFolderId, null, DIRECTORY_PAGE_SIZE);
      if (!resp || generation !== directoryGeneration) return false;
      directorySorter?.reset(generation, revision, sortField, sortDirection);
      directoryNextCursor = resp.next_cursor;
      const firstSnapshot = new Promise<boolean>((resolve) => {
        firstDirectorySnapshotGeneration = generation;
        resolveFirstDirectorySnapshot = resolve;
      });
      directorySorter?.append(generation, revision, resp.folders, resp.documents, !resp.has_more);
      const firstVisible = await firstSnapshot;
      if (!firstVisible || generation !== directoryGeneration) return false;
      currentFolderId = normalizedFolderId;
      parentId = normalizeDirectoryId(resp.parent_id);
      currentDirectoryEffectiveMask = typeof resp.effective_mask === 'number' ? resp.effective_mask : null;
      if (resp.has_more) {
        if (!resp.next_cursor) throw new Error('Directory page reported more items without a cursor.');
        void continueDirectoryLoad(generation, resp.next_cursor);
      }
      return true;
    } catch (e) {
      if (generation !== directoryGeneration) return false;
      if (suppressError?.(e)) {
        if (preserveOnError) {
          folders = previousFolders;
          documents = previousDocuments;
          currentDirectoryEffectiveMask = previousEffectiveMask;
          directoryLoadedCount = previousLoadedCount;
          directoryNextCursor = previousNextCursor;
          directoryLoadPhase = previousPhase === 'initial-loading' ? 'complete' : previousPhase;
          commitSelection(previousSelectedFolders, previousSelectedDocuments);
        } else {
          directoryLoadPhase = 'idle';
        }
        return false;
      }
      directoryLoadError = formatDirectoryLoadError(e);
      directoryLoadPhase = 'partial-error';
      if (isAccessDeniedError(e)) {
        showDirectoryAccessDenied(normalizedFolderId, deniedReturnNavigation);
      } else {
        error = directoryLoadError;
      }
      if (!preserveOnError && !directoryAccessDenied) {
        folders = [];
        documents = [];
        parentId = null;
        currentDirectoryEffectiveMask = null;
      }
      return false;
    } finally {
      if (generation === directoryGeneration && directoryLoadPhase !== 'initial-loading') loading = false;
    }
  }

  const navigationUnavailable = $derived(navigationBusy || addressLookupBusy || directoryLoadPhase === 'initial-loading');

  const canGoBack = $derived(navigationTimeline.cursor > 0);

  const canGoForward = $derived(navigationTimeline.cursor + 1 < navigationTimeline.entries.length);

  async function navigateDirectory(
    snapshot: DirectoryNavigationSnapshot,
    historyCursor?: number,
    suppressError?: (cause: unknown) => boolean,
  ): Promise<boolean> {
    if (navigationBusy) return false;
    navigationBusy = true;
    closeSearchPreview();
    const previous = captureDirectoryNavigation();
    try {
      const request = loadDirectory(snapshot.folderId, true, previous, suppressError);
      const generation = directoryGeneration;
      const visit = await resolveDirectoryVisit(
        navigationTimeline, snapshot,
        async () => await request ? 'loaded' : isDeniedDirectory(snapshot.folderId) ? 'denied' : 'failed',
        () => generation === directoryGeneration,
        historyCursor,
      );
      if (!visit) {
        if (generation === directoryGeneration) applyDirectoryNavigation(previous);
        return false;
      }
      applyDirectoryNavigation(visit.snapshot);
      navigationTimeline = visit.timeline;
      return visit.loaded;
    } finally {
      navigationBusy = false;
    }
  }

  async function handleHistoryNavigate(direction: -1 | 1) {
    if (navigationUnavailable) return;
    const target = directoryHistoryTarget(navigationTimeline, direction);
    if (target) await navigateDirectory(target.snapshot, target.cursor);
  }

  function handleAddressBeginEdit() {
    addressLookupError = null;
  }

  function handleAddressCancel() {
    addressLookupRunId += 1;
    addressLookupBusy = false;
    addressLookupError = null;
  }

  function formatAddressLookupError(lookupError: unknown): string {
    const statusCode = serverErrorStatus(lookupError);
    if (statusCode === 400) return translator.current('files.addressInvalid');
    if (statusCode === 403 || statusCode === 404) return translator.current('files.addressUnavailable');
    return translator.current('files.addressRequestFailed');
  }

  function resolvedDirectoryHistory(segments: readonly ResolvedNodePathSegment[]) {
    return segments.map((segment) => ({ label: segment.label, id: segment.id }));
  }

  async function revealPendingAddressDocument(directoryComplete: boolean) {
    const pending = pendingAddressDocument;
    if (!pending || !sameDirectoryId(currentFolderId, pending.parentId)) return;
    if (!fileListIndex.documentById.has(pending.id)) {
      if (directoryComplete) {
        pendingAddressDocument = null;
        notificationStore.warning(translator.current('files.addressDocumentChanged', {
          values: { name: pending.label },
        }), 5000);
      }
      return;
    }

    pendingAddressDocument = null;
    const selectionKey = fileSelectionKey('document', pending.id);
    commitSelection(new Set(), new Set([pending.id]));
    focusedItemKey = selectionKey;
    selectionAnchorKey = selectionKey;
    await tick();
    await fileTable?.revealRow(selectionKey, true);
    status = translator.current('files.addressDocumentLocated', { values: { name: pending.label } });
  }

  async function handleAddressSubmit(rawPath: string) {
    if (navigationUnavailable) return;
    const path = rawPath.trim();
    if (!path) {
      addressLookupError = translator.current('files.addressRequired');
      return;
    }

    const runId = ++addressLookupRunId;
    addressLookupBusy = true;
    addressLookupError = null;
    try {
      const response = await resolveNodeTarget(path);
      if (runId !== addressLookupRunId) return;
      const resolvedSegments = response.segments;

      if (resolvedSegments.length === 0) {
        const ok = await navigateDirectory({ folderId: null, navigationRootId: null, navigationRootLabel: null, navHistory: [] });
        if (runId !== addressLookupRunId) return;
        if (!ok && !isDeniedDirectory(null)) {
          error = null;
          addressLookupError = translator.current('files.addressRequestFailed');
          return;
        }
        addressBar?.finishEdit();
        if (ok) status = translator.current('files.addressDirectoryOpened');
        return;
      }

      const terminal = resolvedSegments[resolvedSegments.length - 1];
      const target = response.target;
      const expectedParentId = target.kind === 'document' ? target.parentId : null;
      if (runId !== addressLookupRunId) return;

      if (target.kind === 'directory') {
        const ok = await navigateDirectory({
          folderId: terminal.id, navigationRootId: null, navigationRootLabel: null,
          navHistory: resolvedDirectoryHistory(resolvedSegments),
        });
        if (runId !== addressLookupRunId) return;
        if (!ok && !isDeniedDirectory(terminal.id)) {
          error = null;
          addressLookupError = translator.current('files.addressRequestFailed');
          return;
        }
        addressBar?.finishEdit();
        if (ok) status = translator.current('files.addressDirectoryOpened');
        return;
      }

      const ok = await navigateDirectory({
        folderId: expectedParentId, navigationRootId: null, navigationRootLabel: null,
        navHistory: resolvedDirectoryHistory(resolvedSegments.slice(0, -1)),
      });
      if (runId !== addressLookupRunId) return;
      if (!ok && !isDeniedDirectory(expectedParentId)) {
        error = null;
        addressLookupError = translator.current('files.addressRequestFailed');
        return;
      }
      if (!ok) {
        addressBar?.finishEdit();
        return;
      }
      pendingAddressDocument = {
        id: target.id,
        label: target.label,
        parentId: expectedParentId,
      };
      addressBar?.finishEdit();
      await revealPendingAddressDocument(directoryLoadPhase === 'complete');
    } catch (lookupError) {
      if (runId !== addressLookupRunId) return;
      addressLookupError = formatAddressLookupError(lookupError);
    } finally {
      if (runId === addressLookupRunId) addressLookupBusy = false;
    }
  }

  async function handleNavigate(folderId: string, folderName: string) {
    if (navigationUnavailable) return;
    const previousFolderId = currentFolderId;
    const ok = await navigateDirectory({
      ...captureDirectoryNavigation(),
      folderId,
      navHistory: [...navHistory, { label: folderName, id: folderId }],
    });
    if (ok) {
      await rememberVisit(currentFilePreferenceScope(), {
        type: 'directory', id: folderId, name: folderName, parentId: previousFolderId,
      });
    }
  }

  async function handleBreadcrumbNavigate(targetId: string) {
    if (navigationUnavailable) return;
    if (targetId === ROOT_DIRECTORY_ID) {
      await navigateDirectory({ folderId: null, navigationRootId: null, navigationRootLabel: null, navHistory: [] });
      return;
    }
    const idx = navHistory.findIndex((entry) => entry.id === targetId);
    await navigateDirectory({
      ...captureDirectoryNavigation(),
      folderId: targetId,
      navHistory: sameDirectoryId(targetId, navigationRootId) ? [] : idx >= 0 ? navHistory.slice(0, idx + 1) : navHistory,
    });
  }

  async function handleGoToParent() {
    if (navigationUnavailable) return;
    if (directoryAccessDenied) {
      await handleReturnFromDeniedDirectory();
      return;
    }
    if (parentTargetId === undefined) return;
    await navigateDirectory({ ...captureDirectoryNavigation(), folderId: parentTargetId, navHistory: navHistory.slice(0, -1) });
  }

  async function handleReturnFromDeniedDirectory() {
    if (directoryAccessDenied) await navigateDirectory(directoryAccessDenied.returnNavigation);
  }

  async function offerJumpDownload(doc: JumpDocument): Promise<boolean> {
    if (!doc.canDownload) {
      error = translator.current('files.jumpNoActions');
      return false;
    }
    const generation = directoryGeneration;
    const confirmed = await dialogStore.confirm({
      title: translator.current('tasks.downloadByIdTitle'),
      message: translator.current('files.jumpDownloadPrompt', { values: { name: doc.name || doc.id } }),
      confirmLabel: translator.current('common.download'),
      cancelLabel: translator.current('common.cancel'),
    });
    if (!confirmed || generation !== directoryGeneration) return false;
    const task = await getDocument(doc.id, doc.name);
    status = translator.current('tasks.downloadByIdQueued', { values: { name: task.filename } });
    return true;
  }

  async function jumpToTargetId(rawValue: string): Promise<boolean> {
    const target = normalizeDirectoryId(rawValue);
    if (target === null) {
      const ok = await navigateDirectory({
        folderId: null,
        navigationRootId: null,
        navigationRootLabel: null,
        navHistory: [],
      });
      if (ok) status = translator.current('files.jumpToDirectorySuccess');
      return ok;
    }

    let directoryMissing = false;
    const ok = await navigateDirectory(
      {
        folderId: target,
        navigationRootId: target,
        navigationRootLabel: shortIdentifier(target),
        navHistory: [],
      },
      undefined,
      (cause) => {
        directoryMissing = serverErrorStatus(cause) === 404;
        return directoryMissing;
      },
    );
    if (ok) {
      status = translator.current('files.jumpToDirectorySuccess');
      return true;
    }
    if (!directoryMissing) return false;

    const generation = directoryGeneration;
    try {
      const doc = await resolveJumpDocument(target);
      if (generation !== directoryGeneration) return false;
      const parent = doc.parentId;
      if (parent === undefined) return await offerJumpDownload(doc);
      let parentUnavailable = false;
      const parentOk = await navigateDirectory({
        folderId: parent,
        navigationRootId: parent,
        navigationRootLabel: parent === null ? null : shortIdentifier(parent),
        navHistory: [],
      }, undefined, (cause) => {
        parentUnavailable = isUnavailableLocation(cause);
        return parentUnavailable;
      });
      if (parentUnavailable) return await offerJumpDownload(doc);
      if (!parentOk) return false;
      pendingAddressDocument = {
        id: target,
        label: doc.name || shortIdentifier(target),
        parentId: parent,
      };
      await revealPendingAddressDocument(directoryLoadPhase === 'complete');
      return true;
    } catch (docError) {
      if (serverErrorStatus(docError) === 404) {
        error = translator.current('files.jumpObjectUnavailable');
      } else {
        error = formatDirectoryLoadError(docError);
      }
      return false;
    }
  }

  async function handleJumpToDirectory() {
    if (navigationUnavailable) return;
    const value = await dialogStore.prompt({
      title: translator.current('files.jumpToDirectory'),
      message: translator.current('files.jumpToDirectoryPrompt'),
      defaultValue: currentFolderId ?? ROOT_DIRECTORY_ID,
      confirmLabel: translator.current('common.open'),
      cancelLabel: translator.current('common.cancel'),
      selectOnOpen: true,
    });
    if (value === null) return;
    await jumpToTargetId(value);
  }

  function sumSelectedDocumentSize(ids: ReadonlySet<string>) {
    return sumDocumentSelectionSize(ids, fileListIndex.documentSizeById);
  }

  function commitSelection(
    nextFolders: Set<string>,
    nextDocuments: Set<string>,
    documentSize = sumSelectedDocumentSize(nextDocuments),
  ) {
    selectedFolderIds = nextFolders;
    selectedDocumentIds = nextDocuments;
    selectedDocumentSize = documentSize;
    selectionRevision += 1;
  }

  function handleDragSelection(items: FileTableDragItems) {
    const nextFolders = new Set(items.folderIds);
    const nextDocuments = new Set(items.documentIds);
    commitSelection(nextFolders, nextDocuments);
    focusedItemKey = items.folderIds[0]
      ? fileSelectionKey('folder', items.folderIds[0])
      : items.documentIds[0]
        ? fileSelectionKey('document', items.documentIds[0])
        : null;
    selectionAnchorKey = focusedItemKey;
  }

  function toggleSelectFolder(id: string) {
    const next = new Set(selectedFolderIds);
    if (next.has(id)) next.delete(id); else next.add(id);
    commitSelection(next, selectedDocumentIds, selectedDocumentSize);
  }

  function toggleSelectDocument(id: string) {
    const next = new Set(selectedDocumentIds);
    const wasSelected = next.delete(id);
    if (!wasSelected) next.add(id);
    const size = fileListIndex.documentSizeById.get(id) ?? 0;
    commitSelection(selectedFolderIds, next, selectedDocumentSize + (wasSelected ? -size : size));
  }

  function clearSelection() {
    commitSelection(new Set(), new Set(), 0);
    focusedItemKey = null;
    selectionAnchorKey = null;
    selectMode = false;
  }

  function deselectAll() {
    commitSelection(new Set(), new Set(), 0);
    focusedItemKey = null;
    selectionAnchorKey = null;
  }

  function selectAllVisible() {
    commitSelection(
      new Set(fileListIndex.folderById.keys()),
      new Set(fileListIndex.documentById.keys()),
      fileListIndex.totalDocumentSize,
    );
    const firstFolder = folders[0];
    const firstDocument = documents[0];
    const lastDocument = documents.at(-1);
    const lastFolder = folders.at(-1);
    selectionAnchorKey = firstFolder
      ? fileSelectionKey('folder', firstFolder.id)
      : firstDocument
        ? fileSelectionKey('document', firstDocument.id)
        : null;
    focusedItemKey = lastDocument
      ? fileSelectionKey('document', lastDocument.id)
      : lastFolder
        ? fileSelectionKey('folder', lastFolder.id)
        : null;
  }

  function toggleAllVisibleSelection() {
    if (allVisibleSelected) {
      deselectAll();
    } else {
      selectAllVisible();
    }
  }

  function toggleSelectMode() {
    selectMode = !selectMode;
    if (!selectMode) clearSelection();
  }

  const totalSelected = $derived(selectedFolderIds.size + selectedDocumentIds.size);

  const selectedItemsLabel = $derived(
    translator.current('files.batchSelectionName', { values: { count: totalSelected } }),
  );

  const totalVisibleSelectable = $derived(folders.length + documents.length);

  const allVisibleSelected = $derived(
    isAllVisibleSelected(folders.length, documents.length, {
      folders: selectedFolderIds,
      documents: selectedDocumentIds,
    }),
  );

  const selectedFolder = $derived.by(() => {
    if (totalSelected !== 1 || selectedFolderIds.size !== 1) return null;
    const id = selectedFolderIds.values().next().value;
    return id ? fileListIndex.folderById.get(id) ?? null : null;
  });

  const selectedDocument = $derived.by(() => {
    if (totalSelected !== 1 || selectedDocumentIds.size !== 1) return null;
    const id = selectedDocumentIds.values().next().value;
    return id ? fileListIndex.documentById.get(id) ?? null : null;
  });

  const selectedFolders = $derived(
    [...selectedFolderIds]
      .map((id) => fileListIndex.folderById.get(id))
      .filter((folder): folder is ServerDirectoryEntry => folder !== undefined),
  );

  const selectedDocuments = $derived(
    [...selectedDocumentIds]
      .map((id) => fileListIndex.documentById.get(id))
      .filter((doc): doc is ServerDocumentEntry => doc !== undefined),
  );

  const canCreateDirectoryInCurrentFolder = $derived(
    hasEffectiveOp(currentDirectoryEffectiveMask, EFFECTIVE_OP.CREATE_DIRECTORY),
  );

  const canCreateDocumentInCurrentFolder = $derived(
    hasEffectiveOp(currentDirectoryEffectiveMask, EFFECTIVE_OP.CREATE_DOCUMENT),
  );

  const canUploadToCurrentFolder = $derived(
    canCreateDocumentInCurrentFolder || canCreateDirectoryInCurrentFolder,
  );

  const canListDeletedInCurrentFolder = $derived(
    hasEffectiveOp(currentDirectoryEffectiveMask, EFFECTIVE_OP.LIST_DELETED),
  );

  const canAccessCurrentDirectoryDacl = $derived(
    canAccessDacl(currentDirectoryEffectiveMask),
  );

  const canReadCurrentDirectoryMetadata = $derived(
    hasEffectiveOp(currentDirectoryEffectiveMask, EFFECTIVE_OP.READ_METADATA),
  );

  const canDownloadSelection = $derived(
    totalSelected > 0
      && selectedDocuments.every((doc) => hasEffectiveOp(doc.effective_mask, EFFECTIVE_OP.READ_CONTENT))
      && selectedFolders.every((folder) => hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.LIST_DIRECTORY)),
  );

  const canRenameSelection = $derived(
    totalSelected === 1
      && ((selectedFolder !== null && hasEffectiveOp(selectedFolder.effective_mask, EFFECTIVE_OP.RENAME))
        || (selectedDocument !== null && hasEffectiveOp(selectedDocument.effective_mask, EFFECTIVE_OP.RENAME))),
  );

  const canMoveSelection = $derived(
    totalSelected > 0
      && selectedFolders.every((folder) => hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.REPARENT))
      && selectedDocuments.every((doc) => hasEffectiveOp(doc.effective_mask, EFFECTIVE_OP.REPARENT)),
  );

  const canManageSelectionAccessRules = $derived(
    totalSelected === 1
      ? (selectedFolder !== null && canAccessDacl(selectedFolder.effective_mask))
      : totalSelected > 1
        && selectedFolders.every((folder) => canWriteDacl(folder.effective_mask))
        && selectedDocuments.every((doc) => canWriteDacl(doc.effective_mask)),
  );

  const canDeleteSelection = $derived(
    totalSelected > 0
      && selectedFolders.every((folder) => hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.DELETE))
      && selectedDocuments.every((doc) => hasEffectiveOp(doc.effective_mask, EFFECTIVE_OP.DELETE)),
  );

  const batchMoveDestinationMask = $derived(
    requiredMoveDestinationMask(selectedFolderIds.size > 0, selectedDocumentIds.size > 0),
  );

  const statusBarPrimary = $derived(
    directoryLoadPhase === 'complete' || directoryLoadPhase === 'idle'
      ? translator.current('workspace.itemCount', { values: { count: totalVisibleSelectable } })
      : translator.current('workspace.itemsLoaded', { values: { count: directoryLoadedCount } }),
  );

  const statusBarSecondary = $derived(
    directoryLoadPhase === 'partial-error'
      ? `${translator.current('workspace.loadingInterrupted')}${directoryLoadError ? `: ${directoryLoadError}` : ''}`
      : totalSelected > 0
        ? `${translator.current('workspace.selectedItems', { values: { count: totalSelected } })}${selectedDocumentSize > 0 ? ` · ${formatBytes(selectedDocumentSize)}` : ''}`
        : directoryLoadPhase === 'initial-loading'
          ? translator.current('workspace.loadingDirectory')
          : directoryLoadPhase === 'loading-more'
            ? translator.current('workspace.loadingMoreItems')
            : '',
  );

  const fileCommandActions = $derived.by<CommandAction[]>(() => {
    const selectionActions: CommandAction[] = [
      {
        id: 'download-selected',
        label: translator.current('files.downloadSelected'),
        icon: 'arrowDownload',
        visible: canDownloadSelection,
        disabled: batchBusy,
        run: handleDownloadSelected,
      },
      {
        id: 'rename-selected',
        label: translator.current('files.rename'),
        icon: 'edit',
        visible: canRenameSelection,
        disabled: batchBusy || totalSelected !== 1,
        run: handleRenameSelected,
      },
      {
        id: 'move-selected',
        label: translator.current('files.moveSelected'),
        icon: 'folderArrowRight',
        visible: canMoveSelection,
        disabled: batchBusy,
        run: handleMoveSelected,
      },
      {
        id: 'access-rules-selected',
        label: selectedFolder && !canWriteDacl(selectedFolder.effective_mask)
          ? translator.current('files.accessRules')
          : translator.current('files.setPermissions'),
        icon: 'settings',
        visible: canManageSelectionAccessRules,
        disabled: batchBusy || loading,
        run: handleBatchAccessRules,
      },
      {
        id: 'delete-selected',
        label: translator.current('common.delete'),
        icon: 'delete',
        tone: 'danger',
        visible: canDeleteSelection,
        disabled: batchBusy,
        run: handleDeleteSelected,
      },
    ];
    const firstVisibleSelection = selectionActions.find((action) => action.visible !== false);
    if (firstVisibleSelection) firstVisibleSelection.dividerBefore = true;

    return [
      {
        id: 'new-folder',
        label: translator.current('files.createFolder'),
        icon: 'folderAdd',
        visible: canCreateDirectoryInCurrentFolder,
        run: handleCreateFolder,
      },
      {
        id: 'upload-files',
        label: translator.current('files.uploadFiles'),
        icon: 'documentArrowUp',
        visible: canCreateDocumentInCurrentFolder,
        run: handleUploadFiles,
      },
      {
        id: 'upload-folder',
        label: translator.current('files.uploadFolder'),
        icon: 'folderArrowUp',
        visible: canCreateDirectoryInCurrentFolder,
        run: handleUploadFolder,
      },
      ...selectionActions,
      {
        id: 'selection-mode',
        label: translator.current('files.select'),
        icon: 'taskListSquareLtr',
        compact: true,
        active: selectMode,
        dividerBefore: true,
        run: toggleSelectMode,
      },
      {
        id: 'select-all',
        label: allVisibleSelected ? translator.current('files.selectNone') : translator.current('files.selectAll'),
        icon: allVisibleSelected ? 'dismissCircle' : 'selectAllOn',
        active: allVisibleSelected,
        visible: selectMode,
        disabled: totalVisibleSelectable === 0,
        run: toggleAllVisibleSelection,
      },
      {
        id: 'jump',
        label: translator.current('files.jumpToDirectory'),
        icon: 'arrowStepIn',
        compact: true,
        run: handleJumpToDirectory,
      },
      {
        id: 'details',
        label: translator.current('workspace.details'),
        icon: 'info',
        compact: true,
        active: detailsOpen,
        run: () => { detailsOpen = !detailsOpen; },
      },
      {
        id: 'trash',
        label: translator.current('workspace.recycleBin'),
        icon: 'delete',
        compact: true,
        visible: canListDeletedInCurrentFolder,
        dividerBefore: true,
        disabled: batchBusy,
        run: handleNavigateTrash,
      },
    ];
  });

  $effect(() => {
    const open = detailsOpen;
    selectionRevision;
    if (!open) {
      detailRequestId += 1;
      return;
    }
    void loadSelectionDetails();
  });

  async function handleDownload(doc: ServerDocumentEntry) {
    await objectActions.handleDownload(doc, currentFolderId);
  }

  function handleDocumentClick(event: MouseEvent, doc: ServerDocumentEntry) {
    if (coarsePointer && !selectMode) {
      void handleDownload(doc);
      return;
    }
    selectRow(event, 'document', doc.id);
  }

  function handleFolderClick(event: MouseEvent, folder: ServerDirectoryEntry) {
    if (coarsePointer && !selectMode) {
      void handleNavigate(folder.id, folder.name);
      return;
    }
    selectRow(event, 'folder', folder.id);
  }

  function handleDocumentActivate(doc: ServerDocumentEntry) {
    if (!coarsePointer && !selectMode) void handleDownload(doc);
  }

  function handleFolderActivate(folder: ServerDirectoryEntry) {
    if (!coarsePointer && !selectMode) void handleNavigate(folder.id, folder.name);
  }

  function selectRow(event: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>, kind: 'folder' | 'document', id: string) {
    const key = fileSelectionKey(kind, id);
    focusedItemKey = key;
    if (selectMode) {
      if (kind === 'folder') toggleSelectFolder(id); else toggleSelectDocument(id);
      selectionAnchorKey = key;
      return;
    }

    if (event.shiftKey && selectionAnchorKey) {
      selectRange(selectionAnchorKey, key, event.ctrlKey || event.metaKey);
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      if (kind === 'folder') toggleSelectFolder(id); else toggleSelectDocument(id);
      selectionAnchorKey = key;
      return;
    }

    commitSelection(
      new Set(kind === 'folder' ? [id] : []),
      new Set(kind === 'document' ? [id] : []),
    );
    selectionAnchorKey = key;
  }

  function selectRange(anchorKey: string, targetKey: string, preserveExisting: boolean) {
    const next = selectFileRangeByIndex(
      fileListIndex.folderIds,
      fileListIndex.documentIds,
      fileListIndex.keyToIndex,
      anchorKey,
      targetKey,
      { folders: selectedFolderIds, documents: selectedDocumentIds },
      preserveExisting,
    );
    commitSelection(next.folders, next.documents);
    focusedItemKey = targetKey;
  }

  function handleFileRowKeydown(event: KeyboardEvent, row: FileTableRow) {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) {
      const id = row.kind === 'folder' ? row.folder.id : row.document.id;
      if (event.ctrlKey || event.metaKey) focusedItemKey = fileSelectionKey(row.kind, id);
      else selectRow({ ctrlKey: false, metaKey: false, shiftKey: event.shiftKey }, row.kind, id);
      return;
    }

    if (event.key === FILE_SHORTCUTS.activate[0].key) {
      event.preventDefault();
      if (row.kind === 'folder') void handleNavigate(row.folder.id, row.folder.name);
      else void handleDownload(row.document);
      return;
    }

    if (event.key === ' ') {
      event.preventDefault();
      const id = row.kind === 'folder' ? row.folder.id : row.document.id;
      selectRow({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey }, row.kind, id);
    }
  }

  type FileManagerShortcut =
    | 'go-parent'
    | 'refresh'
    | 'create-folder'
    | 'select-all'
    | 'clear-selection'
    | 'delete-selection'
    | 'rename-selection';

  function executeFileManagerShortcut(shortcut: FileManagerShortcut, event: KeyboardEvent) {
    if (shortcut === 'go-parent') {
      event.preventDefault();
      if (canGoToParent && !navigationUnavailable) void handleGoToParent();
    } else if (shortcut === 'refresh') {
      event.preventDefault();
      if (!navigationUnavailable) void loadDirectory(currentFolderId, true);
    } else if (shortcut === 'create-folder') {
      event.preventDefault();
      if (!loading && !batchBusy && canCreateDirectoryInCurrentFolder) void handleCreateFolder();
    } else if (shortcut === 'select-all') {
      event.preventDefault();
      selectAllVisible();
    } else if (shortcut === 'clear-selection' && totalSelected > 0) {
      event.preventDefault();
      deselectAll();
    } else if (shortcut === 'delete-selection' && canDeleteSelection) {
      event.preventDefault();
      void handleDeleteSelected();
    } else if (shortcut === 'rename-selection' && canRenameSelection) {
      event.preventDefault();
      void handleRenameSelected();
    }
  }

  function hasPermission(...permissions: string[]) {
    return permissions.some((permission) => authStore.permissions.includes(permission));
  }

  async function handleRenameSelected() {
    const refreshContext = { dirTarget: captureDirectoryRefreshTarget(), fromSearch: false };
    if (selectedFolder) await objectActions.handleRenameFolder(selectedFolder, refreshContext);
    else if (selectedDocument) await objectActions.handleRenameDocument(selectedDocument, refreshContext);
  }

  async function loadSelectionDetails() {
    const requestId = ++detailRequestId;
    if (totalSelected === 0) {
      detailModel = null;
      return;
    }
    if (totalSelected > 1) {
      detailModel = {
        title: translator.current('workspace.selectedItems', { values: { count: totalSelected } }),
        icon: 'taskListSquareLtr',
        rows: [
          { label: translator.current('files.directory'), value: String(selectedFolderIds.size) },
          { label: translator.current('files.document'), value: String(selectedDocumentIds.size) },
          { label: translator.current('files.size'), value: formatBytes(selectedDocumentSize) },
        ],
      };
      return;
    }

    const selectedName = selectedFolder?.name ?? selectedDocument?.title ?? '';
    if (selectedFolder && !hasEffectiveOp(selectedFolder.effective_mask, EFFECTIVE_OP.READ_METADATA)) {
      detailModel = {
        title: selectedFolder.name,
        subtitle: translator.current('files.directory'),
        icon: 'folder',
        rows: [
          { label: translator.current('files.directoryId'), value: selectedFolder.id },
          { label: translator.current('files.created'), value: formatDate(selectedFolder.created_time) },
        ],
      };
      return;
    }
    if (selectedDocument && !hasEffectiveOp(selectedDocument.effective_mask, EFFECTIVE_OP.READ_METADATA)) {
      detailModel = {
        title: selectedDocument.title,
        subtitle: translator.current('files.document'),
        icon: 'document',
        rows: [
          { label: translator.current('files.documentId'), value: selectedDocument.id },
          { label: translator.current('files.size'), value: formatBytes(selectedDocument.size) },
          { label: translator.current('files.modified'), value: formatDate(selectedDocument.last_modified) },
        ],
      };
      return;
    }
    detailModel = { title: selectedName, icon: selectedFolder ? 'folder' : 'document', loading: true, rows: [] };
    try {
      if (selectedFolder) {
        const info = await getDirectoryInfo(selectedFolder.id);
        if (requestId !== detailRequestId) return;
        detailModel = {
          title: info.name ?? selectedFolder.name,
          subtitle: translator.current('files.directory'),
          icon: 'folder',
          rows: [
            { label: translator.current('files.directoryId'), value: info.directory_id ?? selectedFolder.id },
            { label: translator.current('files.childCount'), value: String(info.count_of_child ?? '-') },
            { label: translator.current('files.created'), value: formatDate(info.created_time ?? selectedFolder.created_time) },
            { label: translator.current('files.parentId'), value: info.parent_id ?? '-' },
          ],
        };
      } else if (selectedDocument) {
        const info = await getDocumentInfo(selectedDocument.id);
        if (requestId !== detailRequestId) return;
        detailModel = {
          title: info.title ?? selectedDocument.title,
          subtitle: translator.current('files.document'),
          icon: 'document',
          rows: [
            { label: translator.current('files.documentId'), value: info.document_id ?? selectedDocument.id },
            { label: translator.current('files.size'), value: formatBytes(info.size ?? selectedDocument.size) },
            { label: translator.current('files.created'), value: formatDate(info.created_time ?? null) },
            { label: translator.current('files.modified'), value: formatDate(info.last_modified ?? selectedDocument.last_modified) },
            { label: translator.current('files.creator'), value: info.metadata?.creator ?? '-' },
            { label: translator.current('files.tags'), value: formatList(info.metadata?.tags) },
          ],
        };
      }
    } catch (detailError) {
      if (requestId !== detailRequestId) return;
      detailModel = { title: selectedName, icon: selectedFolder ? 'folder' : 'document', error: formatUserFacingError(detailError), rows: [] };
    }
  }

  function directoryMoveLocation(): FileObjectMoveLocation {
    return {
      initialFolderId: currentFolderId,
      navigationRootId,
      initialBreadcrumb: moveInitialBreadcrumb,
    };
  }

  function searchMoveLocation(): FileObjectMoveLocation {
    if (navigationRootId === null && !directoryAccessDenied) {
      return {
        initialFolderId: currentFolderId,
        navigationRootId: null,
        initialBreadcrumb: moveInitialBreadcrumb,
      };
    }
    return {
      initialFolderId: null,
      navigationRootId: null,
      initialBreadcrumb: [],
    };
  }

  async function handleObjectRefresh(event: FileObjectRefreshEvent): Promise<boolean> {
    const ctx = event.context as { dirTarget?: DirectoryRefreshTarget; fromSearch?: boolean } | undefined;
    const dirTarget = ctx?.dirTarget ?? captureDirectoryRefreshTarget();
    const fromSearch = Boolean(ctx?.fromSearch);

    let dirOk = true;
    if (event.kind === 'move') {
      const moveTarget = { ...dirTarget, folderId: event.originalParentId ?? dirTarget.folderId };
      if (isCurrentRefreshTarget(moveTarget)) {
        dirOk = await refreshDirectory(moveTarget);
      } else if (
        sameDirectoryId(event.targetFolderId ?? null, currentFolderId)
        && isCurrentRefreshTarget(captureDirectoryRefreshTarget())
      ) {
        dirOk = await refreshDirectory(captureDirectoryRefreshTarget());
      } else if (!fromSearch) {
        dirOk = await refreshDirectory(moveTarget);
      }
    } else if (!fromSearch || isCurrentRefreshTarget(dirTarget)) {
      dirOk = await refreshDirectory(dirTarget);
    }

    if (fromSearch && searchView.open) {
      return searchView.refresh();
    }
    return dirOk;
  }

  function hideContextMenu() {
    contextMenu = { open: false, x: 0, y: 0, kind: null, item: null, sourceElement: null };
  }

  function showFolderContextMenu(e: MouseEvent | KeyboardEvent, folder: ServerDirectoryEntry) {
    e.preventDefault();
    const anchor = keyboardMenuAnchor(e);
    if (selectedFolderIds.has(folder.id) && totalSelected > 1) {
      contextMenu = { open: true, ...anchor, kind: 'selection', item: null, targetKey: `folder:${folder.id}` };
      return;
    }
    if (!selectedFolderIds.has(folder.id)) {
      commitSelection(new Set([folder.id]), new Set(), 0);
      focusedItemKey = `folder:${folder.id}`;
      selectionAnchorKey = focusedItemKey;
    }
    contextMenu = { open: true, ...anchor, kind: 'folder', item: folder, parentId: currentFolderId, fromSearch: false };
  }

  function showDocumentContextMenu(e: MouseEvent | KeyboardEvent, doc: ServerDocumentEntry) {
    e.preventDefault();
    const anchor = keyboardMenuAnchor(e);
    if (selectedDocumentIds.has(doc.id) && totalSelected > 1) {
      contextMenu = { open: true, ...anchor, kind: 'selection', item: null, targetKey: `document:${doc.id}` };
      return;
    }
    if (!selectedDocumentIds.has(doc.id)) {
      commitSelection(new Set(), new Set([doc.id]), doc.size ?? 0);
      focusedItemKey = `document:${doc.id}`;
      selectionAnchorKey = focusedItemKey;
    }
    contextMenu = { open: true, ...anchor, kind: 'document', item: doc, parentId: currentFolderId, fromSearch: false };
  }

  function showSearchDirectoryContextMenu(e: MouseEvent | KeyboardEvent, directory: SearchDirectoryEntry) {
    e.preventDefault();
    contextMenu = {
      open: true,
      ...keyboardMenuAnchor(e),
      kind: 'folder',
      item: searchDirectoryToEntry(directory),
      parentId: normalizeDirectoryId(directory.parent_id),
      fromSearch: true,
    };
  }

  function showSearchDocumentContextMenu(e: MouseEvent | KeyboardEvent, doc: SearchDocumentEntry) {
    e.preventDefault();
    contextMenu = {
      open: true,
      ...keyboardMenuAnchor(e),
      kind: 'document',
      item: searchDocumentToEntry(doc),
      parentId: normalizeDirectoryId(doc.parent_id),
      fromSearch: true,
    };
  }

  function showCurrentDirectoryContextMenu(e: MouseEvent) {
    e.preventDefault();
    deselectAll();
    contextMenu = { open: true, ...keyboardMenuAnchor(e), kind: 'current-directory', item: null };
  }

  function showFilesPageBlankContextMenu(e: MouseEvent) {
    if (e.target !== e.currentTarget) return;
    showCurrentDirectoryContextMenu(e);
  }

  function currentDirectoryName() {
    return navHistory[navHistory.length - 1]?.label
      ?? navigationRootLabel
      ?? translator.current('files.rootDirectory');
  }

  function getContextMenuItems(): ContextMenuItem[] {
    if (contextMenu.kind === 'selection') {
      // ContextMenu closes before invoking the action, so capture its target now.
      const targetKey = contextMenu.targetKey ?? null;
      return [
        {
          id: 'download-selection',
          label: translator.current('files.downloadSelected'),
          icon: 'arrowDownload',
          hidden: !canDownloadSelection,
          disabled: batchBusy,
          onSelect: handleDownloadSelected,
        },
        {
          id: 'move-selection',
          label: translator.current('files.moveSelected'),
          icon: 'folderArrowRight',
          hidden: !canMoveSelection,
          disabled: batchBusy,
          onSelect: handleMoveSelected,
        },
        {
          id: 'access-rules-selection',
          label: translator.current('files.setPermissions'),
          icon: 'settings',
          hidden: !canManageSelectionAccessRules,
          disabled: batchBusy || loading,
          onSelect: () => handleBatchAccessRules(targetKey),
        },
        { type: 'divider' },
        {
          id: 'delete-selection',
          shortcuts: FILE_SHORTCUTS.delete,
          label: translator.current('common.delete'),
          icon: 'delete',
          hidden: !canDeleteSelection,
          disabled: batchBusy,
          danger: true,
          onSelect: handleDeleteSelected,
        },
      ];
    }

    if (contextMenu.kind === 'current-directory') {
      const directoryId = currentFolderId ?? ROOT_DIRECTORY_ID;
      const directoryName = currentDirectoryName();
      return [
        {
          id: 'refresh-current-directory',
          shortcuts: FILE_SHORTCUTS.refresh,
          label: translator.current('common.refresh'),
          icon: 'arrowClockwise',
          onSelect: async () => {
            await loadDirectory(currentFolderId);
          },
        },
        { type: 'divider' },
        {
          id: 'create-directory-here',
          shortcuts: FILE_SHORTCUTS.createFolder,
          label: translator.current('files.createFolder'),
          icon: 'folderAdd',
          hidden: !canCreateDirectoryInCurrentFolder,
          onSelect: handleCreateFolder,
        },
        {
          id: 'upload-folder-here',
          label: translator.current('files.uploadFolder'),
          icon: 'folderArrowUp',
          hidden: !canCreateDirectoryInCurrentFolder,
          onSelect: handleUploadFolder,
        },
        {
          id: 'upload-files-here',
          label: translator.current('files.uploadFiles'),
          icon: 'documentArrowUp',
          hidden: !canCreateDocumentInCurrentFolder,
          onSelect: handleUploadFiles,
        },
        { type: 'divider' },
        {
          id: 'current-directory-rules',
          label: canWriteDacl(currentDirectoryEffectiveMask)
            ? translator.current('files.setPermissions')
            : translator.current('files.accessRules'),
          icon: 'settings',
          hidden: !canAccessCurrentDirectoryDacl,
          onSelect: () => objectActions.handleSetAccessRules(
            'directory',
            directoryId,
            directoryName,
            currentDirectoryEffectiveMask,
            { dirTarget: captureDirectoryRefreshTarget(), fromSearch: false },
          ),
        },
        { type: 'divider' },
        {
          id: 'current-directory-properties',
          label: translator.current('files.properties'),
          icon: 'info',
          hidden: !canReadCurrentDirectoryMetadata,
          onSelect: () => objectActions.handleDirectoryProperties(directoryId, directoryName, null),
        },
      ];
    }

    if (!contextMenu.kind || !contextMenu.item) return [];

    const fromSearch = Boolean(contextMenu.fromSearch);
    const refreshContext = { dirTarget: captureDirectoryRefreshTarget(), fromSearch };

    if (contextMenu.kind === 'document') {
      const doc = contextMenu.item as ServerDocumentEntry;
      const itemParentId = fromSearch ? (contextMenu.parentId ?? null) : currentFolderId;
      return objectActions.getDocumentContextMenuItems(doc, {
        parentId: itemParentId,
        includeShortcuts: !fromSearch,
        ...(fromSearch
          ? {
              canOpenParentDirectory: canOpenSearchParentDirectory(
                itemParentId,
                searchView.parentDirectoryResolutions,
              ),
              onOpenParentDirectory: (entry, parentId) =>
                navigateToSearchDocument({ parent_id: parentId, title: entry.title }),
            }
          : {}),
        moveLocation: fromSearch ? searchMoveLocation() : directoryMoveLocation(),
        refreshContext,
      });
    }

    const folder = contextMenu.item as ServerDirectoryEntry;
    return objectActions.getDirectoryContextMenuItems(folder, {
      parentId: fromSearch ? (contextMenu.parentId ?? null) : currentFolderId,
      includeShortcuts: !fromSearch,
      onOpen: (entry) => fromSearch
        ? navigateToSearchDirectory(entry)
        : handleNavigate(entry.id, entry.name),
      moveLocation: fromSearch ? searchMoveLocation() : directoryMoveLocation(),
      refreshContext,
    });
  }

  async function handleBatchMoveToTarget(targetFolderId: string | null) {
    if (!batchMoveDialog || totalSelected === 0) return;
    const refreshTarget = captureDirectoryRefreshTarget();
    const target = normalizeDirectoryId(targetFolderId);
    const selectedFolders = [...selectedFolderIds];
    const selectedDocuments = [...selectedDocumentIds];

    if (target && selectedFolders.includes(target)) {
      error = translator.current('files.moveSelfError');
      return;
    }

    batchMoveDialog = { ...batchMoveDialog, saving: true };
    error = null;

    try {
      await moveFileItems({ folderIds: selectedFolders, documentIds: selectedDocuments }, target);
      batchMoveDialog = null;
      clearSelection();
      status = translator.current('files.batchMoved', { values: { count: selectedDocuments.length + selectedFolders.length } });
      await refreshDirectory(refreshTarget);
    } catch (err) {
      error = formatUserFacingError(err);
      batchMoveDialog = { excludedDirectoryIds: selectedFolders, saving: false };
    }
  }

  async function moveFileItems(items: FileTableDragItems, targetFolderId: string | null) {
    for (const id of items.documentIds) await moveDocument(id, targetFolderId);
    for (const id of items.folderIds) await moveDirectory(id, targetFolderId);
  }

  function canDropItems(items: FileTableDragItems, targetFolderId: string): boolean {
    const allMovable =
      items.folderIds.every((id) =>
        hasEffectiveOp(fileListIndex.folderById.get(id)?.effective_mask, EFFECTIVE_OP.REPARENT),
      )
      && items.documentIds.every((id) =>
        hasEffectiveOp(fileListIndex.documentById.get(id)?.effective_mask, EFFECTIVE_OP.REPARENT),
      );
    if (!allMovable) return false;
    const targetFolder = fileListIndex.folderById.get(targetFolderId);
    if (!targetFolder) return false;
    const requiredMask = requiredMoveDestinationMask(
      items.folderIds.length > 0,
      items.documentIds.length > 0,
    );
    return hasAllEffectiveOps(targetFolder.effective_mask, requiredMask);
  }

  async function handleDropMove(items: FileTableDragItems, targetFolderId: string) {
    if (
      dropMoveBusy
      || items.folderIds.includes(targetFolderId)
      || items.folderIds.length + items.documentIds.length === 0
      || !canDropItems(items, targetFolderId)
    ) return;

    dropMoveBusy = true;
    const refreshTarget = captureDirectoryRefreshTarget();
    error = null;
    try {
      await moveFileItems(items, targetFolderId);
      const movedCount = items.folderIds.length + items.documentIds.length;
      clearSelection();
      status = movedCount === 1
        ? translator.current('files.moved')
        : translator.current('files.batchMoved', { values: { count: movedCount } });
      await refreshDirectory(refreshTarget);
    } catch (err) {
      const accessDenied = isAccessDeniedError(err);
      // Reload because an earlier item in a multi-item move may have succeeded.
      await refreshDirectory(refreshTarget);
      if (!accessDenied) error = formatUserFacingError(err);
    } finally {
      dropMoveBusy = false;
    }
  }

  function handleBatchAccessRules(contextItemKey: string | null = null) {
    if (!canManageSelectionAccessRules) return;
    const targets: BatchRulesTarget[] = [
      ...[...selectedFolderIds].map((objectId) => {
        const folder = fileListIndex.folderById.get(objectId);
        return {
          objectType: 'directory' as const,
          objectId,
          name: folder?.name ?? objectId,
          effectiveMask: folder?.effective_mask,
        };
      }),
      ...[...selectedDocumentIds].map((objectId) => {
        const doc = fileListIndex.documentById.get(objectId);
        return {
          objectType: 'document' as const,
          objectId,
          name: doc?.title ?? objectId,
          effectiveMask: doc?.effective_mask,
        };
      }),
    ];
    objectActions.openBatchAccessRules(
      targets,
      contextItemKey,
      { dirTarget: captureDirectoryRefreshTarget(), fromSearch: false },
      focusedItemKey,
    );
  }

  async function handleCreateFolder() {
    const refreshTarget = captureDirectoryRefreshTarget();
    const name = await dialogStore.prompt({
      title: translator.current('files.newFolder'),
      message: translator.current('files.newFolderPrompt'),
      confirmLabel: translator.current('files.createFolder'),
      cancelLabel: translator.current('common.cancel'),
    });
    if (!name || !name.trim()) return;
    try {
      await createDirectory(refreshTarget.folderId, name.trim(), true);
      await refreshDirectory(refreshTarget);
    } catch (e) {
      error = String(e);
    }
  }

  async function handleDeleteSelected() {
    if (totalSelected === 0 || batchBusy) return;
    const refreshTarget = captureDirectoryRefreshTarget();
    const progressId = 'files:batch-delete';
    const progressTitle = translator.current('files.batchDeleting');
    const total = totalSelected;
    let completed = 0;
    batchBusy = true;
    updateBatchProgress(progressId, progressTitle, completed, total);
    try {
      for (const id of selectedFolderIds) {
        await deleteDirectory(id);
        completed += 1;
        updateBatchProgress(progressId, progressTitle, completed, total);
      }
      for (const id of selectedDocumentIds) {
        await deleteDocument(id);
        completed += 1;
        updateBatchProgress(progressId, progressTitle, completed, total);
      }
      clearSelection();
      await refreshDirectory(refreshTarget);
    } catch (e) {
      error = String(e);
    } finally {
      batchBusy = false;
      floatingProgressStore.remove(progressId);
    }
  }

  function updateBatchProgress(id: string, title: string, current: number, total: number) {
    const percent = total > 0 ? Math.round((current / total) * 100) : 0;
    floatingProgressStore.upsert(
      id,
      title,
      translator.current('files.batchProgress', { values: { current, total, percent } }),
      current,
      total,
    );
  }

  async function handleDownloadSelected() {
    if (totalSelected === 0 || batchBusy) return;
    batchBusy = true;
    error = null;
    try {
      await startDirectoryDownload([
        ...documents.filter(doc => selectedDocumentIds.has(doc.id)).map(doc => ({ id: doc.id, name: doc.title, kind: 'document' as const })),
        ...folders.filter(folder => selectedFolderIds.has(folder.id)).map(folder => ({ id: folder.id, name: folder.name, kind: 'directory' as const })),
      ], selectedItemsLabel, currentFolderId);
      clearSelection();
    } catch (e) { error = formatUserFacingError(e); }
    finally { batchBusy = false; }
  }

  function handleMoveSelected() {
    if (totalSelected === 0) return;
    batchMoveDialog = {
      excludedDirectoryIds: [...selectedFolderIds],
      saving: false,
    };
  }

  async function handleUploadFiles() {
    let selected: string | string[] | null;
    try {
      selected = await open({
        multiple: true,
        directory: false,
        pickerMode: 'document',
        fileAccessMode: 'scoped',
        title: translator.current('files.selectFilesToUpload'),
      });
    } catch (err) {
      handlePickerError(err);
      return;
    }
    if (!selected) return;
    const files = Array.isArray(selected) ? selected : [selected];
    if (files.length === 0) return;

    const candidates = files.map<UploadCandidate>((filePath) => ({
      sourcePath: filePath,
      name: uploadDisplayName(filePath),
      kind: 'file',
    }));
    await queueUploadCandidates(currentFolderId, candidates);
  }

  async function handleUploadFolder() {
    let selected: SelectedDirectory | null;
    try {
      selected = await pickDirectory({
        title: translator.current('files.selectFolderToUpload'),
      });
    } catch (err) {
      handlePickerError(err);
      return;
    }
    if (!selected) return;

    await queueUploadCandidates(currentFolderId, [{
      sourcePath: selected.path,
      name: selected.name || uploadDisplayName(selected.path),
      kind: 'directory',
    }]);
  }

  const DROP_BATCH_DEDUP_WINDOW_MS = 1000;

  async function handleDroppedUploadPaths(paths: string[]) {
    if (!canUploadToCurrentFolder) return;
    const uniquePaths = [...new Set(paths.map((path) => path.trim()).filter(Boolean))];
    if (uniquePaths.length === 0) return;

    const signature = droppedPathBatchSignature(uniquePaths);
    const now = Date.now();
    if (
      signature === lastDropBatchSignature
      && now - lastDropBatchAt < DROP_BATCH_DEDUP_WINDOW_MS
    ) {
      return;
    }
    lastDropBatchSignature = signature;
    lastDropBatchAt = now;

    const targetFolderId = currentFolderId;
    let unsupported = 0;
    const candidates: UploadCandidate[] = [];

    for (const path of uniquePaths) {
      const kind = await droppedUploadKind(path);
      if (kind) {
        candidates.push({
          sourcePath: path,
          name: uploadDisplayName(path),
          kind,
        });
      } else {
        unsupported += 1;
      }
    }

    if (candidates.length > 0) {
      await queueUploadCandidates(targetFolderId, candidates);
    }

    if (unsupported > 0) {
      notificationStore.warning(translator.current('files.dropUnsupported'));
    }
  }

  function droppedPathBatchSignature(paths: string[]) {
    return JSON.stringify([...paths].sort());
  }

  async function droppedUploadKind(path: string): Promise<'file' | 'directory' | null> {
    if (isAndroidTreeUri(path)) return 'directory';
    if (path.startsWith('content://')) return 'file';

    try {
      return await classifyUploadPath(path);
    } catch (err) {
      error = formatUserFacingError(err);
      return null;
    }
  }

  function handleNativeDragEnter() {
    if (!canUploadToCurrentFolder) return;
    dragUploadActive = true;
  }

  function handleNativeDragLeave() {
    dragUploadDepth = 0;
    dragUploadActive = false;
  }

  function handleHtmlDragEnter(event: DragEvent) {
    if (!canUploadToCurrentFolder || !hasFileDrag(event)) return;
    event.preventDefault();
    dragUploadDepth += 1;
    dragUploadActive = true;
  }

  function handleHtmlDragOver(event: DragEvent) {
    if (!canUploadToCurrentFolder || !hasFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    dragUploadActive = true;
  }

  function handleHtmlDragLeave(event: DragEvent) {
    if (!hasFileDrag(event)) return;
    dragUploadDepth = Math.max(0, dragUploadDepth - 1);
    if (dragUploadDepth === 0) dragUploadActive = false;
  }

  async function handleHtmlDrop(event: DragEvent) {
    if (!canUploadToCurrentFolder || !hasFileDrag(event)) return;
    event.preventDefault();
    dragUploadDepth = 0;
    dragUploadActive = false;

    if (nativeDragDropAvailable) return;

    const paths = droppedFilePaths(event);
    if (paths.length === 0) {
      notificationStore.warning(translator.current('files.dropUnsupported'));
      return;
    }
    await handleDroppedUploadPaths(paths);
  }

  function hasFileDrag(event: DragEvent) {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files');
  }

  function droppedFilePaths(event: DragEvent) {
    return Array.from(event.dataTransfer?.files ?? [])
      .map((file) => (file as File & { path?: string }).path ?? '')
      .filter(Boolean);
  }

  async function queueUploadCandidates(
    targetFolderId: string | null,
    candidates: UploadCandidate[],
  ) {
    if (candidates.length === 0) return;

    let listing;
    try {
      listing = await listDirectory(targetFolderId);
    } catch (err) {
      error = formatUserFacingError(err);
      return;
    }

    const fileCandidates = candidates.filter((candidate) => candidate.kind === 'file');
    const directoryCandidates = candidates.filter((candidate) => candidate.kind === 'directory');
    const { available: availableFiles, conflicting: conflictingFiles } = partitionUploadConflicts(
      fileCandidates,
      listing.folders,
      listing.documents,
    );
    const directoryResolutions = new Map<string, DirectoryFileConflictResolution[]>();
    const decisions: UploadConflictDecision<PendingUploadConflict>[] = [];
    const resolver = createUploadConflictResolver<PendingUploadConflict>(
      async (candidate, index) => {
        const resolution = await dialogStore.choose<UploadConflictAction>({
          title: translator.current('files.uploadConflictTitle'),
          message: translator.current('files.uploadConflictMessage'),
          detailLabel: translator.current('files.uploadConflictProgress', {
            values: { current: index + 1 },
          }),
          details: [{
            label: candidate.name,
            meta: candidate.relativePath
              ? translator.current('files.uploadConflictDirectoryFile', {
                values: { path: candidate.relativePath },
              })
              : translator.current('files.uploadConflictFile'),
            badge: translator.current('files.uploadConflictBadge'),
            kind: candidate.kind,
          }],
          applyToAllLabel: translator.current('files.uploadConflictApplyRemaining'),
          choices: [
            {
              value: 'overwrite',
              label: translator.current('files.uploadConflictOverwrite'),
              description: translator.current('files.uploadConflictOverwriteHint'),
              icon: 'arrowClockwise',
              intent: 'danger',
            },
            {
              value: 'keep_both',
              label: translator.current('files.uploadConflictKeepBoth'),
              description: translator.current('files.uploadConflictKeepBothHint'),
              icon: 'edit',
              intent: 'primary',
            },
            {
              value: 'skip',
              label: translator.current('files.uploadConflictSkip'),
              description: translator.current('files.uploadConflictSkipHint'),
              icon: 'prohibited',
              intent: 'neutral',
            },
          ],
          cancelLabel: translator.current('common.cancel'),
        });

        return resolution
          ? { action: resolution.value, applyToRemaining: resolution.applyToAll }
          : null;
      },
    );

    for (const candidate of conflictingFiles) {
      const decision = await resolver.resolve(candidate);
      if (!decision) return;
      decisions.push(decision);
    }

    for (const directory of directoryCandidates) {
      directoryResolutions.set(directory.sourcePath, []);
      try {
        await inspectUploadDirectoryConflicts(
          targetFolderId,
          directory.sourcePath,
          directory.name,
          async (conflict) => {
            const decision = await resolver.resolve({
              sourcePath: directory.sourcePath,
              name: conflict.name,
              kind: 'file',
              directoryPath: directory.sourcePath,
              relativePath: conflict.relativePath,
            });
            if (decision) decisions.push(decision);
          },
        );
      } catch (err) {
        error = formatUserFacingError(err);
        return;
      }
      if (resolver.cancelled) return;
    }

    const batchId = createUploadId();
    const batchCreatedAt = Math.floor(Date.now() / 1000);
    const batchName = breadcrumbSegments.at(-1)?.label ?? translator.current('files.rootDirectory');
    const requests: UploadEnqueueRequest[] = [];
    const add = (candidate: UploadCandidate, conflictStrategy: UploadConflictStrategy, conflictResolutions: DirectoryFileConflictResolution[] = []) => {
      requests.push({
        uploadId: createUploadId(), fileName: candidate.name, sourcePath: candidate.sourcePath,
        kind: candidate.kind, targetParentId: targetFolderId, conflictStrategy, conflictResolutions,
        uploadName: candidate.name, batchId, batchName, batchCreatedAt, batchIndex: requests.length,
      });
    };
    for (const candidate of availableFiles) add(candidate, 'fail');
    for (const { candidate, action } of decisions) {
      if (candidate.directoryPath && candidate.relativePath) {
        directoryResolutions.get(candidate.directoryPath)?.push({ relativePath: candidate.relativePath, conflictStrategy: action });
      } else { add(candidate, action); }
    }
    for (const candidate of directoryCandidates) add(candidate, 'fail', directoryResolutions.get(candidate.sourcePath) ?? []);
    // Preserve selection order even when conflict decisions were collected separately.
    requests.sort((a, b) => candidates.findIndex(c => c.sourcePath === a.sourcePath) - candidates.findIndex(c => c.sourcePath === b.sourcePath));
    requests.forEach((request, index) => { request.batchIndex = index; });
    try {
      const result = await uploadStore.addBatch(requests);
      if (result.tasks.length > 1) notificationStore.success(
        translator.current('tasks.batchQueued', { values: { count: result.tasks.length } }),
        undefined,
        { action: { label: translator.current('tasks.viewTransfers'), onClick: () => { void goto('/home/tasks?tab=uploads'); } } },
      );
      if (result.failed.length) {
        error = translator.current('tasks.batchEnqueueFailed', { values: { count: result.failed.length } }) + '\n' + result.failed.map(item => `${requests.find(r => r.uploadId === item.id)?.fileName ?? item.id}: ${item.error}`).join('\n');
      }
    } catch (err) { error = formatUserFacingError(err); }
  }

  function createUploadId() {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function formatList(value: string[] | undefined | null) {
    return value?.length ? value.join(', ') : translator.current('common.none');
  }

  function updateSearchPreviewPanelPosition() {
    if (!searchPreviewRoot || typeof window === 'undefined') {
      searchPreviewPanelStyle = '';
      searchPreviewListMaxHeight = 'min(364px, 52vh)';
      return;
    }

    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const margin = 16;
    const rect = searchPreviewRoot.getBoundingClientRect();
    const preferredWidth = Math.max(rect.width, 460);
    const width = Math.max(0, Math.min(preferredWidth, viewportWidth - margin * 2));
    const maxLeft = Math.max(margin, viewportWidth - width - margin);
    const left = Math.min(Math.max(rect.right - width, margin), maxLeft);
    const top = rect.bottom + 6;
    const availableHeight = viewportHeight > 0
      ? Math.max(160, Math.min(364, Math.floor(viewportHeight - top - margin)))
      : 364;

    searchPreviewPanelStyle = `left: ${Math.round(left)}px; top: ${Math.round(top)}px; width: ${Math.round(width)}px;`;
    searchPreviewListMaxHeight = `${availableHeight}px`;
  }

  function queueSearchPreviewPanelPosition() {
    updateSearchPreviewPanelPosition();

    if (typeof requestAnimationFrame === 'undefined') {
      return;
    }

    if (searchPreviewPositionFrame !== null) return;
    searchPreviewPositionFrame = requestAnimationFrame(() => {
      searchPreviewPositionFrame = null;
      if (searchPreviewOpen) updateSearchPreviewPanelPosition();
    });
  }

  function clearSearchPreviewPanelPosition() {
    if (searchPreviewPositionFrame === null || typeof cancelAnimationFrame === 'undefined') return;
    cancelAnimationFrame(searchPreviewPositionFrame);
    searchPreviewPositionFrame = null;
  }

  function closeSearchPreview(dismiss = false) {
    clearSearchPreviewPanelPosition();
    searchPreviewController.stopLoading();
    if (dismiss) {
      searchPreviewDismissed = true;
    } else {
      searchBoxFocused = false;
      searchPreviewDismissed = false;
    }
    searchPreviewActiveIndex = -1;
  }

  function handleSearchBoxFocusIn() {
    if (!canUseServerSearch) return;
    const wasFocused = searchBoxFocused;
    searchBoxFocused = true;
    if (!wasFocused && searchPreviewHasQuery) {
      searchPreviewDismissed = false;
      queueSearchPreviewPanelPosition();
      if (
        !searchPreviewController.state.results
        || searchPreviewController.state.query !== searchQuery.trim()
      ) {
        searchPreviewController.schedule(true);
      }
    }
  }

  function handleSearchBoxFocusOut(event: FocusEvent) {
    const container = event.currentTarget as HTMLElement;
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && container.contains(nextTarget)) return;
    closeSearchPreview();
  }

  function focusFilesSearchInput() {
    if (!canUseServerSearch) return;
    const target = searchView.open ? searchViewInput : searchInput;
    target?.focus({ preventScroll: true });
    target?.select();
  }

  function hasBlockingFilesDialog() {
    return objectActions.hasOpenDialog || Boolean(batchMoveDialog);
  }

  function handleFindShortcut(event: KeyboardEvent) {
    if (!isFindShortcut(event)) return;

    if (!canUseServerSearch || hasBlockingFilesDialog()) return;
    event.preventDefault();
    focusFilesSearchInput();
  }

  function handleSearchInput(event?: Event) {
    if (!canUseServerSearch) return;
    if (event?.currentTarget instanceof HTMLInputElement) {
      searchQuery = event.currentTarget.value;
    }
    searchPreviewDismissed = false;
    searchPreviewActiveIndex = -1;
    if (!searchPreviewHasQuery) {
      searchPreviewController.clearDebounce();
      searchPreviewController.resetResults(true);
      return;
    }
    queueSearchPreviewPanelPosition();
    searchPreviewController.schedule();
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    if (!canUseServerSearch) return;
    if (event.key === 'Escape') {
      if (searchPreviewOpen) {
        event.preventDefault();
        closeSearchPreview(true);
      }
      return;
    }

    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && searchPreviewHasQuery && searchPreviewRows.length > 0) {
      event.preventDefault();
      searchPreviewDismissed = false;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const start = searchPreviewActiveIndex < 0 ? (delta > 0 ? -1 : 0) : searchPreviewActiveIndex;
      searchPreviewActiveIndex = (start + delta + searchPreviewRows.length) % searchPreviewRows.length;
      document.getElementById(`files-search-preview-option-${searchPreviewActiveIndex}`)?.scrollIntoView({ block: 'nearest' });
      return;
    }

    if ((event.key === 'Home' || event.key === 'End') && searchPreviewOpen && searchPreviewRows.length > 0) {
      event.preventDefault();
      searchPreviewActiveIndex = event.key === 'Home' ? 0 : searchPreviewRows.length - 1;
      document.getElementById(`files-search-preview-option-${searchPreviewActiveIndex}`)?.scrollIntoView({ block: 'nearest' });
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (searchPreviewOpen && searchPreviewActiveIndex >= 0) {
        const row = searchPreviewRows[searchPreviewActiveIndex];
        if (row) {
          if (row.kind === 'directory') void navigateToSearchDirectory(row.directory);
          else void navigateToSearchDocument(row.document);
          return;
        }
      }
      if (!searchPreviewHasQuery) return;
      openSearchView(true);
    }
  }

  const handleSearchPreviewScroll = searchPreviewController.handleScroll;

  function openSearchView(runImmediately = false) {
    if (!canUseServerSearch) return;
    const query = searchQuery.trim();
    if (!query) return;
    closeSearchPreview();
    searchView.openSearch({
      query,
      filter: 'all',
      sortBy: 'name',
      sortOrder: 'asc',
      runImmediately,
    });
  }

  function closeSearchView(restoreFocus = true) {
    searchView.closeSearch();
    if (restoreFocus) {
      void tick().then(() => searchInput?.focus({ preventScroll: true }));
    }
  }

  async function navigateToSearchParentDirectory(parentId: string, parentName?: string) {
    if (navigationUnavailable) return;
    closeSearchPreview();
    closeSearchView(false);
    const target = normalizeDirectoryId(parentId);
    await navigateDirectory({
      folderId: target,
      navigationRootId: target,
      navigationRootLabel: target === null ? null : (parentName?.trim() || shortIdentifier(target)),
      navHistory: [],
    });
  }

  async function navigateToSearchDirectory(directory: { id: string; name: string }) {
    if (navigationUnavailable) return;
    closeSearchPreview();
    closeSearchView(false);
    const ok = await navigateDirectory({
      folderId: directory.id, navigationRootId: directory.id, navigationRootLabel: directory.name, navHistory: [],
    });
    if (ok) {
      await rememberVisit(currentFilePreferenceScope(), directoryToRecord(directory, null));
    }
  }

  function currentFilePreferenceScope(): FilePreferenceScope {
    return {
      serverAddress: serverStateStore.remoteAddress,
      userId: authStore.userId,
    };
  }

  async function navigateToSearchDocument(document: { parent_id?: string | null; name?: string; title?: string }) {
    if (navigationUnavailable) return;
    closeSearchPreview();
    closeSearchView(false);
    const parent = normalizeDirectoryId(document.parent_id);
    const ok = await navigateDirectory({
      folderId: parent, navigationRootId: parent,
      navigationRootLabel: parent === null ? null : shortIdentifier(parent), navHistory: [],
    });
    if (ok) {
      status = translator.current('files.searchOpenedParent', { values: { name: document.name ?? document.title ?? '' } });
    }
  }

  function handleNavigateTrash() {
    const folder = currentFolderId ?? ROOT_DIRECTORY_ID;
    goto(`/home/trash?folder=${encodeURIComponent(folder)}`);
  }

  function setSort(field: SortField) {
    if (sortField === field) {
      sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      sortField = field;
      sortDirection = field === 'name' ? 'asc' : 'desc';
    }
    sortRevision += 1;
    fileTableResetKey += 1;
    directorySorter?.resort(directoryGeneration, sortRevision, sortField, sortDirection);
  }

  function sortIcon(field: SortField): IconName {
    if (sortField !== field) return 'arrowSort';
    return sortDirection === 'asc' ? 'arrowSortUp' : 'arrowSortDown';
  }

  function applyMarqueeSelection(
    keys: Set<string>,
    baseKeys: Set<string>,
  ) {
    const folders = new Set<string>();
    const documents = new Set<string>();
    const addKey = (key: string) => {
      const item = parseFileSelectionKey(key);
      if (!item) return;
      if (item.kind === 'folder') folders.add(item.id);
      else documents.add(item.id);
    };
    for (const key of baseKeys) addKey(key);
    let lastKey: string | null = null;
    for (const key of keys) {
      addKey(key);
      lastKey = key;
    }
    commitSelection(folders, documents);
    focusedItemKey = lastKey;
    selectionAnchorKey = lastKey;
  }

  function sortFieldIcon(field: SortField): IconName {
    if (field === 'name') return 'textSortAscending';
    if (field === 'modified') return 'calendar';
    return 'database';
  }

  function sortTitle(field: SortField) {
    const label = field === 'name'
      ? translator.current('files.sortByName')
      : field === 'size'
        ? translator.current('files.sortBySize')
        : translator.current('files.sortByModified');
    const direction = sortField === field
      ? (sortDirection === 'asc' ? translator.current('files.ascending') : translator.current('files.descending'))
      : translator.current('files.notSorted');
    return `${label} · ${direction}`;
  }

  function handlePickerError(err: unknown) {
    const message = formatUserFacingError(err);
    if (isPickerCancel(message)) return;

    error = message.includes('Folder picker is not implemented')
      ? translator.current('files.mobileFolderUploadUnsupported')
      : message;
  }

  onMount(() => {
    let unlistenDragDrop: UnlistenFn | null = null;
    let disposed = false;
    let unlistenUploads: UnlistenFn | null = null;
    let uploadRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    void listen<UploadTaskDto>('cfms:upload-task', ({ payload: task }) => {
      if (disposed || !['completed', 'skipped'].includes(task.status) || !sameDirectoryId(task.target_parent_id, currentFolderId)) return;
      const refreshTarget = captureDirectoryRefreshTarget();
      const refreshGeneration = directoryGeneration;
      clearTimeout(uploadRefreshTimer);
      uploadRefreshTimer = setTimeout(() => {
        if (!disposed && refreshGeneration === directoryGeneration) void refreshDirectory(refreshTarget);
      }, 250);
    }).then(stop => { if (disposed) stop(); else unlistenUploads = stop; });
    directorySorter = createProgressiveDirectorySorter(handleDirectorySnapshot, handleDirectorySorterError);
    const unregisterKeyboardCommands = registerKeyboardCommands([
      ...([-1, 1] as const).map((direction) => ({
        id: direction === -1 ? 'files.back' : 'files.forward',
        label: () => translator.current(direction === -1 ? 'files.goBack' : 'files.goForward'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: direction === -1 ? 'ArrowLeft' : 'ArrowRight', alt: true }],
        scope: 'page' as const,
        enabled: () => !searchView.open && (direction === -1 ? canGoBack : canGoForward) && !navigationUnavailable && !hasBlockingFilesDialog(),
        handler: () => handleHistoryNavigate(direction),
      })),
      {
        id: 'files.find',
        label: () => translator.current('files.search'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: 'f', primary: true }],
        scope: 'page',
        enabled: () => canUseServerSearch && !hasBlockingFilesDialog(),
        allowInEditable: true,
        handler: handleFindShortcut,
      },
      {
        id: 'files.address',
        label: () => translator.current('files.editAddress'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: 'd', alt: true }, { key: 'F4' }],
        scope: 'page',
        enabled: () => !searchView.open && nodeLookupEnabled && !navigationUnavailable && !hasBlockingFilesDialog(),
        allowInEditable: true,
        handler: () => { void addressBar?.beginEdit(); },
      },
      {
        id: 'files.parent',
        label: () => translator.current('files.parentDirectory'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: 'Backspace' }, { key: 'ArrowUp', alt: true }],
        scope: 'page',
        enabled: () => !searchView.open && canGoToParent && !navigationUnavailable && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('go-parent', event),
      },
      {
        id: 'files.refresh',
        label: () => translator.current('common.refresh'),
        group: () => translator.current('files.title'),
        shortcuts: FILE_SHORTCUTS.refresh,
        scope: 'page',
        enabled: () => !searchView.open && !navigationUnavailable && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('refresh', event),
      },
      {
        id: 'files.create-folder',
        label: () => translator.current('files.createFolder'),
        group: () => translator.current('files.title'),
        shortcuts: FILE_SHORTCUTS.createFolder,
        scope: 'page',
        enabled: () => !searchView.open && !loading && !batchBusy && canCreateDirectoryInCurrentFolder && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('create-folder', event),
      },
      {
        id: 'files.select-all',
        label: () => translator.current('files.selectAll'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: 'a', primary: true }],
        scope: 'page',
        enabled: () => !searchView.open && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('select-all', event),
      },
      {
        id: 'files.clear-selection',
        label: () => translator.current('files.selectNone'),
        group: () => translator.current('files.title'),
        shortcuts: [{ key: 'Escape' }],
        scope: 'page',
        enabled: () => !searchView.open && totalSelected > 0 && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('clear-selection', event),
      },
      {
        id: 'files.delete',
        label: () => translator.current('common.delete'),
        group: () => translator.current('files.title'),
        shortcuts: FILE_SHORTCUTS.delete,
        scope: 'page',
        enabled: () => !searchView.open && canDeleteSelection && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('delete-selection', event),
      },
      {
        id: 'files.rename',
        label: () => translator.current('files.rename'),
        group: () => translator.current('files.title'),
        shortcuts: FILE_SHORTCUTS.rename,
        scope: 'page',
        enabled: () => !searchView.open && canRenameSelection && !hasBlockingFilesDialog(),
        handler: (event) => executeFileManagerShortcut('rename-selection', event),
      },
    ]);
    coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    try {
      marqueeSelectionEnabled = !isMobilePlatform();
    } catch {
      marqueeSelectionEnabled = !coarsePointer;
    }
    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (!searchPreviewOpen || !searchPreviewRoot || !(event.target instanceof Node)) return;
      if (!searchPreviewRoot.contains(event.target)) {
        closeSearchPreview();
      }
    };
    const handleSearchPreviewViewportChange = () => {
      if (searchPreviewOpen) queueSearchPreviewPanelPosition();
    };

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    window.addEventListener('resize', handleSearchPreviewViewportChange);
    window.addEventListener('scroll', handleSearchPreviewViewportChange, true);
    objectActions.startUploadProgressListener();
    getCurrentWebview().onDragDropEvent((event) => {
      if (disposed) return;
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        handleNativeDragEnter();
      } else if (event.payload.type === 'drop') {
        dragUploadDepth = 0;
        dragUploadActive = false;
        void handleDroppedUploadPaths(event.payload.paths);
      } else {
        handleNativeDragLeave();
      }
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      nativeDragDropAvailable = true;
      unlistenDragDrop = fn;
    }).catch(() => {
      if (disposed) return;
      nativeDragDropAvailable = false;
      /* HTML5 drag/drop remains as a best-effort fallback. */
    });
    const hasRequestedFolder = page.url.searchParams.has('folder');
    const requestedFolder = normalizeDirectoryId(page.url.searchParams.get('folder'));
    const requestedName = page.url.searchParams.get('name');
    const requestedDocumentId = page.url.searchParams.get('document')?.trim() || null;
    const requestedDocumentName = page.url.searchParams.get('documentName')?.trim() || null;
    navigationScope = currentFilePreferenceScope();
    const rememberedTimeline = fileManagerNavigationStore.restoreTimeline(navigationScope.serverAddress, navigationScope.userId);
    const initialNavigation = rememberedTimeline?.entries[rememberedTimeline.cursor] ?? {
      folderId: null, navigationRootId: null, navigationRootLabel: null, navHistory: [],
    };
    applyDirectoryNavigation(initialNavigation);
    navigationTimeline = rememberedTimeline ?? { entries: [], cursor: -1 };
    navigationStateReady = true;
    if (hasRequestedFolder) {
      const visit = navigateDirectory({
        folderId: requestedFolder, navigationRootId: requestedFolder,
        navigationRootLabel: requestedFolder ? requestedName || shortIdentifier(requestedFolder) : null,
        navHistory: [],
      });
      const generation = directoryGeneration;
      void visit.then((ok) => {
        if (disposed || generation !== directoryGeneration) return;
        if (ok) {
          if (requestedDocumentId) {
            pendingAddressDocument = {
              id: requestedDocumentId,
              label: requestedDocumentName || shortIdentifier(requestedDocumentId),
              parentId: requestedFolder,
            };
            void revealPendingAddressDocument(directoryLoadPhase === 'complete');
          }
          return;
        }
        if (isDeniedDirectory(requestedFolder)) return;
        // This route has no cached rows yet. Reload the previous location when
        // an explicit URL/favorite cannot be opened, without recording a visit.
        if (navigationTimeline.entries.length === 0) navigationTimeline = recordDirectoryVisit(navigationTimeline, initialNavigation);
        if (!sameDirectoryId(requestedFolder, initialNavigation.folderId)) void loadDirectory(initialNavigation.folderId, true);
      });
    } else {
      navigationTimeline = recordDirectoryVisit(navigationTimeline, initialNavigation);
      void loadDirectory(initialNavigation.folderId);
    }
    void objectActions.reloadUserPreference();
    return () => {
      disposed = true;
      directoryRefresh.setBlocked(true);
      directoryRefresh.invalidate();
      clearRefreshErrorNotification();
      clearTimeout(uploadRefreshTimer);
      unlistenUploads?.();
      directoryGeneration = directoryLoader.invalidate();
      resolveFirstDirectorySnapshot?.(false);
      resolveFirstDirectorySnapshot = null;
      directorySorter?.dispose();
      directorySorter = null;
      nativeDragDropAvailable = false;
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('resize', handleSearchPreviewViewportChange);
      window.removeEventListener('scroll', handleSearchPreviewViewportChange, true);
      unregisterKeyboardCommands();
      searchPreviewController.dispose();
      clearSearchPreviewPanelPosition();
      searchView.cancel();
      objectActions.dispose();
      if (unlistenDragDrop) unlistenDragDrop();
    };
  });

  return {

    get SORT_FIELDS() { return SORT_FIELDS; },
    get addressBar() { return addressBar; },
    set addressBar(value) { addressBar = value; },
    get addressLookupError() { return addressLookupError; },
    set addressLookupError(value) { addressLookupError = value; },
    applyMarqueeSelection,
    get batchMoveDialog() { return batchMoveDialog; },
    set batchMoveDialog(value) { batchMoveDialog = value; },
    get batchMoveDestinationMask() { return batchMoveDestinationMask; },
    get breadcrumbSegments() { return breadcrumbSegments; },
    canDropItems,
    get canGoBack() { return canGoBack; },
    get canGoForward() { return canGoForward; },
    get canGoToParent() { return canGoToParent; },
    get canUseServerSearch() { return canUseServerSearch; },
    closeSearchView,
    get contextMenu() { return contextMenu; },
    set contextMenu(value) { contextMenu = value; },
    get contextMenuItems() { return contextMenuItems; },
    get currentFolderId() { return currentFolderId; },
    set currentFolderId(value) { currentFolderId = value; },
    deselectAll,
    get detailModel() { return detailModel; },
    set detailModel(value) { detailModel = value; },
    get detailsOpen() { return detailsOpen; },
    set detailsOpen(value) { detailsOpen = value; },
    get directoryAccessDenied() { return directoryAccessDenied; },
    set directoryAccessDenied(value) { directoryAccessDenied = value; },
    get directoryLoadPhase() { return directoryLoadPhase; },
    set directoryLoadPhase(value) { directoryLoadPhase = value; },
    get directorySearchPlaceholder() { return directorySearchPlaceholder; },
    get documents() { return documents; },
    set documents(value) { documents = value; },
    get dragUploadActive() { return dragUploadActive; },
    set dragUploadActive(value) { dragUploadActive = value; },
    get fileCommandActions() { return fileCommandActions; },
    get fileTable() { return fileTable; },
    set fileTable(value) { fileTable = value; },
    get fileTableResetKey() { return fileTableResetKey; },
    set fileTableResetKey(value) { fileTableResetKey = value; },
    get folders() { return folders; },
    set folders(value) { folders = value; },
    handleAddressBeginEdit,
    handleAddressCancel,
    handleAddressSubmit,
    handleBatchMoveToTarget,
    handleBreadcrumbNavigate,
    handleDocumentActivate,
    handleDocumentClick,
    handleDragSelection,
    handleDropMove,
    handleFileRowKeydown,
    handleFolderActivate,
    handleFolderClick,
    handleGoToParent,
    handleHistoryNavigate,
    handleHtmlDragEnter,
    handleHtmlDragLeave,
    handleHtmlDragOver,
    handleHtmlDrop,
    handleReturnFromDeniedDirectory,
    handleSearchBoxFocusIn,
    handleSearchBoxFocusOut,
    handleSearchInput,
    handleSearchKeydown,
    handleSearchPreviewScroll,
    hasPermission,
    hideContextMenu,
    get knownAddressPath() { return knownAddressPath; },
    loadDirectory,
    get loading() { return loading; },
    set loading(value) { loading = value; },
    get marqueeSelectionEnabled() { return marqueeSelectionEnabled; },
    set marqueeSelectionEnabled(value) { marqueeSelectionEnabled = value; },
    get moveInitialBreadcrumb() { return moveInitialBreadcrumb; },
    navigateToSearchDirectory,
    navigateToSearchDocument,
    navigateToSearchParentDirectory,
    get navigationRootId() { return navigationRootId; },
    set navigationRootId(value) { navigationRootId = value; },
    get navigationUnavailable() { return navigationUnavailable; },
    get nodeLookupEnabled() { return nodeLookupEnabled; },
    get objectActions() { return objectActions; },
    openSearchView,
    retryDirectoryLoad,
    get searchInput() { return searchInput; },
    set searchInput(value) { searchInput = value; },
    get searchPreview() { return searchPreviewController.state; },
    set searchPreview(value) { searchPreviewController.state = value; },
    get searchPreviewActiveIndex() { return searchPreviewActiveIndex; },
    get searchPreviewHasQuery() { return searchPreviewHasQuery; },
    get searchPreviewListMaxHeight() { return searchPreviewListMaxHeight; },
    get searchPreviewOpen() { return searchPreviewOpen; },
    get searchPreviewPanelStyle() { return searchPreviewPanelStyle; },
    set searchPreviewPanelStyle(value) { searchPreviewPanelStyle = value; },
    get searchPreviewRoot() { return searchPreviewRoot; },
    set searchPreviewRoot(value) { searchPreviewRoot = value; },
    get searchPreviewRows() { return searchPreviewRows; },
    get searchQuery() { return searchQuery; },
    set searchQuery(value) { searchQuery = value; },
    get searchView() { return searchView; },
    get searchViewInput() { return searchViewInput; },
    set searchViewInput(value) { searchViewInput = value; },
    get selectMode() { return selectMode; },
    set selectMode(value) { selectMode = value; },
    get selectedDocumentIds() { return selectedDocumentIds; },
    set selectedDocumentIds(value) { selectedDocumentIds = value; },
    get selectedFolderIds() { return selectedFolderIds; },
    set selectedFolderIds(value) { selectedFolderIds = value; },
    get selectedItemsLabel() { return selectedItemsLabel; },
    setSort,
    showCurrentDirectoryContextMenu,
    showDocumentContextMenu,
    showFilesPageBlankContextMenu,
    showFolderContextMenu,
    showSearchDirectoryContextMenu,
    showSearchDocumentContextMenu,
    get sortDirection() { return sortDirection; },
    set sortDirection(value) { sortDirection = value; },
    get sortField() { return sortField; },
    set sortField(value) { sortField = value; },
    sortFieldIcon,
    sortIcon,
    sortTitle,
    get statusBarPrimary() { return statusBarPrimary; },
    get statusBarSecondary() { return statusBarSecondary; },

  };

}
