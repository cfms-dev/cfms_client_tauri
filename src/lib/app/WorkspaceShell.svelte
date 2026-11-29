<script lang="ts">
  import { canAccessAdministration } from '#lib/features/administration/permissions.ts';
  import type { Snippet } from 'svelte';
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import FluentButton from "#lib/shared/ui/FluentButton.svelte";
  import { goto } from '$app/navigation';
  import { _ as t } from 'svelte-i18n';
  import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
import { downloadStore } from "#lib/features/transfers/download-state.svelte.ts";
import { uploadStore } from "#lib/features/transfers/upload-state.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import { appLockStore } from '#lib/features/settings/app-lock.svelte.ts';
  import { canSetOwnAvatar } from '#lib/features/authentication/avatar-permissions.ts';
  import { clearAuthSession, disconnect, getDocument, loadUserPreference, setLockdown } from '#lib/api.ts';
  import { favoriteRecordsFromPreference, type FileRecord } from '#lib/features/files/file-preferences.ts';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import AvatarPreview from '#lib/features/authentication/AvatarPreview.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import LockdownControl from '#lib/features/authentication/LockdownControl.svelte';
  import EscalationControl from '#lib/features/authentication/EscalationControl.svelte';
  import EscalationCountdown from '#lib/features/authentication/EscalationCountdown.svelte';
  import ShortcutKeys from '#lib/shared/ui/ShortcutKeys.svelte';
  import UserAvatarPicker from '#lib/features/authentication/UserAvatarPicker.svelte';
  import ServerCertificateDialog from '#lib/features/connection/ServerCertificateDialog.svelte';
  import type { WorkspaceNavItem } from '#lib/features/files/explorer-types.ts';
  import {
    focusRovingItem,
    KEYBOARD_HELP_SHORTCUTS,
    openKeyboardShortcutHelp,
    registerKeyboardCommands,
  } from '#lib/shared/ui/keyboard.ts';
  import { supportsKeyboardShortcuts } from '#lib/shared/platform/platform.ts';
  import { shouldOfferConnectionReturn } from '#lib/app/public-utility-navigation.ts';
  import { transitionOutOfSession } from '#lib/app/session-exit.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

  let { children }: { children: Snippet } = $props();

  let drawerOpen = $state(false);
  let accountMenuOpen = $state(false);
  let accountCloseTimer: number | null = null;
  let accountActionBusy = $state(false);
  let lockdownBusy = $state(false);
  let showAvatarPicker = $state(false);
  let showServerCertificate = $state(false);
  let favorites = $state<FileRecord[]>([]);
  let favoritesLoading = $state(false);
  let loadedFavoriteScope = '';
  let routeReloadToken = $state(0);
  let accountTriggerElement = $state<HTMLButtonElement | null>(null);

  const showKeyboardShortcutEntry = supportsKeyboardShortcuts();

  const activeTaskCount = $derived(downloadStore.activeTasks.length + uploadStore.activeTasks.length);
  const accountDisplayName = $derived(
    authStore.displayName ?? authStore.username ?? $t('common.unknown'),
  );
  const connectedServerEndpoint = $derived(
    (serverStateStore.remoteAddress ?? '').trim().replace(/^wss?:\/\//i, '').replace(/\/+$/, ''),
  );
  const connectedServerLabel = $derived(
    serverStateStore.serverName?.trim() || connectedServerEndpoint || $t('common.unknown'),
  );
  const connectedServerTitle = $derived(
    connectedServerEndpoint && connectedServerEndpoint !== connectedServerLabel
      ? `${connectedServerLabel} (${connectedServerEndpoint})`
      : connectedServerLabel,
  );
  const certificateActionTooltip = $derived(
    connectedServerTitle
      ? `${$t('settings.connection.serverCertificate.viewAction')} · ${connectedServerTitle}`
      : $t('settings.connection.serverCertificate.viewAction'),
  );
  const isAdmin = $derived(canAccessAdministration(authStore.permissions));
  const canApplyLockdown = $derived(
    authStore.isLoggedIn
      && serverStateStore.connected
      && authStore.permissions.some((permission) =>
        permission === 'apply_lockdown'
      ),
  );
  const canChangeOwnAvatar = $derived(
    authStore.isLoggedIn && canSetOwnAvatar(authStore.permissions),
  );
  const canViewDiagnostics = $derived(
    serverStateStore.connected
      && authStore.isLoggedIn
      && authStore.permissions.includes('diagnostics'),
  );
  const canViewSchedules = $derived(
    serverStateStore.connected
      && authStore.isLoggedIn
      && authStore.permissions.includes('view_schedules'),
  );
  const isSettingsRoute = $derived(
    page.url.pathname === '/home/settings' || page.url.pathname.startsWith('/home/settings/'),
  );
  const showPublicUtilityClose = $derived(
    shouldOfferConnectionReturn(
      page.url.pathname,
      serverStateStore.connected,
      authStore.isLoggedIn,
    ),
  );

  const primaryNavigation = $derived<WorkspaceNavItem[]>([
    { id: 'home', label: $t('nav.home'), href: '/home/overview', icon: 'home', exact: true },
    { id: 'files', label: $t('workspace.fileManagement'), href: '/home/files', icon: 'folder', exact: true },
    { id: 'tasks', label: $t('workspace.transfers'), href: '/home/tasks', icon: 'cloudSync', badge: activeTaskCount, exact: true },
  ]);

  const bottomNavigation = $derived<WorkspaceNavItem[]>([
    ...(canViewSchedules
      ? [{ id: 'schedules', label: $t('workspace.schedules'), href: '/home/schedules', icon: 'calendarClock' as const, exact: true }]
      : []),
    ...(isAdmin
      ? [{ id: 'manage', label: $t('workspace.administration'), href: '/home/manage', icon: 'shieldSettings' as const }]
      : []),
    { id: 'settings', label: $t('workspace.settings'), href: '/home/settings', icon: 'settings' },
    ...(canViewDiagnostics
      ? [{ id: 'diagnostics', label: $t('workspace.diagnostics'), href: '/home/diagnostics', icon: 'bug' as const, exact: true }]
      : []),
    { id: 'about', label: $t('workspace.about'), href: '/home/about', icon: 'info' },
  ]);
  const navigationHasActiveItem = $derived(
    [...primaryNavigation, ...bottomNavigation].some((item) => isActive(item)),
  );

  const currentTitle = $derived.by(() => {
    const path = page.url.pathname;
    if (path === '/home/overview') return $t('nav.home');
    if (path === '/home/files') return $t('workspace.fileManagement');
    if (path === '/home/tasks') return $t('workspace.transfers');
    if (path === '/home/trash') return $t('workspace.recycleBin');
    if (path === '/home/manage') return $t('workspace.administration');
    if (path === '/home/schedules') return $t('workspace.schedules');
    if (path === '/home/diagnostics') return $t('workspace.diagnostics');
    if (path === '/home/about') return $t('workspace.about');
    if (path.startsWith('/home/settings')) return $t('workspace.settings');
    return $t('nav.home');
  });

  const favoriteFolders = $derived(favorites.filter((record) => record.type === 'directory'));

  $effect(() => {
    const scope = `${serverStateStore.remoteAddress ?? ''}:${authStore.userId ?? ''}`;
    const path = page.url.pathname;
    drawerOpen = false;
    accountMenuOpen = false;
    if (!authStore.isLoggedIn || !authStore.username || scope === loadedFavoriteScope) return;
    if (!path.startsWith('/home')) return;
    loadedFavoriteScope = scope;
    void refreshFavorites();
  });

  onMount(() => {
    const refresh = () => void refreshFavorites();
    window.addEventListener('cfms:favorites-changed', refresh);
    return () => window.removeEventListener('cfms:favorites-changed', refresh);
  });

  onMount(() => registerKeyboardCommands({
    id: 'public-utility.close',
    label: () => $t('connect.returnToConnection'),
    shortcuts: [{ key: 'Escape' }],
    scope: 'page',
    enabled: () => showPublicUtilityClose,
    allowInEditable: true,
    handler: closePublicUtility,
  }));

  async function refreshFavorites() {
    if (favoritesLoading || !authStore.isLoggedIn) return;
    favoritesLoading = true;
    try {
      favorites = favoriteRecordsFromPreference(await loadUserPreference());
    } catch {
      favorites = [];
    } finally {
      favoritesLoading = false;
    }
  }

  function isActive(item: WorkspaceNavItem) {
    const path = page.url.pathname;
    if (item.href.includes('?')) return `${path}${page.url.search}` === item.href;
    return item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
  }

  function navigationShortcut(item: WorkspaceNavItem) {
    if (item.id === 'home') return 'Control+1 Meta+1';
    if (item.id === 'files') return 'Control+2 Meta+2';
    if (item.id === 'tasks') return 'Control+3 Meta+3';
    if (item.id === 'settings') return 'Control+, Meta+,';
    return undefined;
  }

  async function navigate(href: string) {
    drawerOpen = false;
    await goto(href);
  }

  async function closePublicUtility() {
    drawerOpen = false;
    await goto('/connect');
  }

  async function openFavorite(record: FileRecord) {
    drawerOpen = false;
    if (record.type === 'directory') {
      const reloadFilesView = page.url.pathname === '/home/files';
      const params = new URLSearchParams({ folder: record.id, name: record.name });
      await goto(`/home/files?${params.toString()}`);
      if (reloadFilesView) routeReloadToken += 1;
      return;
    }
    try {
      await getDocument(record.id, record.name);
      notificationStore.success($t('home.downloadQueued', { values: { name: record.name } }));
    } catch (error) {
      notificationStore.error(formatUserFacingError(error));
    }
  }

  async function applyLockdown(nextStatus: boolean, reason?: string | null) {
    if (lockdownBusy) return;
    lockdownBusy = true;
    try {
      const state = await setLockdown(nextStatus, reason);
      serverStateStore.lockdown = state.status;
      serverStateStore.lockdownReason = state.reason;
      return true;
    } catch (error) {
      notificationStore.error(formatUserFacingError(error));
      return false;
    } finally {
      lockdownBusy = false;
    }
  }

  function lockApp() {
    closeAccountMenu();
    if (appLockStore.canLock) appLockStore.lock();
  }

  function openAvatarPicker(event: MouseEvent) {
    event.stopPropagation();
    closeAccountMenu();
    if (!canChangeOwnAvatar) return;
    showAvatarPicker = true;
  }

  function openServerCertificate() {
    closeAccountMenu();
    if (!serverStateStore.connected) return;
    showServerCertificate = true;
  }

  function openAccountMenu(focusFirst = false) {
    if (accountCloseTimer !== null) {
      window.clearTimeout(accountCloseTimer);
      accountCloseTimer = null;
    }
    accountMenuOpen = true;
    if (focusFirst) {
      void tick().then(() => {
        document.querySelector<HTMLElement>('.explorer-account-menu [data-menu-item]:not(:disabled)')
          ?.focus({ preventScroll: true });
      });
    }
  }

  function closeAccountMenu() {
    if (accountCloseTimer !== null) {
      window.clearTimeout(accountCloseTimer);
      accountCloseTimer = null;
    }
    accountMenuOpen = false;
  }

  function scheduleAccountMenuClose() {
    if (accountCloseTimer !== null) window.clearTimeout(accountCloseTimer);
    accountCloseTimer = window.setTimeout(() => {
      accountMenuOpen = false;
      accountCloseTimer = null;
    }, 180);
  }

  function handleAccountPointerEnter(event: PointerEvent) {
    if (event.pointerType === 'mouse') openAccountMenu();
  }

  function handleAccountPointerLeave(event: PointerEvent) {
    if (event.pointerType === 'mouse') scheduleAccountMenuClose();
  }

  function handleAccountFocusOut(event: FocusEvent) {
    if (!(event.currentTarget instanceof HTMLElement)) return;
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    closeAccountMenu();
  }

  function handleAccountTriggerKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    openAccountMenu(true);
  }

  function handleAccountMenuKeydown(event: KeyboardEvent) {
    const menu = event.currentTarget as HTMLElement;
    if (event.key === 'Tab') {
      closeAccountMenu();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAccountMenu();
      accountTriggerElement?.focus({ preventScroll: true });
      return;
    }
    focusRovingItem(event, menu, { selector: '[data-menu-item]', orientation: 'vertical' });
  }

  function handleNavigationKeydown(event: KeyboardEvent) {
    focusRovingItem(event, event.currentTarget as HTMLElement, {
      selector: '[data-nav-item]',
      orientation: 'vertical',
    });
  }

  async function handleLogout() {
    if (accountActionBusy) return;
    accountActionBusy = true;
    try {
      await transitionOutOfSession({
        clearLocalState: () => authStore.clear(),
        clearBackendState: clearAuthSession,
        navigate: () => goto('/login', { replaceState: true }),
      });
    } catch (error) {
      notificationStore.error(formatUserFacingError(error));
    } finally {
      accountActionBusy = false;
      accountMenuOpen = false;
    }
  }

  async function handleDisconnect() {
    if (accountActionBusy) return;
    accountActionBusy = true;
    try {
      await transitionOutOfSession({
        clearLocalState: () => {
          authStore.clear();
          serverStateStore.clear();
        },
        clearBackendState: disconnect,
        navigate: () => goto('/connect', { replaceState: true }),
      });
    } catch (error) {
      notificationStore.error(formatUserFacingError(error));
    } finally {
      accountActionBusy = false;
      accountMenuOpen = false;
    }
  }
</script>

<svelte:window
  onclick={closeAccountMenu}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      closeAccountMenu();
      drawerOpen = false;
    }
  }}
/>

<div class="explorer-shell">
  <header class="explorer-topbar" data-keyboard-region="toolbar">
    <div class="explorer-topbar-leading">
      <FluentButton appearance="subtle" iconOnly
        type="button"
        class="explorer-command-button explorer-mobile-menu"
        title={$t('workspace.toggleNavigation')}
        aria-label={$t('workspace.toggleNavigation')}
        aria-expanded={drawerOpen}
        onclick={(event) => { event.stopPropagation(); drawerOpen = !drawerOpen; }}
      >
        <Icon name="panelLeft" size="20px" />
      </FluentButton>

      {#if isSettingsRoute}
        <span class="explorer-route-title">{currentTitle}</span>
      {:else}
        <h1 class="explorer-route-title">{currentTitle}</h1>
      {/if}
    </div>

    <EscalationCountdown />

    {#if authStore.isLoggedIn}
    <div class="explorer-topbar-actions">
      <EscalationControl />
      {#if canApplyLockdown}
        <LockdownControl
          active={serverStateStore.lockdown}
          currentReason={serverStateStore.lockdownReason}
          busy={lockdownBusy}
          enableLabel={$t('lockdown.enableAction')}
          disableLabel={$t('lockdown.disableAction')}
          confirmLabel={$t('lockdown.confirmEnableAction')}
          cancelLabel={$t('common.cancel')}
          editLabel={$t('lockdown.editReasonAction')}
          reasonLabel={$t('lockdown.reasonLabel')}
          reasonPlaceholder={$t('lockdown.enableReasonPlaceholder')}
          remainingLabel={(count) => $t('lockdown.reasonCharactersRemaining', { values: { count } })}
          onToggle={applyLockdown}
        />
      {/if}

      <div
        class="explorer-account-wrap"
        role="group"
        onpointerenter={handleAccountPointerEnter}
        onpointerleave={handleAccountPointerLeave}
        onfocusin={() => openAccountMenu()}
        onfocusout={handleAccountFocusOut}
      >
        <button
          bind:this={accountTriggerElement}
          type="button"
          class="explorer-account-trigger"
          aria-label={$t('common.accountMenu')}
          aria-haspopup="menu"
          aria-expanded={accountMenuOpen}
          onclick={(event) => { event.stopPropagation(); openAccountMenu(true); }}
          onkeydown={handleAccountTriggerKeydown}
        >
          <span
            class="explorer-connection-dot"
            class:connected={serverStateStore.connected}
            aria-hidden="true"
          ></span>
          <strong>{accountDisplayName}</strong>
          {#if serverStateStore.revocation?.state === 'unknown'}
            <span role="img" aria-label={$t(`settings.connection.crlState.${serverStateStore.revocation.state}`)} title={$t(`settings.connection.crlState.${serverStateStore.revocation.state}`)} style="color: var(--colorStatusWarningForeground1)">
              <Icon name="warning" size="16px" />
            </span>
          {/if}
          <Icon name="chevronDown" size="16px" />
        </button>

        {#if accountMenuOpen}
          <div class="explorer-account-menu cfms-acrylic-surface cfms-account-surface" role="menu" tabindex="-1" onkeydown={handleAccountMenuKeydown}>
            <div class="explorer-account-body" role="presentation">
              <div class="explorer-account-summary" role="presentation">
                {#if canChangeOwnAvatar}
                  <button
                    data-menu-item
                    type="button"
                    class="explorer-account-avatar"
                    role="menuitem"
                    tabindex="-1"
                    title={$t('avatar.change')}
                    aria-label={$t('avatar.change')}
                    onclick={openAvatarPicker}
                  >
                    <AvatarPreview username={authStore.username ?? ''} avatarPath={authStore.avatarPath} size={42} />
                    <span class="explorer-account-avatar-edit" aria-hidden="true">
                      <Icon name="edit" size="11px" />
                    </span>
                  </button>
                {:else}
                  <div class="explorer-account-avatar" aria-hidden="true">
                    <AvatarPreview username={authStore.username ?? ''} avatarPath={authStore.avatarPath} size={42} />
                  </div>
                {/if}
                <span class="explorer-account-identity">
                  <strong>{accountDisplayName}</strong>
                  <small>{authStore.username ?? $t('common.unknown')}</small>
                </span>
                {#if serverStateStore.connected || appLockStore.canLock}
                  <div class="explorer-account-tools" role="presentation">
                    {#if serverStateStore.connected}
                      <button
                        data-menu-item
                        type="button"
                        class="explorer-account-tool"
                        role="menuitem"
                        tabindex="-1"
                        title={certificateActionTooltip}
                        aria-label={$t('settings.connection.serverCertificate.viewAction')}
                        onclick={openServerCertificate}
                      >
                        <Icon name="certificate" size="17px" />
                        {#if serverStateStore.revocation?.state === 'unknown'}
                          <span class="explorer-account-tool-badge" aria-hidden="true"></span>
                        {/if}
                      </button>
                    {/if}
                    {#if appLockStore.canLock}
                      <button
                        data-menu-item
                        type="button"
                        class="explorer-account-tool"
                        role="menuitem"
                        tabindex="-1"
                        title={$t('appLock.lockNow')}
                        aria-label={$t('appLock.lockNow')}
                        aria-keyshortcuts="Control+L Meta+L"
                        onclick={lockApp}
                      >
                        <Icon name="lockClosed" size="17px" />
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>

              <button
                data-menu-item
                type="button"
                class="explorer-account-primary"
                role="menuitem"
                tabindex="-1"
                onclick={() => { closeAccountMenu(); void goto('/home/settings/account'); }}
              >
                <Icon name="contactCard" size="18px" />
                <span class="explorer-account-primary__label">{$t('settings.account.title')}</span>
                <span class="explorer-account-primary__arrow" aria-hidden="true">
                  <Icon name="chevronRight" size="14px" />
                </span>
              </button>
            </div>

            <div class="explorer-account-footer" role="presentation">
              <button
                data-menu-item
                type="button"
                class="explorer-account-footer-action"
                role="menuitem"
                tabindex="-1"
                disabled={accountActionBusy}
                onclick={handleLogout}
              >
                <Icon name="arrowExit" size="16px" />
                <span>{$t('lockdown.logout')}</span>
              </button>
              <button
                data-menu-item
                type="button"
                class="explorer-account-footer-action"
                role="menuitem"
                tabindex="-1"
                disabled={accountActionBusy}
                onclick={handleDisconnect}
              >
                <Icon name="plugDisconnected" size="16px" />
                <span>{$t('lockdown.disconnect')}</span>
              </button>
            </div>
          </div>
        {/if}
      </div>
    </div>
    {:else if showPublicUtilityClose}
      <FluentButton
        appearance="subtle"
        iconOnly
        data-fluent-owner="workspace-public-utility-close"
        class="explorer-public-utility-close"
        title={$t('connect.returnToConnection')}
        aria-label={$t('connect.returnToConnection')}
        aria-keyshortcuts="Escape"
        onclick={closePublicUtility}
      >
        <Icon name="dismiss" size="20px" />
      </FluentButton>
    {/if}
  </header>

  <div class="explorer-workspace">
    {#if drawerOpen}
      <button class="explorer-drawer-scrim" aria-label={$t('common.close')} onclick={() => (drawerOpen = false)}></button>
    {/if}

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside class="explorer-navigation" class:explorer-navigation--open={drawerOpen} aria-label={$t('workspace.navigation')} data-keyboard-region="navigation" onkeydown={handleNavigationKeydown}>
      <nav class="explorer-navigation-main">
        {#if authStore.isLoggedIn}
        {#each primaryNavigation as item (item.id)}
          <button data-nav-item tabindex={isActive(item) || (!navigationHasActiveItem && item.id === 'home') ? 0 : -1} class="explorer-nav-item" class:explorer-nav-item--active={isActive(item)} aria-current={isActive(item) ? 'page' : undefined} aria-keyshortcuts={navigationShortcut(item)} onclick={() => navigate(item.href)}>
            <Icon name={item.icon} size="19px" />
            <span>{item.label}</span>
            {#if item.badge}
              <span class="explorer-nav-badge">{item.badge > 99 ? '99+' : item.badge}</span>
            {/if}
          </button>
        {/each}

        <div class="explorer-nav-section">
          <p class="explorer-nav-section-title">{$t('workspace.pinned')}</p>
          {#if favoritesLoading && favoriteFolders.length === 0}
            <div class="explorer-nav-loading"><ProgressRing size={16} strokeWidth={2.2} label={$t('common.loading')} /></div>
          {:else if favoriteFolders.length === 0}
            <p class="explorer-nav-empty">{$t('workspace.noFavorites')}</p>
          {:else}
            {#each favoriteFolders as favorite (`${favorite.type}:${favorite.id}`)}
              <button data-nav-item tabindex="-1" class="explorer-nav-item explorer-nav-favorite" title={favorite.name} onclick={() => openFavorite(favorite)}>
                <Icon name="folder" size="18px" />
                <span>{favorite.name}</span>
              </button>
            {/each}
          {/if}
        </div>
        {/if}
      </nav>

      {#if showKeyboardShortcutEntry}
        <button
          data-nav-item
          type="button"
          tabindex="-1"
          class="explorer-nav-item explorer-keyboard-shortcuts"
          aria-keyshortcuts="Control+/ Meta+/"
          onclick={openKeyboardShortcutHelp}
        >
          <Icon name="keyboard" size="19px" /><span>{$t('keyboard.openHelp')}</span>
          <ShortcutKeys shortcuts={KEYBOARD_HELP_SHORTCUTS} compact />
        </button>
      {/if}

      <nav class="explorer-navigation-bottom">
        {#each bottomNavigation as item (item.id)}
          <button data-nav-item tabindex={isActive(item) ? 0 : -1} class="explorer-nav-item" class:explorer-nav-item--active={isActive(item)} aria-current={isActive(item) ? 'page' : undefined} aria-keyshortcuts={navigationShortcut(item)} onclick={() => navigate(item.href)}>
            <Icon name={item.icon} size="19px" /><span>{item.label}</span>
          </button>
        {/each}

      </nav>
    </aside>

    <main
      id="workspace-main-content"
      class="explorer-content"
      data-keyboard-region="main"
      data-programmatic-focus="true"
      tabindex="-1"
    >
      {#key routeReloadToken}
        <div class="explorer-route-view">
          {@render children()}
        </div>
      {/key}
    </main>
  </div>
</div>

{#if showAvatarPicker && canChangeOwnAvatar}
  <UserAvatarPicker onClose={() => (showAvatarPicker = false)} />
{/if}

{#if showServerCertificate}
  <ServerCertificateDialog onClose={() => (showServerCertificate = false)} />
{/if}

<style>
  .explorer-shell {
    display: flex;
    height: 100%;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
  }

  .explorer-topbar {
    position: relative;
    z-index: 45;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    min-height: 48px;
    align-items: center;
    gap: 0.65rem;
    border-bottom: 1px solid var(--explorer-border);
    padding: 0.35rem 0.7rem;
  }

  /* Keep the blur off the header itself: backdrop-filter makes fixed dialogs
     inside toolbar controls position against the header instead of the viewport. */
  .explorer-topbar::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background: var(--colorNeutralBackground2);
  }

  .explorer-topbar-leading { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .explorer-topbar:has(:global(.lockdown-reason-entry)) { grid-template-columns: minmax(0, 1fr) auto; }
  .explorer-topbar:has(:global(.lockdown-reason-entry)) .explorer-topbar-actions { grid-column: 2; grid-row: 1; }
  .explorer-topbar:has(:global(.lockdown-reason-entry)) :global(.escalation-countdown) { grid-column: 1 / -1; grid-row: 2; }
  .explorer-topbar :global(.explorer-mobile-menu) { display: none; width: 34px; padding: 0; }
  .explorer-route-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--explorer-text); font-family: var(--font-md3-sans); font-size: 0.9rem; font-weight: 600; }
  .explorer-topbar-actions { grid-column: 3; justify-self: end; display: flex; align-items: center; gap: 0.4rem; }
  .explorer-topbar :global(.explorer-public-utility-close) {
    grid-column: 3;
    justify-self: end;
    margin-left: auto;
  }
  .explorer-account-wrap { position: relative; }
  .explorer-account-wrap::after { position: absolute; top: 100%; right: 0; left: 0; height: 0.45rem; content: ''; }
  .explorer-account-trigger { display: flex; max-width: 230px; align-items: center; gap: 0.55rem; border: 1px solid transparent; border-radius: 999px; padding: 0.3rem 0.5rem; color: var(--explorer-text); font-family: var(--font-md3-sans); text-align: left; transition: background 120ms ease, border-color 120ms ease; }
  .explorer-account-trigger:hover { border-color: var(--explorer-border); background: var(--explorer-surface-hover); }
  .explorer-account-trigger > strong { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; font-weight: 600; }
  .explorer-connection-dot { width: 8px; height: 8px; flex: none; border-radius: 999px; background: var(--explorer-danger); box-shadow: 0 0 0 3px color-mix(in srgb, var(--explorer-danger) 15%, transparent); }
  .explorer-connection-dot.connected { background: var(--explorer-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--explorer-success) 15%, transparent); }
  .explorer-account-menu { position: absolute; top: calc(100% + 0.45rem); right: 0; z-index: 80; display: grid; width: 268px; overflow: hidden; padding: 0; animation: menu-enter 120ms ease-out both; }
  .explorer-account-menu button { display: flex; align-items: center; gap: 0.6rem; border-radius: var(--borderRadiusMedium); padding: 0.5rem 0.6rem; color: var(--explorer-text); font-size: 0.8rem; text-align: left; transition: background-color 110ms ease, color 110ms ease; }
  .explorer-account-menu button:hover:not(:disabled) { background: var(--explorer-surface-hover); }
  .explorer-account-menu button:disabled { opacity: 0.45; }
  .explorer-account-body { display: grid; gap: 0.35rem; padding: 0.7rem 0.5rem 0.5rem; }
  .explorer-account-summary { display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: center; gap: 0.7rem; padding: 0.2rem 0.35rem 0.35rem; }
  .explorer-account-menu .explorer-account-avatar { position: relative; display: grid; width: 42px; height: 42px; place-items: center; overflow: visible; border-radius: 999px; padding: 0; transition: transform 140ms ease, box-shadow 140ms ease; }
  .explorer-account-menu button.explorer-account-avatar:hover { transform: scale(1.04); box-shadow: 0 0 0 3px color-mix(in srgb, var(--explorer-accent) 22%, transparent); }
  .explorer-account-avatar-edit { position: absolute; right: -2px; bottom: -2px; display: grid; width: 17px; height: 17px; place-items: center; border: 2px solid var(--explorer-surface-raised); border-radius: 999px; color: var(--colorNeutralForegroundOnBrand); background: var(--colorBrandBackground); }
  .explorer-account-avatar-edit:hover { background: var(--colorBrandBackgroundHover); }
  .explorer-account-avatar-edit:active { background: var(--colorBrandBackgroundPressed); }
  .explorer-account-identity { display: grid; min-width: 0; gap: 1px; }
  .explorer-account-identity strong, .explorer-account-identity small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .explorer-account-identity strong { font-size: 0.85rem; font-weight: 600; line-height: 1.25; }
  .explorer-account-identity small { color: var(--explorer-text-muted); font-size: 0.72rem; line-height: 1.3; }
  .explorer-account-tools { display: inline-flex; align-items: center; gap: 2px; }
  .explorer-account-menu .explorer-account-tool { position: relative; width: 32px; height: 32px; justify-content: center; padding: 0; border-radius: var(--borderRadiusMedium); color: var(--explorer-text-muted); }
  .explorer-account-menu .explorer-account-tool:hover:not(:disabled) { color: var(--explorer-text); }
  .explorer-account-tool-badge { position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 999px; background: var(--colorStatusWarningForeground1); }
  .explorer-account-menu .explorer-account-primary { width: 100%; padding: 0.5rem 0.65rem; }
  .explorer-account-primary__label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .explorer-account-primary__arrow { display: inline-flex; flex: none; color: var(--explorer-text-muted); }
  .explorer-account-footer { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--colorNeutralStroke2); background: color-mix(in srgb, var(--colorNeutralBackground3) 55%, transparent); }
  .explorer-account-menu .explorer-account-footer-action { min-height: 40px; justify-content: center; gap: 0.45rem; border-radius: 0; padding: 0.55rem 0.5rem; font-size: 0.78rem; white-space: nowrap; }
  .explorer-account-menu .explorer-account-footer-action + .explorer-account-footer-action { border-inline-start: 1px solid var(--colorNeutralStroke2); }
  .explorer-workspace { position: relative; display: flex; flex: 1; min-height: 0; }
  .explorer-navigation { z-index: 35; display: flex; width: 244px; min-width: 244px; flex-direction: column; border-right: 1px solid var(--explorer-border); padding: 0.55rem; background: var(--explorer-surface); }
  :global(html[data-window-backdrop="mica"]) .explorer-topbar::before,
  :global(html[data-window-backdrop="mica"]) .explorer-navigation,
  :global(html[data-window-backdrop="mica"]) .explorer-content { background: transparent; }
  @media (max-width: 820px) { :global(html[data-window-backdrop="mica"]) .explorer-navigation { background: var(--cfms-acrylic); } }
  .explorer-navigation-main { min-height: 0; flex: 1; overflow-y: auto; }
  .explorer-navigation-bottom { display: grid; gap: 0.1rem; border-top: 1px solid var(--explorer-border); padding-top: 0.45rem; }
  .explorer-nav-item { position: relative; display: grid; width: 100%; min-height: 36px; grid-template-columns: 24px minmax(0, 1fr) auto; align-items: center; gap: 0.45rem; border-radius: var(--explorer-radius-small); padding: 0.35rem 0.55rem; color: var(--explorer-text); font-size: 0.79rem; text-align: left; transition: background 100ms ease; }
  .explorer-nav-item:hover { background: var(--explorer-surface-hover); }
  .explorer-nav-item--active { background: var(--explorer-surface-selected); }
  .explorer-nav-item--active::before { position: absolute; top: 9px; bottom: 9px; left: 2px; width: 3px; border-radius: 3px; background: var(--explorer-accent); content: ''; }
  .explorer-nav-item span:nth-child(2) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .explorer-nav-badge { min-width: 19px; border-radius: 999px; padding: 0.08rem 0.35rem; color: var(--explorer-text); background: var(--explorer-accent-soft); font-size: 0.65rem; text-align: center; }
  .explorer-nav-section { margin-top: 0.65rem; border-top: 1px solid var(--explorer-border); padding-top: 0.65rem; }
  .explorer-nav-section-title { padding: 0 0.55rem 0.35rem; color: var(--explorer-text-muted); font-size: 0.68rem; font-weight: 600; text-transform: none; letter-spacing: normal; }
  .explorer-nav-favorite { color: var(--explorer-text-muted); }
  .explorer-nav-favorite :global(.cfms-icon) { color: var(--explorer-folder); }
  .explorer-nav-empty { padding: 0.3rem 0.55rem; color: var(--explorer-text-muted); font-size: 0.7rem; line-height: 1.4; }
  .explorer-nav-loading { padding: 0.5rem; }
  .explorer-content { position: relative; min-width: 0; flex: 1; overflow: hidden; background: var(--colorNeutralBackground1); }
  .explorer-route-view { height: 100%; min-height: 0; overflow-y: auto; container-type: inline-size; animation: route-enter 160ms ease-out; }
  .explorer-drawer-scrim { display: none; }

  @media (forced-colors: active) {
    .explorer-topbar::before,
    .explorer-navigation,
    .explorer-content { background: Canvas !important; }
  }

  @keyframes route-enter { from { opacity: 0; } to { opacity: 1; } }
  @keyframes menu-enter { from { opacity: 0; transform: translateY(-4px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }

  @media (max-width: 820px) {
    .explorer-topbar :global(.explorer-mobile-menu) { display: inline-flex; }
    .explorer-navigation {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: min(86vw, 320px);
      min-width: min(86vw, 320px);
      transform: translateX(-102%);
      border-right-color: var(--explorer-border-strong);
      border-radius: 0 12px 12px 0;
      padding: 0.75rem 0.7rem max(0.75rem, var(--safe-area-bottom));
      background: var(--cfms-acrylic);
      box-shadow: var(--shadow64);
      -webkit-backdrop-filter: var(--cfms-material-filter);
      backdrop-filter: var(--cfms-material-filter);
      transition: transform 220ms var(--motion-easing-emphasized-decelerate);
    }
    .explorer-navigation--open { transform: translateX(0); }
    .explorer-navigation-main { padding-block: 0.1rem; }
    .explorer-navigation-bottom { gap: 0.2rem; padding-top: 0.6rem; }
    .explorer-nav-item {
      min-height: 48px;
      gap: 0.7rem;
      border-radius: var(--borderRadiusXLarge);
      padding: 0.65rem 0.75rem;
      font-size: 0.84rem;
      touch-action: manipulation;
      transition: background 120ms ease, transform 120ms ease;
    }
    .explorer-nav-item--active::before { top: 12px; bottom: 12px; left: 3px; }
    .explorer-nav-section { margin-top: 0.8rem; padding-top: 0.75rem; }
    .explorer-nav-section-title { padding: 0 0.75rem 0.45rem; }
    .explorer-drawer-scrim {
      position: absolute;
      inset: 0;
      z-index: 34;
      display: block;
      border: 0;
      background: rgba(0, 0, 0, 0.42);
      animation: drawer-scrim-in 180ms ease-out both;
    }

    @media (hover: none) {
      .explorer-nav-item:active { transform: scale(0.985); }
    }
  }

  @keyframes drawer-scrim-in { from { opacity: 0; } to { opacity: 1; } }

  @media (max-width: 800px) {
    .explorer-topbar { grid-template-columns: minmax(0, 1fr) auto; }
    .explorer-topbar-actions, .explorer-topbar :global(.explorer-public-utility-close) { grid-column: 2; grid-row: 1; }
  }

  @media (max-width: 540px) {
    .explorer-topbar { min-height: 44px; padding-inline: 0.45rem; }
    .explorer-account-trigger > strong { display: none; }
    .explorer-account-trigger { padding-inline: 0.45rem; }
    .explorer-route-title { font-size: 0.82rem; }
  }

  @media (pointer: coarse) {
    .explorer-account-trigger,
    .explorer-account-menu button,
    .explorer-topbar-actions :global(button) { min-height: 44px; min-width: 44px; }
    .explorer-account-menu .explorer-account-tool { width: 44px; height: 44px; }
    .explorer-topbar :global(.explorer-mobile-menu) { min-width: 44px; min-height: 44px; }
  }
  @media (forced-colors: active) {
    .explorer-navigation { box-shadow: none; }
    .explorer-account-footer { background: Canvas; }
  }
</style>
