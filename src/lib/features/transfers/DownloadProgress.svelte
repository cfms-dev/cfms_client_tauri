<script lang="ts">
  // Fluent 2 transfer progress bar with byte metrics, speed, and ETA.
  import type { DownloadTaskStatus } from '#lib/api.ts';
  import { _ as t } from 'svelte-i18n';
  import { formatByteRate, formatTransferEta } from '#lib/features/transfers/transfer-speed.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';

  interface Props {
    progress: number;
    currentBytes: number;
    totalBytes: number;
    status: DownloadTaskStatus;
    completedText?: string;
    ariaLabel?: string;
    bytesPerSecond?: number;
    hideStatusLabel?: boolean;
    indeterminate?: boolean;
    pendingText?: string;
  }

  let {
    progress,
    currentBytes,
    totalBytes,
    status,
    completedText,
    ariaLabel,
    bytesPerSecond = 0,
    hideStatusLabel = false,
    indeterminate: indeterminateProp,
    pendingText,
  }: Props = $props();

  const pct = $derived(Math.max(0, Math.min(100, Math.round(progress * 100))));
  const animate = $derived(['downloading', 'decrypting', 'verifying'].includes(status));
  const indeterminate = $derived(indeterminateProp ?? (totalBytes <= 0 && animate));
  const hasKnownProgress = $derived(!indeterminate && (totalBytes > 0 || indeterminateProp === false));
  const eta = $derived(
    animate && totalBytes > currentBytes && bytesPerSecond > 0
      ? formatTransferEta(totalBytes - currentBytes, bytesPerSecond)
      : null,
  );

  const tone = $derived.by(() => {
    switch (status) {
      case 'completed':
        return 'success';
      case 'failed':
        return 'danger';
      case 'paused':
      case 'scheduled':
        return 'warning';
      case 'cancelled':
      case 'deleted':
      case 'pending':
        return 'neutral';
      default:
        return 'brand';
    }
  });
</script>

<div class="progress-block tone-{tone}">
  <div class="progress-meta">
    <span class="progress-status">
      {#if !hideStatusLabel}
        {#if status === 'failed'}
          <span class="status-label">{$t('tasks.failed')}</span>
        {:else if status === 'cancelled'}
          <span class="status-label">{$t('tasks.cancelled')}</span>
        {:else if status === 'deleted'}
          <span class="status-label">{$t('tasks.fileDeleted')}</span>
        {:else if status === 'paused'}
          <span class="status-label">{$t('tasks.paused')}</span>
        {/if}
      {/if}
    </span>
    <span class="progress-numbers">
      {#if status === 'completed'}
        {completedText ?? $t('tasks.downloadCompleted')}
      {:else if status === 'failed' || status === 'cancelled' || status === 'deleted'}
        <!-- terminal statuses without transfer metrics -->
      {:else if totalBytes > 0}
        {formatBytes(currentBytes)} / {formatBytes(totalBytes)} ({pct}%){#if bytesPerSecond > 0} · {formatByteRate(bytesPerSecond)}{/if}{#if eta} · {eta}{/if}
      {:else if !indeterminate && (progress > 0 || indeterminateProp === false)}
        {pct}%{#if bytesPerSecond > 0} · {formatByteRate(bytesPerSecond)}{/if}
      {:else if bytesPerSecond > 0}
        {formatByteRate(bytesPerSecond)}
      {:else}
        {pendingText ?? $t('tasks.waitingToStart')}
      {/if}
    </span>
  </div>

  <div
    class="transfer-progress"
    class:indeterminate
    role="progressbar"
    aria-label={ariaLabel ?? $t('tasks.progress')}
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={hasKnownProgress ? pct : undefined}
    aria-valuetext={hasKnownProgress ? `${pct}%` : $t('tasks.progressUnknown')}
  >
    <div
      class="transfer-progress-value"
      style:width={indeterminate ? undefined : `${Math.max(pct, animate ? 2 : 0)}%`}
    ></div>
  </div>
</div>

<style>
  .progress-block {
    display: grid;
    width: 100%;
    min-width: 0;
    gap: 6px;
  }

  .progress-meta {
    display: flex;
    min-width: 0;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font: 400 12px/16px var(--fontFamilyBase);
    font-variant-numeric: tabular-nums;
    color: var(--colorNeutralForeground3);
  }

  .progress-status {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .status-label {
    font-weight: 600;
  }

  .progress-numbers {
    flex: none;
    white-space: nowrap;
    color: var(--colorNeutralForeground2);
  }

  .tone-success .progress-meta,
  .tone-success .progress-numbers {
    color: var(--colorStatusSuccessForeground1);
  }

  .tone-danger .status-label {
    color: var(--colorStatusDangerForeground1);
  }

  .tone-warning .status-label {
    color: var(--colorStatusWarningForeground2);
  }

  .transfer-progress {
    position: relative;
    width: 100%;
    height: 4px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--colorNeutralStroke2);
  }

  .transfer-progress-value {
    height: 100%;
    border-radius: 999px;
    background: var(--colorCompoundBrandForeground1);
    transition: width 220ms var(--motion-easing-emphasized-decelerate, cubic-bezier(0.2, 0, 0, 1));
  }

  .tone-success .transfer-progress-value {
    background: var(--colorStatusSuccessForeground1);
  }

  .tone-danger .transfer-progress-value {
    background: var(--colorStatusDangerForeground1);
  }

  .tone-warning .transfer-progress-value {
    background: var(--colorStatusWarningForeground1);
  }

  .tone-neutral .transfer-progress-value {
    background: var(--colorNeutralStroke1);
  }

  .transfer-progress.indeterminate .transfer-progress-value {
    width: 38%;
    animation: transfer-indeterminate 1.35s var(--motion-easing-standard, cubic-bezier(0.2, 0, 0, 1)) infinite;
  }

  @keyframes transfer-indeterminate {
    from { transform: translateX(-120%); }
    to { transform: translateX(290%); }
  }

  @media (prefers-reduced-motion: reduce) {
    .transfer-progress-value {
      transition: none;
    }

    .transfer-progress.indeterminate .transfer-progress-value {
      width: 100%;
      opacity: 0.45;
      animation: none;
    }
  }
</style>
