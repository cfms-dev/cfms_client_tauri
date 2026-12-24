<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import IconButton from '#lib/shared/ui/IconButton.svelte';
  import { onDestroy, onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    appLockStore,
    getRequiredPinLength,
    isCredentialOperationCancelled,
  } from '#lib/features/settings/app-lock.svelte.ts';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { formatDateTime } from '#lib/shared/format/date-time.ts';
  import AppPinPad from '#lib/features/settings/AppPinPad.svelte';
  import PinOverlayShell from '#lib/features/settings/PinOverlayShell.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import FluentSwitch from '#lib/shared/ui/FluentSwitch.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { isMobilePlatform } from '#lib/shared/platform/platform.ts';

  const pinLength = getRequiredPinLength();
  const isMobile = isMobilePlatform();

  let busy = $state<
    | 'enable'
    | 'timed-lock'
    | 'pin'
    | 'pin-remove'
    | 'biometric'
    | 'biometric-refresh'
    | 'platform'
    | 'platform-remove'
    | null
  >(null);
  let error = $state<string | null>(null);
  let pinSetupOpen = $state(false);
  let pinSetupStep = $state<'new' | 'confirm'>('new');
  let pinSetupEntry = $state('');
  let pendingPin = $state('');
  let pinSetupShake = $state(false);
  let pinSetupMessage = $state<string | null>(null);

  const methodCount = $derived(
    (appLockStore.hasPin ? 1 : 0)
    + (appLockStore.hasBiometric ? 1 : 0)
    + (appLockStore.hasPlatformCredential ? 1 : 0),
  );
  const canEnable = $derived(appLockStore.hasAnyMethod && !busy);
  const biometricStatus = $derived(
    appLockStore.biometricAvailable ? $t('appLock.settings.available') : $t('appLock.settings.unavailable'),
  );
  const platformStatus = $derived(
    appLockStore.platformAvailable ? $t('appLock.settings.available') : $t('appLock.settings.unavailable'),
  );
  const pinSetupTitle = $derived(
    pinSetupStep === 'new' ? $t('appLock.settings.newPin') : $t('appLock.settings.confirmPin'),
  );
  const platformCredentialName = $derived(authStore.displayName ?? 'CFMS user');
  const timedLockOptions = $derived([
    { value: 60_000, label: $t('appLock.settings.timeout1m') },
    { value: 5 * 60_000, label: $t('appLock.settings.timeout5m') },
    { value: 30 * 60_000, label: $t('appLock.settings.timeout30m') },
    { value: 60 * 60_000, label: $t('appLock.settings.timeout1h') },
    { value: 2 * 60 * 60_000, label: $t('appLock.settings.timeout2h') },
  ]);

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    if (authStore.isLoggedIn && authStore.username) {
      await appLockStore.init(`${serverStateStore.remoteAddress ?? 'local'}:${authStore.userId}`);
    }
    if (isMobile) {
      await appLockStore.refreshBiometricAvailability();
    }
    await appLockStore.refreshPlatformAvailability();
  });

  onDestroy(() => {
    appLockStore.setPinSetupActive(false);
  });

  $effect(() => {
    if (!pinSetupOpen || pinSetupEntry.length !== pinLength || busy !== null) return;
    void advancePinSetup();
  });

  async function setEnabled(enabled: boolean) {
    busy = 'enable';
    try {
      await appLockStore.setEnabled(enabled);
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  async function setTimedLock(enabled: boolean, timeoutMs = appLockStore.settings.timedLockMs) {
    busy = 'timed-lock';
    try {
      await appLockStore.setTimedLock(enabled, timeoutMs);
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  function handleTimedLockTimeoutChange(event: Event) {
    const target = event.target as HTMLSelectElement;
    void setTimedLock(appLockStore.settings.timedLockEnabled, Number(target.value));
  }

  async function resetAppLock() {
    busy = 'enable';
    try {
      await appLockStore.resetToDefaults();
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  async function removePin() {
    busy = 'pin-remove';
    try {
      await appLockStore.removePin();
      notificationStore.success($t('appLock.settings.pinRemoved'));
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  async function setBiometricEnabled(enabled: boolean) {
    busy = 'biometric';
    try {
      if (enabled) {
        await appLockStore.refreshBiometricAvailability();
      }
      await appLockStore.setBiometricEnabled(enabled);
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  async function refreshBiometricAvailability() {
    busy = 'biometric-refresh';
    try {
      await appLockStore.refreshBiometricAvailability();
    } finally {
      busy = null;
    }
  }

  async function addPlatformCredential() {
    busy = 'platform';
    try {
      await appLockStore.registerPlatformCredential(platformCredentialName);
      notificationStore.success($t('appLock.settings.platformSaved'));
    } catch (err) {
      if (isCredentialOperationCancelled(err)) {
        notificationStore.info($t('appLock.settings.platformCancelled'));
      } else {
        error = formatUserFacingError(err);
      }
    } finally {
      busy = null;
    }
  }

  async function removePlatformCredential(id: string) {
    busy = 'platform-remove';
    try {
      await appLockStore.removePlatformCredential(id);
      notificationStore.success($t('appLock.settings.platformRemoved'));
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  function formatDate(value: number) {
    return formatDateTime(value);
  }

  function openPinSetup() {
    if (busy !== null) return;
    pinSetupOpen = true;
    appLockStore.setPinSetupActive(true);
    pinSetupStep = 'new';
    pinSetupEntry = '';
    pendingPin = '';
    pinSetupMessage = null;
    pinSetupShake = false;
  }

  function closePinSetup(force = false) {
    if (busy === 'pin' && !force) return;
    pinSetupOpen = false;
    appLockStore.setPinSetupActive(false);
    pinSetupEntry = '';
    pendingPin = '';
    pinSetupMessage = null;
    pinSetupShake = false;
  }

  async function advancePinSetup() {
    const entry = pinSetupEntry;
    if (pinSetupStep === 'new') {
      pendingPin = entry;
      pinSetupEntry = '';
      pinSetupStep = 'confirm';
      pinSetupMessage = null;
      return;
    }

    if (entry !== pendingPin) {
      pinSetupEntry = '';
      pendingPin = '';
      pinSetupStep = 'new';
      pinSetupMessage = $t('appLock.settings.pinMismatch');
      triggerPinSetupShake();
      return;
    }

    busy = 'pin';
    try {
      await appLockStore.setPin(entry);
      closePinSetup(true);
      notificationStore.success($t('appLock.settings.pinSaved'));
    } catch (err) {
      pinSetupEntry = '';
      error = formatUserFacingError(err);
    } finally {
      busy = null;
    }
  }

  function triggerPinSetupShake() {
    pinSetupShake = false;
    requestAnimationFrame(() => {
      pinSetupShake = true;
      window.setTimeout(() => {
        pinSetupShake = false;
      }, 360);
    });
  }

  function handlePinSetupKeydown(event: KeyboardEvent) {
    if (!pinSetupOpen) return;
    if (/^\d$/u.test(event.key)) {
      event.preventDefault();
      if (busy === null && pinSetupEntry.length < pinLength) pinSetupEntry += event.key;
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      if (busy === null) pinSetupEntry = pinSetupEntry.slice(0, -1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closePinSetup();
    }
  }
</script>

<svelte:window onkeydown={handlePinSetupKeydown} />

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('appLock.settings.title')}
    description={$t('appLock.settings.description')}
    icon="personLock"
    resetDisabled={busy !== null}
    onReset={resetAppLock}
  />

  {#if !authStore.isLoggedIn}
    <div class="settings-section-list">
      <section class="settings-section">
        <div class="settings-callout">
          <span class="settings-callout__icon" aria-hidden="true">
            <Icon name="personLock" size="18px" />
          </span>
          <div class="settings-callout__copy">
            <p>{$t('appLock.settings.signInRequired')}</p>
          </div>
        </div>
      </section>
    </div>
  {:else}
    <div class="settings-section-list">
      <section class="settings-section">
        <div class="settings-item-list">
          <div class="settings-row">
            <div class="settings-section-heading settings-row__copy">
              <h2>{$t('appLock.settings.enableTitle')}</h2>
              <p>{$t('appLock.settings.methodCount', { values: { count: methodCount } })}</p>
            </div>
            <FluentSwitch
              checked={appLockStore.settings.enabled}
              disabled={!canEnable}
              ariaLabel={$t('appLock.settings.enableTitle')}
              onChange={setEnabled}
            />
          </div>

          <div class="settings-row">
            <div class="settings-row__copy">
              <h2 class="settings-row__title">{$t('appLock.settings.timedLockTitle')}</h2>
              <p class="settings-row__description">{$t('appLock.settings.timedLockDescription')}</p>
            </div>
            <FluentSwitch
              checked={appLockStore.settings.timedLockEnabled}
              disabled={!appLockStore.canLock || busy !== null}
              ariaLabel={$t('appLock.settings.timedLockTitle')}
              onChange={(enabled) => setTimedLock(enabled)}
            />
          </div>

          <div class="settings-row">
            <div class="settings-row__copy">
              <label class="settings-row__title" for="app-lock-timed-timeout">
                {$t('appLock.settings.timedLockTimeout')}
              </label>
            </div>
            <select
              id="app-lock-timed-timeout"
              class="cfms-native-field settings-compact-select"
              value={appLockStore.settings.timedLockMs}
              disabled={!appLockStore.settings.timedLockEnabled || busy !== null}
              onchange={handleTimedLockTimeoutChange}
            >
              {#each timedLockOptions as option}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
        </div>
      </section>

      <section class="settings-section">
        <div class="settings-item-list">
          <div class="settings-row">
            <div class="settings-row__copy">
              <div class="app-lock-method-heading">
                <h2 class="settings-row__title">{$t('appLock.settings.pinTitle')}</h2>
                {#if appLockStore.hasPin}
                  <span class="settings-status-pill settings-status-pill--success">
                    <Icon name="checkmark" size="14px" />
                    {$t('common.enabled')}
                  </span>
                {/if}
              </div>
              <p class="settings-row__description">
                {appLockStore.hasPin ? $t('appLock.settings.pinReady') : $t('appLock.settings.pinDescription')}
              </p>
            </div>
            <div class="settings-row__control">
              <FluentButton
                onclick={openPinSetup}
                disabled={busy !== null}
                type="button"
                appearance="outline"
              >
                <Icon name="numberSymbol" size="16px" />
                {appLockStore.hasPin ? $t('appLock.settings.changePin') : $t('appLock.settings.setPin')}
              </FluentButton>
              {#if appLockStore.hasPin}
                <FluentButton
                  onclick={removePin}
                  disabled={busy !== null}
                  type="button"
                  appearance="subtle"
                  tone="danger"
                >
                  <Icon name="delete" size="16px" />
                  {$t('appLock.settings.removePin')}
                </FluentButton>
              {/if}
            </div>
          </div>

          {#if isMobile}
            <div class="settings-row">
              <div class="settings-row__copy">
                <div class="app-lock-method-heading">
                  <h2 class="settings-row__title">{$t('appLock.settings.biometricTitle')}</h2>
                  <span
                    class="settings-status-pill"
                    class:settings-status-pill--success={appLockStore.biometricAvailable}
                    class:settings-status-pill--warning={!appLockStore.biometricAvailable}
                  >
                    <Icon name={appLockStore.biometricAvailable ? 'shieldCheckmark' : 'warning'} size="14px" />
                    {biometricStatus}
                  </span>
                </div>
                <p class="settings-row__description">{$t('appLock.settings.biometricDescription')}</p>
              </div>
              <div class="settings-row__control">
                <IconButton
                  icon="arrowClockwise"
                  label={$t('common.refresh')}
                  disabled={busy !== null}
                  onclick={refreshBiometricAvailability}
                />
                <FluentSwitch
                  checked={appLockStore.settings.biometricEnabled}
                  disabled={!appLockStore.biometricAvailable || busy !== null}
                  ariaLabel={$t('appLock.settings.biometricTitle')}
                  onChange={setBiometricEnabled}
                />
              </div>
            </div>
          {/if}

          <div class="settings-item">
            <div class="settings-row">
              <div class="settings-row__copy">
                <div class="app-lock-method-heading">
                  <h2 class="settings-row__title">{$t('appLock.settings.platformTitle')}</h2>
                  <span
                    class="settings-status-pill"
                    class:settings-status-pill--success={appLockStore.platformAvailable}
                    class:settings-status-pill--warning={!appLockStore.platformAvailable}
                  >
                    <Icon name={appLockStore.platformAvailable ? 'shieldCheckmark' : 'warning'} size="14px" />
                    {platformStatus}
                  </span>
                </div>
                <p class="settings-row__description">{$t('appLock.settings.platformDescription')}</p>
              </div>
              <div class="settings-row__control">
                <IconButton
                  icon="arrowClockwise"
                  label={$t('common.refresh')}
                  disabled={busy !== null}
                  onclick={() => appLockStore.refreshPlatformAvailability()}
                />
                <FluentButton
                  onclick={addPlatformCredential}
                  disabled={!appLockStore.platformAvailable || busy !== null}
                  type="button"
                  appearance="outline"
                >
                  <Icon name="key" size="16px" />
                  {$t('appLock.settings.addPlatform')}
                </FluentButton>
              </div>
            </div>

            {#if appLockStore.settings.platformCredentials.length > 0}
              <ul class="platform-credential-list">
                {#each appLockStore.settings.platformCredentials as credential}
                  <li class="platform-credential-row">
                    <span class="platform-credential-row__icon" aria-hidden="true">
                      <Icon name="key" size="18px" />
                    </span>
                    <div class="platform-credential-row__copy">
                      <p class="platform-credential-row__label">{credential.label}</p>
                      <p class="platform-credential-row__date">{formatDate(credential.createdAt)}</p>
                    </div>
                    <FluentButton
                      aria-label={$t('appLock.settings.removePlatform')}
                      onclick={() => removePlatformCredential(credential.id)}
                      disabled={busy !== null}
                      type="button"
                      appearance="subtle"
                      tone="danger"
                      iconOnly
                    >
                      <Icon name="delete" size="16px" />
                    </FluentButton>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      </section>
    </div>
  {/if}
</div>

{#if pinSetupOpen}
  <PinOverlayShell title={pinSetupTitle} icon="password" overlayClass="pin-setup-overlay" contentClass="pin-setup-content">
    <p class="mt-7 min-h-7 text-lg text-white/88">
      {pinSetupMessage ?? (pinSetupStep === 'new'
        ? $t('appLock.settings.enterNewPin')
        : $t('appLock.settings.enterConfirmPin'))}
    </p>

    <AppPinPad
      class="mt-8"
      bind:value={pinSetupEntry}
      length={pinLength}
      density="compact"
      disabled={busy !== null}
      shake={pinSetupShake}
      deleteLabel={$t('common.delete')}
    />

    <FluentButton data-fluent-owner="routes-home-settings-app-lock-page"
      type="button"
      onclick={() => closePinSetup()}
      disabled={busy === 'pin'}
      appearance="subtle"
      class="pin-setup-cancel mt-7"
    >
      <Icon name="arrowLeft" size="20px" />
      {$t('common.cancel')}
    </FluentButton>
  </PinOverlayShell>
{/if}

<style>
  .app-lock-method-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .platform-credential-list {
    display: grid;
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid color-mix(in srgb, var(--colorNeutralStroke2) 55%, transparent);
  }

  .platform-credential-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 4px;
    border-bottom: 1px solid color-mix(in srgb, var(--colorNeutralStroke2) 45%, transparent);
  }

  .platform-credential-row:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }

  .platform-credential-row__icon {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--colorBrandForeground1);
  }

  .platform-credential-row__copy {
    flex: 1;
    min-width: 0;
  }

  .platform-credential-row__label,
  .platform-credential-row__date {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .platform-credential-row__label {
    color: var(--colorNeutralForeground1);
    font: 500 14px/20px var(--fontFamilyBase);
  }

  .platform-credential-row__date {
    color: var(--colorNeutralForeground3);
    font: 400 12px/16px var(--fontFamilyBase);
  }

  :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]) {
    display: inline-flex;
    min-block-size: 42px;
    align-items: center;
    justify-content: center;
    gap: 8px;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: white;
    padding: 0.55rem 1rem;
    font-family: var(--font-md3-sans);
    font-size: 14px;
    font-weight: 600;
    transition:
      background-color 160ms var(--motion-easing-standard),
      transform 160ms var(--motion-easing-emphasized-decelerate),
      opacity 160ms var(--motion-easing-standard);
  }

  :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]:hover:not(:is(:disabled, [disabled]))) {
    background: rgba(255, 255, 255, 0.1);
    transform: translateY(-1px);
  }

  :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]:active:not(:is(:disabled, [disabled]))) {
    transform: none;
  }

  :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]:is(:disabled, [disabled])) {
    cursor: not-allowed;
    opacity: 0.45;
  }

  :global(html[data-theme='light']) :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]) {
    color: var(--color-md3-on-surface-variant);
  }

  :global(html[data-theme='light']) :global(.pin-setup-cancel[data-fluent-owner="routes-home-settings-app-lock-page"]:hover:not(:is(:disabled, [disabled]))) {
    color: var(--color-md3-on-surface);
    background: var(--color-md3-surface-container-highest);
  }
</style>
