<script lang="ts">
  import { _ as t } from 'svelte-i18n';
  import AccessDeniedDialog from '#lib/features/access/AccessDeniedDialog.svelte';
  import AccessRulesManager from '#lib/features/access/AccessRulesManager.svelte';
  import BatchAccessRulesDialog from '#lib/features/access/BatchAccessRulesDialog.svelte';
  import type { FileObjectActions } from '#lib/features/files/file-object-actions.svelte.ts';
  import MoveTargetDialog from '#lib/features/files/MoveTargetDialog.svelte';
  import { laneX } from '#lib/features/files/revision-graph.ts';
  import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
  import { formatDate } from '#lib/shared/format/values.ts';
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import ManageListEditorDialog from '#lib/shared/ui/ManageListEditorDialog.svelte';
  import ModalFrame from '#lib/shared/ui/ModalFrame.svelte';

  interface Props {
    actions: FileObjectActions;
    canListUsers: boolean;
    canListGroups: boolean;
  }

  let { actions, canListUsers, canListGroups }: Props = $props();
</script>

{#if actions.documentAccessDenied}
  <AccessDeniedDialog
    documentName={actions.documentAccessDenied.name}
    documentId={actions.documentAccessDenied.id}
    accessedAt={actions.documentAccessDenied.accessedAt}
    onClose={() => (actions.documentAccessDenied = null)}
  />
{/if}

{#if actions.detailTitle}
  <ModalFrame
    title={actions.detailTitle}
    maxWidth="max-w-lg"
    closeLabel={$t('common.close')}
    onClose={() => (actions.detailTitle = null)}
  >
    <div class="p-5 space-y-3 max-h-[70vh] overflow-auto">
      {#each actions.detailRows as row}
        <div class="grid min-w-0 grid-cols-[140px_minmax(0,1fr)] gap-3 text-sm">
          <span class="text-md3-on-surface-variant">{row.label}</span>
          <span class="min-w-0 whitespace-pre-wrap text-md3-on-surface" style="overflow-wrap: anywhere;">
            {row.value || '—'}
          </span>
        </div>
      {/each}
    </div>
  </ModalFrame>
{/if}

{#if actions.moveTargetDialog}
  <MoveTargetDialog
    objectType={actions.moveTargetDialog.objectType}
    objectName={actions.moveTargetDialog.objectName}
    initialFolderId={actions.moveTargetDialog.initialFolderId}
    navigationRootId={actions.moveTargetDialog.navigationRootId}
    originalParentId={actions.moveTargetDialog.originalParentId}
    initialBreadcrumb={actions.moveTargetDialog.initialBreadcrumb}
    excludedDirectoryIds={actions.moveTargetDialog.excludedDirectoryIds}
    moving={actions.moveTargetDialog.saving}
    onMove={actions.handleMoveToTarget}
    onCancel={() => (actions.moveTargetDialog = null)}
  />
{/if}

{#if actions.batchAccessRulesDialog}
  <BatchAccessRulesDialog
    targets={actions.batchAccessRulesDialog.targets}
    initialTemplateKey={actions.batchAccessRulesDialog.initialTemplateKey}
    {canListUsers}
    {canListGroups}
    checkGuard={actions.batchAccessRulesGuard}
    onApplied={actions.refreshAfterBatchAccessRules}
    onClose={actions.closeBatchAccessRules}
  />
{/if}

{#if actions.accessRulesDialog}
  <ModalFrame
    title={actions.accessRulesDialog.title}
    maxWidth="max-w-6xl"
    resizable
    maximizable
    minWidth={680}
    minHeight={480}
    closeLabel={$t('common.close')}
    onClose={() => (actions.accessRulesDialog = null)}
  >
    <AccessRulesManager
      dacl={actions.accessRulesDialog.dacl}
      annotatedDacl={actions.accessRulesDialog.annotatedDacl}
      targetObjectType={actions.accessRulesDialog.objectType}
      serverDiagnostics={actions.accessRulesDialog.serverDiagnostics}
      {canListUsers}
      {canListGroups}
      saving={actions.accessRulesDialog.saving}
      readOnly={actions.accessRulesDialog.readOnly}
      onSave={actions.handleSaveAccessRules}
      onCancel={() => (actions.accessRulesDialog = null)}
    />
  </ModalFrame>
{/if}

{#if actions.documentTagsDialog}
  <ManageListEditorDialog
    title={$t('files.editTagsFor', { values: { name: actions.documentTagsDialog.title } })}
    description={$t('files.editTagsDescription')}
    icon="tag"
    items={actions.documentTagsDialog.tags.map((tag) => ({ id: tag, label: tag }))}
    selected={actions.documentTagsDialog.tags}
    allowAdd={true}
    addPlaceholder={$t('files.addTagPlaceholder')}
    emptyMessage={$t('files.noTags')}
    onRefresh={actions.refreshDocumentTagsEditorData}
    onSave={actions.saveDocumentTags}
    onClose={() => (actions.documentTagsDialog = null)}
  />
{/if}

{#if actions.revisionsDialog}
  <ModalFrame
    title={actions.revisionsDialog.title}
    maxWidth="max-w-2xl"
    resizable
    maximizable
    minWidth={520}
    minHeight={420}
    closeLabel={$t('common.close')}
    onClose={() => (actions.revisionsDialog = null)}
  >
    <div class="h-full max-h-[72vh] overflow-auto p-5">
      {#if actions.uploadProgress && actions.uploadProgress.documentId === actions.revisionsDialog.documentId}
        <div class="mb-4 rounded-lg border border-md3-primary/25 bg-md3-primary-container/30 p-3">
          <div class="mb-2 flex items-center justify-between gap-3 text-xs text-md3-on-primary-container">
            <span class="font-medium">{$t('files.uploadRevisionStarted')}</span>
            <span>{Math.round(actions.uploadProgress.progress * 100)}%</span>
          </div>
          <div class="h-1.5 overflow-hidden rounded-full bg-md3-surface-container-high">
            <span
              class="block h-full rounded-full bg-md3-primary transition-[width] duration-150"
              style={`width: ${Math.max(0, Math.min(1, actions.uploadProgress.progress)) * 100}%`}
            ></span>
          </div>
        </div>
      {/if}
      {#if actions.revisionsDialog.entries.length === 0}
        <p class="text-sm text-md3-on-surface-variant text-center py-8">
          {$t('files.noRevisions')}
        </p>
      {:else}
        <div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-md3-on-surface-variant">
          <div class="flex items-center gap-2 text-xs font-medium uppercase">
            <Icon name="history" size="16px" />
            {$t('files.revisionGraph')}
          </div>
          <div class="flex items-center gap-1.5 text-[11px] font-medium">
            <span class="relative inline-block h-2 w-6" aria-hidden="true">
              <span class="absolute left-0 top-1/2 h-[2.5px] w-full -translate-y-1/2 rounded-full bg-md3-primary-emphasis"></span>
              <span class="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-md3-surface-container bg-md3-primary-emphasis"></span>
            </span>
            {$t('files.currentRevisionLineage')}
          </div>
        </div>
        <div style={`--revision-graph-width: ${actions.revisionGraphWidth}px`}>
          {#each actions.revisionRows as row (row.revision.id)}
            <div class="revision-graph-row">
              <div class="revision-graph-track" aria-hidden="true">
                <svg
                  class="absolute inset-0 h-full w-full"
                  viewBox={`0 0 ${actions.revisionGraphWidth} 64`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {#each row.before as lane, index}
                    {#if lane !== null && (index !== row.lane || row.hasChildren)}
                      <line
                        class="revision-graph-path"
                        class:revision-graph-path--active={lane.isCurrentLineage}
                        x1={laneX(index)}
                        y1="0"
                        x2={laneX(index)}
                        y2="32"
                        stroke-linecap="round"
                        vector-effect="non-scaling-stroke"
                      />
                    {/if}
                  {/each}
                  {#if row.parentLane !== null}
                    <path
                      class="revision-graph-path"
                      class:revision-graph-path--active={row.parentPathInCurrentLineage}
                      d={row.parentLane === row.lane
                        ? `M ${laneX(row.lane)} 32 L ${laneX(row.lane)} 64`
                        : `M ${laneX(row.lane)} 32 C ${laneX(row.lane)} 48, ${laneX(row.parentLane)} 48, ${laneX(row.parentLane)} 64`}
                      fill="none"
                      stroke-linecap="round"
                      vector-effect="non-scaling-stroke"
                    />
                  {/if}
                  {#if row.parentLaneContinuation}
                    <path
                      class="revision-graph-path"
                      class:revision-graph-path--active={row.parentLaneContinuation.isCurrentLineage}
                      d={row.parentLaneContinuation.fromLane === row.parentLaneContinuation.toLane
                        ? `M ${laneX(row.parentLaneContinuation.fromLane)} 32 L ${laneX(row.parentLaneContinuation.toLane)} 64`
                        : `M ${laneX(row.parentLaneContinuation.fromLane)} 32 C ${laneX(row.parentLaneContinuation.fromLane)} 48, ${laneX(row.parentLaneContinuation.toLane)} 48, ${laneX(row.parentLaneContinuation.toLane)} 64`}
                      fill="none"
                      stroke-linecap="round"
                      vector-effect="non-scaling-stroke"
                    />
                  {/if}
                  {#each row.after as lane, index}
                    {#if lane !== null && index !== row.parentLane}
                      <line
                        class="revision-graph-path"
                        class:revision-graph-path--active={lane.isCurrentLineage}
                        x1={laneX(index)}
                        y1="32"
                        x2={laneX(index)}
                        y2="64"
                        stroke-linecap="round"
                        vector-effect="non-scaling-stroke"
                      />
                    {/if}
                  {/each}
                </svg>
                <span
                  class="revision-graph-node"
                  class:revision-graph-node--lineage={row.isCurrentLineage}
                  class:revision-graph-node--current={row.isCurrentRevision}
                  style={`left: ${laneX(row.lane)}px;`}
                  aria-hidden="true"
                ></span>
              </div>

              <div class="min-w-0 break-words py-3">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="text-sm font-semibold text-md3-on-surface" title={row.revision.id}>
                    {$t('files.revision')} #{shortIdentifier(row.revision.id)}
                  </p>
                  {#if row.isCurrentRevision}
                    <span class="rounded-full bg-md3-primary-container px-2 py-0.5 text-[11px] font-medium text-md3-on-primary-container">
                      {$t('files.currentRevision')}
                    </span>
                  {/if}
                </div>
                <p class="mt-1 text-xs text-md3-on-surface-variant">
                  {#if row.revision.parent_id === null || row.revision.parent_id === undefined}
                    {$t('files.rootRevision')}
                  {:else}
                    <span title={String(row.revision.parent_id)}>
                      {$t('files.parentRevision')}: #{shortIdentifier(row.revision.parent_id)}
                    </span>
                  {/if}
                  · {$t('files.created')}: {formatDate(row.revision.created_time ?? null)}
                </p>
              </div>

              <div class="flex items-center gap-1 py-3">
                {#if actions.canDownloadRevision(row.revision)}
                  <FluentButton
                    data-fluent-owner="lib-features-file-object-dialogs"
                    title={$t('common.download')}
                    onclick={() => actions.handleDownloadRevision(row.revision)}
                    type="button"
                    appearance="subtle"
                    class="rounded p-2 text-md3-on-surface-variant transition-colors hover:bg-md3-surface-container-high hover:text-md3-on-surface"
                    iconOnly
                    aria-label={$t('common.download')}
                  >
                    <Icon name="arrowDownload" size="18px" />
                  </FluentButton>
                {/if}
                {#if !row.revision.is_current && actions.canSetCurrentRevision}
                  <FluentButton
                    data-fluent-owner="lib-features-file-object-dialogs"
                    title={$t('files.setCurrentRevision')}
                    onclick={() => actions.handleSetCurrentRevision(row.revision)}
                    type="button"
                    appearance="subtle"
                    class="rounded p-2 text-md3-on-surface-variant transition-colors hover:bg-md3-primary-container hover:text-md3-on-primary-container"
                    iconOnly
                    aria-label={$t('files.setCurrentRevision')}
                  >
                    <Icon name="numberSymbol" size="18px" />
                  </FluentButton>
                {/if}
                {#if !row.revision.is_current && actions.canDeleteRevision}
                  <FluentButton
                    data-fluent-owner="lib-features-file-object-dialogs"
                    title={$t('files.deleteRevision')}
                    onclick={() => actions.handleDeleteRevision(row.revision)}
                    type="button"
                    appearance="subtle"
                    tone="danger"
                    class="rounded p-2 text-md3-on-surface-variant transition-colors hover:bg-md3-error-container hover:text-md3-on-error-container"
                    iconOnly
                    aria-label={$t('files.deleteRevision')}
                  >
                    <Icon name="delete" size="18px" />
                  </FluentButton>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </ModalFrame>
{/if}

<style>
  .revision-graph-row {
    position: relative;
    display: grid;
    grid-template-columns: var(--revision-graph-width) minmax(0, 1fr) auto;
    align-items: stretch;
    gap: 12px;
    min-height: 64px;
  }

  .revision-graph-row:not(:last-child)::after {
    position: absolute;
    right: 0;
    bottom: 0;
    left: calc(var(--revision-graph-width) + 12px);
    height: 1px;
    background: var(--colorNeutralStroke2);
    content: '';
    pointer-events: none;
  }

  .revision-graph-track {
    position: relative;
  }

  .revision-graph-path {
    stroke: var(--color-md3-on-surface-variant);
    stroke-width: 1.75;
  }

  .revision-graph-path--active {
    stroke: var(--color-md3-primary-emphasis);
    stroke-width: 2.5;
  }

  .revision-graph-node {
    position: absolute;
    top: 50%;
    width: 10px;
    height: 10px;
    pointer-events: none;
    border: 2px solid var(--color-md3-on-surface-variant);
    border-radius: 999px;
    background: var(--color-md3-surface-container);
    transform: translate(-50%, -50%);
  }

  .revision-graph-node--lineage {
    border-color: var(--color-md3-surface-container);
    background: var(--color-md3-primary-emphasis);
  }

  .revision-graph-node--current {
    width: 12px;
    height: 12px;
    border-width: 3px;
  }
</style>
