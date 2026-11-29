<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { open } from '#lib/shared/platform/native-dialog.ts';
  import { _ as t } from 'svelte-i18n';
  import FileAddressBar from '#lib/features/files/FileAddressBar.svelte';
  import AccessDeniedNotice from '#lib/features/access/AccessDeniedNotice.svelte';
  import ContextMenu from '#lib/shared/ui/ContextMenu.svelte';
  import FileTable from '#lib/features/files/FileTable.svelte';
  import FileObjectDialogs from '#lib/features/files/FileObjectDialogs.svelte';
  import ExplorerCommandBar from '#lib/features/files/ExplorerCommandBar.svelte';
  import ExplorerNavigationBar from '#lib/features/files/ExplorerNavigationBar.svelte';
  import ExplorerDetailsPane from '#lib/features/files/ExplorerDetailsPane.svelte';
  import ExplorerStatusBar from '#lib/features/files/ExplorerStatusBar.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MoveTargetDialog from '#lib/features/files/MoveTargetDialog.svelte';
  import SearchPreviewList from '#lib/features/files/SearchPreviewList.svelte';
  import ServerSearchView from '#lib/features/files/ServerSearchView.svelte';
  import type { SortField } from '#lib/features/files/sorting.ts';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';
  import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
  import { createFileWorkspace } from './FileWorkspace.svelte.ts';
  const workspace = createFileWorkspace();
</script>

{#if workspace.searchView.open}
  <ServerSearchView
    bind:query={workspace.searchView.query}
    bind:inputElement={workspace.searchViewInput}
    resultQuery={workspace.searchView.resultQuery}
    filter={workspace.searchView.filter}
    sortBy={workspace.searchView.sortBy}
    sortOrder={workspace.searchView.sortOrder}
    loading={workspace.searchView.loading}
    results={workspace.searchView.results}
    parentDirectoryResolutions={workspace.searchView.parentDirectoryResolutions}
    onClose={() => workspace.closeSearchView(true)}
    onSubmit={workspace.searchView.runSearch}
    onFilterChange={workspace.searchView.setFilter}
    onSelectSort={workspace.searchView.selectSort}
    onSelectParentDirectory={workspace.navigateToSearchParentDirectory}
    onSelectDirectory={workspace.navigateToSearchDirectory}
    onSelectDocument={workspace.navigateToSearchDocument}
    onDirectoryContextMenu={workspace.showSearchDirectoryContextMenu}
    onDocumentContextMenu={workspace.showSearchDocumentContextMenu}
    onObserveParentDirectory={workspace.searchView.observeParentDirectory}
    onParentDirectoryRevealed={workspace.searchView.markParentDirectoryRevealed}
  />
{:else}
<div
  class="files-page relative"
  role="region"
  aria-label={$t('files.title')}
  oncontextmenu={workspace.showFilesPageBlankContextMenu}
  ondragenter={workspace.handleHtmlDragEnter}
  ondragover={workspace.handleHtmlDragOver}
  ondragleave={workspace.handleHtmlDragLeave}
  ondrop={workspace.handleHtmlDrop}
>
  {#if workspace.dragUploadActive}
    <div class="drop-upload-overlay pointer-events-none absolute inset-3 z-30 grid place-items-center border border-dashed border-md3-primary bg-md3-surface text-center ">
      <div class="grid gap-2 px-6 py-5">
        <span class="text-md3-primary-emphasis">
          <Icon name="documentArrowUp" size="36px" />
        </span>
        <p class="text-sm font-semibold text-md3-on-surface" style="font-family: var(--font-md3-sans);">
          {$t('files.dropUpload')}
        </p>
        <p class="text-xs text-md3-on-surface-variant">
          {$t('files.dropUploadHint')}
        </p>
      </div>
    </div>
  {/if}

  <ExplorerNavigationBar
    canGoBack={workspace.canGoBack} canGoForward={workspace.canGoForward} canGoToParent={workspace.canGoToParent}
    search={workspace.canUseServerSearch ? serverSearch : undefined}
    busy={workspace.navigationUnavailable}
    onBack={() => { void workspace.handleHistoryNavigate(-1); }}
    onForward={() => { void workspace.handleHistoryNavigate(1); }}
    onParent={() => { void workspace.handleGoToParent(); }}
    onRefresh={() => { void workspace.loadDirectory(workspace.currentFolderId, true); }}
  >
    {#snippet address()}
      <FileAddressBar
        bind:this={workspace.addressBar}
        segments={workspace.breadcrumbSegments}
        lookupEnabled={workspace.nodeLookupEnabled}
        knownPath={workspace.knownAddressPath}
        busy={workspace.navigationUnavailable}
        error={workspace.addressLookupError}
        onNavigate={workspace.handleBreadcrumbNavigate}
        onSubmit={workspace.handleAddressSubmit}
        onCancel={workspace.handleAddressCancel}
        onBeginEdit={workspace.handleAddressBeginEdit}
      />
    {/snippet}
  </ExplorerNavigationBar>

  {#snippet serverSearch()}
    <!-- Search -->
    {#if workspace.canUseServerSearch}
      <div
        bind:this={workspace.searchPreviewRoot}
        class="files-search relative"
        onfocusin={workspace.handleSearchBoxFocusIn}
        onfocusout={workspace.handleSearchBoxFocusOut}
      >
      <form
        class="files-search-field cfms-field-surface"
        data-search-box
        onsubmit={(e) => { e.preventDefault(); workspace.openSearchView(true); }}
      >
          <input
            type="text"
            class="files-search-input cfms-native-field"
            data-focus-ring="delegated"
            placeholder={workspace.directorySearchPlaceholder}
            bind:value={workspace.searchQuery}
            bind:this={workspace.searchInput}
            oninput={workspace.handleSearchInput}
            onkeydown={workspace.handleSearchKeydown}
            role="combobox"
            aria-expanded={workspace.searchPreviewOpen}
            aria-controls="files-search-preview-list"
            aria-label={workspace.directorySearchPlaceholder}
            aria-keyshortcuts="Control+F Meta+F"
            aria-autocomplete="list"
            aria-activedescendant={workspace.searchPreviewOpen && workspace.searchPreviewActiveIndex >= 0
              ? `files-search-preview-option-${workspace.searchPreviewActiveIndex}`
              : undefined}
          />
          {#if workspace.searchQuery}
            <FluentButton data-fluent-owner="routes-home-files-page"
              type="button"
              aria-label={$t('common.clear')}
              onclick={() => {
                workspace.searchQuery = '';
                workspace.handleSearchInput();
                workspace.searchInput?.focus({ preventScroll: true });
              }}
              appearance="subtle"
              class="files-search-clear"
              iconOnly
            >
              <Icon name="dismiss" size="16px" />
            </FluentButton>
          {/if}
        <FluentButton data-fluent-owner="routes-home-files-page"
          type="submit"
          title={$t('files.serverSearch')}
          aria-label={$t('files.serverSearch')}
          disabled={!workspace.searchPreviewHasQuery}
          appearance="subtle"
          class="files-search-submit"
          iconOnly
        >
          <Icon name="search" size="16px" />
        </FluentButton>
      </form>

      {#if workspace.searchPreviewOpen}
        <div
          id="files-search-preview-panel"
          class="search-preview-panel cfms-acrylic-surface fixed z-40 overflow-hidden"
          style={workspace.searchPreviewPanelStyle}
        >
          <SearchPreviewList
            id="files-search-preview-list"
            optionIdPrefix="files-search-preview-option"
            rows={workspace.searchPreviewRows}
            query={workspace.searchPreview.query}
            loading={workspace.searchPreview.loading}
            loadingMore={workspace.searchPreview.loadingMore}
            error={workspace.searchPreview.error}
            activeIndex={workspace.searchPreviewActiveIndex}
            maxHeight={workspace.searchPreviewListMaxHeight}
            onSelectDirectory={workspace.navigateToSearchDirectory}
            onSelectDocument={workspace.navigateToSearchDocument}
            onScroll={workspace.handleSearchPreviewScroll}
          />
        </div>
      {/if}
      </div>
    {/if}

  {/snippet}

  <div class="files-command-row">
    <div class="files-primary-actions">
      <ExplorerCommandBar actions={workspace.fileCommandActions} ariaLabel={$t('workspace.commandBar')} />
    </div>
    <div
      class="files-sort-actions"
      role="toolbar"
      tabindex="-1"
      aria-label={$t('workspace.sort')}
      onkeydown={(event) => focusRovingItem(event, event.currentTarget as HTMLElement, {
        selector: '[data-sort-item]',
        orientation: 'horizontal',
      })}
    >
      {#each workspace.SORT_FIELDS as field}
        <FluentButton data-fluent-owner="routes-home-files-page"
          data-sort-item
          iconOnly
          type="button"
          data-active={workspace.sortField === field ? 'true' : undefined}
          title={workspace.sortTitle(field as SortField)}
          aria-label={workspace.sortTitle(field as SortField)}
          aria-pressed={workspace.sortField === field}
          tabindex={workspace.sortField === field ? 0 : -1}
          onclick={() => workspace.setSort(field as SortField)}
          appearance="subtle"
          class="explorer-command-button explorer-command-button--compact files-sort-button"
        >
          <Icon name={workspace.sortFieldIcon(field)} size="17px" />
          {#if workspace.sortField === field}
            <span class="files-sort-direction" aria-hidden="true">
              <Icon name={workspace.sortDirection === 'asc' ? 'arrowSortUp' : 'arrowSortDown'} size="10px" />
            </span>
          {/if}
        </FluentButton>
      {/each}
    </div>
  </div>

  <div class="files-content-row">
    {#snippet deniedDirectoryContent()}
      <AccessDeniedNotice
        title={$t('files.directoryAccessDeniedTitle')}
        description={$t('files.directoryAccessDeniedDescription')}
        actionLabel={$t('files.returnToPreviousDirectory')}
        onAction={workspace.handleReturnFromDeniedDirectory}
      />
    {/snippet}
    <FileTable
      bind:this={workspace.fileTable}
      loading={workspace.loading}
      folders={workspace.folders}
      documents={workspace.documents}
      resetKey={workspace.fileTableResetKey}
      marqueeEnabled={workspace.marqueeSelectionEnabled}
      selectMode={workspace.selectMode}
      selectedFolderIds={workspace.selectedFolderIds}
      selectedDocumentIds={workspace.selectedDocumentIds}
      sortTitle={workspace.sortTitle}
      sortIcon={workspace.sortIcon}
      onSort={workspace.setSort}
      onMarqueeSelection={workspace.applyMarqueeSelection}
      onFolderClick={workspace.handleFolderClick}
      onDocumentClick={workspace.handleDocumentClick}
      onFolderActivate={workspace.handleFolderActivate}
      onDocumentActivate={workspace.handleDocumentActivate}
      onRowKeydown={workspace.handleFileRowKeydown}
      onBlankClick={workspace.deselectAll}
      onBlankContextMenu={workspace.showCurrentDirectoryContextMenu}
      onFolderContextMenu={workspace.showFolderContextMenu}
      onDocumentContextMenu={workspace.showDocumentContextMenu}
      canMoveItems={true}
      canDropItems={workspace.canDropItems}
      onDragSelection={workspace.handleDragSelection}
      onMoveItems={workspace.handleDropMove}
      emptyContent={workspace.directoryAccessDenied ? deniedDirectoryContent : undefined}
    />
    <ExplorerDetailsPane
      open={workspace.detailsOpen}
      model={workspace.detailModel}
      emptyTitle={$t('files.properties')}
      emptyLabel={$t('workspace.selectForDetails')}
      closeLabel={$t('workspace.closeDetails')}
      resizeLabel={$t('workspace.resizeDetails')}
      onClose={() => (workspace.detailsOpen = false)}
    />
  </div>

  <ExplorerStatusBar
    primary={workspace.statusBarPrimary}
    secondary={workspace.statusBarSecondary}
    tone={workspace.directoryLoadPhase === 'partial-error' ? 'danger' : 'default'}
    actionLabel={workspace.directoryLoadPhase === 'partial-error' ? $t('workspace.retryLoading') : ''}
    actionIcon={workspace.directoryLoadPhase === 'partial-error' ? 'arrowClockwise' : undefined}
    onAction={workspace.retryDirectoryLoad}
  />
</div>
{/if}

<style>
  .files-page {
    display: flex;
    height: 100%;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
    color: var(--explorer-text);
  }

  .files-search { min-width: 0; width: 100%; }

  .files-search-field {
    display: flex;
    min-width: 0;
    box-sizing: border-box;
    height: var(--files-field-height);
    align-items: center;
    gap: 2px;
    border: 1px solid var(--colorNeutralStroke1);
    border-radius: var(--borderRadiusMedium);
    padding: 0;
    color: var(--colorNeutralForeground1);
    background: transparent;
    transition: border-color var(--durationFaster) var(--curveEasyEase);
  }
  .files-search-field:hover { border-color: var(--colorNeutralStroke1Hover); }
  [data-search-box]:has([data-focus-ring="delegated"]:focus) {
    border-color: var(--colorStrokeFocus2);
    box-shadow: inset 0 0 0 1px var(--colorStrokeFocus2);
  }
  .files-search-input {
    width: 0;
    min-width: 0;
    flex: 1;
    align-self: stretch;
    border: 0;
    padding: 5px 10px;
    text-overflow: ellipsis;
    color: inherit;
    background: transparent;
    font: 400 14px/20px var(--fontFamilyBase);
  }
  .files-search-input::placeholder { color: var(--colorNeutralForeground3); opacity: 1; }
  :global(.files-search-clear[data-fluent-owner="routes-home-files-page"]),
  :global(.files-search-submit[data-fluent-owner="routes-home-files-page"]) {
    flex: none;
    inline-size: calc(var(--files-field-height) - 2px);
    block-size: calc(var(--files-field-height) - 2px);
    min-block-size: 0;
    min-inline-size: 0;
    padding: 0;
    color: var(--colorNeutralForeground2);
  }
  :global(.files-search-submit[data-fluent-owner="routes-home-files-page"][disabled]) { color: var(--colorNeutralForegroundDisabled); }

  .files-command-row {
    position: relative;
    z-index: 20;
    display: flex;
    min-height: 48px;
    flex-shrink: 0;
    align-items: center;
    gap: 12px;
    overflow: hidden;
    border-bottom: 1px solid var(--explorer-border);
    padding: 0.35rem 0.7rem;
  }

  .files-primary-actions {
    display: flex;
    min-width: 34px;
    flex: 1;
    overflow: hidden;
  }

  .files-sort-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    overflow: hidden;
    white-space: nowrap;
  }

  :global(.files-sort-button[data-fluent-owner="routes-home-files-page"]) {
    position: relative;
    width: 34px;
    height: 34px;
    flex: none;
    overflow: hidden;
    padding: 0;
    white-space: nowrap;
  }

  @media (pointer: coarse) {
    :global(.files-sort-button[data-fluent-owner="routes-home-files-page"]) { width: 44px; height: 44px; }
  }

  .files-sort-direction {
    position: absolute;
    right: 1px;
    bottom: 1px;
    display: grid;
    width: 13px;
    height: 13px;
    place-items: center;
    border-radius: 999px;
    color: var(--explorer-accent);
    background: var(--explorer-surface-raised);
    pointer-events: none;
  }

  .files-content-row {
    display: flex;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }

  .drop-upload-overlay {
    animation: drop-upload-in 180ms var(--motion-easing-emphasized-decelerate) both;
  }

  @keyframes drop-upload-in {
    from {
      opacity: 0;
      transform: scale(0.985);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .search-preview-panel {
    animation: search-preview-in 180ms var(--motion-easing-emphasized-decelerate) both;
  }

  @media (prefers-reduced-motion: reduce) {
    .files-search-field {
      transition: none;
    }
    .search-preview-panel {
      animation: none;
    }
  }

  @media (pointer: coarse) {
    .files-search-input { font-size: 16px; }
  }
  @media (forced-colors: active) {
    :global(html[data-window-backdrop]) .files-page,
    :global(html[data-window-backdrop]) .files-command-row,
    :global(html[data-window-backdrop]) .files-page :global(.explorer-status-bar) { background: Canvas; }
    .files-search-field { color: FieldText; background: Field; border-color: ButtonText; }
    [data-search-box]:has([data-focus-ring="delegated"]:focus) { outline: 2px solid Highlight; outline-offset: -2px; box-shadow: none; }
  }

  @keyframes search-preview-in {
    from {
      opacity: 0;
      transform: translateY(-4px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  @media (max-width: 720px) {
    .files-command-row {
      min-height: 44px;
      padding-inline: 0.4rem;
    }
  }
</style>

<ContextMenu
  open={workspace.contextMenu.open}
  x={workspace.contextMenu.x}
  y={workspace.contextMenu.y}
  items={workspace.contextMenuItems}
  userPermissions={authStore.permissions}
  sourceElement={workspace.contextMenu.sourceElement}
  onClose={workspace.hideContextMenu}
/>

<FileObjectDialogs
  actions={workspace.objectActions}
  canListUsers={authStore.permissions.includes('list_users')}
  canListGroups={authStore.permissions.includes('list_groups')}
/>

{#if workspace.batchMoveDialog}
  <MoveTargetDialog
    objectType="directory"
    objectName={workspace.selectedItemsLabel}
    initialFolderId={workspace.currentFolderId}
    navigationRootId={workspace.navigationRootId}
    originalParentId={workspace.currentFolderId}
    initialBreadcrumb={workspace.moveInitialBreadcrumb}
    excludedDirectoryIds={workspace.batchMoveDialog.excludedDirectoryIds}
    requiredDestinationMask={workspace.batchMoveDestinationMask}
    moving={workspace.batchMoveDialog.saving}
    onMove={workspace.handleBatchMoveToTarget}
    onCancel={() => (workspace.batchMoveDialog = null)}
  />
{/if}
