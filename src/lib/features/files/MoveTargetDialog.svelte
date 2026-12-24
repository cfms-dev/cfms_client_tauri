<script lang="ts">
  import { onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { _ as t } from 'svelte-i18n';
  import type { ServerDirectoryEntry, ServerObjectType } from '#lib/api.ts';
  import {
    excludedDirectorySet,
    normalizeDirectoryId,
    sameDirectoryId,
    type DirectoryBreadcrumbSegment,
  } from '#lib/features/files/file-browser.ts';
  import {
    EFFECTIVE_OP,
    hasAllEffectiveOps,
    hasEffectiveOp,
  } from '#lib/features/access/effective-permissions.ts';
  import { createDirectoryPickerState } from '#lib/features/files/directory-picker-state.svelte.ts';
  import DirectoryBrowserDialog from '#lib/features/files/DirectoryBrowserDialog.svelte';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import VirtualList from '#lib/shared/ui/VirtualList.svelte';

  type MoveTargetRow =
    | { kind: 'parent' }
    | { kind: 'folder'; folder: ServerDirectoryEntry };

  let {
    objectType,
    objectName,
    initialFolderId = null,
    navigationRootId = null,
    originalParentId = null,
    initialBreadcrumb = [],
    excludedDirectoryIds = [],
    requiredDestinationMask,
    moving = false,
    onMove,
    onCancel,
  }: {
    objectType: ServerObjectType;
    objectName: string;
    initialFolderId?: string | null;
    navigationRootId?: string | null;
    originalParentId?: string | null;
    initialBreadcrumb?: DirectoryBreadcrumbSegment[];
    excludedDirectoryIds?: string[];
    requiredDestinationMask?: number;
    moving?: boolean;
    onMove: (targetFolderId: string | null) => void;
    onCancel: () => void;
  } = $props();

  const picker = createDirectoryPickerState();
  const coarsePointer = new MediaQuery('(pointer: coarse)', false);
  const rowHeight = $derived(coarsePointer.current ? 48 : 45);

  const title = $derived(
    objectType === 'directory'
      ? $t('files.moveDirectoryTitle', { values: { name: objectName } })
      : $t('files.moveDocumentTitle', { values: { name: objectName } }),
  );
  const excludedIds = $derived(excludedDirectorySet(excludedDirectoryIds));
  const visibleFolders = $derived(
    picker.folders.filter(
      (folder) => !excludedIds.has(folder.id) && hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.LIST_DIRECTORY),
    ),
  );
  const effectiveRequiredMask = $derived(
    requiredDestinationMask ?? (objectType === 'directory' ? EFFECTIVE_OP.CREATE_DIRECTORY : EFFECTIVE_OP.CREATE_DOCUMENT),
  );
  const normalizedNavigationRootId = $derived(normalizeDirectoryId(navigationRootId));
  const parentTargetId = $derived.by<string | null | undefined>(() => {
    if (
      normalizedNavigationRootId !== null
      && picker.breadcrumb.length <= 1
      && sameDirectoryId(picker.currentFolderId, normalizedNavigationRootId)
    ) {
      return undefined;
    }

    if (picker.parentId !== null) return picker.parentId;

    const currentBreadcrumbEntry = picker.breadcrumb[picker.breadcrumb.length - 1];
    if (currentBreadcrumbEntry && sameDirectoryId(picker.currentFolderId, currentBreadcrumbEntry.id)) {
      return picker.breadcrumb[picker.breadcrumb.length - 2]?.id ?? null;
    }

    return undefined;
  });
  const targetRows = $derived.by<MoveTargetRow[]>(() => [
    ...(parentTargetId !== undefined ? [{ kind: 'parent' } as const] : []),
    ...visibleFolders.map((folder) => ({ kind: 'folder' as const, folder })),
  ]);
  const canMoveHere = $derived(
    !moving
      && !picker.loading
      && picker.loadError === null
      && !sameDirectoryId(picker.currentFolderId, originalParentId)
      && hasAllEffectiveOps(picker.currentFolderEffectiveMask, effectiveRequiredMask),
  );

  onMount(() => {
    picker.initialize(initialFolderId, initialBreadcrumb);
    void picker.loadDirectory(picker.currentFolderId);
  });

  function handleMoveHere() {
    if (!canMoveHere) return;
    onMove(picker.currentFolderId);
  }
</script>

<DirectoryBrowserDialog
  {title}
  breadcrumb={picker.breadcrumb}
  currentFolderId={picker.currentFolderId}
  loading={picker.loading}
  loadError={picker.loadError}
  busy={moving}
  showRootOnError
  {rowHeight}
  onNavigateRoot={() => void picker.navigateToRoot()}
  onNavigateBreadcrumb={(targetId) => void picker.navigateByBreadcrumb(targetId)}
  onRefresh={() => void picker.loadDirectory(picker.currentFolderId)}
  onClose={onCancel}
>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-md3-outline">
    <VirtualList
      items={targetRows}
      keyOf={(row) => row.kind === 'parent' ? 'parent' : `folder:${row.folder.id}`}
      estimateSize={rowHeight}
      overscan={8}
      threshold={80}
      resetKey={picker.currentFolderId ?? 'root'}
      viewportClass="directory-browser-viewport"
      keyboardNavigation
    >
      {#snippet children(row, index)}
        {#if row.kind === 'parent'}
          <button
            type="button"
            disabled={moving}
            onclick={() => { if (parentTargetId !== undefined) void picker.navigateToParent(parentTargetId); }}
            class={"grid w-full grid-cols-[auto_1fr] items-center gap-3 border-b border-md3-outline/50 px-4 py-3 text-left transition-colors hover:bg-md3-primary-container/20 disabled:cursor-not-allowed disabled:opacity-50" + ((index === targetRows.length - 1) ? " border-b-0" : '')}
          >
            <span class="text-md3-primary-emphasis">
              <Icon name="arrowUp" size="20px" />
            </span>
            <span class="min-w-0 truncate text-sm font-medium text-md3-primary-emphasis">
              {$t('files.parentDirectory')}
            </span>
          </button>
        {:else}
          <button
            type="button"
            disabled={moving}
            onclick={() => void picker.navigateToFolder(row.folder)}
            class={"grid w-full grid-cols-[auto_1fr] items-center gap-3 border-b border-md3-outline/50 px-4 py-3 text-left transition-colors hover:bg-md3-primary-container/20 disabled:cursor-not-allowed disabled:opacity-50" + ((index === targetRows.length - 1) ? " border-b-0" : '')}
          >
            <span class="text-md3-primary-emphasis">
              <Icon name="folder" size="20px" />
            </span>
            <span class="min-w-0 truncate text-sm font-medium text-md3-primary-emphasis">
              {row.folder.name}
            </span>
          </button>
        {/if}
      {/snippet}
    </VirtualList>

    {#if visibleFolders.length === 0 && parentTargetId === undefined}
      <p class="px-4 py-10 text-center text-sm text-md3-on-surface-variant">
        {$t('files.noSubdirectories')}
      </p>
    {:else if visibleFolders.length === 0}
      <p class="border-t border-md3-outline/50 px-4 py-10 text-center text-sm text-md3-on-surface-variant">
        {$t('files.noSubdirectories')}
      </p>
    {/if}
  </div>

  {#snippet footer()}
    <DialogActionButton disabled={moving} onclick={onCancel}>
      {$t('common.cancel')}
    </DialogActionButton>
    <DialogActionButton
      variant="primary"
      disabled={!canMoveHere}
      onclick={handleMoveHere}
    >
      {#if moving}
        <ProgressRing size={16} strokeWidth={2.4} label={$t('common.loadingEllipsis')} />
      {:else}
        <Icon name="folderArrowRight" size="16px" />
      {/if}
      {$t('files.moveHere')}
    </DialogActionButton>
  {/snippet}
</DirectoryBrowserDialog>
