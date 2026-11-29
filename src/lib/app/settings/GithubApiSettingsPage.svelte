<script lang="ts">
  import MdOutlinedField from '#lib/shared/ui/MdOutlinedField.svelte';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { onMount } from 'svelte';
  import { openUrl } from '#lib/shared/platform/native-opener.ts';
  import { _ as t } from 'svelte-i18n';
  import {
    deleteGithubToken,
    getGithubAuthStatus,
    saveGithubToken,
    type GithubAuthMode,
  } from '#lib/api.ts';
  import { resetGithubAuthNotice } from '#lib/features/updates/github-auth-notices.ts';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import Icon from '#lib/shared/ui/Icon.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';

  const tokenGuideUrl = 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token';
  const rateLimitsUrl = 'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api';

  let mode = $state<GithubAuthMode>('none');
  let token = $state('');
  let loading = $state(true);
  let busy = $state(false);

  const canSave = $derived(!loading && !busy && mode !== 'unavailable' && token.trim().length > 0);
  const canRemove = $derived(!loading && !busy && (mode === 'configured' || mode === 'needs_attention'));
  const stateIcon = $derived(mode === 'configured' ? 'shieldCheckmark' : mode === 'needs_attention' ? 'warning' : mode === 'unavailable' ? 'questionCircle' : 'info');

  onMount(() => {
    void refreshStatus();
  });

  async function refreshStatus() {
    loading = true;
    try {
      mode = (await getGithubAuthStatus()).mode;
    } catch {
      mode = 'unavailable';
    } finally {
      loading = false;
    }
  }

  async function saveToken() {
    if (!canSave) return;
    busy = true;
    try {
      await saveGithubToken(token.trim());
      token = '';
      mode = 'configured';
      resetGithubAuthNotice();
      notificationStore.success($t('settings.githubApi.saved'));
    } catch {
      await refreshStatus();
      notificationStore.error($t('settings.githubApi.saveFailed'));
    } finally {
      busy = false;
    }
  }

  async function removeToken() {
    if (!canRemove) return;
    busy = true;
    try {
      await deleteGithubToken();
      token = '';
      mode = 'none';
      resetGithubAuthNotice();
      notificationStore.success($t('settings.githubApi.removed'));
    } catch {
      await refreshStatus();
      notificationStore.error($t('settings.githubApi.removeFailed'));
    } finally {
      busy = false;
    }
  }

  async function openDocumentation(url: string) {
    try {
      await openUrl(url);
    } catch {
      notificationStore.error($t('settings.githubApi.docsOpenFailed'));
    }
  }
</script>

<div class="workspace-page settings-page-shell github-api-page">
  <SettingsPageHeader
    title={$t('settings.githubApi.title')}
    description={$t('settings.githubApi.description')}
    icon="dataPie"
    onRefresh={refreshStatus}
    refreshDisabled={loading || busy}
  />

  <div class="settings-section-list">
    <section class="settings-section" aria-labelledby="github-api-status-title">
      <div class="settings-section-heading">
        <h2 id="github-api-status-title">{$t('settings.githubApi.statusTitle')}</h2>
        <p>{$t('settings.githubApi.purpose')}</p>
      </div>

      <div
        class="settings-callout"
        class:settings-callout--success={mode === 'configured'}
        class:settings-callout--warning={mode === 'needs_attention'}
        role="status"
        aria-live="polite"
        aria-busy={loading}
      >
        <span class="settings-callout__icon" aria-hidden="true">
          <Icon name={stateIcon} size="20px" />
        </span>
        <div class="settings-callout__copy">
          <strong class="settings-callout__title">{$t(`settings.githubApi.status.${loading ? 'checking' : mode}`)}</strong>
          <span>{$t(`settings.githubApi.statusHint.${loading ? 'checking' : mode}`)}</span>
        </div>
      </div>
    </section>

    <section class="settings-section" aria-labelledby="github-api-token-title">
      <div class="settings-section-heading">
        <h2 id="github-api-token-title">{$t('settings.githubApi.tokenTitle')}</h2>
        <p>{$t('settings.githubApi.tokenHint')}</p>
      </div>

      <form class="credential-form" onsubmit={(event) => { event.preventDefault(); void saveToken(); }}>
        <MdOutlinedField inputId="github-api-token" label={$t('settings.githubApi.tokenLabel')} disabled={loading || busy || mode === 'unavailable'}>
          <input
            data-focus-ring="delegated"
            class="cfms-native-field"
            id="github-api-token"
            type="password"
            autocomplete="new-password"
            autocapitalize="none"
            spellcheck="false"
            placeholder={$t('settings.githubApi.tokenPlaceholder')}
            bind:value={token}
            disabled={loading || busy || mode === 'unavailable'}
          />
        </MdOutlinedField>
        <div class="credential-actions">
          <FluentButton
            type="submit"
            disabled={!canSave}
            appearance="primary"
          >
            <Icon name="checkmark" size="16px" />
            {$t(mode === 'none' ? 'settings.githubApi.save' : 'settings.githubApi.replace')}
          </FluentButton>
          {#if mode === 'configured' || mode === 'needs_attention'}
            <FluentButton
              type="button"
              onclick={removeToken}
              disabled={!canRemove}
              appearance="subtle"
              tone="danger"
            >
              <Icon name="delete" size="16px" />
              {$t('settings.githubApi.remove')}
            </FluentButton>
          {/if}
        </div>
      </form>
    </section>

    <section class="settings-section">
      <div class="github-api-guidance">
        <p class="settings-footnote">{$t('settings.githubApi.rateLimitHint')}</p>
        <p class="settings-footnote">{$t('settings.githubApi.permissionsHint')}</p>
      </div>
      <div class="documentation-links">
        <a href={tokenGuideUrl} target="_blank" rel="noopener noreferrer" onclick={(event) => { event.preventDefault(); void openDocumentation(tokenGuideUrl); }}>
          {$t('settings.githubApi.createTokenLink')}
        </a>
        <a href={rateLimitsUrl} target="_blank" rel="noopener noreferrer" onclick={(event) => { event.preventDefault(); void openDocumentation(rateLimitsUrl); }}>
          {$t('settings.githubApi.rateLimitsLink')}
        </a>
      </div>
    </section>
  </div>
</div>

<style>
  .credential-form {
    display: grid;
    justify-items: start;
    gap: 12px;
    padding-top: var(--cfms-field-label-offset);
  }

  .credential-form > :global(.cfms-field) {
    width: min(100%, 30rem);
  }

  .credential-form input {
    width: 100%;
  }

  .credential-form input:is(:disabled, [disabled]) {
    opacity: 0.55;
  }

  .credential-actions,
  .documentation-links {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .github-api-guidance {
    display: grid;
    gap: 6px;
  }

  .documentation-links {
    gap: 20px;
  }

  .documentation-links a {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    color: var(--colorBrandForegroundLink);
    font: 500 12px/16px var(--fontFamilyBase);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }

  .documentation-links a:hover {
    color: var(--colorBrandForegroundLinkHover);
    text-decoration-thickness: 2px;
  }

  .documentation-links a:focus-visible {
    outline-offset: 2px;
  }

  @media (pointer: coarse) {
    .documentation-links a {
      min-height: 44px;
    }
  }
</style>
