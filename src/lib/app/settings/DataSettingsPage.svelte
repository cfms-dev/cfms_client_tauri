<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { _ as t } from 'svelte-i18n';
  import { resetLocalData } from '#lib/api.ts';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import LocalDataResetDialog from '#lib/features/settings/LocalDataResetDialog.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

  let dialogOpen = $state(false);
  let busy = $state(false);

  function closeDialog() {
    if (!busy) dialogOpen = false;
  }

  async function confirmReset(deleteDownloads: boolean) {
    if (busy) return;
    busy = true;
    try {
      await resetLocalData(deleteDownloads);
    } catch (error) {
      busy = false;
      notificationStore.error(formatUserFacingError(error));
    }
  }
</script>

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.localData.title')}
    description={$t('settings.localData.description')}
    icon="bookDatabase"
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="local-data-reset-heading">
      <div class="settings-row">
        <div class="settings-section-heading settings-row__copy">
          <h2 id="local-data-reset-heading">{$t('settings.localData.cardTitle')}</h2>
          <p>{$t('settings.localData.cardDescription')}</p>
        </div>

        <div class="settings-row__control">
          <FluentButton
            type="button"
            onclick={() => { dialogOpen = true; }}
            appearance="outline"
            tone="danger"
          >
            <Icon name="arrowCounterclockwise" size="18px" />
            {$t('settings.localData.openAction')}
          </FluentButton>
        </div>
      </div>
    </section>

    <section class="settings-section" aria-labelledby="local-data-managed-keys-heading">
      <div class="settings-section-heading">
        <h2 id="local-data-managed-keys-heading">{$t('settings.localData.managedKeysCardTitle')}</h2>
        <p>{$t('settings.localData.managedKeysCardDescription')}</p>
      </div>

      <a href="/home/settings/managed-keys" class="settings-link-row">
        <span class="settings-link-row__icon" aria-hidden="true">
          <Icon name="vault" size="20px" />
        </span>
        <span class="settings-link-row__copy">
          <span class="settings-link-row__title">{$t('settings.localData.managedKeysLink')}</span>
        </span>
        <span class="settings-link-row__arrow" aria-hidden="true">
          <Icon name="chevronRight" size="18px" />
        </span>
      </a>
    </section>
  </div>
</div>

<LocalDataResetDialog
  open={dialogOpen}
  {busy}
  onClose={closeDialog}
  onConfirm={confirmReset}
/>
