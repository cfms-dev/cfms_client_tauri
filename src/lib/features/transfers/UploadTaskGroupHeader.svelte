<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import type { UploadTaskGroup, CleanupKind } from '#lib/features/transfers/transfer-batches.ts';
  import { canControlTransfer, matchesCleanup } from '#lib/features/transfers/transfer-batches.ts';
  import { TRANSFER_ACTIONS, transferControlMenu, transferCleanupMenu } from '#lib/features/transfers/transfer-actions.ts';
  import type { TransferControlAction } from '#lib/api.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import TransferGroupHeader from '#lib/features/transfers/TransferGroupHeader.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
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
  const menuItems = $derived([
    ...transferControlMenu({ count: controlCount, run: onControl, translate: $t, busy: pending }),
    ...transferCleanupMenu({ count: cleanupCount, run: kind => kind === 'active' ? onControl('cancel_and_remove') : onRemove(kind), translate: $t, busy: pending }),
  ]);
  const moreLabel = $derived($t('tasks.moreBatchActions', { values: { name } }));
  const showProgressBar = $derived(
    summary.running > 0 || summary.waiting > 0 || summary.paused > 0,
  );
  const metadataText = $derived(
    summary.bytesKnown
      ? (showProgressBar || summary.currentBytes !== summary.totalBytes
          ? `${formatBytes(summary.currentBytes)} / ${formatBytes(summary.totalBytes)}`
          : formatBytes(summary.totalBytes))
      : null,
  );
  function openMenu(event: MouseEvent) {
    const source = event.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    menu = { open: true, source, x: rect.left, y: rect.bottom };
  }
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
      handleContextMenu(event);
    }
  }}
>
<TransferGroupHeader {name} {expanded} disabled={pending} onToggle={onToggle} progress={summary.progress}
  {showProgressBar} {metadataText} {selected} {indeterminate} {selectionActive} {selectDisabled} {selectAriaLabel}
  {onSelectChange} {onRowClick} {onRowLongPress}
  count={$t('tasks.batchMatching', { values: { count: group.matching.length, total: group.tasks.length } })}>
  {#snippet actions()}
    {#each (['pause', 'resume'] as const) as action}
      {@const count = controlCount(action)}
      {#if count}
        <TaskActionButton icon={TRANSFER_ACTIONS[action].icon}
          label={$t('tasks.actionOnBatch', { values: { action: $t(TRANSFER_ACTIONS[action].label), name, count } })}
          disabled={pending} onclick={() => onControl(action)} />
      {/if}
    {/each}
    <span class="group-hover-action" data-menu-open={menu.open ? 'true' : undefined}>
      <FluentButton appearance="subtle" iconOnly title={moreLabel} aria-label={moreLabel} onclick={openMenu}
        disabled={pending || !menuItems.some(item => !('type' in item) && !item.hidden)} aria-haspopup="menu" aria-expanded={menu.open}>
        <Icon name="moreHorizontal" size="20px" />
      </FluentButton>
    </span>
  {/snippet}
  {#snippet status()}
    <span>{$t('tasks.batchCompletedCount', { values: { count: summary.completed } })}</span>
    {#if summary.running}<span>{$t('tasks.batchActiveCount', { values: { count: summary.running } })}</span>{/if}
    {#if summary.waiting}<span>{$t('tasks.batchPendingCount', { values: { count: summary.waiting } })}</span>{/if}
    {#if summary.paused}<span>{$t('tasks.batchPausedCount', { values: { count: summary.paused } })}</span>{/if}
    {#if summary.failed}<span class="batch-errors">{$t('tasks.batchFailedCount', { values: { count: summary.failed } })}</span>{/if}
  {/snippet}
</TransferGroupHeader>
</div>
<ContextMenu open={menu.open} x={menu.x} y={menu.y} sourceElement={menu.source} items={menuItems} onClose={() => (menu.open = false)} />

<style>
  .batch-card { min-width: 0; }
  .batch-errors { color: var(--colorStatusDangerForeground1); }
</style>
