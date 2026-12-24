<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import { escalationRemaining } from '#lib/features/authentication/authentication.ts';
  import { ensureEscalation, escalationFlow } from '#lib/features/authentication/escalation.svelte.ts';
  import AuthenticationDialog from '#lib/features/authentication/AuthenticationDialog.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';

  let now = $state(Date.now());
  const remaining = $derived(escalationRemaining(authStore.escalationExp, now));
  const active = $derived(remaining > 0);

  onMount(() => {
    const timer = window.setInterval(() => { now = Date.now(); }, 1000);
    return () => window.clearInterval(timer);
  });

  $effect(() => {
    if (!authStore.isLoggedIn || !serverStateStore.connected) escalationFlow.cancel();
  });
  onDestroy(() => escalationFlow.cancel());

  async function begin() {
    if (escalationFlow.busy) return;
    if ((authStore.escalationExp ?? 0) * 1000 > Date.now()) await escalationFlow.drop();
    else await ensureEscalation();
    now = Date.now();
  }
</script>

<FluentButton data-fluent-owner="lib-components-escalation-control"
  type="button"
  data-active={active}
  title={$t(active ? 'authentication.exitEscalation' : 'authentication.escalate')}
  aria-label={$t(active ? 'authentication.exitEscalation' : 'authentication.escalate')}
  aria-pressed={active}
  disabled={escalationFlow.busy || (!active && !serverStateStore.connected)}
  onclick={begin}
  appearance="subtle"
  iconOnly
  class="explorer-command-button escalation-button"
>
  {#if escalationFlow.busy}
    <ProgressRing size={18} label={$t('common.verifying')} />
  {:else}
    <Icon name="personKey" size="19px" />
  {/if}
</FluentButton>

{#if escalationFlow.methods && authStore.isLoggedIn}
  {#key escalationFlow.methods}
    {const onClosed = $derived(escalationFlow.dialogCloseHandler())}
    <AuthenticationDialog methods={escalationFlow.methods} title={$t('authentication.escalationTitle')}
      {onClosed} onVerify={(method, data) => escalationFlow.verify(method, data)} onCancel={() => escalationFlow.cancel()} />
  {/key}
{/if}

<style>
  :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"]) {
    display: inline-flex;
    inline-size: 32px;
    block-size: 32px;
    padding: 0;
    align-items: center;
    justify-content: center;
  }
  @media (pointer: coarse) {
    :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"]) {
      inline-size: 44px;
      block-size: 44px;
    }
  }
  :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"][data-active='true']),
  :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"][data-active='true']:hover:not(:is(:disabled, [disabled]))) {
    color: var(--explorer-danger);
    background: color-mix(in srgb, var(--explorer-danger) 14%, transparent);
  }
  :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"][data-active='false']:hover:not(:is(:disabled, [disabled]))),
  :global(.escalation-button[data-fluent-owner="lib-components-escalation-control"][data-active='false']:focus-visible) {
    color: var(--explorer-warning);
    background: color-mix(in srgb, var(--explorer-warning) 14%, transparent);
  }
</style>
