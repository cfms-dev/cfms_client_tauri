<script lang="ts">
  import { untrack } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    exportServerCertificatePem,
    getServerCertificateInfo,
    type ServerCertificateInfo,
    type ServerCertificateSnapshot,
  } from '#lib/api.ts';
  import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
  import {
    displayServerEndpoint,
    formatPublicKeySummary,
    getCertificateValidityState,
    primaryDistinguishedName,
  } from '#lib/features/connection/certificate-format.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { formatDate } from '#lib/shared/format/values.ts';
  import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
  import CopyButton from '#lib/shared/ui/CopyButton.svelte';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';

  const KNOWN_USAGE_KEYS = new Set([
    'digital_signature',
    'content_commitment',
    'key_encipherment',
    'data_encipherment',
    'key_agreement',
    'key_cert_sign',
    'crl_sign',
    'encipher_only',
    'decipher_only',
    'server_auth',
    'client_auth',
    'code_signing',
    'email_protection',
    'time_stamping',
    'ocsp_signing',
    'any',
  ]);

  const KNOWN_SAN_KINDS = new Set(['dns', 'ip', 'email', 'uri', 'other']);

  let {
    open = true,
    onClose,
  }: {
    open?: boolean;
    onClose: () => void;
  } = $props();

  let snapshot = $state<ServerCertificateSnapshot | null>(null);
  let selectedIndex = $state(0);
  let loading = $state(false);
  let exporting = $state(false);
  let error = $state<string | null>(null);
  let loadSequence = 0;

  const certificates = $derived<ServerCertificateInfo[]>(snapshot?.certificates ?? []);
  const selectedCert = $derived<ServerCertificateInfo | null>(
    certificates[selectedIndex] ?? certificates[0] ?? null,
  );
  const validityState = $derived(
    selectedCert ? getCertificateValidityState(selectedCert) : null,
  );
  const serverDisplayName = $derived(
    snapshot?.server_name?.trim()
      || serverStateStore.serverName?.trim()
      || (snapshot?.server_address ? displayServerEndpoint(snapshot.server_address) : ''),
  );
  const serverEndpoint = $derived(
    displayServerEndpoint(snapshot?.server_address || serverStateStore.remoteAddress || ''),
  );
  const showEndpointSubtitle = $derived(
    Boolean(serverEndpoint && serverEndpoint !== serverDisplayName),
  );

  $effect(() => {
    const isOpen = open;
    const isConnected = serverStateStore.connected;
    const connectionId = serverStateStore.connectionId;

    untrack(() => {
      if (!isOpen) {
        loadSequence += 1;
        loading = false;
        exporting = false;
        return;
      }
      if (!isConnected) {
        loadSequence += 1;
        snapshot = null;
        loading = false;
        error = null;
        return;
      }
      void connectionId;
      void loadCertificateInfo();
    });
  });

  async function loadCertificateInfo() {
    const requestId = ++loadSequence;
    loading = true;
    error = null;
    try {
      const result = await getServerCertificateInfo();
      if (requestId !== loadSequence) return;
      snapshot = result;
      selectedIndex = 0;
    } catch (err) {
      if (requestId !== loadSequence) return;
      snapshot = null;
      error = formatUserFacingError(err);
    } finally {
      if (requestId === loadSequence) {
        loading = false;
      }
    }
  }

  async function handleExportPem() {
    if (!snapshot || !selectedCert || exporting) return;
    exporting = true;
    try {
      const savedPath = await exportServerCertificatePem(
        snapshot.connection_id,
        selectedCert.index,
      );
      if (savedPath) {
        notificationStore.success(
          $t('settings.connection.serverCertificate.exportSuccess', {
            values: { path: savedPath },
          }),
        );
      }
    } catch (err) {
      notificationStore.error(formatUserFacingError(err));
    } finally {
      exporting = false;
    }
  }

  function roleLabel(role: ServerCertificateInfo['role']): string {
    if (role === 'leaf') return $t('settings.connection.serverCertificate.roleLeaf');
    if (role === 'root') return $t('settings.connection.serverCertificate.roleRoot');
    return $t('settings.connection.serverCertificate.roleIntermediate');
  }

  function usageLabel(code: string): string {
    return KNOWN_USAGE_KEYS.has(code)
      ? $t(`settings.connection.serverCertificate.usage.${code}`)
      : code;
  }

  function sanKindLabel(kind: string): string {
    return KNOWN_SAN_KINDS.has(kind)
      ? $t(`settings.connection.serverCertificate.sanKind.${kind}`)
      : kind.toUpperCase();
  }

  function trustStatusLabel(data: ServerCertificateSnapshot): string {
    if (data.verification_disabled || data.trust_store === 'disabled') {
      return $t('settings.connection.serverCertificate.verificationDisabledTitle');
    }
    if (data.trust_store === 'web_pki_roots') {
      return $t('settings.connection.serverCertificate.verifiedWebPki');
    }
    return $t('settings.connection.serverCertificate.verifiedCustomCa');
  }
</script>

<ModalFrame
  title={$t('settings.connection.serverCertificate.title')}
  {open}
  maxWidth="max-w-2xl"
  closeLabel={$t('common.close')}
  resizable
  minWidth={380}
  minHeight={320}
  {onClose}
>
  <div class="cert-dialog">
    <div class="cert-body">
      {#if loading && !snapshot}
        <div class="cert-state" role="status">
          <ProgressRing
            size={24}
            strokeWidth={2.5}
            label={$t('settings.connection.serverCertificate.loading')}
          />
          <span>{$t('settings.connection.serverCertificate.loading')}</span>
        </div>
      {:else if error}
        <div class="cert-state cert-state--error" role="alert">
          <span class="cfms-icon-text__icon">
            <Icon name="errorCircle" size="20px" />
          </span>
          <div class="cert-state__copy">
            <p>{error}</p>
            <FluentButton appearance="outline" type="button" onclick={() => void loadCertificateInfo()}>
              <Icon name="arrowClockwise" size="16px" />
              {$t('common.retry')}
            </FluentButton>
          </div>
        </div>
      {:else if !serverStateStore.connected}
        <div class="cert-state" role="status">
          <span class="cfms-icon-text__icon">
            <Icon name="plugDisconnected" size="20px" />
          </span>
          <span>{$t('settings.connection.serverCertificate.disconnected')}</span>
        </div>
      {:else if !snapshot || !selectedCert}
        <div class="cert-state" role="status">
          <span class="cfms-icon-text__icon">
            <Icon name="info" size="20px" />
          </span>
          <span>{$t('settings.connection.serverCertificate.unavailable')}</span>
        </div>
      {:else}
        <section
          class="cert-status-banner"
          class:cert-status-banner--warning={snapshot.verification_disabled || snapshot.trust_store === 'disabled'}
          aria-label={$t('settings.connection.serverCertificate.title')}
        >
          <div class="cert-status-banner__head">
            <span class="cfms-icon-text__icon cert-status-banner__icon" aria-hidden="true">
              {#if snapshot.verification_disabled || snapshot.trust_store === 'disabled'}
                <Icon name="warning" size="18px" tone="warning" />
              {:else}
                <Icon name="shieldCheckmark" size="18px" />
              {/if}
            </span>
            <div class="cert-status-banner__copy">
              <div class="cert-server-identity">
                {#if serverDisplayName}
                  <strong>{serverDisplayName}</strong>
                {/if}
                {#if showEndpointSubtitle}
                  <code class="cert-mono-inline">{serverEndpoint}</code>
                {/if}
              </div>
              <p class="cert-trust-line">{trustStatusLabel(snapshot)}</p>
              {#if snapshot.verification_disabled || snapshot.trust_store === 'disabled'}
                <p class="cert-trust-hint">
                  {$t('settings.connection.serverCertificate.verificationDisabledHint')}
                </p>
              {/if}
            </div>
          </div>

          <dl class="cert-handshake-meta">
            {#if snapshot.protocol_version}
              <div>
                <dt>{$t('settings.connection.serverCertificate.protocolLabel')}</dt>
                <dd class="cert-mono">{snapshot.protocol_version}</dd>
              </div>
            {/if}
            {#if snapshot.cipher_suite}
              <div>
                <dt>{$t('settings.connection.serverCertificate.cipherSuiteLabel')}</dt>
                <dd class="cert-mono">{snapshot.cipher_suite}</dd>
              </div>
            {/if}
            <div>
              <dt>{$t('settings.connection.serverCertificate.revocationLabel')}</dt>
              <dd>{$t(`settings.connection.crlState.${snapshot.revocation.state}`)}</dd>
            </div>
          </dl>
        </section>

        {#if certificates.length > 1}
          <section class="cert-section" aria-labelledby="cert-chain-heading">
            <h3 id="cert-chain-heading" class="cert-section__title">
              {$t('settings.connection.serverCertificate.chainTitle')}
            </h3>
            <div
              class="cert-chain-list"
              role="tablist"
              aria-label={$t('settings.connection.serverCertificate.chainTitle')}
            >
              {#each certificates as cert, index (cert.index)}
                <button
                  type="button"
                  role="tab"
                  class="cert-chain-item"
                  class:cert-chain-item--active={index === selectedIndex}
                  aria-selected={index === selectedIndex}
                  onclick={() => (selectedIndex = index)}
                >
                  <span class="cert-chain-item__name">
                    {primaryDistinguishedName(cert.subject) || roleLabel(cert.role)}
                  </span>
                  <span class="cert-chain-item__role">{roleLabel(cert.role)}</span>
                </button>
              {/each}
            </div>
          </section>
        {/if}

        <section class="cert-section" aria-label={primaryDistinguishedName(selectedCert.subject)}>
          <dl class="cert-grid">
            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.issuedTo')}</dt>
              <dd>
                <span class="cert-primary-value">
                  {primaryDistinguishedName(selectedCert.subject) || $t('common.unknown')}
                </span>
                {#if selectedCert.subject.organization && selectedCert.subject.organization !== selectedCert.subject.common_name}
                  <span class="cert-secondary-value">{selectedCert.subject.organization}</span>
                {/if}
                {#if selectedCert.subject.formatted && selectedCert.subject.formatted !== primaryDistinguishedName(selectedCert.subject)}
                  <span class="cert-dn-value">{selectedCert.subject.formatted}</span>
                {/if}
              </dd>
            </div>

            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.issuedBy')}</dt>
              <dd>
                <span class="cert-primary-value">
                  {primaryDistinguishedName(selectedCert.issuer) || $t('common.unknown')}
                </span>
                {#if selectedCert.issuer.organization && selectedCert.issuer.organization !== selectedCert.issuer.common_name}
                  <span class="cert-secondary-value">{selectedCert.issuer.organization}</span>
                {/if}
                {#if selectedCert.issuer.formatted && selectedCert.issuer.formatted !== primaryDistinguishedName(selectedCert.issuer)}
                  <span class="cert-dn-value">{selectedCert.issuer.formatted}</span>
                {/if}
              </dd>
            </div>

            <div class="cert-field cert-field--wide">
              <dt>{$t('settings.connection.serverCertificate.validity')}</dt>
              <dd class="cert-validity">
                <div class="cert-validity__dates">
                  <span>
                    <span class="cert-inline-label">{$t('settings.connection.serverCertificate.notBefore')}:</span>
                    {formatDate(selectedCert.not_before)}
                  </span>
                  <span>
                    <span class="cert-inline-label">{$t('settings.connection.serverCertificate.notAfter')}:</span>
                    {formatDate(selectedCert.not_after)}
                  </span>
                </div>
                {#if validityState}
                  <span
                    class="cert-validity-badge"
                    class:cert-validity-badge--valid={validityState === 'valid'}
                    class:cert-validity-badge--invalid={validityState !== 'valid'}
                  >
                    <Icon
                      name={validityState === 'valid' ? 'checkmarkCircle' : 'warning'}
                      size="14px"
                    />
                    <span>
                      {validityState === 'valid'
                        ? $t('settings.connection.serverCertificate.statusValid')
                        : validityState === 'expired'
                          ? $t('settings.connection.serverCertificate.statusExpired')
                          : $t('settings.connection.serverCertificate.statusNotYetValid')}
                    </span>
                  </span>
                {/if}
              </dd>
            </div>

            {#if selectedCert.subject_alt_names.length > 0}
              <div class="cert-field cert-field--wide">
                <dt>{$t('settings.connection.serverCertificate.subjectAltNames')}</dt>
                <dd>
                  <ul class="cert-san-list">
                    {#each selectedCert.subject_alt_names as san (`${san.kind}:${san.value}`)}
                      <li>
                        <span class="cert-san-kind">{sanKindLabel(san.kind)}</span>
                        <code class="cert-mono">{san.value}</code>
                      </li>
                    {/each}
                  </ul>
                </dd>
              </div>
            {/if}

            <div class="cert-field cert-field--wide">
              <dt>{$t('settings.connection.serverCertificate.fingerprintSha256')}</dt>
              <dd class="cert-copy-row">
                <code class="cert-mono cert-fingerprint">{selectedCert.sha256_fingerprint}</code>
                <CopyButton
                  value={selectedCert.sha256_fingerprint}
                  label={$t('settings.connection.serverCertificate.copyFingerprint')}
                  size="16px"
                />
              </dd>
            </div>
          </dl>
        </section>

        <details class="cert-technical">
          <summary class="cert-technical__summary">
            <span class="cert-technical__chevron" aria-hidden="true">
              <Icon name="chevronRight" size="16px" />
            </span>
            <span>{$t('settings.connection.serverCertificate.technicalDetails')}</span>
          </summary>

          <dl class="cert-grid cert-technical__grid">
            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.version')}</dt>
              <dd class="cert-mono">v{selectedCert.version}</dd>
            </div>

            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.signatureAlgorithm')}</dt>
              <dd>{selectedCert.signature_algorithm}</dd>
            </div>

            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.publicKey')}</dt>
              <dd>{formatPublicKeySummary(selectedCert)}</dd>
            </div>

            <div class="cert-field">
              <dt>{$t('settings.connection.serverCertificate.basicConstraints')}</dt>
              <dd>
                {selectedCert.is_ca
                  ? $t('settings.connection.serverCertificate.basicConstraintsCa')
                  : $t('settings.connection.serverCertificate.basicConstraintsLeaf')}
                {#if selectedCert.is_self_signed}
                  · {$t('settings.connection.serverCertificate.selfSigned')}
                {/if}
              </dd>
            </div>

            <div class="cert-field cert-field--wide">
              <dt>{$t('settings.connection.serverCertificate.serialNumber')}</dt>
              <dd class="cert-copy-row">
                <code class="cert-mono cert-fingerprint">{selectedCert.serial_number}</code>
                <CopyButton
                  value={selectedCert.serial_number}
                  label={$t('settings.connection.serverCertificate.copySerialNumber')}
                  size="16px"
                />
              </dd>
            </div>

            {#if selectedCert.key_usage.length > 0}
              <div class="cert-field cert-field--wide">
                <dt>{$t('settings.connection.serverCertificate.keyUsage')}</dt>
                <dd>{selectedCert.key_usage.map(usageLabel).join(' · ')}</dd>
              </div>
            {/if}

            {#if selectedCert.extended_key_usage.length > 0}
              <div class="cert-field cert-field--wide">
                <dt>{$t('settings.connection.serverCertificate.extendedKeyUsage')}</dt>
                <dd>{selectedCert.extended_key_usage.map(usageLabel).join(' · ')}</dd>
              </div>
            {/if}

            {#if selectedCert.crl_distribution_points.length > 0}
              <div class="cert-field cert-field--wide">
                <dt>{$t('settings.connection.serverCertificate.crlDistributionPoints')}</dt>
                <dd>
                  <ul class="cert-crl-list">
                    {#each selectedCert.crl_distribution_points as url (url)}
                      <li><code class="cert-mono">{url}</code></li>
                    {/each}
                  </ul>
                </dd>
              </div>
            {/if}
          </dl>
        </details>
      {/if}
    </div>

    <footer class="cert-footer">
      {#if snapshot && selectedCert}
        <FluentButton
          type="button"
          appearance="outline"
          disabled={exporting || loading}
          onclick={() => void handleExportPem()}
        >
          {#if exporting}
            <ProgressRing
              size={15}
              strokeWidth={2.2}
              label={$t('settings.connection.serverCertificate.exportingPem')}
            />
          {:else}
            <Icon name="arrowDownload" size="16px" />
          {/if}
          {exporting
            ? $t('settings.connection.serverCertificate.exportingPem')
            : $t('settings.connection.serverCertificate.exportPem')}
        </FluentButton>
      {/if}

      <div class="cert-footer__spacer"></div>

      <DialogActionButton variant="primary" data-dialog-default onclick={onClose}>
        {$t('common.close')}
      </DialogActionButton>
    </footer>
  </div>
</ModalFrame>

<style>
  .cert-dialog {
    display: flex;
    min-height: 0;
    flex-direction: column;
  }

  .cert-body {
    display: grid;
    gap: 16px;
    padding: 16px 20px 20px;
  }

  .cert-state {
    display: flex;
    min-height: 7.5rem;
    align-items: center;
    justify-content: center;
    gap: 12px;
    color: var(--colorNeutralForeground2);
    font: 400 14px/20px var(--fontFamilyBase);
  }

  .cert-state--error {
    align-items: flex-start;
    justify-content: flex-start;
    color: var(--colorStatusDangerForeground1);
  }

  .cert-state__copy {
    display: grid;
    justify-items: start;
    gap: 12px;
  }

  .cert-state__copy p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .cert-status-banner {
    display: grid;
    gap: 12px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: 8px;
    padding: 12px 14px;
    background: var(--colorNeutralBackground2);
    color: var(--colorNeutralForeground1);
  }

  .cert-status-banner--warning {
    background: var(--colorStatusWarningBackground1);
    color: var(--colorStatusWarningForeground2);
  }

  .cert-status-banner__head {
    display: flex;
    align-items: flex-start;
    gap: 10px;
  }

  .cert-status-banner__icon {
    --cfms-icon-line-height: 20px;
    color: var(--colorStatusSuccessForeground1);
  }

  .cert-status-banner--warning .cert-status-banner__icon {
    color: var(--colorStatusWarningForeground1);
  }

  .cert-status-banner__copy {
    display: grid;
    min-width: 0;
    gap: 4px;
  }

  .cert-server-identity {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 10px;
    min-width: 0;
  }

  .cert-server-identity strong {
    font: 600 14px/20px var(--fontFamilyBase);
    overflow-wrap: anywhere;
  }

  .cert-mono-inline {
    color: var(--colorNeutralForeground2);
    font: 400 12px/16px var(--fontFamilyMonospace);
    overflow-wrap: anywhere;
  }

  .cert-status-banner--warning .cert-mono-inline {
    color: inherit;
    opacity: 0.85;
  }

  .cert-trust-line,
  .cert-trust-hint {
    margin: 0;
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .cert-trust-line {
    font-weight: 600;
  }

  .cert-handshake-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 20px;
    margin: 0;
    border-top: 1px solid var(--colorNeutralStroke2);
    padding-top: 10px;
  }

  .cert-handshake-meta > div {
    display: grid;
    min-width: 0;
    gap: 2px;
  }

  .cert-handshake-meta dt {
    color: var(--colorNeutralForeground3);
    font: 600 11px/16px var(--fontFamilyBase);
  }

  .cert-status-banner--warning .cert-handshake-meta dt {
    color: inherit;
    opacity: 0.82;
  }

  .cert-handshake-meta dd {
    margin: 0;
    font: 400 12px/16px var(--fontFamilyBase);
    overflow-wrap: anywhere;
  }

  .cert-section {
    display: grid;
    gap: 10px;
  }

  .cert-section__title {
    margin: 0;
    color: var(--colorNeutralForeground2);
    font: 600 12px/16px var(--fontFamilyBase);
  }

  .cert-chain-list {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .cert-chain-item {
    display: grid;
    max-width: 100%;
    min-height: 40px;
    justify-items: start;
    gap: 2px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: 6px;
    padding: 6px 10px;
    color: var(--colorNeutralForeground1);
    background: transparent;
    text-align: left;
    transition:
      background-color 120ms ease,
      border-color 120ms ease;
  }

  .cert-chain-item:hover {
    background: var(--colorSubtleBackgroundHover);
  }

  .cert-chain-item--active {
    border-color: var(--colorCompoundBrandStroke);
    background: var(--colorSubtleBackgroundSelected);
  }

  .cert-chain-item__name {
    max-width: 24ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 600 12px/16px var(--fontFamilyBase);
  }

  .cert-chain-item__role {
    color: var(--colorNeutralForeground3);
    font: 400 11px/14px var(--fontFamilyBase);
  }

  .cert-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 20px;
    margin: 0;
  }

  .cert-field {
    display: grid;
    min-width: 0;
    align-content: start;
    gap: 4px;
  }

  .cert-field--wide {
    grid-column: 1 / -1;
  }

  .cert-field dt {
    color: var(--colorNeutralForeground3);
    font: 600 12px/16px var(--fontFamilyBase);
  }

  .cert-field dd {
    margin: 0;
    min-width: 0;
    color: var(--colorNeutralForeground1);
    font: 400 13px/19px var(--fontFamilyBase);
    overflow-wrap: anywhere;
  }

  .cert-primary-value {
    display: block;
    font-weight: 600;
  }

  .cert-secondary-value,
  .cert-dn-value {
    display: block;
    margin-top: 2px;
    color: var(--colorNeutralForeground2);
    font-size: 12px;
    line-height: 16px;
  }

  .cert-dn-value {
    color: var(--colorNeutralForeground3);
  }

  .cert-validity {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
  }

  .cert-validity__dates {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
  }

  .cert-inline-label {
    color: var(--colorNeutralForeground3);
    margin-inline-end: 4px;
  }

  .cert-validity-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border-radius: 999px;
    padding: 2px 8px;
    font: 600 12px/16px var(--fontFamilyBase);
  }

  .cert-validity-badge--valid {
    color: var(--colorStatusSuccessForeground1);
    background: color-mix(in srgb, var(--colorStatusSuccessForeground1) 12%, transparent);
  }

  .cert-validity-badge--invalid {
    color: var(--colorStatusDangerForeground1);
    background: var(--colorStatusDangerBackground1);
  }

  .cert-san-list,
  .cert-crl-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .cert-crl-list {
    display: grid;
    gap: 4px;
  }

  .cert-san-list li {
    display: inline-flex;
    max-width: 100%;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: 4px;
    padding: 2px 7px;
    background: var(--colorNeutralBackground2);
  }

  .cert-san-kind {
    color: var(--colorNeutralForeground3);
    font: 600 11px/16px var(--fontFamilyBase);
  }

  .cert-copy-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .cert-mono {
    font-family: var(--fontFamilyMonospace);
    font-size: 12px;
    line-height: 18px;
    overflow-wrap: anywhere;
  }

  .cert-fingerprint {
    flex: 1 1 auto;
    min-width: 0;
    padding-top: 4px;
    user-select: all;
  }

  .cert-technical {
    border-top: 1px solid var(--colorNeutralStroke2);
    padding-top: 12px;
  }

  .cert-technical__summary {
    display: inline-flex;
    min-height: 32px;
    align-items: center;
    gap: 6px;
    border-radius: 4px;
    padding: 4px 6px 4px 0;
    color: var(--colorNeutralForeground2);
    font: 600 13px/18px var(--fontFamilyBase);
    cursor: pointer;
    list-style: none;
  }

  .cert-technical__summary::-webkit-details-marker {
    display: none;
  }

  .cert-technical__summary:hover {
    color: var(--colorNeutralForeground1);
  }

  .cert-technical__chevron {
    display: inline-flex;
    transition: transform 140ms ease;
  }

  .cert-technical[open] .cert-technical__chevron {
    transform: rotate(90deg);
  }

  .cert-technical__grid {
    margin-top: 12px;
  }

  .cert-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    border-top: 1px solid var(--colorNeutralStroke2);
    padding: 12px 20px;
  }

  .cert-footer__spacer {
    flex: 1 1 auto;
  }

  @media (max-width: 560px) {
    .cert-body {
      padding: 14px 16px 16px;
    }

    .cert-grid {
      grid-template-columns: 1fr;
    }

    .cert-field--wide {
      grid-column: auto;
    }

    .cert-footer {
      padding: 12px 16px;
    }
  }

  @media (pointer: coarse) {
    .cert-chain-item,
    .cert-technical__summary {
      min-height: 44px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cert-chain-item,
    .cert-technical__chevron {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .cert-status-banner,
    .cert-chain-item,
    .cert-san-list li,
    .cert-validity-badge {
      background: Canvas;
      color: CanvasText;
      border-color: CanvasText;
    }

    .cert-chain-item--active {
      border-color: Highlight;
    }
  }
</style>
