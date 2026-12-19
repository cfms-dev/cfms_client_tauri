<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
  import { formatBytes } from '#lib/shared/format/values.ts';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import IconButton from '#lib/shared/ui/IconButton.svelte';
  import type { JumpResult } from './object-jump.ts';

  let { result, busy, onOpen, onDownload }: {
    result: JumpResult;
    busy: boolean;
    onOpen: (result: JumpResult) => void;
    onDownload: (result: JumpResult) => void;
  } = $props();

  const directory = $derived(result.kind === 'directory');
  const type = $derived(directory ? $t('files.directory') : $t('files.document'));
</script>

<div class="jump-result">
  <div class="details">
    <Icon name={directory ? 'folder' : 'document'} size="24px" />
    <div class="description">
      <strong title={result.name || result.id}>
        {result.name || type + ' · ' + shortIdentifier(result.id)}
      </strong>
      <span>
        {#if !result.canJump && !result.canDownload}
          {$t('files.jumpNoActions')}
        {:else if !result.name}
          {$t('files.jumpMetadataUnavailable')}
        {:else}
          {result.kind === 'document' && result.size != null ? type + ' · ' + formatBytes(result.size) : type}
        {/if}
      </span>
    </div>
  </div>
  {#if result.canDownload || result.canJump}
    <div class="actions">
      {#if result.canDownload}
        <IconButton icon="arrowDownload" label={$t('common.download')} disabled={busy} onclick={() => onDownload(result)} />
      {/if}
      {#if result.canJump}
        <IconButton icon="folderOpen" label={$t('home.submitJump')} disabled={busy} onclick={() => onOpen(result)} />
      {/if}
    </div>
  {/if}
</div>

<style>
  .jump-result, .details, .actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .jump-result {
    flex-wrap: wrap;
    margin-inline: 12px;
    padding: 12px 4px;
    border-block-start: 1px solid var(--colorNeutralStroke2);
  }

  .details {
    flex: 1 1 8rem;
    min-width: 0;
    gap: 12px;
  }

  .description {
    min-width: 0;
    color: var(--colorNeutralForeground2);
    font-size: 12px;
    line-height: 16px;
    overflow-wrap: anywhere;
  }

  strong {
    display: block;
    color: var(--colorNeutralForeground1);
    font-size: 14px;
    line-height: 20px;
    font-weight: 600;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .actions {
    margin-inline-start: auto;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
</style>
