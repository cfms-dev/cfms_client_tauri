<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import FluentCheckbox from '#lib/shared/ui/FluentCheckbox.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import { shortKeyIdentity } from '#lib/features/authentication/auth-policy-editor.ts';
  import {
    hasActiveServerKey,
    requiresElevatedDeletionWarning,
    type ManagedKeyItem,
  } from '#lib/features/authentication/managed-keys.ts';

  let {
    open,
    keys,
    busy = false,
    onClose,
    onConfirm,
  }: {
    open: boolean;
    keys: readonly ManagedKeyItem[];
    busy?: boolean;
    onClose: () => void;
    onConfirm: () => void;
  } = $props();

  let riskAcknowledged = $state(false);
  let wasOpen = false;

  const elevatedRisk = $derived(requiresElevatedDeletionWarning(keys));
  const includesActive = $derived(hasActiveServerKey(keys));
  const canSubmit = $derived(!busy && keys.length > 0 && (!elevatedRisk || riskAcknowledged));

  $effect(() => {
    if (open && !wasOpen) {
      riskAcknowledged = false;
    }
    wasOpen = open;
  });

  function itemTitle(item: ManagedKeyItem): string {
    if (item.label) return item.label;
    if (!item.indexed) return $t('settings.managedKeys.unindexedTitle');
    return item.algorithm ?? item.keyId;
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    onConfirm();
  }
</script>

{#if open}
  <ModalFrame
    title={$t(
      keys.length === 1
        ? 'settings.managedKeys.deleteDialog.titleSingle'
        : 'settings.managedKeys.deleteDialog.titleMultiple',
      { values: { count: keys.length } },
    )}
    maxWidth="max-w-xl"
    closeLabel={$t('common.close')}
    dismissible={!busy}
    closeOnBackdrop={!busy}
    onClose={onClose}
  >
    <form class="remove-keys-dialog" onsubmit={handleSubmit}>
      <div
        class="remove-keys-banner"
        class:remove-keys-banner--danger={elevatedRisk}
        role={elevatedRisk ? 'alert' : 'status'}
      >
        <span class="cfms-icon-text__icon" aria-hidden="true">
          <Icon name={elevatedRisk ? 'warning' : 'info'} size="20px" />
        </span>
        <div class="remove-keys-banner__copy">
          <p class="remove-keys-banner__title">
            {$t(
              includesActive
                ? 'settings.managedKeys.deleteDialog.activeWarningTitle'
                : elevatedRisk
                  ? 'settings.managedKeys.deleteDialog.cautionWarningTitle'
                  : 'settings.managedKeys.deleteDialog.cleanupNoticeTitle',
            )}
          </p>
          <p class="remove-keys-banner__body">
            {$t(
              includesActive
                ? 'settings.managedKeys.deleteDialog.activeWarningBody'
                : elevatedRisk
                  ? 'settings.managedKeys.deleteDialog.cautionWarningBody'
                  : 'settings.managedKeys.deleteDialog.cleanupNoticeBody',
            )}
          </p>
        </div>
      </div>

      <p class="remove-keys-scope">{$t('settings.managedKeys.deleteDialog.localOnlyScope')}</p>

      <div class="remove-keys-list-frame">
        <ul class="remove-keys-list" aria-label={$t('settings.managedKeys.deleteDialog.selectedKeysLabel')}>
          {#each keys as item (item.keyId)}
            <li class="remove-keys-item">
              <div class="remove-keys-item__main">
                <strong>{itemTitle(item)}</strong>
                <span class="remove-keys-item__meta">
                  {#if item.serverAddress}
                    <span>{item.serverAddress}</span>
                    <span aria-hidden="true">·</span>
                  {/if}
                  {#if item.fingerprint}
                    <code>{shortKeyIdentity(item.fingerprint)}</code>
                  {:else}
                    <code>{item.keyId}</code>
                  {/if}
                </span>
              </div>
              <span
                class="remove-keys-status"
                class:remove-keys-status--active={item.status === 'active'}
                class:remove-keys-status--cleanup={item.recommendedCleanup}
              >
                {$t(`settings.managedKeys.status.${item.status}`)}
              </span>
            </li>
          {/each}
        </ul>
      </div>

      {#if elevatedRisk}
        <label class="remove-keys-ack">
          <FluentCheckbox
            bind:checked={riskAcknowledged}
            disabled={busy}
            ariaLabel={$t('settings.managedKeys.deleteDialog.acknowledgeLabel')}
          />
          <span>{$t('settings.managedKeys.deleteDialog.acknowledgeLabel')}</span>
        </label>
      {/if}

      <div class="remove-keys-footer">
        <DialogActionButton disabled={busy} onclick={onClose}>
          {$t('common.cancel')}
        </DialogActionButton>
        <DialogActionButton type="submit" variant="danger" disabled={!canSubmit}>
          {#if busy}
            <ProgressRing size={16} strokeWidth={2} tone="inherit" label={$t('settings.managedKeys.deleteDialog.removing')} />
            {$t('settings.managedKeys.deleteDialog.removing')}
          {:else}
            <Icon name="delete" size="16px" />
            {$t(
              keys.length === 1
                ? 'settings.managedKeys.deleteDialog.confirmSingle'
                : 'settings.managedKeys.deleteDialog.confirmMultiple',
              { values: { count: keys.length } },
            )}
          {/if}
        </DialogActionButton>
      </div>
    </form>
  </ModalFrame>
{/if}

<style>
  .remove-keys-dialog {
    display: grid;
    gap: 16px;
    padding: 20px;
  }

  .remove-keys-banner {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 14px;
    border-radius: var(--borderRadiusLarge);
    border: 1px solid var(--colorNeutralStroke2);
    background: var(--colorNeutralBackground2);
    color: var(--colorNeutralForeground1);
  }

  .remove-keys-banner--danger {
    border-color: color-mix(in srgb, var(--colorStatusDangerBorder1) 60%, transparent);
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 70%, transparent);
    color: var(--colorStatusDangerForeground1);
  }

  .remove-keys-banner__copy {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .remove-keys-banner__title {
    margin: 0;
    font: 600 14px/20px var(--fontFamilyBase);
    color: inherit;
  }

  .remove-keys-banner__body,
  .remove-keys-scope {
    margin: 0;
    font: 400 12px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground2);
  }

  .remove-keys-list-frame {
    overflow: hidden;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: var(--borderRadiusLarge);
    background: var(--colorNeutralBackground2);
  }

  .remove-keys-list {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 14rem;
    overflow-y: auto;
  }

  .remove-keys-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
  }

  .remove-keys-item + .remove-keys-item {
    border-top: 1px solid var(--colorNeutralStroke2);
  }

  .remove-keys-item__main {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .remove-keys-item__main strong {
    font: 600 13px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground1);
    overflow-wrap: anywhere;
  }

  .remove-keys-item__meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font: 400 12px/16px var(--fontFamilyBase);
    color: var(--colorNeutralForeground3);
    overflow-wrap: anywhere;
  }

  .remove-keys-item__meta code {
    font-family: var(--fontFamilyMonospace);
    font-size: 12px;
  }

  .remove-keys-status {
    flex: none;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--colorNeutralStroke2);
    background: var(--colorNeutralBackground3);
    color: var(--colorNeutralForeground2);
    font: 500 12px/16px var(--fontFamilyBase);
    white-space: nowrap;
  }

  .remove-keys-status--active {
    color: var(--colorStatusSuccessForeground1);
    border-color: color-mix(in srgb, var(--colorStatusSuccessBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusSuccessBackground1) 70%, transparent);
  }

  .remove-keys-status--cleanup {
    color: var(--colorStatusWarningForeground2);
    border-color: color-mix(in srgb, var(--colorStatusWarningBorder1) 55%, transparent);
    background: color-mix(in srgb, var(--colorStatusWarningBackground1) 65%, transparent);
  }

  .remove-keys-ack {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font: 400 13px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground1);
  }

  .remove-keys-footer {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--colorNeutralStroke2);
  }

  @media (max-width: 480px) {
    .remove-keys-item {
      flex-direction: column;
      align-items: flex-start;
    }
  }

  @media (forced-colors: active) {
    .remove-keys-banner,
    .remove-keys-banner--danger,
    .remove-keys-status,
    .remove-keys-status--active,
    .remove-keys-status--cleanup {
      border-color: CanvasText;
      background: Canvas;
      color: CanvasText;
    }
  }
</style>
