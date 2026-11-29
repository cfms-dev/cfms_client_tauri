<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { _ as t } from 'svelte-i18n';
  import {
    DEFAULT_ROOT_BACK_BUTTON_BEHAVIOR,
    getRootBackButtonBehavior,
    setRootBackButtonBehavior,
    type RootBackButtonBehavior,
  } from '#lib/api.ts';
  import { appLockStore } from '#lib/features/settings/app-lock.svelte.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';

  const behaviorOptions: Array<{ value: RootBackButtonBehavior; labelKey: string; descriptionKey: string }> = [
    {
      value: 'background',
      labelKey: 'settings.behavior.rootBackBackground',
      descriptionKey: 'settings.behavior.rootBackBackgroundHint',
    },
    {
      value: 'exit',
      labelKey: 'settings.behavior.rootBackExit',
      descriptionKey: 'settings.behavior.rootBackExitHint',
    },
  ];

  let behavior = $state<RootBackButtonBehavior>('exit');
  let loading = $state(true);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = message;
    },
  });

  const canUseBackgroundBehavior = $derived(appLockStore.canUseRootBackBackground);
  const backgroundBehaviorUnavailable = $derived(!canUseBackgroundBehavior);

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
        await appLockStore.init(`${serverStateStore.remoteAddress ?? 'local'}:${authStore.userId}`);
      }

      const savedBehavior = await getRootBackButtonBehavior();
      behavior = savedBehavior === 'background' && !appLockStore.canUseRootBackBackground
        ? 'exit'
        : savedBehavior;
      if (savedBehavior !== behavior) {
        await setRootBackButtonBehavior(behavior);
      }
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  $effect(() => {
    if (behavior === 'background' && !canUseBackgroundBehavior) {
      applyBehavior('exit');
    }
  });

  function applyBehavior(nextBehavior: RootBackButtonBehavior) {
    if (loading || nextBehavior === behavior) return;
    if (nextBehavior === 'background' && !canUseBackgroundBehavior) {
      return;
    }

    behavior = nextBehavior;
    error = null;
    void autoSave.run(async () => {
      await setRootBackButtonBehavior(nextBehavior);
    });
  }

  function resetBehavior() {
    applyBehavior(DEFAULT_ROOT_BACK_BUTTON_BEHAVIOR);
  }

  function handleOptionKeydown(event: KeyboardEvent, nextBehavior: RootBackButtonBehavior) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    applyBehavior(nextBehavior);
  }

  function handleBehaviorGroupKeydown(event: KeyboardEvent) {
    const next = focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-radio-item]',
      orientation: 'both',
    });
    next?.click();
  }

  function isOptionUnavailable(value: RootBackButtonBehavior) {
    return value === 'background' && backgroundBehaviorUnavailable;
  }
</script>

{#if authStore.isLoggedIn}
<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.behavior.title')}
    description={$t('settings.behavior.description')}
    icon="handDraw"
    resetDisabled={loading}
    onReset={resetBehavior}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="behavior-root-back-heading">
      <div class="settings-section-heading">
        <h2 id="behavior-root-back-heading">{$t('settings.behavior.rootBackTitle')}</h2>
        <p>{$t('settings.behavior.rootBackHint')}</p>
      </div>

      {#if backgroundBehaviorUnavailable}
        <div class="settings-callout settings-callout--warning">
          <span class="settings-callout__icon" aria-hidden="true">
            <Icon name="warning" size="18px" />
          </span>
          <div class="settings-callout__copy">
            <strong class="settings-callout__title">{$t('settings.behavior.rootBackRequirementTitle')}</strong>
            <p>{$t('settings.behavior.rootBackRequirementHint')}</p>
          </div>
          <div class="settings-callout__actions">
            <a class="behavior-requirement-link" href="/home/settings/app-lock">
              <Icon name="personLock" size="16px" />
              <span>{$t('settings.behavior.openAppLock')}</span>
              <Icon name="chevronRight" size="16px" />
            </a>
          </div>
        </div>
      {/if}

      <div
        class="settings-radio-list"
        role="radiogroup"
        tabindex="-1"
        aria-label={$t('settings.behavior.rootBackTitle')}
        onkeydown={handleBehaviorGroupKeydown}
      >
        {#each behaviorOptions as option}
          {@const optionUnavailable = isOptionUnavailable(option.value)}
          <div
            data-radio-item
            class="settings-radio-row"
            role="radio"
            aria-checked={behavior === option.value}
            aria-disabled={loading || optionUnavailable}
            tabindex={loading || optionUnavailable ? -1 : behavior === option.value ? 0 : -1}
            onclick={() => applyBehavior(option.value)}
            onkeydown={(event) => handleOptionKeydown(event, option.value)}
          >
            <span class="settings-radio-row__indicator" aria-hidden="true">
              <Icon name={behavior === option.value ? 'radioButton' : 'circle'} filled={behavior === option.value} size="20px" />
            </span>
            <span class="settings-radio-row__copy">
              <span class="settings-radio-row__title">{$t(option.labelKey)}</span>
              <span class="settings-radio-row__description">{$t(option.descriptionKey)}</span>
            </span>
          </div>
        {/each}
      </div>
    </section>
  </div>
</div>
{/if}

<style>
  .behavior-requirement-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-block-size: var(--cfms-control-height-medium);
    padding: 0 10px;
    border-radius: var(--borderRadiusMedium);
    color: var(--colorBrandForeground1);
    font: 600 12px/16px var(--fontFamilyBase);
    text-decoration: none;
    transition: background-color var(--durationFaster, 120ms) var(--curveEasyEase, ease);
  }

  .behavior-requirement-link:hover {
    background: color-mix(in srgb, var(--colorBrandBackground2) 45%, transparent);
  }
</style>
