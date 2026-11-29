<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';

  let {
    title,
    tone = 'warning',
    checked = false,
    actions,
    children,
  }: {
    title: string;
    tone?: 'neutral' | 'warning' | 'danger';
    checked?: boolean;
    actions?: Snippet;
    children?: Snippet;
  } = $props();
</script>

<div class="connection-security-notice" class:warning={tone === 'warning'} class:danger={tone === 'danger'} role="status" aria-live="polite">
  <div class="notice-main">
    <span class="cfms-icon-text__icon">
      <Icon name={checked ? 'checkmarkCircle' : 'warning'} size="16px" tone={tone === 'warning' ? 'warning' : 'default'} />
    </span>
    <div class="notice-copy">
      <p class="notice-title">{title}</p>
      {#if children}
        <div class="notice-details">{@render children()}</div>
      {/if}
    </div>
  </div>
  {#if actions}
    <div class="notice-actions">{@render actions()}</div>
  {/if}
</div>

<style>
  .connection-security-notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    min-inline-size: 0;
    padding: 12px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: 8px;
    color: var(--colorNeutralForeground1);
    background: var(--colorNeutralBackground1);
    font: var(--fontSizeBase200)/var(--lineHeightBase200) var(--fontFamilyBase);
    overflow-wrap: anywhere;
  }

  .warning { color: var(--colorStatusWarningForeground2); background: var(--colorStatusWarningBackground1); }
  .danger { color: var(--colorStatusDangerForeground1); background: var(--colorStatusDangerBackground1); }
  .notice-main { display: flex; flex: 1 1 280px; align-items: flex-start; gap: 8px; min-inline-size: 0; }
  .notice-copy { min-inline-size: 0; flex: 1 1 auto; }
  .notice-title { margin: 0; font-weight: var(--fontWeightSemibold); }
  .notice-details { display: grid; gap: 4px; margin-block-start: 4px; }
  .notice-details:empty { display: none; }
  .notice-details :global(p) { margin: 0; }
  .notice-actions { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 8px; max-inline-size: 100%; }
  .notice-actions:empty { display: none; }

  @media (forced-colors: active) {
    .connection-security-notice { background: Canvas; color: CanvasText; border-color: CanvasText; }
  }
</style>
