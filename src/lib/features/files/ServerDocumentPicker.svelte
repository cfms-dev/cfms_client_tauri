<script lang="ts">
  import { onMount } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { _ as t } from 'svelte-i18n';
  import type { ServerDirectoryEntry, ServerDocumentEntry } from '#lib/api.ts';
  import { EFFECTIVE_OP, hasEffectiveOp } from '#lib/features/access/effective-permissions.ts';
  import { createDirectoryPickerState } from '#lib/features/files/directory-picker-state.svelte.ts';
  import DirectoryBrowserDialog from '#lib/features/files/DirectoryBrowserDialog.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import VirtualList from '#lib/shared/ui/VirtualList.svelte';

  type PickerRow =
    | { kind: 'folder'; folder: ServerDirectoryEntry }
    | { kind: 'document'; document: ServerDocumentEntry };

  let {
    title,
    description,
    selectionBusy = false,
    documentFilter = () => true,
    onSelect,
    onCancel,
  }: {
    title: string;
    description?: string;
    selectionBusy?: boolean;
    documentFilter?: (document: ServerDocumentEntry) => boolean;
    onSelect: (document: ServerDocumentEntry) => void;
    onCancel: () => void;
  } = $props();

  const picker = createDirectoryPickerState({
    canLoad: () => !selectionBusy,
    includeDocuments: true,
  });

  const visibleFolders = $derived(
    picker.folders.filter((folder) => hasEffectiveOp(folder.effective_mask, EFFECTIVE_OP.LIST_DIRECTORY)),
  );
  const visibleDocuments = $derived(
    picker.documents.filter(
      (document) =>
        hasEffectiveOp(document.effective_mask, EFFECTIVE_OP.READ_CONTENT)
        && documentFilter(document),
    ),
  );
  const coarsePointer = new MediaQuery('(pointer: coarse)', false);
  const rowHeight = $derived(coarsePointer.current ? 48 : 40);
  const pickerRows = $derived.by<PickerRow[]>(() => [
    ...visibleFolders.map((folder) => ({ kind: 'folder' as const, folder })),
    ...visibleDocuments.map((document) => ({ kind: 'document' as const, document })),
  ]);

  onMount(() => {
    void picker.loadDirectory(null);
  });
</script>

<DirectoryBrowserDialog
  {title}
  breadcrumb={picker.breadcrumb}
  currentFolderId={picker.currentFolderId}
  loading={picker.loading}
  loadError={picker.loadError}
  busy={selectionBusy}
  {rowHeight}
  onNavigateRoot={() => void picker.navigateToRoot()}
  onNavigateBreadcrumb={(targetId) => void picker.navigateByBreadcrumb(targetId)}
  onRefresh={() => void picker.loadDirectory(picker.currentFolderId)}
  onClose={onCancel}
>
  {#snippet headerBanner()}
    {#if selectionBusy}
      <p class="selection-busy" role="status"><span aria-hidden="true"><ProgressRing size={16} label={$t('common.saving')} /></span>{$t('common.saving')}</p>
    {/if}
    {#if description}
      <p class="max-w-[70ch] text-xs leading-5 text-md3-on-surface-variant">
        {description}
      </p>
    {/if}
  {/snippet}

  <div class="server-picker-content flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-md3-outline">
    {#if picker.parentId !== null}
      <button
        type="button"
        disabled={selectionBusy}
        class="server-picker-row server-picker-parent"
        onclick={() => void picker.navigateToParent()}
      >
        <span class="text-md3-primary-emphasis"><Icon name="arrowUp" size="20px" /></span>
        <span class="min-w-0 truncate">{$t('files.parentDirectory')}</span>
      </button>
    {/if}
    {#if pickerRows.length === 0}
      <div class="server-picker-empty" role="status">
        <p>{$t('files.empty')}</p>
      </div>
    {:else}
      <VirtualList
        items={pickerRows}
        keyOf={(row) => row.kind === 'folder'
          ? `folder:${row.folder.id}`
          : `document:${row.document.id}`}
        estimateSize={rowHeight}
        overscan={8}
        threshold={80}
        resetKey={picker.currentFolderId ?? 'root'}
        viewportClass="directory-browser-viewport"
        keyboardNavigation
      >
        {#snippet children(row, index)}
          {#if row.kind === 'folder'}
            <button
              type="button"
              disabled={selectionBusy}
              onclick={() => void picker.navigateToFolder(row.folder)}
              class="server-picker-row"
              class:server-picker-row--last={index === pickerRows.length - 1}
            >
              <span class="text-md3-primary-emphasis"><Icon name="folder" size="20px" /></span>
              <span class="min-w-0 truncate text-sm font-medium text-md3-primary-emphasis">{row.folder.name}</span>
            </button>
          {:else}
            <button
              type="button"
              disabled={selectionBusy}
              onclick={() => onSelect(row.document)}
              class="server-picker-row server-picker-document"
              class:server-picker-row--last={index === pickerRows.length - 1}
            >
              <span class="text-md3-on-surface-variant"><Icon name="document" size="20px" /></span>
              <span class="min-w-0 truncate text-sm text-md3-on-surface">{row.document.title}</span>
              <span class="text-md3-primary-emphasis"><Icon name="checkmark" size="18px" /></span>
            </button>
          {/if}
        {/snippet}
      </VirtualList>
    {/if}
  </div>
</DirectoryBrowserDialog>

<style>
  .selection-busy { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--colorNeutralForeground2); font: 400 14px/20px var(--fontFamilyBase); }
  .server-picker-row:disabled { cursor: wait; color: var(--colorNeutralForegroundDisabled); }
  .server-picker-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: var(--picker-row-height);
    border: 0;
    border-bottom: 1px solid var(--colorNeutralStroke2);
    border-radius: 0;
    padding: 8px 16px;
    text-align: left;
    color: var(--colorNeutralForeground1);
    background: transparent;
    font: 400 14px/20px var(--fontFamilyBase);
    transition: background-color var(--durationFaster) var(--curveEasyEase);
  }
  .server-picker-row:hover { background: var(--colorNeutralBackground1Hover); }
  .server-picker-row:active { background: var(--colorNeutralBackground1Pressed); }
  .server-picker-row:focus-visible { outline-offset: -2px; }
  .server-picker-row--last { border-bottom: 0; }
  .server-picker-parent { flex: none; color: var(--colorBrandForeground1); }
  .server-picker-document { grid-template-columns: auto minmax(0, 1fr) auto; }
  .server-picker-empty {
    display: grid;
    flex: 1 1 auto;
    min-height: 0;
    place-items: center;
    padding: 40px 16px;
    color: var(--colorNeutralForeground2);
    text-align: center;
    font: 400 14px/20px var(--fontFamilyBase);
  }
</style>
