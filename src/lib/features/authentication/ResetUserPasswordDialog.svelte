<script lang="ts">
  import { onDestroy } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import DialogAlert from '#lib/shared/ui/DialogAlert.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import FluentSwitch from '#lib/shared/ui/FluentSwitch.svelte';
  import PasswordField from '#lib/shared/ui/PasswordField.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

  let {
    username,
    canDisableTwoFactor = false,
    onSave,
    onClose,
  }: {
    username: string;
    canDisableTwoFactor?: boolean;
    onSave: (
      password: string,
      bypassRequirements: boolean,
      forceUpdateAfterLogin: boolean,
      disableTwoFactorAfterReset: boolean,
    ) => Promise<void>;
    onClose: () => void;
  } = $props();

  let password = $state('');
  let bypassRequirements = $state(false);
  let forceUpdateAfterLogin = $state(false);
  let disableTwoFactorAfterReset = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  onDestroy(() => {
    password = '';
  });

  async function submit() {
    if (!password) {
      error = $t('manage.passwordRequired');
      return;
    }

    busy = true;
    error = null;
    try {
      await onSave(
        password,
        bypassRequirements,
        forceUpdateAfterLogin,
        disableTwoFactorAfterReset,
      );
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = false;
    }
  }
</script>

<ModalFrame
  title={$t('manage.resetPasswordTitle', { values: { username } })}
  maxWidth="max-w-lg"
  closeLabel={$t('common.close')}
  dismissible={!busy}
  onClose={() => { if (!busy) onClose(); }}
>
  <form
    class="space-y-5 p-5"
    onsubmit={(event) => {
      event.preventDefault();
      submit();
    }}
  >
    <div class="flex items-start gap-3 rounded-lg border border-md3-outline/60 bg-md3-surface-container-high p-3">
      <span class="rounded-lg bg-md3-primary-container/70 p-2 text-md3-primary-emphasis">
        <Icon name="password" size="20px" />
      </span>
      <p class="text-sm text-md3-on-surface-variant">
        {$t('manage.resetPasswordDescription', { values: { username } })}
      </p>
    </div>

    <PasswordField
      id="reset-password"
      label={$t('dialog.changePassword.newPassword')}
      placeholder={$t('dialog.changePassword.newPasswordPlaceholder')}
      autocomplete="new-password"
      bind:value={password}
      disabled={busy}
      allowGenerate
      showStrength
      onGenerate={() => { error = null; }}
    />

    <div class="space-y-2 rounded-lg border border-md3-outline/60 p-3">
      <div class="flex items-start gap-3 text-sm text-md3-on-surface">
        <FluentSwitch
          bind:checked={bypassRequirements}
          disabled={busy}
          ariaLabel={$t('manage.bypassPasswordRequirements')}
        />
        <span class="min-w-0 flex-1 break-words">
          <span class="block font-medium">{$t('manage.bypassPasswordRequirements')}</span>
          <span class="text-xs text-md3-on-surface-variant">{$t('manage.bypassPasswordRequirementsHelp')}</span>
        </span>
      </div>
      <div class="flex items-start gap-3 text-sm text-md3-on-surface">
        <FluentSwitch
          bind:checked={forceUpdateAfterLogin}
          disabled={busy}
          ariaLabel={$t('manage.forcePasswordUpdate')}
        />
        <span class="min-w-0 flex-1 break-words">
          <span class="block font-medium">{$t('manage.forcePasswordUpdate')}</span>
          <span class="text-xs text-md3-on-surface-variant">{$t('manage.forcePasswordUpdateHelp')}</span>
        </span>
      </div>
      {#if canDisableTwoFactor}
        <div class="flex items-start gap-3 text-sm text-md3-on-surface">
          <FluentSwitch
            bind:checked={disableTwoFactorAfterReset}
            disabled={busy}
            ariaLabel={$t('manage.disableTwoFactorWithPasswordReset')}
          />
          <span class="min-w-0 flex-1 break-words">
            <span class="block font-medium">{$t('manage.disableTwoFactorWithPasswordReset')}</span>
            <span class="text-xs text-md3-on-surface-variant">{$t('manage.disableTwoFactorWithPasswordResetHelp')}</span>
          </span>
        </div>
      {/if}
    </div>

    {#if error}
      <DialogAlert message={error} />
    {/if}

    <div class="flex flex-wrap items-center justify-end gap-2 border-t border-md3-outline/60 pt-4">
      <DialogActionButton disabled={busy} onclick={onClose}>
        {$t('common.cancel')}
      </DialogActionButton>
      <DialogActionButton
        type="submit"
        variant="primary"
        disabled={busy || !password}
      >
        {#if busy}
          <ProgressRing size={16} strokeWidth={2.4} label={$t('common.loadingEllipsis')} />
          {$t('common.saving')}
        {:else}
          <Icon name="checkmark" size="16px" />
          {$t('manage.resetPassword')}
        {/if}
      </DialogActionButton>
    </div>
  </form>
</ModalFrame>
