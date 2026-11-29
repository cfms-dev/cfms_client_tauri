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
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import SettingsRadioGroup, { type SettingsRadioOption } from '#lib/shared/ui/SettingsRadioGroup.svelte';
  import FluentTextInput from '#lib/shared/ui/FluentTextInput.svelte';
  import { pickFile, supportsDesktopFilePicker } from '#lib/shared/platform/file-picker.ts';
  import { inlineNotice } from '#lib/shared/motion/transitions.ts';

  type ProxyMode = 'direct' | 'system' | 'custom';
  type IdentityFieldTarget = 'cert' | 'key';

  const IDENTITY_PICKER_META: Record<IdentityFieldTarget, {
    configKey: 'client_cert_path' | 'client_key_path';
    titleKey: string;
    filterKey: string;
    extensions: string[];
  }> = {
    cert: {
      configKey: 'client_cert_path',
      titleKey: 'settings.connection.selectCertFile',
      filterKey: 'settings.connection.certFileFilter',
      extensions: ['pem', 'crt', 'cer'],
    },
    key: {
      configKey: 'client_key_path',
      titleKey: 'settings.connection.selectKeyFile',
      filterKey: 'settings.connection.keyFileFilter',
      extensions: ['pem', 'key'],
    },
  };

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

  const canBrowsePaths = supportsDesktopFilePicker();

  let config = $state<ConnectionSettings>({ ...defaultConfig });
  let customProxyText = $state('');
  let crlHostsText = $state('');
  let caStatus = $state<CaCertificateStatus | null>(null);
  let caUpdating = $state(false);
  let caResult = $state<string | null>(null);
  let loading = $state(true);
  let selectingIdentityField = $state<IdentityFieldTarget | null>(null);
  let status = $state<string | null>(null);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = formatUserFacingError(message);
    },
  });

  const proxyMode = $derived<ProxyMode>(
    !config.enable_proxy ? 'direct' : config.follow_system_proxy ? 'system' : 'custom',
  );
  const proxyOptions = $derived<SettingsRadioOption<ProxyMode>[]>([
    {
      value: 'direct',
      label: $t('settings.connection.proxyDirect'),
      description: $t('settings.connection.proxyDirectHint'),
    },
    {
      value: 'system',
      label: $t('settings.connection.proxySystem'),
      description: $t('settings.connection.proxySystemHint'),
    },
    {
      value: 'custom',
      label: $t('settings.connection.proxyCustom'),
      description: $t('settings.connection.proxyCustomHint'),
    },
  ]);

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
      customProxyText = connectionConfig.custom_proxy;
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
    customProxyText = '';
    crlHostsText = '';
    caResult = null;
    error = null;
    applyConnection({ ...defaultConfig });
  }

  function applyProxyMode(mode: ProxyMode) {
    if (loading || mode === proxyMode) return;
    if (mode === 'direct') {
      applyConnection({ ...config, enable_proxy: false, follow_system_proxy: false });
    } else if (mode === 'system') {
      applyConnection({ ...config, enable_proxy: true, follow_system_proxy: true });
    } else {
      applyConnection({
        ...config,
        enable_proxy: true,
        follow_system_proxy: false,
        custom_proxy: customProxyText,
      });
    }
  }

  function saveCustomProxy() {
    if (loading || proxyMode !== 'custom') return;
    const trimmed = customProxyText.trim();
    if (trimmed === config.custom_proxy) return;
    applyConnection({
      ...config,
      enable_proxy: true,
      follow_system_proxy: false,
      custom_proxy: trimmed,
    });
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

  async function chooseIdentityFile(target: IdentityFieldTarget) {
    if (!canBrowsePaths || loading || selectingIdentityField !== null) return;
    const meta = IDENTITY_PICKER_META[target];
    selectingIdentityField = target;
    error = null;
    try {
      const selected = await pickFile({
        title: $t(meta.titleKey),
        defaultPath: config[meta.configKey].trim() || undefined,
        filters: [
          { name: $t(meta.filterKey), extensions: meta.extensions },
          { name: $t('settings.connection.allFilesFilter'), extensions: ['*'] },
        ],
      });
      if (selected) {
        applyConnection({ ...config, [meta.configKey]: selected });
      }
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      selectingIdentityField = null;
    }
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
    <section class="settings-section" aria-labelledby="connection-proxy-heading">
      <div class="settings-section-heading">
        <h2 id="connection-proxy-heading">{$t('settings.connection.proxyTitle')}</h2>
        <p>{$t('settings.connection.proxyHint')}</p>
      </div>

      <SettingsRadioGroup
        options={proxyOptions}
        value={proxyMode}
        ariaLabel={$t('settings.connection.proxyTitle')}
        disabled={loading}
        {loading}
        onSelect={applyProxyMode}
      />

      {#if proxyMode === 'custom'}
        <div
          class="custom-proxy-panel"
          role="group"
          aria-label={$t('settings.connection.customProxy')}
          transition:inlineNotice
          onfocusout={saveCustomProxy}
        >
          <div class="settings-field-stack">
            <!-- Proxy URLs can contain credentials; keep the value in a native field. -->
            <MdOutlinedField inputId="connection-custom-proxy" label={$t('settings.connection.customProxy')} disabled={loading}>
              <input
                data-focus-ring="delegated"
                id="connection-custom-proxy"
                class="cfms-native-field w-full"
                type="text"
                value={customProxyText}
                oninput={(event) => { customProxyText = event.currentTarget.value; }}
                onkeydown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveCustomProxy(); } }}
                placeholder={$t('settings.connection.customProxyHint')}
                disabled={loading}
              />
            </MdOutlinedField>
            <p class="settings-footnote">{$t('settings.connection.customProxyProtocolsHint')}</p>
          </div>
        </div>
      {/if}
    </section>

    <section class="settings-section" aria-labelledby="connection-network-heading">
      <div class="settings-section-heading">
        <h2 id="connection-network-heading">{$t('settings.connection.networkTitle')}</h2>
      </div>

      <div class="settings-item-list">
        <div class="settings-row">
          <div class="settings-row__copy">
            <span class="settings-row__title">{$t('settings.connection.forceIpv4')}</span>
            <p class="settings-row__description">{$t('settings.connection.forceIpv4Hint')}</p>
          </div>
          <MdSwitch
            checked={config.force_ipv4}
            disabled={loading}
            ariaLabel={$t('settings.connection.forceIpv4')}
            onChange={(enabled) => applyConnection({ ...config, force_ipv4: enabled })}
          />
        </div>

        <div class="settings-row">
          <div class="settings-row__copy">
            <span class="settings-row__title">{$t('settings.connection.history')}</span>
            <p class="settings-row__description">{$t('settings.connection.historyHint')}</p>
          </div>
          <MdSwitch
            checked={config.remember_connection_addresses}
            disabled={loading}
            ariaLabel={$t('settings.connection.rememberAddresses')}
            onChange={setRememberConnectionAddresses}
          />
        </div>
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
          fieldEnd={canBrowsePaths ? certBrowseEnd : undefined}
        />

        <FluentTextInput
          id="connection-client-key-path"
          label={$t('settings.connection.keyPath')}
          value={config.client_key_path}
          oninput={(value) => applyConnection({ ...config, client_key_path: value })}
          disabled={loading}
          fieldEnd={canBrowsePaths ? keyBrowseEnd : undefined}
        />
      </div>

      {#snippet identityBrowseAction(target: IdentityFieldTarget)}
        {@const actionLabel = $t(IDENTITY_PICKER_META[target].titleKey)}
        <FluentButton
          type="button"
          appearance="subtle"
          iconOnly
          title={actionLabel}
          aria-label={actionLabel}
          disabled={loading || selectingIdentityField !== null}
          onclick={() => chooseIdentityFile(target)}
        >
          {#if selectingIdentityField === target}
            <ProgressRing size={16} label={$t('common.loading')} />
          {:else}
            <Icon name="folderOpen" size="18px" />
          {/if}
        </FluentButton>
      {/snippet}
      {#snippet certBrowseEnd()}{@render identityBrowseAction('cert')}{/snippet}
      {#snippet keyBrowseEnd()}{@render identityBrowseAction('key')}{/snippet}
    </section>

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

      <div class="settings-related-note">
        <span class="settings-footnote">{$t('settings.connection.githubApiHint')}</span>
        <a href="/home/settings/github-api" class="settings-text-link">
          <span>{$t('settings.connection.githubApiLink')}</span>
          <span class="settings-text-link__arrow" aria-hidden="true">
            <Icon name="chevronRight" size="14px" />
          </span>
        </a>
      </div>
    </section>
  </div>
</div>

<style>
  .custom-proxy-panel {
    padding-inline-start: 46px;
  }

  @media (max-width: 520px) {
    .custom-proxy-panel {
      padding-inline-start: 0;
    }
  }
</style>
