<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import { getSetting, setSetting } from '#lib/api.ts';
  import { appUpdateState } from '#lib/features/updates/app-update-state.svelte.ts';
  import { formatUpdatePauseDate } from '#lib/features/updates/update-notifications.ts';
  import type { UpdateChannel } from '#lib/api/updates.ts';
  import {
    ACTIVE_UPDATE_CHECK_PAUSE,
    createUpdateCheckPause,
    type UpdateCheckPausePreset,
  } from '#lib/features/updates/update-check-pause.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { dialogStore } from '#lib/shared/ui/dialogs.svelte.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';

  const channels: UpdateChannel[] = ['stable', 'beta', 'alpha'];

  let channel = $state<UpdateChannel>('stable');
  let loading = $state(true);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      channel = appUpdateState.channel;
      error = message;
    },
  });

  const pause = $derived(appUpdateState.automaticCheckPause);
  const automaticChecksPaused = $derived(appUpdateState.isAutomaticCheckPaused);
  const automaticCheckStatus = $derived.by(() => {
    if (pause.mode === 'indefinite') return $t('settings.updates.pausedIndefinitely');
    if (pause.mode === 'until') {
      return $t('settings.updates.pausedUntil', {
        values: { date: formatUpdatePauseDate(pause.until) },
      });
    }
    return $t('settings.updates.automaticChecksActive');
  });

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    try {
      const [saved] = await Promise.all([
        getSetting('update_channel'),
        appUpdateState.ensureAutomaticCheckPause(),
      ]);
      if (saved === 'stable' || saved === 'beta' || saved === 'alpha') {
        channel = saved;
        if (appUpdateState.channel !== saved) appUpdateState.setChannel(saved);
      } else {
        channel = appUpdateState.channel;
      }
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function applyChannel(nextChannel: UpdateChannel) {
    if (loading || autoSave.saving || nextChannel === channel) return;
    channel = nextChannel;
    error = null;
    void autoSave.run(async () => {
      await setSetting('update_channel', nextChannel);
      appUpdateState.setChannel(nextChannel);
    });
  }

  async function choosePauseDuration() {
    if (loading || autoSave.saving) return;

    const result = await dialogStore.choose<UpdateCheckPausePreset>({
      title: $t('settings.updates.pauseDialogTitle'),
      message: $t('settings.updates.pauseDialogMessage'),
      choices: [
        {
          value: 'day',
          label: $t('settings.updates.pauseOneDay'),
          description: $t('settings.updates.pauseOneDayHint'),
          icon: 'calendar',
        },
        {
          value: 'week',
          label: $t('settings.updates.pauseSevenDays'),
          description: $t('settings.updates.pauseSevenDaysHint'),
          icon: 'calendar',
        },
        {
          value: 'month',
          label: $t('settings.updates.pauseThirtyDays'),
          description: $t('settings.updates.pauseThirtyDaysHint'),
          icon: 'clock',
        },
        {
          value: 'indefinite',
          label: $t('settings.updates.pauseIndefinitely'),
          description: $t('settings.updates.pauseIndefinitelyHint'),
          icon: 'pauseCircle',
        },
      ],
      cancelLabel: $t('common.cancel'),
    });
    if (!result) return;

    if (result.value === 'indefinite') {
      const confirmed = await dialogStore.confirm({
        title: $t('settings.updates.permanentPauseTitle'),
        message: $t('settings.updates.permanentPauseMessage'),
        confirmLabel: $t('settings.updates.pauseIndefinitely'),
        cancelLabel: $t('common.cancel'),
      });
      if (!confirmed) return;
    }

    const nextPause = createUpdateCheckPause(result.value);
    void autoSave.run(() => appUpdateState.setAutomaticCheckPause(nextPause));
  }

  function resumeAutomaticChecks() {
    if (loading || autoSave.saving) return;
    void autoSave.run(() => appUpdateState.resumeAutomaticChecks());
  }

  function resetSettings() {
    if (loading || autoSave.saving) return;
    void autoSave.run(async () => {
      if (channel !== 'stable') {
        await setSetting('update_channel', 'stable');
        channel = 'stable';
        appUpdateState.setChannel('stable');
      }
      if (appUpdateState.isAutomaticCheckPaused) {
        await appUpdateState.resumeAutomaticChecks();
      } else {
        await appUpdateState.setAutomaticCheckPause(ACTIVE_UPDATE_CHECK_PAUSE);
      }
    });
  }

  function handleChannelKeydown(event: KeyboardEvent) {
    const next = focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-radio-item]',
      orientation: 'both',
    });
    next?.click();
  }
</script>

<div class="workspace-page settings-page-shell update-settings-page">
  <SettingsPageHeader
    title={$t('settings.updates.title')}
    description={$t('settings.updates.description')}
    icon="windowArrowUp"
    resetDisabled={loading || autoSave.saving}
    onReset={resetSettings}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="automatic-checks-heading">
      <div class="settings-section-heading">
        <h2 id="automatic-checks-heading">{$t('settings.updates.automaticChecks')}</h2>
        <p>{$t('settings.updates.automaticChecksHint')}</p>
      </div>

      <div
        class="settings-callout"
        class:settings-callout--success={!automaticChecksPaused}
        class:settings-callout--warning={automaticChecksPaused}
        aria-live="polite"
        aria-busy={loading || autoSave.saving}
      >
        <span class="settings-callout__icon" aria-hidden="true">
          <Icon name={automaticChecksPaused ? 'pauseCircle' : 'arrowSync'} size="22px" />
        </span>
        <span class="settings-callout__copy">
          <strong class="settings-callout__title">{automaticCheckStatus}</strong>
          <span>
            {$t(automaticChecksPaused
              ? 'settings.updates.pausedHint'
              : 'settings.updates.automaticChecksActiveHint')}
          </span>
        </span>
        <div class="settings-callout__actions">
          {#if automaticChecksPaused}
            <FluentButton
              type="button"
              onclick={resumeAutomaticChecks}
              disabled={loading || autoSave.saving}
              appearance="primary"
            >
              <Icon name="play" size="16px" />
              {$t('settings.updates.resumeAutomaticChecks')}
            </FluentButton>
            <FluentButton
              type="button"
              onclick={choosePauseDuration}
              disabled={loading || autoSave.saving}
              appearance="subtle"
            >
              <Icon name="clock" size="16px" />
              {$t('settings.updates.changePauseDuration')}
            </FluentButton>
          {:else}
            <FluentButton
              type="button"
              onclick={choosePauseDuration}
              disabled={loading || autoSave.saving}
              appearance="outline"
            >
              <Icon name="pause" size="16px" />
              {$t('settings.updates.pauseAutomaticChecks')}
            </FluentButton>
          {/if}
        </div>
      </div>
    </section>

    <section class="settings-section" aria-labelledby="update-channel-heading">
      <div class="settings-section-heading">
        <h2 id="update-channel-heading">{$t('settings.updates.updateChannel')}</h2>
      </div>

      <div
        class="settings-radio-list"
        role="radiogroup"
        tabindex="-1"
        aria-label={$t('settings.updates.updateChannel')}
        onkeydown={handleChannelKeydown}
      >
        {#each channels as item}
          <button
            data-radio-item
            type="button"
            class="settings-radio-row"
            role="radio"
            aria-checked={channel === item}
            tabindex={channel === item ? 0 : -1}
            disabled={loading || autoSave.saving}
            onclick={() => applyChannel(item)}
          >
            <span class="settings-radio-row__indicator" aria-hidden="true">
              <Icon name={channel === item ? 'radioButton' : 'circle'} filled={channel === item} size="20px" />
            </span>
            <span class="settings-radio-row__copy">
              <span class="settings-radio-row__title">{$t(`settings.updates.${item}`)}</span>
              <span class="settings-radio-row__description">{$t(`settings.updates.${item}Description`)}</span>
            </span>
          </button>
        {/each}
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-row">
        <p class="update-footnote">
          <span class="cfms-icon-text__icon update-footnote__icon" aria-hidden="true">
            <Icon name="shieldCheckmark" size="18px" />
          </span>
          <span>{$t('settings.updates.signedUpdateHint')}</span>
        </p>
        <div class="settings-row__control">
          <FluentButton
            type="button"
            appearance="outline"
            onclick={() => goto('/home/about')}
          >
            <Icon name="arrowSync" size="16px" />
            {$t('settings.updates.checkInAbout')}
          </FluentButton>
        </div>
      </div>

      <a class="settings-link-row" href="/home/settings/github-api">
        <span class="settings-link-row__icon" aria-hidden="true">
          <Icon name="dataPie" size="20px" />
        </span>
        <span class="settings-link-row__copy">
          <span class="settings-link-row__title">{$t('settings.updates.githubApiLink')}</span>
          <span class="settings-link-row__description">{$t('settings.updates.githubApiHint')}</span>
        </span>
        <span class="settings-link-row__arrow" aria-hidden="true">
          <Icon name="chevronRight" size="18px" />
        </span>
      </a>
    </section>
  </div>
</div>

<style>
  .update-footnote {
    display: flex;
    flex: 1 1 240px;
    align-items: flex-start;
    gap: 8px;
    margin: 0;
    color: var(--colorNeutralForeground3);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .update-footnote__icon {
    color: var(--colorStatusSuccessForeground1);
  }
</style>
