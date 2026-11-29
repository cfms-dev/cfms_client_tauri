<script lang="ts">
  import { onMount } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import {
    deleteManagedAuthKeys,
    getUserAuthentication,
    inspectManagedAuthKeys,
    type ManagedAuthKeyBackend,
    type ManagedAuthKeyInspection,
    type UserAuthentication,
  } from '#lib/api.ts';
  import { authStore } from '#lib/features/authentication/auth-state.svelte.ts';
  import { canReadAuthentication } from '#lib/features/authentication/auth-permissions.ts';
  import { shortKeyIdentity } from '#lib/features/authentication/auth-policy-editor.ts';
  import {
    classifyManagedKeys,
    filterManagedKeys,
    toDeleteTargets,
    type ManagedKeyFilter,
    type ManagedKeyHealthStatus,
    type ManagedKeyItem,
    type ManagedKeyServerVerificationState,
  } from '#lib/features/authentication/managed-keys.ts';
  import { publicKeyError } from '#lib/features/authentication/public-key-errors.ts';
  import RemoveManagedKeysDialog from '#lib/features/authentication/RemoveManagedKeysDialog.svelte';
  import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
  import { formatDate } from '#lib/shared/format/values.ts';
  import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  import MdCheckbox from '#lib/shared/ui/MdCheckbox.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import SettingsPageHeader from '#lib/shared/ui/SettingsPageHeader.svelte';

  let inspection = $state<ManagedAuthKeyInspection | null>(null);
  let serverInventory = $state<UserAuthentication | null>(null);
  let serverVerification = $state<ManagedKeyServerVerificationState>('signed_out');
  let loading = $state(true);
  let loadError = $state('');
  let deleting = $state(false);
  let activeFilter = $state<ManagedKeyFilter>('all');
  let selectedIds = $state<Set<string>>(new Set());
  let pendingDeleteKeys = $state<ManagedKeyItem[]>([]);
  let copiedKeyId = $state<string | null>(null);
  let loadSeq = 0;

  const allItems = $derived.by<ManagedKeyItem[]>(() => {
    if (!inspection) return [];
    return classifyManagedKeys(inspection, {
      connected: serverStateStore.connected,
      isLoggedIn: authStore.isLoggedIn,
      serverVerification,
      serverInventory,
    });
  });

  const cleanupItems = $derived(allItems.filter((item) => item.recommendedCleanup));
  const currentServerItems = $derived(
    allItems.filter((item) => item.indexed && item.matchesCurrentServer),
  );
  const otherItems = $derived(
    allItems.filter(
      (item) =>
        item.status === 'other_server'
        || item.status === 'other_account'
        || item.status === 'unverified',
    ),
  );

  const visibleFilters = $derived.by<Array<{ id: ManagedKeyFilter; count: number }>>(() => {
    const filters: Array<{ id: ManagedKeyFilter; count: number }> = [
      { id: 'all', count: allItems.length },
      { id: 'cleanup', count: cleanupItems.length },
    ];
    if (serverStateStore.connected) {
      filters.push({ id: 'current_server', count: currentServerItems.length });
    }
    filters.push({ id: 'other', count: otherItems.length });
    return filters;
  });

  const visibleItems = $derived(filterManagedKeys(allItems, activeFilter));
  const selectedItems = $derived(allItems.filter((item) => selectedIds.has(item.keyId)));
  const visibleSelectedCount = $derived(
    visibleItems.filter((item) => selectedIds.has(item.keyId)).length,
  );
  const allVisibleSelected = $derived(
    visibleItems.length > 0 && visibleSelectedCount === visibleItems.length,
  );
  const someVisibleSelected = $derived(
    visibleSelectedCount > 0 && visibleSelectedCount < visibleItems.length,
  );

  const storageStatusMeta = $derived.by<{
    icon: IconName;
    tone: 'ready' | 'warning';
    title: string;
    detail: string;
  }>(() => {
    if (!inspection || !inspection.storageAvailable) {
      return {
        icon: 'warning',
        tone: 'warning',
        title: $t('settings.managedKeys.storageStatus.unavailableTitle'),
        detail: $t('settings.managedKeys.storageStatus.unavailableDetail'),
      };
    }
    if (inspection.hardwareBacked) {
      return {
        icon: 'vault',
        tone: 'ready',
        title: $t('settings.managedKeys.storageStatus.hardwareTitle'),
        detail: $t('settings.managedKeys.storageStatus.hardwareDetail'),
      };
    }
    return {
      icon: 'lockClosedKey',
      tone: 'ready',
      title: $t('settings.managedKeys.storageStatus.osStoreTitle'),
      detail: $t('settings.managedKeys.storageStatus.osStoreDetail'),
    };
  });

  onMount(() => {
    void refresh();
  });

  $effect(() => {
    if (!serverStateStore.connected && activeFilter === 'current_server') {
      activeFilter = 'all';
    }
  });

  async function refresh() {
    const seq = ++loadSeq;
    loading = true;
    loadError = '';
    try {
      const canQueryServer =
        serverStateStore.connected
        && authStore.isLoggedIn
        && canReadAuthentication(authStore.permissions, false);

      const inspectionPromise = inspectManagedAuthKeys();
      let verificationPromise: Promise<{
        state: ManagedKeyServerVerificationState;
        inventory: UserAuthentication | null;
      }>;

      if (!serverStateStore.connected || !authStore.isLoggedIn) {
        verificationPromise = Promise.resolve({ state: 'signed_out', inventory: null });
      } else if (!canQueryServer) {
        verificationPromise = Promise.resolve({ state: 'no_permission', inventory: null });
      } else {
        verificationPromise = getUserAuthentication()
          .then((inventory) => ({ state: 'verified' as const, inventory }))
          .catch(() => ({ state: 'unavailable' as const, inventory: null }));
      }

      const [nextInspection, verification] = await Promise.all([
        inspectionPromise,
        verificationPromise,
      ]);

      if (seq !== loadSeq) return;
      inspection = nextInspection;
      serverVerification = verification.state;
      serverInventory = verification.inventory;

      const validIds = new Set([
        ...nextInspection.indexedKeys.map((key) => key.keyId),
        ...nextInspection.unindexedKeys.map((key) => key.keyId),
      ]);
      selectedIds = new Set([...selectedIds].filter((id) => validIds.has(id)));
    } catch (error) {
      if (seq !== loadSeq) return;
      loadError = publicKeyError(error, $t);
    } finally {
      if (seq === loadSeq) {
        loading = false;
      }
    }
  }

  function statusIcon(status: ManagedKeyHealthStatus): IconName {
    switch (status) {
      case 'active':
        return 'shieldCheckmark';
      case 'removed_from_server':
      case 'unindexed_hardware':
        return 'warning';
      case 'storage_invalidated':
        return 'errorCircle';
      case 'other_server':
      case 'other_account':
      case 'unverified':
        return 'info';
    }
  }

  function statusTone(status: ManagedKeyHealthStatus): 'success' | 'warning' | 'danger' | 'neutral' {
    switch (status) {
      case 'active':
        return 'success';
      case 'removed_from_server':
      case 'unindexed_hardware':
        return 'warning';
      case 'storage_invalidated':
        return 'danger';
      default:
        return 'neutral';
    }
  }

  function backendLabel(backend: ManagedAuthKeyBackend): string {
    return $t(`settings.managedKeys.backends.${backend}`);
  }

  function itemTitle(item: ManagedKeyItem): string {
    if (item.label) return item.label;
    if (!item.indexed) return $t('settings.managedKeys.unindexedTitle');
    return item.algorithm ?? item.keyId;
  }

  function toggleSelection(keyId: string, checked: boolean) {
    const next = new Set(selectedIds);
    if (checked) next.add(keyId);
    else next.delete(keyId);
    selectedIds = next;
  }

  function toggleAllVisible(checked: boolean) {
    const next = new Set(selectedIds);
    for (const item of visibleItems) {
      if (checked) next.add(item.keyId);
      else next.delete(item.keyId);
    }
    selectedIds = next;
  }

  function selectRecommended() {
    selectedIds = new Set(cleanupItems.map((item) => item.keyId));
  }

  function clearSelection() {
    selectedIds = new Set();
  }

  function openDeleteDialog(items: ManagedKeyItem[]) {
    if (deleting || items.length === 0) return;
    pendingDeleteKeys = items;
  }

  function closeDeleteDialog() {
    if (!deleting) pendingDeleteKeys = [];
  }

  async function confirmDelete() {
    if (deleting || pendingDeleteKeys.length === 0) return;
    deleting = true;
    const targets = toDeleteTargets(pendingDeleteKeys);
    try {
      const result = await deleteManagedAuthKeys(targets);
      const deletedCount = result.deletedKeyIds.length;
      const failedCount = result.failed.length;
      const deletedSet = new Set(result.deletedKeyIds);
      selectedIds = new Set([...selectedIds].filter((id) => !deletedSet.has(id)));
      pendingDeleteKeys = [];

      if (failedCount === 0 && deletedCount > 0) {
        notificationStore.success(
          $t(
            deletedCount === 1
              ? 'settings.managedKeys.removedSingle'
              : 'settings.managedKeys.removedMultiple',
            { values: { count: deletedCount } },
          ),
        );
      } else if (deletedCount > 0 && failedCount > 0) {
        notificationStore.warning(
          $t('settings.managedKeys.removedPartial', {
            values: { removed: deletedCount, failed: failedCount },
          }),
        );
      } else if (failedCount > 0) {
        notificationStore.error(publicKeyError(result.failed[0].error, $t));
      }

      await refresh();
    } catch (error) {
      notificationStore.error(publicKeyError(error, $t));
    } finally {
      deleting = false;
    }
  }

  async function copyPublicKey(item: ManagedKeyItem) {
    if (!item.publicKey) return;
    try {
      await navigator.clipboard.writeText(item.publicKey);
      copiedKeyId = item.keyId;
      notificationStore.success($t('settings.managedKeys.publicKeyCopied'));
      window.setTimeout(() => {
        if (copiedKeyId === item.keyId) copiedKeyId = null;
      }, 2000);
    } catch {
      notificationStore.error($t('settings.managedKeys.publicKeyCopyFailed'));
    }
  }

  function handleFilterKeydown(event: KeyboardEvent, currentIndex: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const total = visibleFilters.length;
    let nextIndex = currentIndex;
    if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = total - 1;
    else if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % total;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + total) % total;
    const nextFilter = visibleFilters[nextIndex];
    if (!nextFilter) return;
    activeFilter = nextFilter.id;
    document.getElementById(`managed-keys-tab-${nextFilter.id}`)?.focus();
  }
</script>

<div class="workspace-page settings-page-shell managed-keys-page">
  <SettingsPageHeader
    title={$t('settings.managedKeys.title')}
    description={$t('settings.managedKeys.description')}
    icon="vault"
    onRefresh={refresh}
    refreshDisabled={loading || deleting}
  />

  {#if loadError}
    <div class="managed-keys-alert managed-keys-alert--danger" role="alert">
      <span class="cfms-icon-text__icon" aria-hidden="true">
        <Icon name="errorCircle" size="18px" />
      </span>
      <span>{loadError}</span>
    </div>
  {/if}

  <div class="settings-section-list">
    <section class="settings-section managed-keys-summary" aria-labelledby="managed-keys-storage-title">
      <div class="managed-keys-status-row">
        <div
          class="managed-keys-status"
          class:managed-keys-status--ready={storageStatusMeta.tone === 'ready'}
          class:managed-keys-status--warning={storageStatusMeta.tone === 'warning'}
          role="status"
          aria-live="polite"
          aria-busy={loading}
        >
          <span class="managed-keys-status__icon" aria-hidden="true">
            <Icon name={storageStatusMeta.icon} size="22px" />
          </span>
          <div class="managed-keys-status__copy">
            <h2 id="managed-keys-storage-title">
              {loading ? $t('settings.managedKeys.storageStatus.checking') : storageStatusMeta.title}
            </h2>
            <p>
              {loading ? $t('settings.managedKeys.storageStatus.checkingDetail') : storageStatusMeta.detail}
            </p>
            {#if !loading}
              <p class="managed-keys-verification-note">
                {$t(`settings.managedKeys.verification.${serverVerification}`, {
                  values: { server: inspection?.currentServerAddress ?? '' },
                })}
              </p>
            {/if}
          </div>
        </div>

        {#if !loading && cleanupItems.length > 0}
          <div class="managed-keys-quick-action">
            <DialogActionButton
              variant="danger"
              disabled={deleting}
              onclick={() => openDeleteDialog(cleanupItems)}
            >
              <Icon name="broom" size="16px" />
              {$t('settings.managedKeys.cleanOrphanedAction', { values: { count: cleanupItems.length } })}
            </DialogActionButton>
          </div>
        {/if}
      </div>

      {#if inspection?.indexCorrupted}
        <div class="managed-keys-alert managed-keys-alert--warning" role="status">
          <span class="cfms-icon-text__icon" aria-hidden="true">
            <Icon name="warning" size="16px" />
          </span>
          <span>{$t('settings.managedKeys.indexCorruptedNotice')}</span>
        </div>
      {/if}
    </section>

    <section class="settings-section managed-keys-inventory" aria-labelledby="managed-keys-list-title">
      <div class="settings-section-heading">
        <h2 id="managed-keys-list-title">
          {$t('settings.managedKeys.listTitle', { values: { count: allItems.length } })}
        </h2>
        <p>{$t('settings.managedKeys.listDescription')}</p>
      </div>

      {#if loading}
        <div class="managed-keys-loading">
          <ProgressRing size={22} label={$t('common.loading')} />
          <span>{$t('common.loading')}</span>
        </div>
      {:else if allItems.length === 0}
        <div class="managed-keys-empty">
          <span class="managed-keys-empty__icon" aria-hidden="true">
            <Icon name="vault" size="28px" />
          </span>
          <p class="managed-keys-empty__title">{$t('settings.managedKeys.emptyTitle')}</p>
          <p class="managed-keys-empty__body">{$t('settings.managedKeys.emptyDescription')}</p>
          {#if authStore.isLoggedIn}
            <a class="managed-keys-link" href="/home/settings/authentication">
              <Icon name="key" size="16px" />
              <span>{$t('settings.managedKeys.openAuthenticationLink')}</span>
              <Icon name="chevronRight" size="16px" />
            </a>
          {/if}
        </div>
      {:else}
        <div
          class="managed-keys-tabs"
          role="tablist"
          aria-label={$t('settings.managedKeys.filterLabel')}
        >
          {#each visibleFilters as filter, index (filter.id)}
            <button
              id={`managed-keys-tab-${filter.id}`}
              type="button"
              role="tab"
              aria-selected={activeFilter === filter.id}
              tabindex={activeFilter === filter.id ? 0 : -1}
              onclick={() => { activeFilter = filter.id; }}
              onkeydown={(event) => handleFilterKeydown(event, index)}
            >
              <span>{$t(`settings.managedKeys.filters.${filter.id}`)}</span>
              <span class="managed-keys-tab-count">{filter.count}</span>
            </button>
          {/each}
        </div>

        <div class="managed-keys-toolbar">
          <div class="managed-keys-toolbar__selection">
            <label class="managed-keys-select-all">
              <MdCheckbox
                checked={allVisibleSelected}
                indeterminate={someVisibleSelected}
                disabled={visibleItems.length === 0 || deleting}
                ariaLabel={$t('settings.managedKeys.selectAllVisible')}
                onChange={toggleAllVisible}
              />
              <span>
                {selectedItems.length > 0
                  ? $t('settings.managedKeys.selectedCount', { values: { count: selectedItems.length } })
                  : $t('settings.managedKeys.selectAllVisible')}
              </span>
            </label>
          </div>

          <div class="managed-keys-toolbar__actions">
            {#if cleanupItems.length > 0}
              <DialogActionButton
                variant="secondary"
                disabled={deleting}
                onclick={selectRecommended}
              >
                {$t('settings.managedKeys.selectRecommended')}
              </DialogActionButton>
            {/if}
            {#if selectedItems.length > 0}
              <DialogActionButton
                variant="secondary"
                disabled={deleting}
                onclick={clearSelection}
              >
                {$t('settings.managedKeys.clearSelection')}
              </DialogActionButton>
              <DialogActionButton
                variant="danger"
                disabled={deleting}
                onclick={() => openDeleteDialog(selectedItems)}
              >
                <Icon name="delete" size="16px" />
                {$t('settings.managedKeys.removeSelected', { values: { count: selectedItems.length } })}
              </DialogActionButton>
            {/if}
          </div>
        </div>

        {#if visibleItems.length === 0}
          <div class="managed-keys-empty managed-keys-empty--compact">
            <p class="managed-keys-empty__body">{$t('settings.managedKeys.emptyFilter')}</p>
            <DialogActionButton variant="secondary" onclick={() => { activeFilter = 'all'; }}>
              {$t('settings.managedKeys.showAll')}
            </DialogActionButton>
          </div>
        {:else}
          <ul class="managed-keys-list">
            {#each visibleItems as item (item.keyId)}
              {@const checked = selectedIds.has(item.keyId)}
              {@const tone = statusTone(item.status)}
              <li class="managed-key-row" class:managed-key-row--selected={checked}>
                <div class="managed-key-row__top">
                  <div class="managed-key-row__select">
                    <MdCheckbox
                      {checked}
                      disabled={deleting}
                      ariaLabel={$t('settings.managedKeys.selectItem', { values: { name: itemTitle(item) } })}
                      onChange={(nextChecked) => toggleSelection(item.keyId, nextChecked)}
                    />
                  </div>

                  <div class="managed-key-row__body">
                    <div class="managed-key-row__title-group">
                      <strong>{itemTitle(item)}</strong>
                      <span
                        class="managed-key-badge"
                        class:managed-key-badge--hardware={item.hardwareBacked}
                      >
                        <Icon name={item.hardwareBacked ? 'vault' : 'lockClosedKey'} size="14px" />
                        <span>
                          {$t(
                            item.hardwareBacked
                              ? 'settings.managedKeys.tierHardware'
                              : 'settings.managedKeys.tierDevice',
                          )}
                        </span>
                      </span>
                      <span class="managed-key-status managed-key-status--{tone}">
                        <Icon name={statusIcon(item.status)} size="14px" />
                        <span>{$t(`settings.managedKeys.status.${item.status}`)}</span>
                      </span>
                    </div>

                    <p class="managed-key-row__meta">
                      {#if item.serverAddress}
                        <span>{item.serverAddress}</span>
                        <span aria-hidden="true">·</span>
                      {/if}
                      {#if item.algorithm}
                        <span>{item.algorithm}</span>
                        <span aria-hidden="true">·</span>
                      {/if}
                      {#if item.fingerprint}
                        <code>{shortKeyIdentity(item.fingerprint)}</code>
                      {:else}
                        <code>{item.keyId}</code>
                      {/if}
                      {#if item.createdAt}
                        <span aria-hidden="true">·</span>
                        <span>{formatDate(item.createdAt)}</span>
                      {/if}
                    </p>

                    <p class="managed-key-row__explanation">
                      {#if item.status === 'active'}
                        {#if item.usedPurposes.length > 0}
                          {$t('authManagement.usedFor', {
                            values: {
                              purposes: item.usedPurposes
                                .map((purpose) => $t(`authManagement.purposes.${purpose}`))
                                .join(' · '),
                            },
                          })}
                        {:else if item.credentialActive === false}
                          {$t('settings.managedKeys.statusHint.inactiveOnServer')}
                        {:else}
                          {$t('authManagement.notUsed')}
                        {/if}
                      {:else}
                        {$t(`settings.managedKeys.statusHint.${item.status}`)}
                      {/if}
                    </p>

                    <details class="managed-key-details">
                      <summary>{$t('authManagement.details')}</summary>
                      <dl>
                        <dt>{$t('settings.managedKeys.keyIdLabel')}</dt>
                        <dd><code>{item.keyId}</code></dd>
                        <dt>{$t('settings.managedKeys.backendLabel')}</dt>
                        <dd>{backendLabel(item.backend)}</dd>
                        {#if item.credentialId}
                          <dt>{$t('authManagement.credentialId')}</dt>
                          <dd><code>{item.credentialId}</code></dd>
                        {/if}
                        {#if item.fingerprint}
                          <dt>{$t('authManagement.fingerprint')}</dt>
                          <dd><code>{item.fingerprint}</code></dd>
                        {/if}
                      </dl>
                      {#if item.publicKey}
                        <div class="managed-key-details__actions">
                          <DialogActionButton
                            variant="secondary"
                            onclick={() => copyPublicKey(item)}
                          >
                            <Icon name={copiedKeyId === item.keyId ? 'checkmark' : 'copy'} size="16px" />
                            {$t(
                              copiedKeyId === item.keyId
                                ? 'settings.managedKeys.publicKeyCopiedShort'
                                : 'settings.managedKeys.copyPublicKey',
                            )}
                          </DialogActionButton>
                        </div>
                      {/if}
                    </details>
                  </div>

                  <div class="managed-key-row__actions">
                    <DialogActionButton
                      variant={item.recommendedCleanup ? 'danger' : 'secondary'}
                      disabled={deleting}
                      onclick={() => openDeleteDialog([item])}
                    >
                      <Icon name="delete" size="16px" />
                      {$t('settings.managedKeys.removeSingle')}
                    </DialogActionButton>
                  </div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </section>

    <section class="settings-section managed-keys-notes" aria-labelledby="managed-keys-notes-title">
      <div class="settings-section-heading">
        <h2 id="managed-keys-notes-title">{$t('settings.managedKeys.notesTitle')}</h2>
        <p>{$t('settings.managedKeys.notesLocalScope')}</p>
        <p>{$t('settings.managedKeys.notesEnumerationScope')}</p>
      </div>
      {#if authStore.isLoggedIn}
        <a class="managed-keys-link" href="/home/settings/authentication">
          <Icon name="key" size="16px" />
          <span>{$t('settings.managedKeys.openAuthenticationLink')}</span>
          <Icon name="chevronRight" size="16px" />
        </a>
      {/if}
    </section>
  </div>
</div>

<RemoveManagedKeysDialog
  open={pendingDeleteKeys.length > 0}
  keys={pendingDeleteKeys}
  busy={deleting}
  onClose={closeDeleteDialog}
  onConfirm={confirmDelete}
/>

<style>
  .managed-keys-summary,
  .managed-keys-inventory,
  .managed-keys-notes {
    display: grid;
    gap: 16px;
  }

  .managed-keys-status-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  .managed-keys-status {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-width: 0;
    flex: 1 1 20rem;
  }

  .managed-keys-status__icon {
    display: grid;
    width: 32px;
    height: 32px;
    flex: none;
    place-items: center;
    color: var(--colorNeutralForeground2);
  }

  .managed-keys-status--ready .managed-keys-status__icon {
    color: var(--colorCompoundBrandForeground1);
  }

  .managed-keys-status--warning .managed-keys-status__icon {
    color: var(--colorStatusWarningForeground1);
  }

  .managed-keys-status__copy {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .managed-keys-status__copy h2,
  .managed-keys-status__copy p {
    margin: 0;
  }

  .managed-keys-status__copy h2 {
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
  }

  .managed-keys-status__copy p {
    color: var(--colorNeutralForeground3);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .managed-keys-verification-note {
    color: var(--colorNeutralForeground2);
  }

  .managed-keys-quick-action {
    flex: none;
  }

  .managed-keys-alert {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--borderRadiusLarge);
    border: 1px solid var(--colorNeutralStroke2);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .managed-keys-alert--warning {
    border-color: color-mix(in srgb, var(--colorStatusWarningBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusWarningBackground1) 55%, transparent);
    color: var(--colorStatusWarningForeground2);
  }

  .managed-keys-alert--danger {
    border-color: color-mix(in srgb, var(--colorStatusDangerBorder1) 60%, transparent);
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 65%, transparent);
    color: var(--colorStatusDangerForeground1);
  }

  .managed-keys-loading {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 16px 0;
    color: var(--colorNeutralForeground2);
    font: 400 13px/18px var(--fontFamilyBase);
  }

  .managed-keys-empty {
    display: grid;
    justify-items: start;
    gap: 8px;
    padding: 16px 4px;
  }

  .managed-keys-empty--compact {
    padding: 12px 0;
  }

  .managed-keys-empty__icon {
    color: var(--colorNeutralForeground3);
  }

  .managed-keys-empty__title {
    margin: 0;
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
  }

  .managed-keys-empty__body {
    margin: 0;
    max-width: 65ch;
    color: var(--colorNeutralForeground3);
    font: 400 12px/18px var(--fontFamilyBase);
  }

  .managed-keys-tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--colorNeutralStroke2);
  }

  .managed-keys-tabs button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    border-bottom: 2px solid transparent;
    padding: 10px 12px;
    background: transparent;
    color: var(--colorNeutralForeground2);
    font: 400 13px/18px var(--fontFamilyBase);
    cursor: pointer;
    transition: background-color var(--durationFaster, 120ms) var(--curveEasyEase, ease);
  }

  .managed-keys-tabs button:hover {
    background: var(--colorSubtleBackgroundHover);
  }

  .managed-keys-tabs button[aria-selected='true'] {
    border-bottom-color: var(--colorBrandForeground1);
    color: var(--colorBrandForeground1);
    font-weight: 600;
  }

  .managed-keys-tab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--colorNeutralBackground3);
    color: var(--colorNeutralForeground2);
    font: 500 11px/16px var(--fontFamilyBase);
    font-variant-numeric: tabular-nums;
  }

  .managed-keys-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .managed-keys-select-all {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    color: var(--colorNeutralForeground1);
    font: 500 13px/18px var(--fontFamilyBase);
  }

  .managed-keys-toolbar__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .managed-keys-list {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .managed-key-row {
    padding: 14px 4px;
    border-top: 1px solid var(--colorNeutralStroke2);
    transition: background-color var(--durationFaster, 120ms) var(--curveEasyEase, ease);
  }

  .managed-key-row--selected {
    background: color-mix(in srgb, var(--colorBrandBackground2) 32%, transparent);
    border-radius: var(--borderRadiusMedium);
  }

  .managed-key-row__top {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
    gap: 12px;
  }

  .managed-key-row__select {
    padding-top: 1px;
  }

  .managed-key-row__body {
    display: grid;
    gap: 6px;
    min-width: 0;
  }

  .managed-key-row__title-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .managed-key-row__title-group strong {
    color: var(--colorNeutralForeground1);
    font: 600 14px/20px var(--fontFamilyBase);
    overflow-wrap: anywhere;
  }

  .managed-key-badge,
  .managed-key-status {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--colorNeutralStroke2);
    background: var(--colorNeutralBackground3);
    color: var(--colorNeutralForeground2);
    font: 500 12px/16px var(--fontFamilyBase);
  }

  .managed-key-badge--hardware {
    border-color: var(--colorBrandStroke2, var(--colorNeutralStroke1));
    background: var(--colorBrandBackground2);
    color: var(--colorBrandForeground1);
  }

  .managed-key-status--success {
    border-color: color-mix(in srgb, var(--colorStatusSuccessBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusSuccessBackground1) 70%, transparent);
    color: var(--colorStatusSuccessForeground1);
  }

  .managed-key-status--warning {
    border-color: color-mix(in srgb, var(--colorStatusWarningBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusWarningBackground1) 65%, transparent);
    color: var(--colorStatusWarningForeground2);
  }

  .managed-key-status--danger {
    border-color: color-mix(in srgb, var(--colorStatusDangerBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 70%, transparent);
    color: var(--colorStatusDangerForeground1);
  }

  .managed-key-row__meta,
  .managed-key-row__explanation {
    margin: 0;
    font: 400 12px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
    overflow-wrap: anywhere;
  }

  .managed-key-row__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .managed-key-row__meta code,
  .managed-key-details code {
    font-family: var(--fontFamilyMonospace);
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .managed-key-details {
    margin-top: 2px;
    font: 400 12px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
  }

  .managed-key-details summary {
    cursor: pointer;
    width: fit-content;
    padding: 4px 0;
    color: var(--colorNeutralForeground2);
  }

  .managed-key-details dl {
    margin: 8px 0;
    display: grid;
    gap: 4px;
  }

  .managed-key-details dt {
    font-weight: 600;
    color: var(--colorNeutralForeground2);
  }

  .managed-key-details dd {
    margin: 0 0 6px;
    color: var(--colorNeutralForeground1);
  }

  .managed-key-details__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }

  .managed-key-row__actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
  }

  .managed-keys-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    width: fit-content;
    min-height: 36px;
    padding: 4px 8px;
    border-radius: var(--borderRadiusMedium);
    color: var(--colorBrandForeground1);
    font: 600 13px/18px var(--fontFamilyBase);
    text-decoration: none;
    transition: background-color var(--durationFaster, 120ms) var(--curveEasyEase, ease);
  }

  .managed-keys-link:hover {
    background: color-mix(in srgb, var(--colorBrandBackground2) 55%, transparent);
  }

  @media (max-width: 600px) {
    .managed-key-row__top {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .managed-key-row__actions {
      grid-column: 2;
      justify-self: start;
      margin-top: 6px;
    }
  }

  @media (pointer: coarse) {
    .managed-keys-tabs button,
    .managed-key-details summary,
    .managed-keys-link {
      min-height: 44px;
      display: inline-flex;
      align-items: center;
    }
  }

  @media (forced-colors: active) {
    .managed-key-badge,
    .managed-key-badge--hardware,
    .managed-key-status,
    .managed-key-status--success,
    .managed-key-status--warning,
    .managed-key-status--danger,
    .managed-keys-alert {
      border-color: CanvasText;
      background: Canvas;
      color: CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .managed-keys-tabs button,
    .managed-key-row,
    .managed-keys-link {
      transition: none;
    }
  }
</style>
