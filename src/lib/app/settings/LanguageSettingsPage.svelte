<script lang="ts">
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import { getLocale } from '#lib/api.ts';
  import { normalizeLocale, setAppLocale, type AppLocale } from '#lib/shared/i18n.ts';
  import { createAutoSave } from '#lib/features/settings/settings-autosave.svelte.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';
  import { focusRovingItem } from '#lib/shared/ui/keyboard.ts';

  const languages: Array<{ value: AppLocale; labelKey: string }> = [
    { value: 'zh_CN', labelKey: 'settings.language.chinese' },
    { value: 'en', labelKey: 'settings.language.english' },
  ];

  let language = $state<AppLocale>('zh_CN');
  let loading = $state(true);
  let error = $state<string | null>(null);
  const autoSave = createAutoSave({
    onError: (message) => {
      error = message;
    },
  });

  const selectedLanguageLabel = $derived(
    $t(languages.find((item) => item.value === language)?.labelKey ?? 'settings.language.chinese'),
  );

  $effect(() => {
    if (!error) return;
    notificationStore.error(error);
    error = null;
  });

  onMount(async () => {
    try {
      language = normalizeLocale(await getLocale());
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      loading = false;
    }
  });

  function selectLanguage(nextLanguage: AppLocale) {
    if (loading || nextLanguage === language) return;
    language = nextLanguage;
    error = null;
    void autoSave.run(async () => {
      language = await setAppLocale(nextLanguage);
    });
  }

  function resetLanguage() {
    selectLanguage('zh_CN');
  }

  function handleLanguageKeydown(event: KeyboardEvent) {
    const next = focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-radio-item]',
      orientation: 'both',
    });
    next?.click();
  }
</script>

<div class="workspace-page settings-page-shell">
  <SettingsPageHeader
    title={$t('settings.language.title')}
    description={$t('settings.language.description')}
    icon="localLanguageGlobe"
    resetDisabled={loading}
    onReset={resetLanguage}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="language-display-heading">
      <div class="settings-section-heading">
        <h2 id="language-display-heading">{$t('settings.language.display')}</h2>
        <p>{$t('settings.language.current', { values: { language: selectedLanguageLabel } })}</p>
      </div>

      <div
        class="settings-radio-list"
        role="radiogroup"
        tabindex="-1"
        aria-label={$t('settings.language.display')}
        onkeydown={handleLanguageKeydown}
      >
        {#each languages as option}
          <button
            data-radio-item
            type="button"
            role="radio"
            aria-checked={language === option.value}
            tabindex={language === option.value ? 0 : -1}
            class="settings-radio-row"
            disabled={loading}
            onclick={() => selectLanguage(option.value)}
          >
            <span class="settings-radio-row__indicator" aria-hidden="true">
              <Icon name={language === option.value ? 'radioButton' : 'circle'} filled={language === option.value} size="20px" />
            </span>
            <span class="settings-radio-row__copy">
              <span class="settings-radio-row__title">{$t(option.labelKey)}</span>
            </span>
          </button>
        {/each}
      </div>

      <p class="settings-footnote">
        {$t('settings.language.restart')}
      </p>
    </section>
  </div>
</div>
