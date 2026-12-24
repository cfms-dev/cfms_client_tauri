<script lang="ts">
  import Icon from '#lib/shared/ui/Icon.svelte';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  interface Props {
    icon: IconName; label: string; active?: boolean; disabled?: boolean;
    tone?: 'default' | 'danger'; size?: number | string; class?: string; onclick?: (event: MouseEvent) => void;
  }
  let { icon, label, active = false, disabled = false, tone = 'default', size = 20, class: className = '', onclick }: Props = $props();
</script>
<span class={['cfms-icon-button', { 'cfms-icon-button--danger': tone === 'danger' }]}>
  <FluentButton appearance={active ? 'outline' : 'subtle'} iconOnly {disabled} {onclick}
    aria-label={label} title={label} aria-pressed={active ? 'true' : undefined} class={className}>
    <Icon name={icon} {size} filled={active} />
  </FluentButton>
</span>
<style>
  .cfms-icon-button { position: relative; display: inline-flex; flex-shrink: 0; }
  .cfms-icon-button--danger { --colorNeutralForeground2: var(--colorStatusDangerForeground1); }
</style>
