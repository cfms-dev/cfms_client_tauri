<script lang="ts">
  import MdOutlinedField from '#lib/shared/ui/MdOutlinedField.svelte';
  import ConnectionSecurity from '#lib/features/connection/ConnectionSecurity.svelte';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { formatDate } from '#lib/shared/format/values.ts';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    getCaCertificateStatus,
    getConnectionSettings,
    setConnectionSettings,
    updateCaCertificates,
    type CaCertificateStatus,
    type CaCertificateUpdateResult,
    type ConnectionSettings,
  } from '#lib/api.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { notifyGithubAuthFallback } from '#lib/features/updates/github-auth-notices.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdSwitch from '#lib/shared/ui/MdSwitch.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import FluentTextInput from '#lib/shared/ui/FluentTextInput.svelte';

  const defaultConfig: ConnectionSettings = {
    crl_allowed_hosts: [],
    enable_proxy: false,
    follow_system_proxy: false,
    custom_proxy: '',
    force_ipv4: false,
    client_cert_path: '',
    client_key_path: '',
    remember_connection_addresses: false,
    recent_connection_addresses: [],
  };

  let config = $state<ConnectionSettings>({ ...defaultConfig });
  let crlHostsText = $state('');
  let caStatus = $state<CaCertificateStatus | null>(null);
  let caUpdating = $state(false);
  let caResult = $state<string | null>(null);
  let loading = $state(true);
  let status = $state<string | null>(null);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = formatUserFacingError(message);
    },
  });

  const showCustomProxy = $derived(config.enable_proxy && !config.follow_system_proxy);

  $effect(() => {
    if (!status) return;
    notificationStore.success(status);
    status = null;
  });

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    try {
      const [connectionConfig, certificateStatus] = await Promise.all([
        getConnectionSettings(),
        getCaCertificateStatus(),
      ]);
      config = connectionConfig;
      crlHostsText = connectionConfig.crl_allowed_hosts.join(', ');
      caStatus = certificateStatus;
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function normalizeConnectionSettings(settings: ConnectionSettings): ConnectionSettings {
    return {
      ...settings,
      custom_proxy: settings.custom_proxy.trim(),
      client_cert_path: settings.client_cert_path.trim(),
      client_key_path: settings.client_key_path.trim(),
      recent_connection_addresses: settings.remember_connection_addresses
        ? settings.recent_connection_addresses
        : [],
    };
  }

  function applyConnection(nextConfig: ConnectionSettings) {
    config = nextConfig;
    error = null;
    void autoSave.run(async () => {
      const payload = normalizeConnectionSettings(nextConfig);
      await setConnectionSettings(payload);
      config = payload;
    });
  }

  function resetConnection() {
    crlHostsText = '';
    caResult = null;
    error = null;
    applyConnection({ ...defaultConfig });
  }

  function saveCrlHosts() {
    applyConnection({ ...config, crl_allowed_hosts: crlHostsText.split(/[,\s]+/).filter(Boolean) });
  }

  function setRememberConnectionAddresses(enabled: boolean) {
    applyConnection({
      ...config,
      remember_connection_addresses: enabled,
      recent_connection_addresses: enabled ? config.recent_connection_addresses : [],
    });
  }

  function formatLastChecked(timestamp: number | null | undefined) {
    if (!timestamp) {
      return $t('settings.connection.caLastCheckedNever');
    }
    return formatDate(timestamp);
  }

  function summarizeCaUpdate(result: CaCertificateUpdateResult) {
    const parts: string[] = [];
    if (result.added.length) parts.push($t('settings.connection.caAdded', { values: { count: result.added.length } }));
    if (result.updated.length) parts.push($t('settings.connection.caUpdated', { values: { count: result.updated.length } }));
    if (result.removed.length) parts.push($t('settings.connection.caRemoved', { values: { count: result.removed.length } }));
    if (result.unchanged.length) parts.push($t('settings.connection.caUnchanged', { values: { count: result.unchanged.length } }));
    return parts.join(' · ') || $t('settings.connection.caAlreadyCurrent');
  }

  async function updateCertificates() {
    caUpdating = true;
    caResult = null;
    error = null;
    try {
      const result = await updateCaCertificates();
      caStatus = await getCaCertificateStatus();
      caResult = summarizeCaUpdate(result);
      if (result.errors.length > 0) {
        error = $t('settings.connection.caUpdateErrors', { values: { errors: result.errors.slice(0, 3).join('; ') } });
      } else {
        status = $t('settings.connection.caUpdateComplete');
      }
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      caUpdating = false;
      void notifyGithubAuthFallback();
    }
  }
</script>

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.connection.title')}
    description={$t('settings.connection.description')}
    icon="connected"
    resetDisabled={loading}
    onReset={resetConnection}
  />

  <ConnectionSecurity details />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="connection-crl-heading">
      <div class="settings-section-heading">
        <h2 id="connection-crl-heading">{$t('settings.connection.crlTitle')}</h2>
        <p>{$t('settings.connection.crlHint')}</p>
      </div>
      <div class="settings-field-stack" role="group" aria-label={$t('settings.connection.crlAllowedHosts')} onfocusout={saveCrlHosts}>
        <FluentTextInput
          id="crl-allowed-hosts"
          label={$t('settings.connection.crlAllowedHosts')}
          value={crlHostsText}
          disabled={loading}
          oninput={(value) => { crlHostsText = value; }}
          onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveCrlHosts(); } }}
        />
        <p class="settings-footnote">{$t('settings.connection.crlAllowedHostsHint')}</p>
      </div>
    </section>

    <section class="settings-section" aria-labelledby="connection-basic-heading">
      <div class="settings-section-heading">
        <h2 id="connection-basic-heading">{$t('settings.connection.basic')}</h2>
      </div>

      <div class="settings-item-list">
        <div class="settings-row">
          <div class="settings-row__copy">
            <span class="settings-row__title">{$t('settings.connection.enableProxy')}</span>
          </div>
          <MdSwitch
            checked={config.enable_proxy}
            disabled={loading}
            ariaLabel={$t('settings.connection.enableProxy')}
            onChange={(enabled) => applyConnection({ ...config, enable_proxy: enabled })}
          />
        </div>

        <div class="settings-item">
          <div class="settings-row">
            <div class="settings-row__copy">
              <span class="settings-row__title">{$t('settings.connection.followSystemProxy')}</span>
            </div>
            <MdSwitch
              checked={config.follow_system_proxy}
              disabled={loading || !config.enable_proxy}
              ariaLabel={$t('settings.connection.followSystemProxy')}
              onChange={(enabled) => applyConnection({ ...config, follow_system_proxy: enabled })}
            />
          </div>

          {#if showCustomProxy}
            <div class="settings-field-stack custom-proxy-field">
              <!-- Proxy URLs can contain credentials; keep the value in a native field. -->
              <MdOutlinedField inputId="connection-custom-proxy" label={$t('settings.connection.customProxy')} disabled={loading}>
                <input
                  data-focus-ring="delegated"
                  id="connection-custom-proxy"
                  class="cfms-native-field w-full"
                  type="text"
                  value={config.custom_proxy}
                  oninput={(event) => applyConnection({ ...config, custom_proxy: event.currentTarget.value })}
                  placeholder={$t('settings.connection.customProxyHint')}
                  disabled={loading}
                />
              </MdOutlinedField>
            </div>
          {/if}
        </div>

        <div class="settings-row">
          <div class="settings-row__copy">
            <span class="settings-row__title">{$t('settings.connection.forceIpv4')}</span>
          </div>
          <MdSwitch
            checked={config.force_ipv4}
            disabled={loading}
            ariaLabel={$t('settings.connection.forceIpv4')}
            onChange={(enabled) => applyConnection({ ...config, force_ipv4: enabled })}
          />
        </div>
      </div>
    </section>

    <section class="settings-section" aria-labelledby="connection-history-heading">
      <div class="settings-row">
        <div class="settings-section-heading settings-row__copy">
          <h2 id="connection-history-heading">{$t('settings.connection.history')}</h2>
          <p>{$t('settings.connection.historyHint')}</p>
        </div>
        <MdSwitch
          checked={config.remember_connection_addresses}
          disabled={loading}
          ariaLabel={$t('settings.connection.rememberAddresses')}
          onChange={setRememberConnectionAddresses}
        />
      </div>
    </section>

    <section class="settings-section" aria-labelledby="connection-identity-heading">
      <div class="settings-section-heading">
        <h2 id="connection-identity-heading">{$t('settings.connection.identity')}</h2>
        <p>{$t('settings.connection.identityHint')}</p>
      </div>

      <div class="settings-field-grid">
        <FluentTextInput
          id="connection-client-cert-path"
          label={$t('settings.connection.certPath')}
          value={config.client_cert_path}
          oninput={(value) => applyConnection({ ...config, client_cert_path: value })}
          disabled={loading}
        />

        <FluentTextInput
          id="connection-client-key-path"
          label={$t('settings.connection.keyPath')}
          value={config.client_key_path}
          oninput={(value) => applyConnection({ ...config, client_key_path: value })}
          disabled={loading}
        />
      </div>
    </section>

    <section class="settings-section" aria-labelledby="connection-ca-heading">
      <div class="settings-section-heading">
        <h2 id="connection-ca-heading">{$t('settings.connection.caCertificates')}</h2>
        <p>{$t('settings.connection.caHint')}</p>
      </div>

      <div class="settings-row">
        <dl class="settings-meta-list">
          <div>
            <dt>{$t('settings.connection.caCertificateCount')}</dt>
            <dd>{caStatus?.certificateCount ?? '-'}</dd>
          </div>
          <div>
            <dt>{$t('settings.connection.caLastChecked')}</dt>
            <dd>{formatLastChecked(caStatus?.lastChecked)}</dd>
          </div>
        </dl>

        <div class="settings-row__control">
          <FluentButton
            onclick={updateCertificates}
            disabled={loading || caUpdating}
            type="button"
            appearance="outline"
          >
            <Icon name="arrowClockwise" size="16px" />
            {caUpdating ? $t('common.checking') : $t('settings.connection.caUpdateNow')}
          </FluentButton>
        </div>
      </div>

      {#if caResult}
        <p class="settings-footnote">{caResult}</p>
      {/if}

      <a href="/home/settings/github-api" class="settings-link-row">
        <span class="settings-link-row__icon" aria-hidden="true">
          <Icon name="dataPie" size="20px" />
        </span>
        <span class="settings-link-row__copy">
          <span class="settings-link-row__title">{$t('settings.connection.githubApiLink')}</span>
          <span class="settings-link-row__description">{$t('settings.connection.githubApiHint')}</span>
        </span>
        <span class="settings-link-row__arrow" aria-hidden="true">
          <Icon name="chevronRight" size="18px" />
        </span>
      </a>
    </section>
  </div>
</div>

<style>
  .custom-proxy-field {
    margin-top: 14px;
  }
</style>
