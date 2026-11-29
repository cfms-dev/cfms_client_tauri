<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    type ServerDirectoryEntry,
    type ServerObjectType,
  } from '#lib/api.ts';
  import {
    excludedDirectorySet,
    formatDirectoryPath,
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
  import Breadcrumb from '#lib/features/files/Breadcrumb.svelte';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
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
  const currentFolderId = $derived(picker.currentFolderId);
  const parentId = $derived(picker.parentId);
  const folders = $derived(picker.folders);
  const breadcrumb = $derived(picker.breadcrumb);
  const loading = $derived(picker.loading);
  const loadError = $derived(picker.loadError);

  const title = $derived(
    objectType === 'directory'
      ? $t('files.moveDirectoryTitle', { values: { name: objectName } })
      : $t('files.moveDocumentTitle', { values: { name: objectName } }),
  );
  const excludedIds = $derived(excludedDirectorySet(excludedDirectoryIds));
  const visibleFolders = $derived(
    folders.filter(
      (folder) => !excludedIds.has(folder.id) && hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.LIST_DIRECTORY),
    ),
  );
  const effectiveRequiredMask = $derived(
    requiredDestinationMask ?? (objectType === 'directory' ? EFFECTIVE_OP.CREATE_DIRECTORY : EFFECTIVE_OP.CREATE_DOCUMENT),
  );
  const currentPath = $derived(formatDirectoryPath(breadcrumb));
  const normalizedNavigationRootId = $derived(normalizeDirectoryId(navigationRootId));
  const parentTargetId = $derived.by<string | null | undefined>(() => {
    if (
      normalizedNavigationRootId !== null
      && breadcrumb.length <= 1
      && sameDirectoryId(currentFolderId, normalizedNavigationRootId)
    ) {
      return undefined;
    }

    if (parentId !== null) return parentId;

    const currentBreadcrumbEntry = breadcrumb[breadcrumb.length - 1];
    if (currentBreadcrumbEntry && sameDirectoryId(currentFolderId, currentBreadcrumbEntry.id)) {
      return breadcrumb[breadcrumb.length - 2]?.id ?? null;
    }

    return undefined;
  });
  const targetRows = $derived.by<MoveTargetRow[]>(() => [
    ...(parentTargetId !== undefined ? [{ kind: 'parent' } as const] : []),
    ...visibleFolders.map((folder) => ({ kind: 'folder' as const, folder })),
  ]);
  const canMoveHere = $derived(
    !moving
      && !loading
      && loadError === null
      && !sameDirectoryId(currentFolderId, originalParentId)
      && hasAllEffectiveOps(picker.currentFolderEffectiveMask, effectiveRequiredMask),
  );

  onMount(() => {
    picker.initialize(initialFolderId, initialBreadcrumb);
    void picker.loadDirectory(picker.currentFolderId);
  });

  function loadDirectory(folderId: string | null) {
    return picker.loadDirectory(folderId);
  }

  function navigateToFolder(folder: ServerDirectoryEntry) {
    return picker.navigateToFolder(folder);
  }

  function navigateToParent() {
    if (parentTargetId === undefined) return;
    return picker.navigateToParent(parentTargetId);
  }

  function navigateToRoot() {
    return picker.navigateToRoot();
  }

  function navigateByBreadcrumb(targetId: string) {
    return picker.navigateByBreadcrumb(targetId);
  }

  function handleMoveHere() {
    if (!canMoveHere) return;
    onMove(currentFolderId);
  }
</script>

<ModalFrame
  title={title}
  maxWidth="max-w-3xl"
  resizable
  maximizable
  minWidth={520}
  minHeight={420}
  closeLabel={$t('common.close')}
  onClose={onCancel}
>
  <div class="flex h-full min-h-0 max-h-[78vh] flex-col">
    <div class="space-y-3 border-b border-md3-outline/60 p-5">
      <div class="flex min-w-0 items-center gap-2 text-sm text-md3-on-surface-variant">
        <span class="text-md3-primary-emphasis">
          <Icon name="folderOpen" size="18px" />
        </span>
        <span class="shrink-0 font-medium">{$t('files.currentLocation')}</span>
        <span class="min-w-0 truncate text-md3-on-surface">{currentPath}</span>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Breadcrumb segments={breadcrumb.map((segment) => ({ label: segment.label, path: segment.id }))} onNavigate={navigateByBreadcrumb} />
        <div class="flex items-center gap-2">
          <FluentButton data-fluent-owner="lib-components-move-target-dialog"
            type="button"
            title={$t('files.goToRoot')}
            disabled={loading || moving || currentFolderId === null}
            onclick={navigateToRoot}
            appearance="subtle"
            class="rounded p-2 text-md3-on-surface-variant transition-colors hover:bg-md3-surface-container-high hover:text-md3-on-surface disabled:cursor-not-allowed disabled:opacity-45"
            iconOnly
            aria-label={$t('files.goToRoot')}
          >
            <Icon name="home" size="18px" />
          </FluentButton>
          <FluentButton data-fluent-owner="lib-components-move-target-dialog"
            type="button"
            title={$t('common.refresh')}
            disabled={loading || moving}
            onclick={() => loadDirectory(currentFolderId)}
            appearance="subtle"
            class="rounded p-2 text-md3-on-surface-variant transition-colors hover:bg-md3-surface-container-high hover:text-md3-on-surface disabled:cursor-not-allowed disabled:opacity-45"
            iconOnly
            aria-label={$t('common.refresh')}
          >
            <Icon name="arrowClockwise" size="18px" />
          </FluentButton>
        </div>
      </div>
    </div>

    <div class="modal-flex-region min-h-[18rem] flex-1 overflow-hidden p-5">
      {#if loading}
        <div class="flex items-center gap-2 py-10 text-sm text-md3-on-surface-variant">
          <ProgressRing size={18} strokeWidth={2.5} label={$t('common.loadingEllipsis')} />
          {$t('common.loadingEllipsis')}
        </div>
      {:else if loadError}
        <div class="rounded-lg border border-md3-error/35 bg-md3-error-container/20 p-4">
          <div class="mb-3 flex items-start gap-2 text-sm text-md3-on-error-container">
            <span class="cfms-icon-text__icon"><Icon name="warning" size="18px" /></span>
            <p class="min-w-0 break-words">{loadError}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <FluentButton data-fluent-owner="lib-components-move-target-dialog"
              type="button"
              onclick={() => loadDirectory(currentFolderId)}
              appearance="subtle"
              tone="danger"
              class="rounded bg-md3-error-container px-3 py-1.5 text-xs font-medium text-md3-on-error-container transition-all "
            >
              <Icon name="arrowClockwise" size="16px" />
              {$t('common.refresh')}
            </FluentButton>
            <FluentButton data-fluent-owner="lib-components-move-target-dialog"
              type="button"
              onclick={navigateToRoot}
              appearance="subtle"
              class="rounded bg-md3-surface-container-high px-3 py-1.5 text-xs font-medium text-md3-on-surface-variant transition-all "
            >
              <Icon name="home" size="16px" />
              {$t('files.goToRoot')}
            </FluentButton>
          </div>
        </div>
      {:else}
        <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg border border-md3-outline">
          <VirtualList
            items={targetRows}
            keyOf={(row) => row.kind === 'parent' ? 'parent' : `folder:${row.folder.id}`}
            estimateSize={45}
            overscan={8}
            threshold={80}
            resetKey={currentFolderId ?? 'root'}
            viewportClass="move-target-list-viewport"
          >
            {#snippet children(row, index)}
              {#if row.kind === 'parent'}
                <button data-fluent-owner="lib-components-move-target-dialog"
                  type="button"
                  disabled={moving}
                  onclick={navigateToParent}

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
                <button data-fluent-owner="lib-components-move-target-dialog"
                  type="button"
                  disabled={moving}
                  onclick={() => navigateToFolder(row.folder)}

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
      {/if}
    </div>

    <div class="flex flex-wrap items-center justify-end gap-2 border-t border-md3-outline/60 p-4">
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
    </div>
  </div>
</ModalFrame>

<style>
  :global(.move-target-list-viewport) {
    min-height: 0;
    flex: 1 1 auto;
    max-height: calc(78vh - 14rem);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  :global(.modal-positioner--sized .move-target-list-viewport),
  :global(.modal-positioner--maximized .move-target-list-viewport) {
    max-height: none;
  }
</style>
