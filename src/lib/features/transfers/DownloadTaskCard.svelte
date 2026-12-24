<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import { serverAvailability, type DownloadTaskDto } from '#lib/api.ts';
  import {
    DOWNLOAD_ACTIVE_STATUSES,
    downloadCapabilities,
    downloadPhaseMessageKey,
    downloadStatusMessageKey,
    downloadStatusVisual,
  } from '#lib/features/transfers/transfer-task-view.ts';
  import { formatDisplayPath, formatPathFilename } from '#lib/shared/format/path-format.ts';
  import { formatUnixTimestamp } from '#lib/shared/format/date-time.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import { transferFailureReason } from '#lib/features/transfers/transfer-failure-reason.ts';
  import DownloadProgress from '#lib/features/transfers/DownloadProgress.svelte';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import TransferTaskCard from '#lib/features/transfers/TransferTaskCard.svelte';
  import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';

  type PendingAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'open' | 'remove' | 'delete' | null;
  interface Props {
    task: DownloadTaskDto;
    onPause: (id: string) => Promise<void>;
    onResume: (id: string) => Promise<void>;
    onRetry: (id: string) => Promise<void>;
    onCancel: (id: string) => Promise<void>;
    onOpen: (id: string) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
    onDeleteFile: (id: string) => Promise<void>;
    pendingAction?: PendingAction;
    bytesPerSecond?: number;
    selected?: boolean;
    selectionActive?: boolean;
    selectDisabled?: boolean;
    selectAriaLabel?: string;
    onSelectChange?: (checked: boolean) => void;
    onRowClick?: (event: MouseEvent) => void;
    onRowLongPress?: () => void;
    indented?: boolean;
  }

  let {
    task,
    onPause,
    onResume,
    onRetry,
    onCancel,
    onOpen,
    onRemove,
    onDeleteFile,
    pendingAction = null,
    bytesPerSecond = 0,
    selected = false,
    selectionActive = false,
    selectDisabled = false,
    selectAriaLabel,
    onSelectChange,
    onRowClick,
    onRowLongPress,
    indented = false,
  }: Props = $props();

  let expanded = $state(false);

  const capabilities = $derived(downloadCapabilities(task));
  const displayName = $derived(formatPathFilename(task.filename));
  const cleanFullPath = $derived(formatDisplayPath(task.file_path));
  const statusLabel = $derived($t(downloadStatusMessageKey(task.status)));
  const phaseMessageKey = $derived(downloadPhaseMessageKey(task));
  const retryReasonKey = $derived.by(() => {
    if (task.status !== 'scheduled') return null;
    const availability = serverAvailability(task.error);
    if (availability?.kind === 'rate_limited') return 'tasks.rateLimitedAutoRetry';
    if (availability?.kind === 'server_busy') return 'tasks.serverBusyAutoRetry';
    return null;
  });
  const displayError = $derived(transferFailureReason(task, $t));
  const showProgress = $derived(DOWNLOAD_ACTIVE_STATUSES.has(task.status) || task.status === 'paused');
  const isFileDeleted = $derived(task.status === 'deleted');
  const isMuted = $derived(isFileDeleted || task.status === 'cancelled');
  const displayTimestamp = $derived(formatUnixTimestamp(task.completed_at ?? task.created_at));
  const sizeLabel = $derived(task.total_bytes > 0 ? formatBytes(task.total_bytes) : null);
  const visual = $derived(downloadStatusVisual(task.status));

  async function run(handler: (id: string) => Promise<void>) {
    if (pendingAction) return;
    await handler(task.task_id);
  }

  const menuItems = $derived<ContextMenuItem[]>([
    { id: 'open', label: $t('common.open'), icon: 'open', hidden: !capabilities.open, disabled: Boolean(pendingAction), onSelect: () => run(onOpen) },
    { id: 'pause', label: $t('tasks.pause'), icon: 'pause', hidden: !capabilities.pause, disabled: Boolean(pendingAction), onSelect: () => run(onPause) },
    { id: 'resume', label: $t('tasks.resume'), icon: 'play', hidden: !capabilities.resume, disabled: Boolean(pendingAction), onSelect: () => run(onResume) },
    { id: 'retry', label: $t('tasks.retryAction'), icon: 'arrowCounterclockwise', hidden: !capabilities.retry, disabled: Boolean(pendingAction), onSelect: () => run(onRetry) },
    { id: 'details', label: expanded ? $t('tasks.hideDetails') : $t('tasks.viewDetails'), icon: 'info', onSelect: () => { expanded = !expanded; } },
    { type: 'divider' },
    { id: 'remove', label: $t('tasks.removeRecord'), icon: 'documentDismiss', hidden: !capabilities.removeRecord, disabled: Boolean(pendingAction), onSelect: () => run(onRemove) },
    { id: 'cancel', label: $t('tasks.cancelTransfer'), icon: 'stop', hidden: !capabilities.cancel, disabled: Boolean(pendingAction), danger: true, onSelect: () => run(onCancel) },
    { id: 'delete', label: $t('tasks.deleteLocalFile'), icon: 'delete', hidden: !capabilities.deleteFile, disabled: Boolean(pendingAction), danger: true, onSelect: () => run(onDeleteFile) },
  ]);
</script>

<TransferTaskCard
  rowId={task.task_id}
  {displayName}
  nameTitle={isFileDeleted ? `${displayName} · ${statusLabel}` : displayName}
  kindIcon="document"
  statusIcon={visual.icon}
  statusTone={visual.tone}
  {statusLabel}
  hideInlineStatus={isFileDeleted}
  showFailureHint={task.status === 'failed'}
  {displayError}
  priority={task.priority}
  muted={isMuted}
  deleted={isFileDeleted}
  openable={capabilities.open}
  {indented}
  {selected}
  {selectionActive}
  {selectDisabled}
  {selectAriaLabel}
  menuDisabled={Boolean(pendingAction)}
  {menuItems}
  bind:expanded
  pathLabel={$t('tasks.filePath')}
  pathValue={cleanFullPath}
  {sizeLabel}
  {showProgress}
  createdAt={task.created_at}
  completedAt={task.completed_at}
  retryCount={task.retry_count}
  maxRetries={task.max_retries}
  extraMeta={[{ label: $t('tasks.resumeSupport'), value: task.supports_resume ? $t('common.yes') : $t('common.no') }]}
  detailNote={capabilities.cancel && !capabilities.pause && task.status !== 'paused' ? $t('tasks.pauseUnavailable') : null}
  {onSelectChange}
  {onRowClick}
  {onRowLongPress}
  onRowDoubleClick={capabilities.open && !pendingAction ? () => void run(onOpen) : undefined}
>
  {#snippet subline()}
    {#if retryReasonKey}
      <span class="subline-warning" title={$t(retryReasonKey)}>{$t(retryReasonKey)}</span>
    {:else if phaseMessageKey}
      <span class="subline-active" title={$t(phaseMessageKey)}>{$t(phaseMessageKey)}</span>
    {:else}
      {#if sizeLabel}<span class="tabular">{sizeLabel}</span><span class="meta-dot" aria-hidden="true">·</span>{/if}
      <span class="tabular">{displayTimestamp}</span>
    {/if}
  {/snippet}

  {#snippet progress()}
    <DownloadProgress
      progress={task.progress}
      currentBytes={task.current_bytes}
      totalBytes={task.total_bytes}
      status={task.status}
      {bytesPerSecond}
      hideStatusLabel
      ariaLabel={$t('tasks.progressFor', { values: { name: displayName } })}
    />
  {/snippet}

  {#snippet actions()}
    {#if capabilities.pause}
      <TaskActionButton icon="pause" label={$t('tasks.pause')} tone="warning" onclick={() => run(onPause)} disabled={Boolean(pendingAction)} />
    {:else if capabilities.resume}
      <TaskActionButton icon="play" label={$t('tasks.resume')} tone="primary" onclick={() => run(onResume)} disabled={Boolean(pendingAction)} />
    {:else if capabilities.retry}
      <TaskActionButton icon="arrowCounterclockwise" label={$t('tasks.retryAction')} tone="primary" onclick={() => run(onRetry)} disabled={Boolean(pendingAction)} />
    {:else if capabilities.open}
      <TaskActionButton icon="open" label={$t('common.open')} tone="primary" onclick={() => run(onOpen)} disabled={Boolean(pendingAction)} />
    {/if}

    {#if capabilities.deleteFile}
      <TaskActionButton icon="delete" label={$t('tasks.deleteLocalFile')} tone="danger" onclick={() => run(onDeleteFile)} disabled={Boolean(pendingAction)} />
    {:else if capabilities.removeRecord}
      <TaskActionButton icon="documentDismiss" label={$t('tasks.removeRecord')} onclick={() => run(onRemove)} disabled={Boolean(pendingAction)} />
    {:else if capabilities.cancel}
      <TaskActionButton icon="stop" label={$t('tasks.cancelTransfer')} tone="danger" onclick={() => run(onCancel)} disabled={Boolean(pendingAction)} />
    {/if}
  {/snippet}
</TransferTaskCard>
