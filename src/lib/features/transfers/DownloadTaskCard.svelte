<script lang="ts">
  import { onDestroy } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import type { DownloadTaskDto, DownloadTaskStatus } from '#lib/api.ts';
  import {
    downloadCapabilities, downloadPhaseMessageKey, downloadStatusMessageKey,
  } from '#lib/features/transfers/transfer-task-view.ts';
  import { formatDisplayPath, formatPathFilename } from '#lib/shared/format/path-format.ts';
  import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
  import { formatLocalDateTimeWithUtcOffset, formatUnixTimestamp } from '#lib/shared/format/date-time.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import { serverAvailability } from '#lib/api/server-errors.ts';
  import { transferFailureReason } from '#lib/features/transfers/transfer-failure-reason.ts';
  import TransferFailureHint from '#lib/features/transfers/TransferFailureHint.svelte';
  import { flyScale } from '#lib/shared/motion/transitions.ts';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  import DownloadProgress from '#lib/features/transfers/DownloadProgress.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdCheckbox from '#lib/shared/ui/MdCheckbox.svelte';
  import ContextMenu from '#lib/shared/ui/ContextMenu.svelte';
  import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';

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
  let menu = $state({ open: false, x: 0, y: 0, source: null as HTMLElement | null });
  let touchPress: { pointerId: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let suppressNextClick = false;
  let suppressNextContextMenu = false;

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
  const showProgress = $derived(
    ['pending', 'downloading', 'decrypting', 'verifying', 'paused', 'scheduled'].includes(task.status),
  );
  const isFileDeleted = $derived(task.status === 'deleted');
  const isMuted = $derived(isFileDeleted || task.status === 'cancelled');
  const displayTimestamp = $derived(
    formatUnixTimestamp(task.completed_at ?? task.created_at),
  );
  const sizeLabel = $derived(task.total_bytes > 0 ? formatBytes(task.total_bytes) : null);

  function statusIcon(status: DownloadTaskStatus): IconName {
    return ({
      pending: 'clock',
      downloading: 'arrowDownload',
      paused: 'pause',
      decrypting: 'lockOpen',
      verifying: 'shieldCheckmark',
      completed: 'checkmark',
      deleted: 'delete',
      failed: 'dismiss',
      cancelled: 'dismiss',
      scheduled: 'clock',
    } satisfies Record<DownloadTaskStatus, IconName>)[status];
  }

  function statusTone(status: DownloadTaskStatus): 'brand' | 'success' | 'warning' | 'danger' | 'neutral' {
    if (status === 'failed') return 'danger';
    if (status === 'completed') return 'success';
    if (status === 'paused' || status === 'scheduled') return 'warning';
    if (['downloading', 'decrypting', 'verifying'].includes(status)) return 'brand';
    return 'neutral';
  }

  const tone = $derived(statusTone(task.status));

  async function run(action: PendingAction, handler: (id: string) => Promise<void>) {
    if (pendingAction) return;
    await handler(task.task_id);
  }

  const menuItems = $derived<ContextMenuItem[]>([
    {
      id: 'open',
      label: $t('common.open'),
      icon: 'open',
      hidden: !capabilities.open,
      disabled: Boolean(pendingAction),
      onSelect: () => run('open', onOpen),
    },
    {
      id: 'pause',
      label: $t('tasks.pause'),
      icon: 'pause',
      hidden: !capabilities.pause,
      disabled: Boolean(pendingAction),
      onSelect: () => run('pause', onPause),
    },
    {
      id: 'resume',
      label: $t('tasks.resume'),
      icon: 'play',
      hidden: !capabilities.resume,
      disabled: Boolean(pendingAction),
      onSelect: () => run('resume', onResume),
    },
    {
      id: 'retry',
      label: $t('tasks.retryAction'),
      icon: 'arrowCounterclockwise',
      hidden: !capabilities.retry,
      disabled: Boolean(pendingAction),
      onSelect: () => run('retry', onRetry),
    },
    {
      id: 'details',
      label: expanded ? $t('tasks.hideDetails') : $t('tasks.viewDetails'),
      icon: 'info',
      onSelect: () => { expanded = !expanded; },
    },
    { type: 'divider' },
    {
      id: 'remove',
      label: $t('tasks.removeRecord'),
      icon: 'documentDismiss',
      hidden: !capabilities.removeRecord,
      disabled: Boolean(pendingAction),
      onSelect: () => run('remove', onRemove),
    },
    {
      id: 'cancel',
      label: $t('tasks.cancelTransfer'),
      icon: 'stop',
      hidden: !capabilities.cancel,
      disabled: Boolean(pendingAction),
      danger: true,
      onSelect: () => run('cancel', onCancel),
    },
    {
      id: 'delete',
      label: $t('tasks.deleteLocalFile'),
      icon: 'delete',
      hidden: !capabilities.deleteFile,
      disabled: Boolean(pendingAction),
      danger: true,
      onSelect: () => run('delete', onDeleteFile),
    },
  ]);

  function isInteractiveTarget(target: EventTarget | null) {
    return target instanceof Element && Boolean(
      target.closest('button, fluent-button, fluent-checkbox, input, a, .cfms-choice-target, .task-details'),
    );
  }

  function cancelTouchPress() {
    if (!touchPress) return;
    clearTimeout(touchPress.timer);
    touchPress = null;
  }

  onDestroy(cancelTouchPress);

  function handlePointerDown(event: PointerEvent) {
    if (event.pointerType !== 'touch' || !onRowLongPress || selectDisabled || isInteractiveTarget(event.target)) return;
    cancelTouchPress();
    const { pointerId, clientX: x, clientY: y } = event;
    const timer = setTimeout(() => {
      touchPress = null;
      suppressNextClick = true;
      suppressNextContextMenu = true;
      window.setTimeout(() => {
        suppressNextClick = false;
        suppressNextContextMenu = false;
      }, 400);
      onRowLongPress();
    }, 450);
    touchPress = { pointerId, x, y, timer };
  }

  function handlePointerMove(event: PointerEvent) {
    if (!touchPress || touchPress.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - touchPress.x, event.clientY - touchPress.y) > 10) {
      cancelTouchPress();
    }
  }

  function handleRowClick(event: MouseEvent) {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (!onRowClick || selectDisabled || isInteractiveTarget(event.target)) return;
    onRowClick(event);
  }

  function handleContextMenu(event: MouseEvent) {
    if (suppressNextContextMenu) {
      event.preventDefault();
      suppressNextContextMenu = false;
      return;
    }
    if (pendingAction) return;
    event.preventDefault();
    menu = { open: true, x: event.clientX, y: event.clientY, source: event.currentTarget as HTMLElement };
  }

  function handleRowKeydown(event: KeyboardEvent) {
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
      event.preventDefault();
      const target = event.currentTarget as HTMLElement;
      const rect = target.getBoundingClientRect();
      menu = { open: true, x: rect.left + 32, y: rect.top + 32, source: target };
    }
  }

  function handleDoubleClick(event: MouseEvent) {
    if (!capabilities.open || pendingAction || selectionActive) return;
    if (isInteractiveTarget(event.target)) return;
    void run('open', onOpen);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<article
  class="task-row"
  class:task-row-selected={selected}
  class:task-row-selection-active={selectionActive}
  class:task-row-muted={isMuted}
  class:task-row-deleted={isFileDeleted}
  class:task-row-expanded={expanded}
  class:task-row-indented={indented}
  class:task-row-openable={capabilities.open}
  data-transfer-row-kind="task"
  data-transfer-row-id={task.task_id}
  aria-label={displayName}
  onclick={handleRowClick}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={cancelTouchPress}
  onpointercancel={cancelTouchPress}
  oncontextmenu={handleContextMenu}
  onkeydown={handleRowKeydown}
  ondblclick={handleDoubleClick}
>
  <div class="task-row-main">
    {#if onSelectChange && selectionActive}
      <div class="row-checkbox">
        <MdCheckbox
          checked={selected}
          disabled={selectDisabled}
          ariaLabel={selectAriaLabel ?? $t('tasks.selectTask', { values: { name: displayName } })}
          onChange={onSelectChange}
        />
      </div>
    {/if}

    <span class="kind-icon" aria-hidden="true">
      <Icon name="document" size="20px" />
    </span>

    <div class="task-identity">
      <div class="task-title-line">
        <span class="task-name" title={isFileDeleted ? `${displayName} · ${statusLabel}` : displayName}>{displayName}</span>
        {#if isFileDeleted}
          <span class="sr-only">{statusLabel}</span>
        {:else}
          <span class="inline-status tone-{tone}" title={statusLabel} aria-label={statusLabel} role="img">
            <Icon name={statusIcon(task.status)} size="14px" />
          </span>
        {/if}
        {#if task.status === 'failed' && displayError}
          <TransferFailureHint reason={displayError} />
        {/if}
        {#if task.priority > 0}<span class="priority-tag">P{task.priority}</span>{/if}
      </div>

      <div class="task-subline" aria-live="polite" aria-atomic="true">
        {#if retryReasonKey}
          <span class="subline-warning" title={$t(retryReasonKey)}>{$t(retryReasonKey)}</span>
        {:else if phaseMessageKey}
          <span class="subline-active" title={$t(phaseMessageKey)}>{$t(phaseMessageKey)}</span>
        {:else}
          {#if sizeLabel}<span class="tabular">{sizeLabel}</span><span class="meta-dot" aria-hidden="true">·</span>{/if}
          <span class="tabular">{displayTimestamp}</span>
        {/if}
      </div>
    </div>

    {#if showProgress}
      <div class="task-progress-zone" aria-live="polite" aria-atomic="true">
        <DownloadProgress
          progress={task.progress}
          currentBytes={task.current_bytes}
          totalBytes={task.total_bytes}
          status={task.status}
          {bytesPerSecond}
          hideStatusLabel
          ariaLabel={$t('tasks.progressFor', { values: { name: displayName } })}
        />
      </div>
    {/if}

    <div class="task-actions">
      <div class="row-actions-group">
        {#if capabilities.pause}
          <TaskActionButton icon="pause" label={$t('tasks.pause')} tone="warning" onclick={() => run('pause', onPause)} disabled={Boolean(pendingAction)} />
        {:else if capabilities.resume}
          <TaskActionButton icon="play" label={$t('tasks.resume')} tone="primary" onclick={() => run('resume', onResume)} disabled={Boolean(pendingAction)} />
        {:else if capabilities.retry}
          <TaskActionButton icon="arrowCounterclockwise" label={$t('tasks.retryAction')} tone="primary" onclick={() => run('retry', onRetry)} disabled={Boolean(pendingAction)} />
        {:else if capabilities.open}
          <TaskActionButton icon="open" label={$t('common.open')} tone="primary" onclick={() => run('open', onOpen)} disabled={Boolean(pendingAction)} />
        {/if}

        {#if capabilities.deleteFile}
          <TaskActionButton icon="delete" label={$t('tasks.deleteLocalFile')} tone="danger" onclick={() => run('delete', onDeleteFile)} disabled={Boolean(pendingAction)} />
        {:else if capabilities.removeRecord}
          <TaskActionButton icon="documentDismiss" label={$t('tasks.removeRecord')} onclick={() => run('remove', onRemove)} disabled={Boolean(pendingAction)} />
        {:else if capabilities.cancel}
          <TaskActionButton icon="stop" label={$t('tasks.cancelTransfer')} tone="danger" onclick={() => run('cancel', onCancel)} disabled={Boolean(pendingAction)} />
        {/if}
      </div>

      <button
        type="button"
        class="row-disclosure"
        onclick={() => (expanded = !expanded)}
        aria-expanded={expanded}
        title={expanded ? $t('common.showLess') : $t('common.showMore')}
        aria-label={expanded ? $t('common.showLess') : $t('common.showMore')}
      >
        <span class:row-chevron-expanded={expanded} class="row-chevron"><Icon name="chevronDown" size="16px" /></span>
      </button>
    </div>
  </div>

  {#if expanded}
    <div class="task-details" in:flyScale={{ y: -4, duration: 160 }}>
      <div class="detail-path-row">
        <span class="detail-label">{$t('tasks.filePath')}</span>
        <span class="detail-path-value" title={cleanFullPath}>{cleanFullPath}</span>
      </div>

      <dl class="detail-meta-list">
        <div class="detail-meta-item">
          <dt>{$t('tasks.taskId')}</dt>
          <dd class="font-mono" title={task.task_id}>{shortIdentifier(task.task_id, 20)}</dd>
        </div>
        {#if sizeLabel}
          <div class="detail-meta-item">
            <dt>{$t('tasks.fileSize')}</dt>
            <dd class="tabular">{sizeLabel}</dd>
          </div>
        {/if}
        <div class="detail-meta-item">
          <dt>{$t('tasks.createdAt')}</dt>
          <dd class="tabular">{formatLocalDateTimeWithUtcOffset(task.created_at * 1000)}</dd>
        </div>
        {#if task.completed_at}
          <div class="detail-meta-item">
            <dt>{$t('tasks.completedAt')}</dt>
            <dd class="tabular">{formatLocalDateTimeWithUtcOffset(task.completed_at * 1000)}</dd>
          </div>
        {/if}
        <div class="detail-meta-item">
          <dt>{$t('tasks.retryCount')}</dt>
          <dd class="tabular">{task.retry_count} / {task.max_retries}</dd>
        </div>
        <div class="detail-meta-item">
          <dt>{$t('tasks.resumeSupport')}</dt>
          <dd>{task.supports_resume ? $t('common.yes') : $t('common.no')}</dd>
        </div>
      </dl>

      {#if displayError}
        <p class="detail-error">
          <span class="cfms-icon-text__icon"><Icon name="errorCircle" size="16px" /></span>
          <span class="error-text">{displayError}</span>
        </p>
      {/if}
      {#if capabilities.cancel && !capabilities.pause && task.status !== 'paused'}
        <p class="detail-note">{$t('tasks.pauseUnavailable')}</p>
      {/if}
    </div>
  {/if}
</article>

<ContextMenu
  open={menu.open}
  x={menu.x}
  y={menu.y}
  sourceElement={menu.source}
  items={menuItems}
  onClose={() => (menu.open = false)}
/>

<style>
  .task-row {
    position: relative;
    background: transparent;
    transition: background-color 120ms var(--motion-easing-standard);
  }

  .task-row::after {
    content: '';
    position: absolute;
    inset-inline: 10px;
    inset-block-end: 0;
    height: 1px;
    background: color-mix(in srgb, var(--colorNeutralStroke2) 65%, transparent);
    pointer-events: none;
    transition: opacity 120ms var(--motion-easing-standard);
  }

  .task-row:not(.task-row-expanded):hover {
    background: var(--colorNeutralBackground1Hover);
  }

  .task-row:not(.task-row-expanded):hover::after,
  .task-row-selected::after {
    opacity: 0;
  }

  .task-row-selected {
    background: var(--colorNeutralBackground1Selected);
    box-shadow: inset 3px 0 0 var(--colorCompoundBrandForeground1);
  }

  .task-row-selected:hover {
    background: color-mix(in srgb, var(--colorNeutralBackground1Selected) 82%, var(--colorNeutralBackground1Hover));
  }

  .task-row-expanded > .task-row-main {
    transition: background-color 120ms var(--motion-easing-standard);
  }

  .task-row-expanded > .task-row-main:hover {
    background: var(--colorNeutralBackground1Hover);
  }

  .task-row-selection-active .task-row-main {
    cursor: pointer;
    user-select: none;
  }

  .task-row-indented {
    margin-inline-start: 28px;
  }

  .task-row-indented::before {
    content: '';
    position: absolute;
    inset-block: 0;
    inset-inline-start: -14px;
    width: 1px;
    background: color-mix(in srgb, var(--colorCompoundBrandForeground1) 40%, var(--colorNeutralStroke2));
  }

  .task-row-openable {
    cursor: default;
  }

  .task-row-main {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 10px;
    min-width: 0;
  }

  .row-checkbox {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }

  .kind-icon {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    color: var(--colorNeutralForeground3);
  }

  .task-identity {
    display: flex;
    flex: 1 1 220px;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }

  .task-title-line {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
  }

  .task-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
  }

  .task-row-muted .task-name {
    color: var(--colorNeutralForeground3);
    font-weight: 500;
  }

  .task-row-deleted .kind-icon,
  .task-row-deleted .task-identity,
  .task-row-deleted .task-details {
    opacity: 0.58;
  }

  .task-row-deleted .kind-icon {
    color: var(--colorNeutralForeground4);
  }

  .task-row-deleted .task-name {
    text-decoration: line-through;
  }

  .inline-status {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    color: var(--colorNeutralForeground3);
  }

  .inline-status.tone-brand {
    color: var(--colorBrandForeground1);
  }

  .inline-status.tone-success {
    color: var(--colorStatusSuccessForeground1);
  }

  .inline-status.tone-warning {
    color: var(--colorStatusWarningForeground2);
  }

  .inline-status.tone-danger {
    color: var(--colorStatusDangerForeground1);
  }

  .task-subline {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    color: var(--colorNeutralForeground3);
    font: 400 12px/16px var(--fontFamilyBase);
    white-space: nowrap;
  }

  .task-subline > span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .meta-dot {
    flex: none;
    opacity: 0.6;
  }

  .subline-warning {
    color: var(--colorStatusWarningForeground2);
  }

  .subline-active {
    color: var(--colorBrandForeground1);
  }

  .priority-tag {
    flex: none;
    font: 600 11px/16px var(--fontFamilyBase);
    color: var(--colorBrandForeground1);
  }

  .task-progress-zone {
    display: flex;
    flex: 0 1 280px;
    min-width: 196px;
    align-items: center;
  }

  .task-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .row-actions-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 120ms var(--motion-easing-standard);
  }

  .task-row:hover .row-actions-group,
  .task-row:focus-within .row-actions-group,
  .task-row-selected .row-actions-group,
  .task-row-expanded .row-actions-group {
    opacity: 1;
  }

  .row-disclosure {
    display: grid;
    width: 32px;
    height: 32px;
    place-items: center;
    border: 0;
    border-radius: var(--borderRadiusMedium);
    background: transparent;
    color: var(--colorNeutralForeground3);
    cursor: pointer;
    transition: color 120ms var(--motion-easing-standard), background-color 120ms var(--motion-easing-standard);
  }

  .row-disclosure:hover {
    background: var(--colorNeutralBackground1Selected);
    color: var(--colorNeutralForeground1);
  }

  .row-disclosure:focus-visible {
    outline: 2px solid var(--colorStrokeFocus2);
    outline-offset: -2px;
  }

  .row-chevron {
    display: inline-flex;
    transition: transform 180ms var(--motion-easing-emphasized-decelerate);
  }

  .row-chevron-expanded {
    transform: rotate(180deg);
  }

  .task-details {
    display: grid;
    gap: 12px;
    margin: 0 12px;
    padding: 12px 0 14px 36px;
    border-top: 1px solid color-mix(in srgb, var(--colorNeutralStroke2) 55%, transparent);
  }

  .detail-path-row {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .detail-label {
    font: 400 11px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
  }

  .detail-path-value {
    font: 400 12px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground1);
    overflow-wrap: anywhere;
    user-select: text;
  }

  .detail-meta-list {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 28px;
    margin: 0;
  }

  .detail-meta-item {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  dt {
    font: 400 11px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
  }

  dd {
    margin: 0;
    font: 400 12px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground1);
    user-select: text;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .detail-error {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--borderRadiusMedium);
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 65%, transparent);
    font: 400 12px/16px var(--fontFamilyBase);
    color: var(--colorStatusDangerForeground1);
  }

  .error-text {
    min-width: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }

  .detail-note {
    margin: 0;
    font: 400 12px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
  }

  @media (max-width: 820px) {
    .task-row-main {
      flex-wrap: wrap;
      row-gap: 8px;
    }

    .task-identity {
      flex: 1 1 0;
      min-width: 0;
    }

    .task-progress-zone {
      order: 1;
      flex: 1 0 100%;
      min-width: 0;
      padding-inline-start: 36px;
    }

    .task-actions {
      margin-inline-start: auto;
    }

    .task-details {
      padding-inline-start: 0;
    }
  }

  @media (max-width: 520px) {
    .task-row-indented {
      margin-inline-start: 14px;
    }

    .task-row-indented::before {
      inset-inline-start: -7px;
    }

    .task-progress-zone {
      padding-inline-start: 0;
    }
  }

  @media (pointer: coarse) {
    .row-actions-group {
      opacity: 1;
    }

    .row-disclosure {
      width: 44px;
      height: 44px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .task-row,
    .task-row::after,
    .task-row-expanded > .task-row-main,
    .row-actions-group,
    .row-disclosure,
    .row-chevron {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .task-row-selected {
      box-shadow: inset 3px 0 0 Highlight;
    }

    .task-row-deleted .kind-icon,
    .task-row-deleted .task-identity,
    .task-row-deleted .task-details,
    .task-row-deleted .task-name {
      opacity: 1;
      color: GrayText;
    }
  }
</style>
