<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    canDeleteDownloadTaskGroupFiles, canRemoveDownloadTaskGroupRecords,
    type DownloadTaskGroup,
  } from '#lib/features/transfers/download-task-groups.ts';
  import { formatByteRate } from '#lib/features/transfers/transfer-speed.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import TransferGroupHeader from '#lib/features/transfers/TransferGroupHeader.svelte';
  import ContextMenu from '#lib/shared/ui/ContextMenu.svelte';
  import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
  import { canControlTransfer } from '#lib/features/transfers/transfer-batches.ts';
  import { TRANSFER_ACTIONS, transferControlMenu } from '#lib/features/transfers/transfer-actions.ts';
  import type { TransferControlAction } from '#lib/api.ts';

  type PendingAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'delete' | 'remove' | null;

  interface Props {
    group: DownloadTaskGroup;
    expanded: boolean;
    onToggle: (groupId: string) => void;
    onPause: (groupId: string) => Promise<void>;
    onResume: (groupId: string) => Promise<void>;
    onRetry: (groupId: string) => Promise<void>;
    onCancel: (groupId: string) => Promise<void>;
    onDeleteFiles: (groupId: string) => Promise<void>;
    onRemoveRecords: (groupId: string) => Promise<void>;
    onStopAndClear: (groupId: string) => Promise<void>;
    pendingAction?: PendingAction;
    bytesPerSecond?: number;
    selected?: boolean;
    indeterminate?: boolean;
    selectionActive?: boolean;
    selectDisabled?: boolean;
    selectAriaLabel?: string;
    onSelectChange?: (checked: boolean) => void;
    onRowClick?: (event: MouseEvent) => void;
    onRowLongPress?: () => void;
    onContextMenu?: (event: MouseEvent | KeyboardEvent, group: DownloadTaskGroup) => void;
  }

  let {
    group,
    expanded,
    onToggle,
    onPause,
    onResume,
    onRetry,
    onCancel,
    onDeleteFiles,
    onRemoveRecords,
    onStopAndClear,
    pendingAction = null,
    bytesPerSecond = 0,
    selected = false,
    indeterminate = false,
    selectionActive = false,
    selectDisabled = false,
    selectAriaLabel,
    onSelectChange,
    onRowClick,
    onRowLongPress,
    onContextMenu,
  }: Props = $props();

  const isDeleting = $derived(pendingAction === 'delete');
  const isRemoving = $derived(pendingAction === 'remove');
  const isBusy = $derived(Boolean(pendingAction));
  const controlCount = (action: TransferControlAction) => group.tasks.filter(task => canControlTransfer(task, action)).length
    + (group.preparing && (action === 'pause' ? !group.batchPaused : action === 'resume' ? group.batchPaused : action === 'cancel' || action === 'cancel_and_remove') ? 1 : 0);
  const canDeleteFiles = $derived(canDeleteDownloadTaskGroupFiles(group));
  const canRemoveRecords = $derived(canRemoveDownloadTaskGroupRecords(group));
  const allFilesDeleted = $derived(
    !group.preparing && group.tasks.length > 0 && group.tasks.every((task) => task.status === 'deleted'),
  );
  let menu = $state({ open: false, x: 0, y: 0, source: null as HTMLElement | null });
  const moreLabel = $derived($t('tasks.moreBatchActions', { values: { name: group.name } }));
  const menuItems = $derived<ContextMenuItem[]>([
    ...transferControlMenu({ count: controlCount, run: action => runAction(action === 'retry' ? onRetry : onCancel), translate: $t, busy: isBusy }),
    { type: 'divider' },
    { id: 'remove', label: $t('tasks.removeBatchRecords') + ' (' + group.tasks.length + ')', icon: 'broom',
      hidden: !canRemoveRecords, disabled: isBusy, onSelect: () => runAction(onRemoveRecords) },
    { type: 'divider' },
    { id: 'delete', label: $t('tasks.deleteBatchFiles') + ' (' + group.tasks.filter(task => task.status === 'completed').length + ')', icon: 'delete',
      hidden: !canDeleteFiles, disabled: isBusy, danger: true, onSelect: () => runAction(onDeleteFiles) },
    { id: 'stop', label: $t('tasks.cleanup.active') + ' (' + controlCount('cancel_and_remove') + ')', icon: 'textBulletListDismiss',
      hidden: !controlCount('cancel_and_remove'), disabled: isBusy, danger: true, onSelect: () => runAction(onStopAndClear) },
  ]);

  function openMenu(event: MouseEvent) {
    const source = event.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    menu = { open: true, source, x: rect.left, y: rect.bottom };
  }
  const isRateLimited = $derived(
    group.rateLimitWaiting || group.queueRateLimited > 0 || group.rateLimited > 0,
  );
  const unclassifiedQueueFailures = $derived(Math.max(0, group.failed - group.queueRateLimited));
  const otherScheduled = $derived(Math.max(0, group.scheduled - group.rateLimited));
  const waitingToStart = $derived(Math.max(0, group.pending - group.scheduled));
  const statusText = $derived(
    isDeleting
      ? $t('tasks.batchDeleting')
      : isRemoving
      ? $t('tasks.batchRemoving')
      : group.preparing
      ? [
        group.rateLimitWaiting
          ? $t('tasks.batchRateLimitWaiting')
          : group.queueRateLimited > 0
          ? $t('tasks.batchQueueRateLimitedCount', { values: { count: group.queueRateLimited } })
          : group.batchPaused
          ? $t('tasks.paused')
          : group.phase === 'queueing' ? $t('tasks.batchQueueing') : $t('tasks.batchPreparing'),
        group.queued > 0 ? $t('tasks.batchQueuedCount', { values: { count: group.queued } }) : null,
        unclassifiedQueueFailures > 0 ? $t('tasks.batchFailedCount', { values: { count: unclassifiedQueueFailures } }) : null,
        group.cancelled > 0 ? $t('tasks.batchCancelledCount', { values: { count: group.cancelled } }) : null,
      ].filter(Boolean).join(' · ')
      : [
        group.rateLimited > 0 ? $t('tasks.batchRateLimitedCount', { values: { count: group.rateLimited } }) : null,
        otherScheduled > 0 ? $t('tasks.batchRetryWaitingCount', { values: { count: otherScheduled } }) : null,
        waitingToStart > 0 ? $t('tasks.batchPendingCount', { values: { count: waitingToStart } }) : null,
        group.running > 0 ? $t('tasks.batchActiveCount', { values: { count: group.running } }) : null,
        group.paused > 0 ? $t('tasks.batchPausedCount', { values: { count: group.paused } }) : null,
        group.failed > 0 ? $t('tasks.batchFailedCount', { values: { count: group.failed } }) : null,
        group.cancelled > 0 ? $t('tasks.batchCancelledCount', { values: { count: group.cancelled } }) : null,
        group.deleted > 0 ? $t('tasks.batchDeletedCount', { values: { count: group.deleted } }) : null,
      ].filter(Boolean).join(' · '),
  );

  async function runAction(action: (groupId: string) => Promise<void>) {
    if (pendingAction) return;
    await action(group.id);
  }

  const showProgressBar = $derived(
    group.preparing || group.running > 0 || group.pending > 0 || group.paused > 0 || (group.progressKnown && group.progress < 1 && group.failed === 0 && group.cancelled === 0),
  );
  const metadataText = $derived(
    bytesPerSecond > 0
      ? formatByteRate(bytesPerSecond)
      : (!showProgressBar && group.totalBytes > 0 ? formatBytes(group.totalBytes) : null),
  );

  function handleContextMenu(event: MouseEvent | KeyboardEvent) {
    if (isBusy) {
      event.preventDefault();
      return;
    }
    if (onContextMenu) {
      onContextMenu(event, group);
      return;
    }
    if (!menuItems.some(item => !('type' in item) && !item.hidden)) return;
    event.preventDefault();
    if (event instanceof MouseEvent) {
      menu = { open: true, source: event.currentTarget as HTMLElement, x: event.clientX, y: event.clientY };
    } else {
      const target = event.currentTarget as HTMLElement;
      const rect = target.getBoundingClientRect();
      menu = { open: true, source: target, x: rect.left + 32, y: rect.top + 32 };
    }
  }

</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="batch-card" role="group" aria-label={group.name} aria-busy={isBusy}
  data-transfer-row-kind="group"
  data-transfer-row-id={group.id}
  oncontextmenu={handleContextMenu}
  onkeydown={(event) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      handleContextMenu(event);
    }
  }}>
  <TransferGroupHeader name={group.name}
    count={group.tasks.length > 0 && group.tasks.length !== group.total
      ? $t('tasks.batchMatching', { values: { count: group.tasks.length, total: group.total } })
      : $t('tasks.batchProgress', { values: { completed: group.completed, total: group.total } })}
    {expanded} disabled={isBusy} deleting={isDeleting} deleted={allFilesDeleted} progress={group.progressKnown ? group.progress : null}
    {showProgressBar} {metadataText} {selected} {indeterminate} {selectionActive} {selectDisabled} {selectAriaLabel}
    {onSelectChange} {onRowClick} {onRowLongPress}
    onToggle={() => onToggle(group.id)}>
    {#snippet actions()}
      {#each (['pause', 'resume'] as const) as action}
        {@const count = controlCount(action)}
        {#if count}
          <TaskActionButton icon={TRANSFER_ACTIONS[action].icon} disabled={isBusy}
            label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS[action].label), name: group.name, count } })}
            onclick={() => runAction(action === 'pause' ? onPause : onResume)} />
        {/if}
      {/each}
      {#if canDeleteFiles}
        <TaskActionButton
          icon="delete"
          tone="danger"
          disabled={isBusy}
          label={$t('tasks.deleteBatchFiles')}
          onclick={() => runAction(onDeleteFiles)}
        />
      {:else if canRemoveRecords}
        <TaskActionButton
          icon="documentDismiss"
          disabled={isBusy}
          label={$t('tasks.removeBatchRecords')}
          onclick={() => runAction(onRemoveRecords)}
        />
      {/if}
      <span class="group-hover-action" data-menu-open={menu.open ? 'true' : undefined}>
        <FluentButton appearance="subtle" iconOnly title={moreLabel} aria-label={moreLabel} onclick={openMenu}
          disabled={isBusy || !menuItems.some(item => !('type' in item) && !item.hidden)} aria-haspopup="menu" aria-expanded={menu.open}>
          <Icon name="moreHorizontal" size="20px" />
        </FluentButton>
      </span>
    {/snippet}
    {#snippet status()}
      <span class="batch-state" class:batch-state-warning={isRateLimited}>
        {#if isRateLimited}<span class="cfms-icon-text__icon" aria-hidden="true"><Icon name="warning" size="15px" /></span>{/if}
        <span>{statusText || (group.total > 0 && group.completed === group.total ? $t('tasks.completed') : $t('tasks.batchProgressPending'))}</span>
      </span>
    {/snippet}
  </TransferGroupHeader>
</div>
<ContextMenu open={menu.open} x={menu.x} y={menu.y} sourceElement={menu.source} items={menuItems} onClose={() => (menu.open = false)} />

<style>
  .batch-card { min-width: 0; }
  .batch-state { display: flex; align-items: flex-start; gap: 4px; min-width: 0; }
  .batch-state-warning { color: var(--explorer-warning); }
</style>
