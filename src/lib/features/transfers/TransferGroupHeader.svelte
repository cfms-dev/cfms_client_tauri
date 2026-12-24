<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdCheckbox from '#lib/shared/ui/MdCheckbox.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';

  let {
    name,
    count,
    expanded,
    disabled = false,
    deleting = false,
    deleted = false,
    progress,
    showProgressBar = true,
    metadataText = null,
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
    count: string;
    expanded: boolean;
    disabled?: boolean;
    deleting?: boolean;
    deleted?: boolean;
    progress: number | null;
    showProgressBar?: boolean;
    metadataText?: string | null;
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
    status: Snippet;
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
  const percent = $derived(progress === null ? null : Math.round(progress * 100));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="transfer-group"
  class:deleting
  class:deleted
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
        <MdCheckbox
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
        <strong class="group-name" title={name}>{name}</strong>
        <span class="group-count">{count}</span>
      </div>

      <div class="group-subline" aria-live="polite">
        <div class="group-status">{@render status()}</div>
        {#if !showProgressBar && metadataText}
          <span class="meta-dot" aria-hidden="true">·</span>
          <span class="group-metadata tabular">{metadataText}</span>
        {/if}
      </div>
    </div>

    {#if showProgressBar}
      <div class="group-progress-zone">
        <div class="group-progress-meta">
          {#if metadataText}<span class="group-metadata tabular">{metadataText}</span>{/if}
          <span class="group-percent tabular">
            {percent === null ? $t('tasks.batchProgressPending') : `${percent}%`}
          </span>
        </div>

        <div
          class="group-track"
          class:indeterminate={percent === null}
          role="progressbar"
          aria-label={$t('tasks.progressFor', { values: { name } })}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={percent ?? undefined}
        >
          <span style:width={`${percent ?? 0}%`}></span>
        </div>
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

  .transfer-group.deleted .group-folder,
  .transfer-group.deleted .group-identity {
    opacity: 0.58;
  }

  .transfer-group.deleted .group-folder {
    color: var(--colorNeutralForeground4);
  }

  .transfer-group.deleted .group-name {
    color: var(--colorNeutralForeground3);
    font-weight: 500;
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
    align-items: baseline;
    gap: 8px;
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

  .group-count {
    flex: none;
    color: var(--colorNeutralForeground3);
    font: 400 12px/16px var(--fontFamilyBase);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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
    display: grid;
    flex: 0 1 280px;
    min-width: 196px;
    gap: 6px;
  }

  .group-progress-meta {
    display: flex;
    align-items: baseline;
    justify-content: flex-end;
    gap: 8px;
    font: 400 12px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground2);
  }

  .group-percent {
    flex: none;
    font-weight: 600;
  }

  .group-track {
    height: 4px;
    overflow: hidden;
    border-radius: 999px;
    background: var(--colorNeutralStroke2);
  }

  .group-track > span {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--colorCompoundBrandForeground1);
    transition: width 180ms var(--motion-easing-standard);
  }

  .group-track.indeterminate > span {
    width: 38% !important;
    animation: progress-sweep 1.3s var(--motion-easing-standard) infinite;
  }

  @keyframes progress-sweep {
    from { transform: translateX(-110%); }
    to { transform: translateX(260%); }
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
    opacity: 0;
    transition: opacity 120ms var(--motion-easing-standard);
  }

  .group-actions :global(.cfms-button[icon-only]) {
    inline-size: 32px;
    block-size: 32px;
  }

  .transfer-group:hover .group-actions,
  .transfer-group:focus-within .group-actions,
  .transfer-group.selected .group-actions,
  .transfer-group.expanded .group-actions,
  .group-actions:has(:global([data-menu-open="true"])) {
    opacity: 1;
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
    .group-checkbox,
    .group-actions {
      opacity: 1;
    }

    .group-disclosure,
    .group-actions :global(.cfms-button[icon-only]) {
      width: 44px;
      height: 44px;
      inline-size: 44px;
      block-size: 44px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .transfer-group,
    .transfer-group::after,
    .group-checkbox,
    .group-actions,
    .group-disclosure,
    .group-chevron,
    .group-track > span {
      transition: none;
    }

    .group-track.indeterminate > span {
      width: 100% !important;
      opacity: 0.45;
      animation: none;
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
