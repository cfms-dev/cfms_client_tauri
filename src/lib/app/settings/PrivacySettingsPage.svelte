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
      <section class="settings-section space-y-4">
        <div class="settings-row">
          <div class="settings-section-heading settings-row__copy">
            <h2 class="text-sm font-semibold text-md3-on-surface" style="font-family: var(--font-md3-sans);">
              {$t('settings.privacy.screenshotProtection')}
            </h2>
            <p class="mt-1 text-xs text-md3-on-surface-variant">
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

        <div
          class="flex items-start gap-3 rounded-lg border border-md3-outline/70
                 bg-md3-surface-container-high px-3 py-3 text-sm text-md3-on-surface"
        >
          <span class="shrink-0 text-md3-primary-emphasis">
            <Icon name="lockClosed" size="20px" />
          </span>
          <p class="min-w-0 text-xs text-md3-on-surface-variant">
            {$t('settings.privacy.forcedHint')}
          </p>
        </div>
      </section>
    </div>
  </div>
{/if}
