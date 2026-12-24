<script lang="ts">
  import Icon from '#lib/shared/ui/Icon.svelte';

  interface Props {
    message: string;
    role?: 'alert' | 'status';
  }

  let { message, role = 'alert' }: Props = $props();
</script>

<div {role} class="flex items-start gap-2 rounded-lg border border-md3-error/35 bg-md3-error-container/25 p-3 text-sm text-md3-on-error-container">
  <span class="cfms-icon-text__icon shrink-0"><Icon name="errorCircle" size="16px" /></span>
  <p class="min-w-0 break-words">{message}</p>
</div>
