<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { estimatePasswordStrength, generateRandomPassword } from '#lib/shared/password.ts';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import OutlinedField from '#lib/shared/ui/OutlinedField.svelte';

  interface Props {
    id: string;
    label: string;
    value?: string;
    visible?: boolean;
    disabled?: boolean;
    error?: boolean;
    placeholder?: string;
    autocomplete?: HTMLInputAttributes['autocomplete'];
    controlSize?: 'medium' | 'large';
    allowToggle?: boolean;
    allowGenerate?: boolean;
    showStrength?: boolean;
    leadingIcon?: boolean;
    ariaInvalid?: boolean;
    ariaDescribedby?: string;
    inputEl?: HTMLInputElement | null;
    onGenerate?: (password: string) => void;
  }

  let {
    id,
    label,
    value = $bindable(''),
    visible = $bindable(false),
    disabled = false,
    error = false,
    placeholder,
    autocomplete = 'current-password',
    controlSize = 'medium',
    allowToggle = true,
    allowGenerate = false,
    showStrength = false,
    leadingIcon = true,
    ariaInvalid,
    ariaDescribedby,
    inputEl = $bindable(null),
    onGenerate,
  }: Props = $props();

  const strength = $derived.by(() => {
    if (!showStrength) return { score: 0, label: '' };
    const result = estimatePasswordStrength(value);
    return { score: result.score, label: result.labelKey ? $t(result.labelKey) : '' };
  });

  function handleGenerate() {
    const generated = generateRandomPassword();
    value = generated;
    visible = true;
    onGenerate?.(generated);
  }
</script>

<div>
  <OutlinedField inputId={id} {label} {error} {disabled} {controlSize}>
    <div data-outlined-content class="relative">
      {#if leadingIcon}
        <span data-field-leading-icon class="absolute flex left-3 top-1/2 -translate-y-1/2 text-md3-on-surface-variant">
          <Icon name="password" size="18px" />
        </span>
      {/if}
      <input
        bind:this={inputEl}
        data-focus-ring="delegated"
        {id}
        type={visible ? 'text' : 'password'}
        class="w-full {leadingIcon ? 'pl-10' : 'px-3'} text-sm text-md3-on-surface placeholder:text-md3-on-surface-variant transition-colors"
        {placeholder}
        bind:value
        {disabled}
        {autocomplete}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedby}
      />
    </div>
    {#snippet end()}
      {#if allowGenerate}
        <FluentButton
          type="button"
          onclick={handleGenerate}
          {disabled}
          title={$t('dialog.changePassword.generateStrongPassword')}
          aria-label={$t('dialog.changePassword.generateStrongPassword')}
          appearance="subtle"
          class="rounded p-1 text-md3-on-surface-variant transition-colors hover:text-md3-primary-emphasis disabled:opacity-45"
          iconOnly
        >
          <Icon name="wand" size="18px" />
        </FluentButton>
      {/if}
      {#if allowToggle}
        <FluentButton
          type="button"
          onclick={() => (visible = !visible)}
          {disabled}
          aria-label={visible ? $t('login.hidePassword') : $t('login.showPassword')}
          appearance="subtle"
          class="rounded p-1 text-md3-on-surface-variant transition-colors hover:text-md3-on-surface disabled:opacity-45"
          iconOnly
        >
          <Icon name={visible ? 'eyeOff' : 'eye'} size="18px" />
        </FluentButton>
      {/if}
    {/snippet}
  </OutlinedField>

  {#if showStrength && value}
    <div class="mt-2 flex items-center gap-2">
      <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-md3-surface-container-high">
        <div
          class="h-full rounded-full transition-all duration-300"
          style="width: {(strength.score / 5) * 100}%; background: {strength.score <= 1
            ? 'var(--colorStatusDangerForeground1)'
            : strength.score <= 3
              ? 'var(--colorStatusWarningForeground1)'
              : 'var(--colorStatusSuccessForeground1)'};"
        ></div>
      </div>
      <span class="w-16 text-right text-xs text-md3-on-surface-variant">{strength.label}</span>
    </div>
  {/if}
</div>
