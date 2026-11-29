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
  import { pickDirectory } from '#lib/shared/platform/directory-picker.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdSwitch from '#lib/shared/ui/MdSwitch.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import FluentTextInput from '#lib/shared/ui/FluentTextInput.svelte';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';

  let preferences = $state<UserPreference | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let useExternalStorage = $state(false);
  let externalStoragePath = $state('');
  let selectingPath = $state(false);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = message;
    },
  });

  const storagePath = $derived(
    useExternalStorage && externalStoragePath.trim()
      ? externalStoragePath.trim()
      : $t('settings.storage.defaultPath'),
  );

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    try {
      preferences = await loadUserPreference();
      useExternalStorage = preferences.use_external_storage;
      externalStoragePath = preferences.external_storage_path;
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function applyStoragePreference(nextUseExternalStorage: boolean, nextExternalStoragePath: string) {
    if (!preferences) return;
    useExternalStorage = nextUseExternalStorage;
    externalStoragePath = nextExternalStoragePath;
    error = null;
    void autoSave.run(async () => {
      preferences = await updateUserPreferences({ use_external_storage: nextUseExternalStorage, external_storage_path: nextExternalStoragePath.trim() });
    });
  }

  function resetStoragePreference() {
    applyStoragePreference(false, '');
  }

  async function chooseExternalStoragePath() {
    if (!preferences || selectingPath) return;
    selectingPath = true;
    try {
      const selected = await pickDirectory({
        title: $t('settings.storage.selectExternalPath'),
        defaultPath: externalStoragePath.trim() || undefined,
      });
      if (selected) {
        applyStoragePreference(true, selected.path);
      }
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      selectingPath = false;
    }
  }
</script>

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.storage.title')}
    description={$t('settings.storage.description')}
    icon="database"
    resetDisabled={loading || !preferences}
    onReset={resetStoragePreference}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="storage-path-heading">
      <div class="settings-section-heading">
        <h2 id="storage-path-heading">{$t('settings.storage.pathTitle')}</h2>
        <p class="storage-current-path">{storagePath}</p>
      </div>

      <div class="settings-item-list">
        <div class="settings-row">
          <div class="settings-row__copy">
            <span class="settings-row__title">{$t('settings.storage.useExternal')}</span>
          </div>
          <MdSwitch
            checked={useExternalStorage}
            disabled={loading || !preferences}
            ariaLabel={$t('settings.storage.useExternal')}
            onChange={(enabled) => applyStoragePreference(enabled, externalStoragePath)}
          />
        </div>

        <div class="settings-item">
          <div class="storage-path-editor">
            <div class="storage-path-editor__field">
              <FluentTextInput
                id="external-storage-path"
                label={$t('settings.storage.externalPath')}
                value={externalStoragePath}
                oninput={(value) => applyStoragePreference(useExternalStorage, value)}
                placeholder={$t('settings.storage.externalPathPlaceholder')}
                disabled={loading || !preferences || !useExternalStorage}
              />
            </div>
            <FluentButton
              class="cfms-control-action"
              appearance="outline"
              disabled={loading || !preferences || selectingPath}
              onclick={chooseExternalStoragePath}
            >
              <Icon name="folderOpen" size="16px" />
              {$t('settings.storage.selectFolder')}
            </FluentButton>
          </div>
        </div>
      </div>
    </section>
  </div>
</div>

<style>
  .storage-current-path {
    overflow-wrap: anywhere;
    font-family: var(--fontFamilyMonospace);
  }

  .storage-path-editor {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    max-inline-size: 40rem;
    padding-top: var(--cfms-field-label-offset);
  }

  .storage-path-editor__field {
    flex: 1 1 240px;
    min-inline-size: 0;
  }
</style>
