<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import { formatDate } from '#lib/shared/format/values.ts';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ConnectionSecurityNotice from './ConnectionSecurityNotice.svelte';
  import ServerCertificateDialog from './ServerCertificateDialog.svelte';

  let { details = false }: { details?: boolean } = $props();
  let showCertificateDialog = $state(false);
  const status = $derived(serverStateStore.revocation);
  const warning = $derived(status?.state === 'unknown' || status?.state === 'skipped');
  const canInspectCertificate = $derived(
    serverStateStore.connected && (details || status?.state === 'unknown'),
  );
</script>

{#if status && (details || (status.state !== 'checked' && status.state !== 'skipped'))}
  <ConnectionSecurityNotice
    title={$t(`settings.connection.crlState.${status.state}`)}
    tone={warning ? 'warning' : status.state === 'revoked' ? 'danger' : 'neutral'}
    checked={status.state === 'checked'}
    actions={canInspectCertificate ? certificateAction : undefined}
  >
    {#if ((details || warning) && status.reasons.length) || (details && (status.checked_at || status.valid_until))}
      {#if details || warning}
        {#each status.reasons as reason}
          <p>{$t(`settings.connection.crlReason.${reason}`)}</p>
        {/each}
      {/if}
      {#if details && status.checked_at}
        <p>{$t('settings.connection.crlCheckedAt')}: {formatDate(status.checked_at)}</p>
      {/if}
      {#if details && status.valid_until}
        <p>{$t('settings.connection.crlValidUntil')}: {formatDate(status.valid_until)}</p>
      {/if}
    {/if}
  </ConnectionSecurityNotice>
{/if}

{#snippet certificateAction()}
  <FluentButton
    type="button"
    appearance="subtle"
    data-fluent-owner="connection-security-certificate"
    onclick={() => (showCertificateDialog = true)}
  >
    <Icon name="certificate" size="15px" />
    {$t('settings.connection.serverCertificate.viewAction')}
  </FluentButton>
{/snippet}

{#if showCertificateDialog}
  <ServerCertificateDialog onClose={() => (showCertificateDialog = false)} />
{/if}
