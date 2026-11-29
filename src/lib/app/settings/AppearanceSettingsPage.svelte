<script lang="ts">
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import type {
    AppearancePreference,
    ColorSchemePreference,
    ReduceMotionPreference,
  } from '#lib/api.ts';
  import { DEFAULT_APPEARANCE } from '#lib/shared/appearance.ts';
  import { appearanceStore } from '#lib/features/settings/appearance.svelte.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';
  import type { IconName } from '#lib/shared/ui/icons.ts';

  interface PreferenceOption<T> {
    value: T;
    labelKey: string;
    descriptionKey: string;
    icon: IconName;
  }

  const colorSchemeOptions: Array<PreferenceOption<ColorSchemePreference>> = [
    {
      value: 'light',
      labelKey: 'settings.appearance.light',
      descriptionKey: 'settings.appearance.lightHint',
      icon: 'weatherSunny',
    },
    {
      value: 'dark',
      labelKey: 'settings.appearance.dark',
      descriptionKey: 'settings.appearance.darkHint',
      icon: 'weatherMoon',
    },
    {
      value: 'system',
      labelKey: 'settings.appearance.system',
      descriptionKey: 'settings.appearance.systemHint',
      icon: 'desktop',
    },
  ];

  const reduceMotionOptions: Array<PreferenceOption<ReduceMotionPreference>> = [
    {
      value: 'always',
      labelKey: 'settings.appearance.reduceMotionAlways',
      descriptionKey: 'settings.appearance.reduceMotionAlwaysHint',
      icon: 'accessibility',
    },
    {
      value: 'never',
      labelKey: 'settings.appearance.reduceMotionNever',
      descriptionKey: 'settings.appearance.reduceMotionNeverHint',
      icon: 'slideTransition',
    },
    {
      value: 'system',
      labelKey: 'settings.appearance.reduceMotionSystem',
      descriptionKey: 'settings.appearance.reduceMotionSystemHint',
      icon: 'desktop',
    },
  ];

  let colorScheme = $state<ColorSchemePreference>('system');
  let reduceMotion = $state<ReduceMotionPreference>('system');
  let loading = $state(true);
  let error = $state<string | null>(null);
  const scopeKey = $derived(
    authStore.isLoggedIn && authStore.username
      ? `user:${serverStateStore.remoteAddress ?? 'local'}:${authStore.userId}`
      : 'global',
  );
  const autoSave = createAutoSave({
    onError: (message) => {
      error = message;
      void appearanceStore.load(scopeKey, true).then(syncFromStore).catch((err) => {
        error = formatUserFacingError(err);
      });
    },
  });

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  $effect(() => {
    appearanceStore.preference;
    if (!loading) syncFromStore();
  });

  onMount(async () => {
    try {
      await appearanceStore.load(scopeKey);
      syncFromStore();
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function syncFromStore() {
    colorScheme = appearanceStore.preference.color_scheme;
    reduceMotion = appearanceStore.preference.reduce_motion;
  }

  function updateAppearance(next: AppearancePreference) {
    if (loading) return;
    colorScheme = next.color_scheme;
    reduceMotion = next.reduce_motion;
    appearanceStore.apply(next);
    void autoSave.run(() => appearanceStore.save(next));
  }

  function selectColorScheme(next: ColorSchemePreference) {
    if (next === colorScheme) return;
    updateAppearance({ color_scheme: next, reduce_motion: reduceMotion });
  }

  function selectReduceMotion(next: ReduceMotionPreference) {
    if (next === reduceMotion) return;
    updateAppearance({ color_scheme: colorScheme, reduce_motion: next });
  }

  function resetAppearance() {
    updateAppearance({ ...DEFAULT_APPEARANCE });
  }

  function handlePreferenceKeydown(event: KeyboardEvent) {
    const next = focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-radio-item]',
      orientation: 'both',
    });
    next?.click();
  }
</script>

<div class="workspace-page settings-page-shell appearance-page">
  <SettingsPageHeader
    title={$t('settings.appearance.title')}
    description={$t('settings.appearance.description')}
    icon="color"
    resetDisabled={loading || autoSave.saving}
    onReset={resetAppearance}
  />

  <p class="scope-note">
    <span class="cfms-icon-text__icon" aria-hidden="true">
      <Icon name={authStore.isLoggedIn ? 'personCircle' : 'settings'} size="16px" />
    </span>
    <span>
      {$t(authStore.isLoggedIn
        ? 'settings.appearance.userScope'
        : 'settings.appearance.globalScope')}
    </span>
  </p>

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="appearance-color-scheme-heading">
      <div class="settings-section-heading">
        <h2 id="appearance-color-scheme-heading">{$t('settings.appearance.colorScheme')}</h2>
        <p>{$t('settings.appearance.colorSchemeHint')}</p>
      </div>

      <div
        class="scheme-grid"
        role="radiogroup"
        tabindex="-1"
        aria-label={$t('settings.appearance.colorScheme')}
        onkeydown={handlePreferenceKeydown}
      >
        {#each colorSchemeOptions as option}
          {@const selected = colorScheme === option.value}
          <button
            data-radio-item
            type="button"
            role="radio"
            aria-checked={selected}
            tabindex={selected ? 0 : -1}
            class:scheme-card--selected={selected}
            class="scheme-card"
            disabled={loading}
            onclick={() => selectColorScheme(option.value)}
          >
            <span class="scheme-preview scheme-preview--{option.value}" aria-hidden="true">
              {#if option.value === 'system'}
                <span class="system-preview__orb system-preview__orb--light"></span>
                <span class="system-preview__orb system-preview__orb--dark"></span>
                {#each ['light', 'dark'] as scheme}
                  <span class="system-preview__window system-preview__window--{scheme}">
                    <span class="system-preview__titlebar">
                      <span></span><span></span><span></span>
                    </span>
                    <span class="system-preview__content">
                      <span class="system-preview__rail"></span>
                      <span class="system-preview__lines"><span></span><span></span></span>
                    </span>
                  </span>
                {/each}
              {:else}
                <span class="scheme-preview__bar"></span>
                <span class="scheme-preview__body">
                  <span></span><span></span><span></span>
                </span>
              {/if}
            </span>
            <span class="scheme-card__meta">
              <span class="scheme-card__header">
                <span class="scheme-card__title">
                  <Icon name={option.icon} size="18px" />
                  {$t(option.labelKey)}
                </span>
                <span class="scheme-card__radio" aria-hidden="true">
                  <Icon
                    name={selected ? 'radioButton' : 'circle'}
                    filled={selected}
                    size="20px"
                  />
                </span>
              </span>
              <span class="scheme-card__hint">{$t(option.descriptionKey)}</span>
            </span>
          </button>
        {/each}
      </div>
    </section>

    <section class="settings-section" aria-labelledby="appearance-reduce-motion-heading">
      <div class="settings-section-heading">
        <h2 id="appearance-reduce-motion-heading">{$t('settings.appearance.reduceMotion')}</h2>
        <p>{$t('settings.appearance.reduceMotionHint')}</p>
      </div>

      <div
        class="settings-radio-list"
        role="radiogroup"
        tabindex="-1"
        aria-label={$t('settings.appearance.reduceMotion')}
        onkeydown={handlePreferenceKeydown}
      >
        {#each reduceMotionOptions as option}
          {@const selected = reduceMotion === option.value}
          <button
            data-radio-item
            type="button"
            role="radio"
            aria-checked={selected}
            tabindex={selected ? 0 : -1}
            class="settings-radio-row"
            disabled={loading}
            onclick={() => selectReduceMotion(option.value)}
          >
            <span class="settings-radio-row__indicator" aria-hidden="true">
              <Icon name={selected ? 'radioButton' : 'circle'} filled={selected} size="20px" />
            </span>
            <span class="settings-radio-row__copy">
              <span class="settings-radio-row__title">{$t(option.labelKey)}</span>
              <span class="settings-radio-row__description">{$t(option.descriptionKey)}</span>
            </span>
            <span class="settings-radio-row__trailing" aria-hidden="true">
              <Icon name={option.icon} size="18px" />
            </span>
          </button>
        {/each}
      </div>
    </section>
  </div>
</div>

<style>
  .scope-note {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: -4px 0 0;
    color: var(--colorNeutralForeground3);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .scheme-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }

  .scheme-card {
    display: grid;
    min-width: 0;
    align-content: start;
    gap: 12px;
    border: 1.5px solid transparent;
    border-radius: var(--borderRadiusXLarge);
    padding: 12px;
    color: var(--colorNeutralForeground2);
    background: color-mix(in srgb, var(--colorNeutralForeground1) 4%, transparent);
    text-align: left;
    cursor: pointer;
    transition:
      border-color var(--durationFaster, 120ms) var(--curveEasyEase, ease),
      background-color var(--durationFaster, 120ms) var(--curveEasyEase, ease);
  }

  .scheme-card:hover:not(:disabled) {
    background: color-mix(in srgb, var(--colorNeutralForeground1) 7%, transparent);
  }

  .scheme-card--selected {
    border-color: var(--colorBrandStroke1);
    background: color-mix(in srgb, var(--colorBrandBackground2) 44%, transparent);
  }

  .scheme-card:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }

  .scheme-preview {
    display: block;
    overflow: hidden;
    aspect-ratio: 16 / 9;
    border: 1px solid var(--cfmsPreviewBorder);
    border-radius: var(--borderRadiusLarge);
    background: var(--cfmsPreviewLightCanvas);
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.12);
  }

  .scheme-preview__bar { display: block; height: 24%; background: var(--cfmsPreviewLightChrome); }
  .scheme-preview__body { display: grid; height: 76%; grid-template-columns: 28% 1fr; gap: 8%; padding: 8%; background: var(--cfmsPreviewLightCanvas); }
  .scheme-preview__body span { border-radius: 999px; background: var(--cfmsPreviewLightLine); }
  .scheme-preview__body span:first-child { grid-row: 1 / 3; border-radius: 3px; background: var(--cfmsPreviewLightRail); }
  .scheme-preview--dark { background: var(--cfmsPreviewDarkCanvas); }
  .scheme-preview--dark .scheme-preview__bar { background: var(--cfmsPreviewDarkChrome); }
  .scheme-preview--dark .scheme-preview__body { background: var(--cfmsPreviewDarkContent); }
  .scheme-preview--dark .scheme-preview__body span { background: var(--cfmsPreviewDarkLine); }
  .scheme-preview--dark .scheme-preview__body span:first-child { background: var(--cfmsPreviewDarkChrome); }
  .scheme-preview--system {
    position: relative;
    isolation: isolate;
    border-color: var(--cfmsPreviewSystemBorder);
    background:
      radial-gradient(circle at 14% 12%, var(--cfmsPreviewSystemLightGlow), transparent 32%),
      radial-gradient(circle at 86% 88%, var(--cfmsPreviewSystemDarkGlow), transparent 36%),
      linear-gradient(
        135deg,
        var(--cfmsPreviewSystemLightStart) 0 38%,
        var(--cfmsPreviewSystemLightEnd) 43%,
        var(--cfmsPreviewSystemMiddleLight) 48%,
        var(--cfmsPreviewSystemMiddleDark) 53%,
        var(--cfmsPreviewSystemDarkStart) 58%,
        var(--cfmsPreviewSystemDarkEnd) 66% 100%
      );
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.18), inset 0 0 0 1px rgb(0 0 0 / 0.14);
  }
  .system-preview__orb {
    position: absolute;
    z-index: -1;
    border-radius: 999px;
    filter: blur(0.5px);
  }
  .system-preview__orb--light {
    width: 38%;
    aspect-ratio: 1;
    left: -10%;
    top: -32%;
    background: var(--cfmsPreviewSystemLightOrb);
  }
  .system-preview__orb--dark {
    width: 34%;
    aspect-ratio: 1;
    right: -7%;
    bottom: -35%;
    border: 1px solid var(--cfmsPreviewSystemOrbBorder);
    background: var(--cfmsPreviewSystemDarkOrb);
  }
  .system-preview__window {
    position: absolute;
    display: grid;
    grid-template-rows: 23% 1fr;
    width: 56%;
    height: 67%;
    overflow: hidden;
    border-radius: 0.32rem;
    transition: transform 180ms cubic-bezier(0.2, 0, 0, 1), box-shadow 180ms ease;
  }
  .system-preview__window--light {
    left: 7%;
    top: 12%;
    z-index: 1;
    border: 1px solid var(--cfmsPreviewWindowLightBorder);
    color: var(--cfmsPreviewWindowLightLine);
    background: var(--cfmsPreviewWindowLightBackground);
    box-shadow: 0 7px 16px rgb(25 34 44 / 0.2);
    transform: rotate(-2deg);
  }
  .system-preview__window--dark {
    right: 7%;
    bottom: 11%;
    z-index: 2;
    border: 1px solid var(--cfmsPreviewWindowDarkBorder);
    color: var(--cfmsPreviewWindowDarkLine);
    background: var(--cfmsPreviewWindowDarkBackground);
    box-shadow: 0 8px 18px rgb(0 0 0 / 0.38);
    transform: rotate(2deg);
  }
  .scheme-card:hover:not(:disabled) .system-preview__window--light { transform: translate(-2px, -1px) rotate(-2.5deg); }
  .scheme-card:hover:not(:disabled) .system-preview__window--dark { transform: translate(2px, 1px) rotate(2.5deg); }
  .system-preview__titlebar {
    display: flex;
    align-items: center;
    gap: 3px;
    padding-inline: 8%;
    background: color-mix(in srgb, currentColor 15%, transparent);
  }
  .system-preview__titlebar > span {
    width: 3px;
    aspect-ratio: 1;
    border-radius: 999px;
    background: currentColor;
  }
  .system-preview__content {
    display: grid;
    grid-template-columns: 28% 1fr;
    gap: 9%;
    padding: 9%;
  }
  .system-preview__rail { border-radius: 2px; background: color-mix(in srgb, currentColor 24%, transparent); }
  .system-preview__lines { display: grid; align-content: center; gap: 18%; }
  .system-preview__lines > span { height: 4px; border-radius: 999px; background: currentColor; }
  .system-preview__lines > span:last-child { width: 72%; }

  .scheme-card__meta {
    display: grid;
    min-width: 0;
    gap: 4px;
  }

  .scheme-card__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .scheme-card__title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
  }

  .scheme-card__radio {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--colorNeutralForeground3);
  }

  .scheme-card--selected .scheme-card__radio {
    color: var(--colorCompoundBrandForeground1);
  }

  .scheme-card__hint {
    color: var(--colorNeutralForeground3);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  @media (max-width: 680px) {
    .scheme-grid {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
    }

    .scheme-card {
      grid-template-columns: 108px minmax(0, 1fr);
      align-items: center;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .scheme-card,
    .system-preview__window {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .scheme-card {
      border-color: ButtonText;
      background: Canvas;
      color: CanvasText;
    }

    .scheme-card--selected {
      border-color: Highlight;
      outline: 1px solid Highlight;
    }
  }
</style>
