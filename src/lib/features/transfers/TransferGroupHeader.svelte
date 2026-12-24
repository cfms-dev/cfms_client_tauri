<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import type { DownloadTaskStatus } from '#lib/api.ts';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  import DownloadProgress from '#lib/features/transfers/DownloadProgress.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import FluentCheckbox from '#lib/shared/ui/FluentCheckbox.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';

  let {
    name,
    count = null,
    countTitle,
    matchingText = null,
    expanded,
    disabled = false,
    deleting = false,
    deleted = false,
    muted = false,
    statusIcon = null,
    statusTone = 'neutral',
    statusLabel = '',
    progress,
    progressStatus = 'downloading',
    currentBytes = 0,
    totalBytes = 0,
    bytesPerSecond = 0,
    bytesKnown = false,
    pendingProgressText,
    showProgressBar = true,
    sizeText = null,
    timestampText = null,
    selected = false,
    indeterminate = false,
    selectionActive = false,
    selectDisabled = false,
    selectAriaLabel,
    onSelectChange,
    onRowClick,
    onRowLongPress,
    onToggle,
    actions,
    status,
  }: {
    name: string;
    count?: string | null;
    countTitle?: string;
    matchingText?: string | null;
    expanded: boolean;
    disabled?: boolean;
    deleting?: boolean;
    deleted?: boolean;
    muted?: boolean;
    statusIcon?: IconName | null;
    statusTone?: 'brand' | 'success' | 'warning' | 'danger' | 'neutral';
    statusLabel?: string;
    progress: number | null;
    progressStatus?: DownloadTaskStatus;
    currentBytes?: number;
    totalBytes?: number;
    bytesPerSecond?: number;
    bytesKnown?: boolean;
    pendingProgressText?: string;
    showProgressBar?: boolean;
    sizeText?: string | null;
    timestampText?: string | null;
    selected?: boolean;
    indeterminate?: boolean;
    selectionActive?: boolean;
    selectDisabled?: boolean;
    selectAriaLabel?: string;
    onSelectChange?: (checked: boolean) => void;
    onRowClick?: (event: MouseEvent) => void;
    onRowLongPress?: () => void;
    onToggle: () => void;
    actions: Snippet;
    status?: Snippet;
  } = $props();

  let touchPress: { pointerId: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let suppressNextClick = false;

  function isInteractiveTarget(target: EventTarget | null) {
    return target instanceof Element && Boolean(
      target.closest('button, fluent-button, fluent-checkbox, input, a, .cfms-choice-target'),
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
      window.setTimeout(() => { suppressNextClick = false; }, 400);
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

  const disclosureLabel = $derived(
    $t(expanded ? 'tasks.collapseBatchNamed' : 'tasks.expandBatchNamed', { values: { name } }),
  );
  const showSize = $derived(!showProgressBar && Boolean(sizeText));
  const showTimestamp = $derived(!showProgressBar && Boolean(timestampText));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="transfer-group"
  class:deleting
  class:deleted
  class:muted={muted || deleted}
  class:selected
  class:selection-active={selectionActive}
  class:expanded
  aria-busy={disabled}
  onclick={handleRowClick}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={cancelTouchPress}
  onpointercancel={cancelTouchPress}
>
  <div class="group-main">
    {#if onSelectChange && selectionActive}
      <div class="group-checkbox">
        <FluentCheckbox
          checked={selected}
          {indeterminate}
          disabled={selectDisabled}
          ariaLabel={selectAriaLabel ?? $t('tasks.selectBatch', { values: { name } })}
          onChange={onSelectChange}
        />
      </div>
    {/if}

    <span class="group-folder" aria-hidden="true">
      {#if deleting}
        <ProgressRing size={18} strokeWidth={2.5} label={$t('tasks.batchDeleting')} />
      {:else}
        <Icon name="folder" size="20px" />
      {/if}
    </span>

    <div class="group-identity">
      <div class="group-title-line">
        <span class="group-name" title={deleted && statusLabel ? `${name} · ${statusLabel}` : name}>{name}</span>
        {#if deleted}
          {#if statusLabel}<span class="sr-only">{statusLabel}</span>{/if}
          {#if count}<span class="group-count tabular" title={countTitle}>{count}</span>{/if}
        {:else if statusIcon || count}
          <span class="group-status-indicator">
            {#if statusIcon}
              <span class="inline-status tone-{statusTone}" title={statusLabel} aria-label={statusLabel} role="img">
                <Icon name={statusIcon} size="14px" />
              </span>
            {/if}
            {#if count}
              <span class="group-count tabular" title={countTitle}>{count}</span>
            {/if}
          </span>
        {/if}
      </div>

      <div class="group-subline" aria-live="polite" aria-atomic="true">
        {#if matchingText}
          <span class="group-metadata tabular">{matchingText}</span>
        {/if}
        {#if status}
          {#if matchingText}<span class="meta-dot" aria-hidden="true">·</span>{/if}
          <div class="group-status">{@render status()}</div>
        {/if}
        {#if showSize}
          {#if matchingText || status}<span class="meta-dot" aria-hidden="true">·</span>{/if}
          <span class="group-metadata tabular">{sizeText}</span>
        {/if}
        {#if showTimestamp}
          {#if matchingText || status || showSize}<span class="meta-dot" aria-hidden="true">·</span>{/if}
          <span class="group-metadata tabular">{timestampText}</span>
        {/if}
      </div>
    </div>

    {#if showProgressBar}
      <div class="group-progress-zone" aria-live="polite" aria-atomic="true">
        <DownloadProgress
          progress={progress ?? 0}
          currentBytes={bytesKnown ? currentBytes : 0}
          totalBytes={bytesKnown ? totalBytes : 0}
          status={progressStatus}
          {bytesPerSecond}
          indeterminate={progress === null}
          pendingText={pendingProgressText}
          hideStatusLabel
          ariaLabel={$t('tasks.progressFor', { values: { name } })}
        />
      </div>
    {/if}

    <div class="group-trailing">
      <div class="group-actions">{@render actions()}</div>
      <button
        type="button"
        class="group-disclosure"
        {disabled}
        onclick={onToggle}
        aria-expanded={expanded}
        aria-label={disclosureLabel}
        title={disclosureLabel}
      >
        <span class="group-chevron" class:expanded><Icon name="chevronDown" size="16px" /></span>
      </button>
    </div>
  </div>
</div>

<style>
  .transfer-group {
    position: relative;
    min-width: 0;
    background: transparent;
    transition: background-color 120ms var(--motion-easing-standard);
  }

  .transfer-group::after {
    content: '';
    position: absolute;
    inset-inline: 10px;
    inset-block-end: 0;
    height: 1px;
    background: color-mix(in srgb, var(--colorNeutralStroke2) 65%, transparent);
    pointer-events: none;
    transition: opacity 120ms var(--motion-easing-standard);
  }

  .transfer-group:hover {
    background: var(--colorNeutralBackground1Hover);
  }

  .transfer-group:hover::after,
  .transfer-group.selected::after,
  .transfer-group.expanded::after {
    opacity: 0;
  }

  .transfer-group.selected {
    background: var(--colorNeutralBackground1Selected);
    box-shadow: inset 3px 0 0 var(--colorCompoundBrandForeground1);
  }

  .transfer-group.selected:hover {
    background: color-mix(in srgb, var(--colorNeutralBackground1Selected) 82%, var(--colorNeutralBackground1Hover));
  }

  .transfer-group.selection-active .group-main {
    cursor: pointer;
    user-select: none;
  }

  .transfer-group.deleting {
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 65%, transparent);
  }

  .transfer-group.muted .group-name {
    color: var(--colorNeutralForeground3);
    font-weight: 500;
  }

  .transfer-group.deleted .group-folder,
  .transfer-group.deleted .group-identity {
    opacity: 0.58;
  }

  .transfer-group.deleted .group-folder {
    color: var(--colorNeutralForeground4);
  }

  .transfer-group.deleted .group-name {
    text-decoration: line-through;
  }

  .group-main {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 10px;
    min-width: 0;
  }

  .group-checkbox {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }

  .group-folder {
    display: inline-flex;
    flex: none;
    width: 24px;
    height: 24px;
    align-items: center;
    justify-content: center;
    color: var(--explorer-folder);
  }

  .group-identity {
    display: flex;
    flex: 1 1 220px;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }

  .group-title-line {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
  }

  .group-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
    text-align: start;
  }

  .group-status-indicator {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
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

  .group-subline {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
    color: var(--colorNeutralForeground3);
    font: 400 12px/16px var(--fontFamilyBase);
    flex-wrap: wrap;
  }

  .group-count {
    flex: none;
    color: var(--colorNeutralForeground3);
    font: 400 12px/16px var(--fontFamilyBase);
    white-space: nowrap;
  }

  .group-status {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .meta-dot {
    flex: none;
    opacity: 0.6;
  }

  .group-metadata {
    flex: none;
    white-space: nowrap;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .group-progress-zone {
    display: flex;
    flex: 0 1 280px;
    min-width: 196px;
    align-items: center;
  }

  .group-trailing {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .group-actions {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .group-disclosure {
    display: grid;
    width: 32px;
    height: 32px;
    flex: none;
    place-items: center;
    border: 0;
    border-radius: var(--borderRadiusMedium);
    background: transparent;
    color: var(--colorNeutralForeground3);
    cursor: pointer;
    transition: color 120ms var(--motion-easing-standard), background-color 120ms var(--motion-easing-standard);
  }

  .group-disclosure:hover:not(:disabled) {
    background: var(--colorNeutralBackground1Selected);
    color: var(--colorNeutralForeground1);
  }

  .group-disclosure:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .group-disclosure:focus-visible {
    outline: 2px solid var(--colorStrokeFocus2);
    outline-offset: -2px;
  }

  .group-chevron {
    display: inline-flex;
    transition: transform 180ms var(--motion-easing-emphasized-decelerate);
  }

  .group-chevron.expanded {
    transform: rotate(180deg);
  }

  @media (max-width: 820px) {
    .group-main {
      flex-wrap: wrap;
      row-gap: 8px;
    }

    .group-identity {
      flex: 1 1 0;
      min-width: 0;
    }

    .group-progress-zone {
      order: 1;
      flex: 1 0 100%;
      min-width: 0;
      padding-inline-start: 36px;
    }

    .group-trailing {
      margin-inline-start: auto;
    }
  }

  @media (max-width: 520px) {
    .group-progress-zone {
      padding-inline-start: 0;
    }
  }

  @media (pointer: coarse) {
    .group-disclosure {
      width: 44px;
      height: 44px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .transfer-group,
    .transfer-group::after,
    .group-disclosure,
    .group-chevron {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .transfer-group.selected {
      box-shadow: inset 3px 0 0 Highlight;
    }

    .transfer-group.deleted .group-folder,
    .transfer-group.deleted .group-identity,
    .transfer-group.deleted .group-name {
      opacity: 1;
      color: GrayText;
    }
  }
</style>
