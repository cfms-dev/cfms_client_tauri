<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import type { DownloadTaskStatus, TransferControlAction, UploadTaskStatus } from '#lib/api.ts';
  import type { UploadTaskGroup, CleanupKind } from '#lib/features/transfers/transfer-batches.ts';
  import { canControlTransfer, matchesCleanup, resolveTransferBatchTimestamp } from '#lib/features/transfers/transfer-batches.ts';
  import { uploadStatusMessageKey } from '#lib/features/transfers/transfer-task-view.ts';
  import { TRANSFER_ACTIONS, transferControlMenu, transferCleanupMenu } from '#lib/features/transfers/transfer-actions.ts';
  import { formatUnixTimestamp } from '#lib/shared/format/date-time.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import TransferGroupHeader from '#lib/features/transfers/TransferGroupHeader.svelte';
  import ContextMenu from '#lib/shared/ui/ContextMenu.svelte';

  let {
    group,
    expanded,
    pending = false,
    selected = false,
    indeterminate = false,
    selectionActive = false,
    selectDisabled = false,
    selectAriaLabel,
    onSelectChange,
    onRowClick,
    onRowLongPress,
    onToggle,
    onControl,
    onRemove,
  }: {
    group: UploadTaskGroup;
    expanded: boolean;
    pending?: boolean;
    selected?: boolean;
    indeterminate?: boolean;
    selectionActive?: boolean;
    selectDisabled?: boolean;
    selectAriaLabel?: string;
    onSelectChange?: (checked: boolean) => void;
    onRowClick?: (event: MouseEvent) => void;
    onRowLongPress?: () => void;
    onToggle: () => void;
    onControl: (action: TransferControlAction) => void;
    onRemove: (kind: CleanupKind) => void;
  } = $props();

  const summary = $derived(group.summary);
  const name = $derived(group.name || $t('tasks.uploads'));
  let menu = $state({ open: false, x: 0, y: 0, source: null as HTMLElement | null });
  const controlCount = (action: TransferControlAction) => group.matching.filter(task => canControlTransfer(task, action)).length;
  const cleanupCount = (kind: CleanupKind) => group.matching.filter(task => matchesCleanup(task, kind)).length;
  const pauseCount = $derived(controlCount('pause'));
  const resumeCount = $derived(controlCount('resume'));
  const retryCount = $derived(controlCount('retry'));
  const cancelCount = $derived(controlCount('cancel'));
  const finishedCount = $derived(cleanupCount('finished'));
  const menuItems = $derived([
    ...transferControlMenu({ count: controlCount, run: onControl, translate: $t, busy: pending }),
    ...transferCleanupMenu({ count: cleanupCount, run: kind => kind === 'active' ? onControl('cancel_and_remove') : onRemove(kind), translate: $t, busy: pending }),
  ]);

  const showProgressBar = $derived(
    summary.running > 0 || summary.waiting > 0 || summary.paused > 0,
  );

  const batchStatus = $derived.by<UploadTaskStatus | 'partial'>(() => {
    if (summary.running > 0) return 'uploading';
    if (summary.paused > 0) return 'paused';
    if (summary.waiting > 0) return 'pending';
    if (group.tasks.length > 0 && summary.completed === group.tasks.length && summary.failed === 0 && summary.cancelled === 0) {
      return 'completed';
    }
    if (summary.completed > 0 && (summary.failed > 0 || summary.cancelled > 0 || summary.completed < group.tasks.length)) {
      return 'partial';
    }
    if (summary.failed > 0) return 'failed';
    if (summary.cancelled > 0) return 'cancelled';
    return 'pending';
  });

  function statusIconFor(status: UploadTaskStatus | 'partial'): IconName {
    if (status === 'partial') return 'errorCircle';
    if (status === 'uploading') return 'arrowUpload';
    if (status === 'paused') return 'pause';
    if (status === 'interrupted') return 'arrowCounterclockwise';
    if (status === 'completed') return 'checkmark';
    if (status === 'failed' || status === 'cancelled' || status === 'skipped') return 'dismiss';
    return 'clock';
  }

  function statusToneFor(status: UploadTaskStatus | 'partial'): 'brand' | 'success' | 'warning' | 'danger' | 'neutral' {
    if (status === 'failed' || status === 'interrupted') return 'danger';
    if (status === 'completed') return 'success';
    if (status === 'partial' || status === 'paused') return 'warning';
    if (status === 'uploading') return 'brand';
    return 'neutral';
  }

  const statusIcon = $derived(statusIconFor(batchStatus));
  const statusTone = $derived(statusToneFor(batchStatus));
  const statusLabel = $derived(
    batchStatus === 'partial'
      ? $t('tasks.partiallyCompleted')
      : $t(uploadStatusMessageKey(batchStatus)),
  );
  const progressStatus = $derived<DownloadTaskStatus>(
    batchStatus === 'uploading' ? 'downloading' : batchStatus === 'paused' ? 'paused' : 'pending',
  );
  const isMuted = $derived(batchStatus === 'cancelled');

  const countText = $derived(group.tasks.length > 0 ? `${summary.completed}/${group.tasks.length}` : null);
  const countTitle = $derived(
    group.tasks.length > 0
      ? $t('tasks.batchProgress', { values: { completed: summary.completed, total: group.tasks.length } })
      : undefined,
  );
  const matchingText = $derived(
    group.matching.length !== group.tasks.length
      ? $t('tasks.batchMatching', { values: { count: group.matching.length, total: group.tasks.length } })
      : null,
  );

  const statusText = $derived(
    [
      summary.running > 0 ? $t('tasks.batchActiveCount', { values: { count: summary.running } }) : null,
      summary.waiting > 0 ? $t('tasks.batchPendingCount', { values: { count: summary.waiting } }) : null,
      summary.paused > 0 ? $t('tasks.batchPausedCount', { values: { count: summary.paused } }) : null,
      summary.failed > 0 ? $t('tasks.batchFailedCount', { values: { count: summary.failed } }) : null,
      summary.cancelled > 0 ? $t('tasks.batchCancelledCount', { values: { count: summary.cancelled } }) : null,
    ].filter(Boolean).join(' · '),
  );

  const sizeText = $derived(summary.totalBytes > 0 ? formatBytes(summary.totalBytes) : null);
  const displayTimestamp = $derived.by(() => {
    const ts = resolveTransferBatchTimestamp(group.tasks, { terminal: !showProgressBar });
    return ts !== null ? formatUnixTimestamp(ts) : null;
  });

  function handleContextMenu(event: MouseEvent | KeyboardEvent) {
    if (pending || !menuItems.some(item => !('type' in item) && !item.hidden)) return;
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

{#snippet batchStatusSnippet()}
  <span class={['batch-state', { 'batch-errors': summary.failed > 0 && summary.running === 0 && summary.waiting === 0 && summary.paused === 0 }]}>
    {statusText}
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="batch-card"
  role="group"
  aria-label={name}
  data-transfer-row-kind="group"
  data-transfer-row-id={group.id}
  oncontextmenu={handleContextMenu}
  onkeydown={(event) => {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      handleContextMenu(event);
    }
  }}
>
  <TransferGroupHeader
    {name}
    count={countText}
    {countTitle}
    {matchingText}
    {expanded}
    disabled={pending}
    muted={isMuted}
    {statusIcon}
    {statusTone}
    {statusLabel}
    progress={summary.progress}
    {progressStatus}
    currentBytes={summary.currentBytes}
    totalBytes={summary.totalBytes}
    bytesKnown={summary.bytesKnown}
    {showProgressBar}
    {sizeText}
    timestampText={displayTimestamp}
    {selected}
    {indeterminate}
    {selectionActive}
    {selectDisabled}
    {selectAriaLabel}
    {onSelectChange}
    {onRowClick}
    {onRowLongPress}
    onToggle={onToggle}
    status={statusText ? batchStatusSnippet : undefined}
  >
    {#snippet actions()}
      {#if pauseCount > 0}
        <TaskActionButton
          icon={TRANSFER_ACTIONS.pause.icon}
          tone="warning"
          label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS.pause.label), name, count: pauseCount } })}
          disabled={pending}
          onclick={() => onControl('pause')}
        />
      {/if}
      {#if resumeCount > 0}
        <TaskActionButton
          icon={TRANSFER_ACTIONS.resume.icon}
          tone="primary"
          label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS.resume.label), name, count: resumeCount } })}
          disabled={pending}
          onclick={() => onControl('resume')}
        />
      {/if}
      {#if retryCount > 0}
        <TaskActionButton
          icon={TRANSFER_ACTIONS.retry.icon}
          tone="primary"
          label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS.retry.label), name, count: retryCount } })}
          disabled={pending}
          onclick={() => onControl('retry')}
        />
      {/if}
      {#if cancelCount > 0}
        <TaskActionButton
          icon={TRANSFER_ACTIONS.cancel.icon}
          tone="danger"
          label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS.cancel.label), name, count: cancelCount } })}
          disabled={pending}
          onclick={() => onControl('cancel')}
        />
      {:else if finishedCount > 0}
        <TaskActionButton
          icon="documentDismiss"
          label={$t('tasks.removeBatchRecords')}
          disabled={pending}
          onclick={() => onRemove('finished')}
        />
      {/if}
    {/snippet}
  </TransferGroupHeader>
</div>
<ContextMenu open={menu.open} x={menu.x} y={menu.y} sourceElement={menu.source} items={menuItems} onClose={() => (menu.open = false)} />

<style>
  .batch-card { min-width: 0; }
  .batch-state { display: flex; align-items: flex-start; gap: 4px; min-width: 0; }
  .batch-errors { color: var(--colorStatusDangerForeground1); }
</style>
