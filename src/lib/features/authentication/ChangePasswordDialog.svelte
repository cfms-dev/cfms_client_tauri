<script lang="ts">
  // Shared password change dialog for elevated self-service and POST_AUTH.
  import { onDestroy } from 'svelte';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import DialogAlert from '#lib/shared/ui/DialogAlert.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import PasswordField from '#lib/shared/ui/PasswordField.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import { _ as t } from 'svelte-i18n';
  import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

  interface Props {
    /** The username whose password is being changed. */
    username: string;
    /** Optional tip shown under the fields (e.g. why the change is required). */
    tip?: string;
    /** Submit handler. Should throw with a message on failure. */
    onSubmit: (newPassword: string) => Promise<void>;
    /** Cancel handler. */
    onCancel: () => void;
  }

  let {
    username,
    tip = '',
    onSubmit,
    onCancel,
  }: Props = $props();

  let newPassword = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  onDestroy(() => {
    newPassword = '';
  });

  async function handleSubmit() {
    if (!newPassword) {
      error = $t('dialog.changePassword.newRequired');
      return;
    }
    error = null;
    busy = true;
    try {
      await onSubmit(newPassword);
      // On success the parent closes the dialog.
    } catch (e) {
      notificationStore.error(formatUserFacingError(e));
    } finally {
      busy = false;
    }
  }

  function handleCancel() {
    if (!busy) onCancel();
  }
</script>

<ModalFrame
  title={$t('dialog.changePassword.title')}
  maxWidth="max-w-md"
  closeLabel={$t('common.close')}
  dismissible={!busy}
  onClose={handleCancel}
>
    <form
      class="space-y-4 p-5"
      onsubmit={(e) => {
        e.preventDefault();
        handleSubmit();
      }}
    >
      <div class="flex items-start gap-3 rounded-lg border border-md3-outline/60 bg-md3-surface-container-high p-3">
        <span class="rounded-lg bg-md3-primary-container/70 p-2 text-md3-primary-emphasis">
          <Icon name="personLock" size="20px" />
        </span>
        <p class="text-sm text-md3-on-surface-variant">
          {$t('dialog.changePassword.changingFor', { values: { username } })}
        </p>
      </div>

      <PasswordField
        id="cp-new"
        label={$t('dialog.changePassword.newPassword')}
        placeholder={$t('dialog.changePassword.newPasswordPlaceholder')}
        autocomplete="new-password"
        bind:value={newPassword}
        disabled={busy}
        allowGenerate
        showStrength
        onGenerate={() => { if (error) error = null; }}
      />

      {#if tip || $t('dialog.changePassword.defaultTip')}
        <p class="text-xs text-md3-on-surface-variant flex items-start gap-1.5">
          <span class="cfms-icon-text__icon shrink-0 text-md3-tertiary"><Icon name="info" size="14px" /></span>
          <span>{tip || $t('dialog.changePassword.defaultTip')}</span>
        </p>
      {/if}

      {#if error}
        <DialogAlert message={error} />
      {/if}

      <!-- Actions -->
      <div class="flex items-center justify-end gap-3 pt-2 pb-4">
        <DialogActionButton onclick={handleCancel} disabled={busy}>
          {$t('common.cancel')}
        </DialogActionButton>
        <DialogActionButton
          type="submit"
          variant="primary"
          disabled={busy || !newPassword}
        >
          {#if busy}
            <ProgressRing size={16} strokeWidth={2.4} label={$t('common.changing')} />
            {$t('common.changing')}
          {:else}
            <Icon name="checkmark" size="16px" />
            {$t('dialog.changePassword.title')}
          {/if}
        </DialogActionButton>
      </div>
    </form>
</ModalFrame>
