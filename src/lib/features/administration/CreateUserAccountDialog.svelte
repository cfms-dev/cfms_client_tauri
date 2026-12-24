<script lang="ts">
  import OutlinedField from '#lib/shared/ui/OutlinedField.svelte';
  import { onDestroy } from 'svelte';
  import { _ as t } from 'svelte-i18n';
  import DialogActionButton from '#lib/shared/ui/DialogActionButton.svelte';
  import DialogAlert from '#lib/shared/ui/DialogAlert.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';
  import PasswordField from '#lib/shared/ui/PasswordField.svelte';
  import ProgressRing from '#lib/shared/ui/ProgressRing.svelte';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';

  let {
    onSave,
    onClose,
  }: {
    onSave: (username: string, password: string, nickname: string) => Promise<void>;
    onClose: () => void;
  } = $props();

  let username = $state('');
  let nickname = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  onDestroy(() => {
    password = '';
  });

  async function submit() {
    const cleanUsername = username.trim();
    const cleanNickname = nickname.trim();

    if (!cleanUsername) {
      error = $t('manage.usernameRequired');
      return;
    }

    if (!password) {
      error = $t('manage.passwordRequired');
      return;
    }

    busy = true;
    error = null;
    try {
      await onSave(cleanUsername, password, cleanNickname);
    } catch (err) {
      error = formatUserFacingError(err);
    } finally {
      busy = false;
    }
  }
  const outlinedId = $props.id();
</script>

<ModalFrame
  title={$t('manage.createAccountTitle')}
  maxWidth="max-w-lg"
  closeLabel={$t('common.close')}
  dismissible={!busy}
  onClose={() => {
    if (!busy) onClose();
  }}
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
        <Icon name="peopleAdd" size="20px" />
      </span>
      <p class="text-sm text-md3-on-surface-variant">{$t('manage.createAccountDescription')}</p>
    </div>

    <div class="block">
      <OutlinedField inputId={`${outlinedId}-1`} label={$t('manage.username')} disabled={busy}>
        <div data-outlined-content class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 text-md3-on-surface-variant">
            <Icon name="personCircle" size="18px" />
          </span>
          <input id={`${outlinedId}-1`} data-focus-ring="delegated"
            bind:value={username}
            class="cfms-native-field w-full pl-10 pr-3 text-sm text-md3-on-surface transition"
            autocomplete="username"
            disabled={busy}
          />
        </div>
      </OutlinedField>
    </div>

    <div class="block">
      <OutlinedField inputId={`${outlinedId}-2`} label={$t('manage.nickname')} disabled={busy}>
        <div data-outlined-content class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 text-md3-on-surface-variant">
            <Icon name="edit" size="18px" />
          </span>
          <input id={`${outlinedId}-2`} data-focus-ring="delegated"
            bind:value={nickname}
            class="cfms-native-field w-full pl-10 pr-3 text-sm text-md3-on-surface transition"
            autocomplete="off"
            disabled={busy}
            placeholder={username || $t('manage.nickname')}
          />
        </div>
      </OutlinedField>
    </div>

    <PasswordField
      id={`${outlinedId}-3`}
      label={$t('dialog.changePassword.newPassword')}
      autocomplete="new-password"
      bind:value={password}
      disabled={busy}
      allowGenerate
      onGenerate={() => { error = null; }}
    />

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
        disabled={busy || !username.trim() || !password}
      >
        {#if busy}
          <ProgressRing size={16} strokeWidth={2.4} label={$t('common.saving')} />
          {$t('common.saving')}
        {:else}
          <Icon name="checkmark" size="16px" />
          {$t('common.add')}
        {/if}
      </DialogActionButton>
    </div>
  </form>
</ModalFrame>
