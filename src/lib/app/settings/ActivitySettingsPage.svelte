<script lang="ts">
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    loadUserPreference,
    updateUserPreferences,
    type UserPreference,
  } from '#lib/api.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import FluentSwitch from '#lib/shared/ui/FluentSwitch.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';

  let preferences = $state<UserPreference | null>(null);
  let loading = $state(true);
  let recordRecentVisits = $state(false);
  const autoSave = createAutoSave();

  onMount(async () => {
    try {
      preferences = await loadUserPreference();
      recordRecentVisits = preferences.record_recent_visits === true;
    } catch (err) {
      notificationStore.error(formatUserFacingError(err));
    } finally {
      loading = false;
    }
  });

  function applyActivityPreference(enabled: boolean) {
    if (!preferences) return;
    recordRecentVisits = enabled;
    void autoSave.run(async () => {
      preferences = await updateUserPreferences({ record_recent_visits: enabled });
    });
  }

  function resetActivityPreference() {
    applyActivityPreference(false);
  }
</script>

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.activity.title')}
    description={$t('settings.activity.description')}
    icon="history"
    resetDisabled={loading || !preferences}
    onReset={resetActivityPreference}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="activity-recent-visits-heading">
      <div class="settings-row">
        <div class="settings-section-heading settings-row__copy">
          <h2 id="activity-recent-visits-heading">{$t('settings.activity.recentVisits')}</h2>
          <p>{$t('settings.activity.recentVisitsHint')}</p>
        </div>
        <FluentSwitch
          checked={recordRecentVisits}
          disabled={loading || !preferences}
          ariaLabel={$t('settings.activity.recordRecentVisits')}
          onChange={applyActivityPreference}
        />
      </div>

      {#if !recordRecentVisits}
        <p class="settings-footnote">
          {$t('settings.activity.clearOnSaveHint')}
        </p>
      {/if}
    </section>
  </div>
</div>
