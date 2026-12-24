<script module lang="ts">
  import type { IconName } from '#lib/shared/ui/icons.ts';

  export interface SettingsRadioOption<T extends string = string> {
    value: T;
    label: string;
    description?: string;
    trailingIcon?: IconName;
    disabled?: boolean;
  }
</script>

<script lang="ts" generics="T extends string = string">
  import { onMount, tick } from 'svelte';
  import { isReducedMotionEnabled } from '#lib/shared/appearance.ts';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';

  interface Props {
    options: readonly SettingsRadioOption<T>[];
    value: T;
    ariaLabel: string;
    disabled?: boolean;
    loading?: boolean;
    class?: string;
    onSelect: (value: T) => void;
  }

  let {
    options,
    value,
    ariaLabel,
    disabled = false,
    loading = false,
    class: className = '',
    onSelect,
  }: Props = $props();

  let groupEl = $state<HTMLDivElement | null>(null);
  let highlightY = $state(0);
  let highlightH = $state(0);
  let highlightReady = $state(false);
  let motionReady = $state(false);
  let previousValue: T | undefined;
  let previousLoading = $state(true);

  function syncHighlight(animate: boolean, onlyIfChanged = false) {
    const target = groupEl?.querySelector<HTMLElement>('[data-radio-item][aria-checked="true"]');
    if (!target || target.offsetHeight <= 0) {
      highlightReady = false;
      motionReady = false;
      return;
    }

    const nextY = target.offsetTop;
    const nextH = target.offsetHeight;
    if (onlyIfChanged && highlightReady && nextY === highlightY && nextH === highlightH) {
      return;
    }

    const shouldAnimate = animate && highlightReady && !loading && !isReducedMotionEnabled();
    motionReady = shouldAnimate;
    highlightY = nextY;
    highlightH = nextH;
    highlightReady = true;
  }

  $effect(() => {
    const currentValue = value;
    const currentLoading = loading;
    void options;
    let cancelled = false;

    void tick().then(() => {
      if (cancelled) return;
      const selectionChanged = previousValue !== undefined && previousValue !== currentValue;
      const hydratedFromLoading = previousLoading && !currentLoading;
      previousValue = currentValue;
      previousLoading = currentLoading;
      syncHighlight(selectionChanged && !hydratedFromLoading && !currentLoading);
    });

    return () => {
      cancelled = true;
    };
  });

  onMount(() => {
    const handleResize = () => {
      syncHighlight(false, true);
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && groupEl) {
      observer = new ResizeObserver(handleResize);
      observer.observe(groupEl);
    }
    window.addEventListener('resize', handleResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  });

  function handleKeydown(event: KeyboardEvent) {
    const next = focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-radio-item]',
      orientation: 'both',
    });
    next?.click();
  }
</script>

<div
  bind:this={groupEl}
  class={`settings-radio-list ${className}`.trim()}
  role="radiogroup"
  tabindex="-1"
  aria-label={ariaLabel}
  data-highlight-ready={highlightReady || undefined}
  data-motion-ready={motionReady || undefined}
  onkeydown={handleKeydown}
>
  <span
    class="settings-radio-list__highlight"
    aria-hidden="true"
    style:--radio-highlight-y="{highlightY}px"
    style:--radio-highlight-h="{highlightH}px"
  ></span>

  {#each options as option (option.value)}
    {const selected = $derived(value === option.value)}
    {const itemDisabled = $derived(disabled || Boolean(option.disabled))}
    <button
      data-radio-item
      type="button"
      class="settings-radio-row"
      role="radio"
      aria-checked={selected}
      aria-disabled={itemDisabled || undefined}
      tabindex={itemDisabled ? -1 : selected ? 0 : -1}
      disabled={itemDisabled}
      onclick={() => {
        if (!itemDisabled) onSelect(option.value);
      }}
    >
      <span class="settings-radio-row__indicator" aria-hidden="true">
        <Icon name={selected ? 'radioButton' : 'circle'} filled={selected} size="20px" />
      </span>
      <span class="settings-radio-row__copy">
        <span class="settings-radio-row__title">{option.label}</span>
        {#if option.description}
          <span class="settings-radio-row__description">{option.description}</span>
        {/if}
      </span>
      {#if option.trailingIcon}
        <span class="settings-radio-row__trailing" aria-hidden="true">
          <Icon name={option.trailingIcon} size="18px" />
        </span>
      {/if}
    </button>
  {/each}
</div>
