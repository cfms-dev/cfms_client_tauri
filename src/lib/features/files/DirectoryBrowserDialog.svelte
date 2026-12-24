<script lang="ts">
  import type { Snippet } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import { formatDirectoryPath, type DirectoryBreadcrumbSegment } from '#lib/features/files/file-browser.ts';
  import Breadcrumb from '#lib/features/files/Breadcrumb.svelte';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import IconButton from '#lib/shared/ui/IconButton.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';

  interface Props {
    title: string;
    breadcrumb: DirectoryBreadcrumbSegment[];
    currentFolderId: string | null;
    loading: boolean;
    loadError: string | null;
    busy?: boolean;
    showRootOnError?: boolean;
    rowHeight?: number;
    onNavigateRoot: () => void;
    onNavigateBreadcrumb: (targetId: string) => void;
    onRefresh: () => void;
    onClose: () => void;
    headerBanner?: Snippet;
    children: Snippet;
    footer?: Snippet;
  }

  let {
    title,
    breadcrumb,
    currentFolderId,
    loading,
    loadError,
    busy = false,
    showRootOnError = false,
    rowHeight,
    onNavigateRoot,
    onNavigateBreadcrumb,
    onRefresh,
    onClose,
    headerBanner,
    children,
    footer,
  }: Props = $props();

  const currentPath = $derived(formatDirectoryPath(breadcrumb));
</script>

<ModalFrame
  {title}
  maxWidth="max-w-3xl"
  resizable
  maximizable
  minWidth={520}
  minHeight={420}
  closeLabel={$t('common.close')}
  dismissible={!busy}
  onClose={() => { if (!busy) onClose(); }}
>
  <div
    class="flex h-full min-h-0 max-h-[78vh] flex-col"
    aria-busy={busy}
    style:--picker-row-height={rowHeight ? `${rowHeight}px` : undefined}
  >
    <div class="shrink-0 space-y-3 border-b border-md3-outline/60 p-5">
      {#if headerBanner}
        {@render headerBanner()}
      {/if}

      <div class="flex min-w-0 items-center gap-2 text-sm text-md3-on-surface-variant">
        <span class="text-md3-primary-emphasis">
          <Icon name="folderOpen" size="18px" />
        </span>
        <span class="shrink-0 font-medium">{$t('files.currentLocation')}</span>
        <span class="min-w-0 truncate text-md3-on-surface">{currentPath}</span>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Breadcrumb
          segments={breadcrumb.map((segment) => ({ label: segment.label, path: segment.id }))}
          onNavigate={onNavigateBreadcrumb}
        />
        <div class="flex items-center gap-2">
          <IconButton
            icon="home"
            size="18px"
            label={$t('files.goToRoot')}
            disabled={loading || busy || currentFolderId === null}
            onclick={onNavigateRoot}
          />
          <IconButton
            icon="arrowClockwise"
            size="18px"
            label={$t('common.refresh')}
            disabled={loading || busy}
            onclick={onRefresh}
          />
        </div>
      </div>
    </div>

    <div class="modal-flex-region flex min-h-[18rem] flex-1 flex-col overflow-hidden p-5">
      {#if loading}
        <div class="flex items-center gap-2 py-10 text-sm text-md3-on-surface-variant">
          <ProgressRing size={18} strokeWidth={2.5} label={$t('common.loadingEllipsis')} />
          {$t('common.loadingEllipsis')}
        </div>
      {:else if loadError}
        <div class="rounded-lg border border-md3-error/35 bg-md3-error-container/20 p-4 text-sm text-md3-on-error-container">
          <div class="mb-3 flex items-start gap-2">
            <span class="cfms-icon-text__icon"><Icon name="warning" size="18px" /></span>
            <p class="min-w-0 break-words">{loadError}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <FluentButton
              type="button"
              onclick={onRefresh}
              appearance="subtle"
              tone="danger"
              class="rounded bg-md3-error-container px-3 py-1.5 text-xs font-medium text-md3-on-error-container transition-all"
            >
              <Icon name="arrowClockwise" size="16px" />
              {$t('common.refresh')}
            </FluentButton>
            {#if showRootOnError}
              <FluentButton
                type="button"
                onclick={onNavigateRoot}
                appearance="subtle"
                class="rounded bg-md3-surface-container-high px-3 py-1.5 text-xs font-medium text-md3-on-surface-variant transition-all"
              >
                <Icon name="home" size="16px" />
                {$t('files.goToRoot')}
              </FluentButton>
            {/if}
          </div>
        </div>
      {:else}
        {@render children()}
      {/if}
    </div>

    {#if footer}
      <div class="flex flex-wrap items-center justify-end gap-2 border-t border-md3-outline/60 p-4">
        {@render footer()}
      </div>
    {/if}
  </div>
</ModalFrame>

<style>
  :global(.directory-browser-viewport) {
    min-height: 0;
    flex: 1 1 auto;
    max-height: calc(78vh - 14rem);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  :global(.modal-positioner--sized .directory-browser-viewport),
  :global(.modal-positioner--maximized .directory-browser-viewport) {
    max-height: none;
  }
</style>
