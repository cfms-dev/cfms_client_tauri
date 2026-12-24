<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import type { UploadTaskDto } from '#lib/api.ts';
  import {
    UPLOAD_ACTIVE_STATUSES,
    UPLOAD_FAILED_STATUSES,
    uploadCapabilities,
    uploadStatusMessageKey,
    uploadStatusVisual,
  } from '#lib/features/transfers/transfer-task-view.ts';
  import { transferFailureReason } from '#lib/features/transfers/transfer-failure-reason.ts';
  import { formatDisplayPath } from '#lib/shared/format/path-format.ts';
  import { formatUnixTimestamp } from '#lib/shared/format/date-time.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import DownloadProgress from '#lib/features/transfers/DownloadProgress.svelte';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import TransferTaskCard from '#lib/features/transfers/TransferTaskCard.svelte';
  import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';

  interface Props {
    task: UploadTaskDto;
    onPause: (id: string) => Promise<void>;
    onResume: (id: string) => Promise<void>;
    onRestart: (id: string) => Promise<void>;
    onReselect: (id: string) => Promise<void>;
    onCancel: (id: string) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
    pending?: boolean;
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
    onRestart,
    onReselect,
    onCancel,
    onRemove,
    pending = false,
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

  const capabilities = $derived(uploadCapabilities(task));
  const displayError = $derived(transferFailureReason(task, $t));
  const cleanSourcePath = $derived(formatDisplayPath(task.source_path));
  const statusLabel = $derived($t(uploadStatusMessageKey(task.status)));
  const showProgress = $derived(UPLOAD_ACTIVE_STATUSES.has(task.status) || task.status === 'paused');
  const isMuted = $derived(task.status === 'cancelled' || task.status === 'skipped');
  const displayTimestamp = $derived(formatUnixTimestamp(task.completed_at ?? task.created_at));
  const sizeLabel = $derived(task.total_bytes > 0 ? formatBytes(task.total_bytes) : null);
  const visual = $derived(uploadStatusVisual(task.status));

  const menuItems = $derived<ContextMenuItem[]>([
    { id: 'pause', label: $t('tasks.pause'), icon: 'pause', hidden: !capabilities.pause, disabled: pending, onSelect: () => onPause(task.upload_id) },
    { id: 'resume', label: $t('tasks.resume'), icon: 'play', hidden: !capabilities.resume, disabled: pending, onSelect: () => onResume(task.upload_id) },
    { id: 'restart', label: $t('tasks.restart'), icon: 'arrowCounterclockwise', hidden: !capabilities.restart, disabled: pending, onSelect: () => onRestart(task.upload_id) },
    { id: 'reselect', label: $t('tasks.reselectSource'), icon: 'folderOpen', hidden: !capabilities.reselect, disabled: pending, onSelect: () => onReselect(task.upload_id) },
    { id: 'details', label: expanded ? $t('tasks.hideDetails') : $t('tasks.viewDetails'), icon: 'info', onSelect: () => { expanded = !expanded; } },
    { type: 'divider' },
    { id: 'remove', label: $t('tasks.removeRecord'), icon: 'documentDismiss', hidden: !capabilities.removeRecord, disabled: pending, onSelect: () => onRemove(task.upload_id) },
    { id: 'cancel', label: $t('tasks.cancelTransfer'), icon: 'stop', hidden: !capabilities.cancel, disabled: pending, danger: true, onSelect: () => onCancel(task.upload_id) },
  ]);
</script>

<TransferTaskCard
  rowId={task.upload_id}
  displayName={task.file_name}
  kindIcon={task.kind === 'directory' ? 'folder' : 'document'}
  folderKind={task.kind === 'directory'}
  statusIcon={visual.icon}
  statusTone={visual.tone}
  {statusLabel}
  showFailureHint={UPLOAD_FAILED_STATUSES.has(task.status)}
  {displayError}
  muted={isMuted}
  {indented}
  {selected}
  {selectionActive}
  {selectDisabled}
  {selectAriaLabel}
  menuDisabled={pending}
  {menuItems}
  bind:expanded
  pathLabel={$t('tasks.sourcePath')}
  pathValue={cleanSourcePath}
  {sizeLabel}
  {showProgress}
  createdAt={task.created_at}
  completedAt={task.completed_at}
  retryCount={task.retry_count}
  maxRetries={task.max_retries}
  extraMeta={[{ label: $t('tasks.sourceAvailable'), value: task.source_available ? $t('common.yes') : $t('common.no') }]}
  {onSelectChange}
  {onRowClick}
  {onRowLongPress}
>
  {#snippet subline()}
    {#if task.status === 'uploading' && task.retry_count > 0}
      <span class="subline-active">
        {$t('tasks.uploadRetryAttempt', { values: { count: task.retry_count, max: task.max_retries } })}
      </span>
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
      status={task.status === 'uploading' ? 'downloading' : task.status === 'paused' ? 'paused' : 'pending'}
      completedText={$t('tasks.uploadCompleted')}
      hideStatusLabel
      ariaLabel={$t('tasks.progressFor', { values: { name: task.file_name } })}
    />
  {/snippet}

  {#snippet actions()}
    {#if capabilities.pause}
      <TaskActionButton icon="pause" label={$t('tasks.pause')} tone="warning" onclick={() => onPause(task.upload_id)} disabled={pending} />
    {:else if capabilities.resume}
      <TaskActionButton icon="play" label={$t('tasks.resume')} tone="primary" onclick={() => onResume(task.upload_id)} disabled={pending} />
    {:else if capabilities.restart}
      <TaskActionButton icon="arrowCounterclockwise" label={$t('tasks.restart')} tone="primary" onclick={() => onRestart(task.upload_id)} disabled={pending} />
    {:else if capabilities.reselect}
      <TaskActionButton icon="folderOpen" label={$t('tasks.reselectSource')} tone="primary" onclick={() => onReselect(task.upload_id)} disabled={pending} />
    {/if}

    {#if capabilities.removeRecord}
      <TaskActionButton icon="documentDismiss" label={$t('tasks.removeRecord')} onclick={() => onRemove(task.upload_id)} disabled={pending} />
    {:else if capabilities.cancel}
      <TaskActionButton icon="stop" label={$t('tasks.cancelTransfer')} tone="danger" onclick={() => onCancel(task.upload_id)} disabled={pending} />
    {/if}
  {/snippet}
</TransferTaskCard>
