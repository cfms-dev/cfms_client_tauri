<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { _ as t } from 'svelte-i18n';
  import { screenProtectionStore } from '#lib/features/settings/screen-protection.svelte.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdSwitch from '#lib/shared/ui/MdSwitch.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';

  let loading = $state(true);
  let screenshotProtectionEnabled = $state(true);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = message;
    },
  });

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    if (!authStore.isLoggedIn) {
      await goto('/home/settings', { replaceState: true });
      return;
    }

    try {
      if (authStore.username) {
        await screenProtectionStore.init(`${serverStateStore.remoteAddress ?? 'local'}:${authStore.userId}`);
      }
      screenshotProtectionEnabled = screenProtectionStore.userEnabled;
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function applyScreenshotProtection(enabled: boolean) {
    screenshotProtectionEnabled = enabled;
    error = null;
    void autoSave.run(async () => {
      await screenProtectionStore.setUserEnabled(enabled);
    });
  }

  function resetPrivacyPreference() {
    applyScreenshotProtection(true);
  }
</script>

{#if authStore.isLoggedIn}
  <div class="workspace-page settings-page-shell">
    <SettingsPageHeader
      title={$t('settings.privacy.title')}
      description={$t('settings.privacy.description')}
      icon="inprivateAccount"
      resetDisabled={loading}
      onReset={resetPrivacyPreference}
    />

    <div class="settings-section-list">
      <section class="settings-section" aria-labelledby="privacy-screenshot-heading">
        <div class="settings-row">
          <div class="settings-section-heading settings-row__copy">
            <h2 id="privacy-screenshot-heading">
              {$t('settings.privacy.screenshotProtection')}
            </h2>
            <p>
              {$t('settings.privacy.screenshotProtectionHint')}
            </p>
          </div>
          <MdSwitch
            checked={screenshotProtectionEnabled}
            disabled={loading}
            ariaLabel={$t('settings.privacy.screenshotProtection')}
            onChange={applyScreenshotProtection}
          />
        </div>

        <div class="settings-callout settings-callout--brand">
          <span class="settings-callout__icon" aria-hidden="true">
            <Icon name="lockClosed" size="18px" />
          </span>
          <div class="settings-callout__copy">
            <p>{$t('settings.privacy.forcedHint')}</p>
          </div>
        </div>
      </section>
    </div>
  </div>
{/if}
