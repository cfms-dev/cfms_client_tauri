<script lang="ts">
  import FluentButton from '#lib/shared/ui/FluentButton.svelte';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { open } from '#lib/shared/platform/native-dialog.ts';
  import { _ as t } from 'svelte-i18n';
  import type { DownloadTaskDto, UploadTaskDto, TransferControlAction, BatchActionResult } from '#lib/api.ts';
  import {
    cancelDownload, controlTransferTasks, deleteDownloadedFiles, getDownloadTasks, getUploadTasks,
    getDocument, openDownloadedFile, pauseDownload, removeTransferRecords,
    resumeDownload, retryDownload, retryUploadTask,
  } from '#lib/api.ts';
  import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
  import { dialogStore } from '#lib/shared/ui/dialogs.svelte.ts';
  import { downloadStore } from '#lib/features/transfers/download-state.svelte.ts';
  import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
  import { uploadStore } from '#lib/features/transfers/upload-state.svelte.ts';
  import { downloadBatchSnapshots, refreshDownloadBatches } from '#lib/features/transfers/download-batch-control.ts';
  import {
    buildDownloadTaskRows,
    type DownloadTaskGroup,
    type DownloadTaskRow,
  } from '#lib/features/transfers/download-task-groups.ts';
  import {
    TRANSFER_SECTION_ORDER, downloadSection, matchesTransferQuery,
    uploadSection, type TransferSectionFilter, type TransferSectionKey,
  } from '#lib/features/transfers/transfer-task-view.ts';
  import { formatByteRate } from '#lib/features/transfers/transfer-speed.ts';
  import { createMarqueeRect, marqueeAutoScrollDelta } from '#lib/features/files/marquee-selection.ts';
  import { registerKeyboardCommands } from '#lib/shared/ui/keyboard.ts';
  import { pickDirectory } from '#lib/shared/platform/directory-picker.ts';
  import { flyScale } from '#lib/shared/motion/transitions.ts';
  import VirtualList from '#lib/shared/ui/VirtualList.svelte';
  import DownloadTaskCard from '#lib/features/transfers/DownloadTaskCard.svelte';
  import DownloadTaskGroupHeader from '#lib/features/transfers/DownloadTaskGroupHeader.svelte';
  import DocumentIdDownloadDialog from '#lib/features/transfers/DocumentIdDownloadDialog.svelte';
  import UploadTaskCard from '#lib/features/transfers/UploadTaskCard.svelte';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import MdCheckbox from '#lib/shared/ui/MdCheckbox.svelte';
  import UploadTaskGroupHeader from '#lib/features/transfers/UploadTaskGroupHeader.svelte';
  import ContextMenu from '#lib/shared/ui/ContextMenu.svelte';
  import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
  import {
    buildUploadTaskRows, canControlTransfer, matchesCleanup, transferId,
    type UploadTaskGroup, type CleanupKind, type TransferTask,
  } from '#lib/features/transfers/transfer-batches.ts';
  import TaskActionButton from '#lib/features/transfers/TaskActionButton.svelte';
  import { TRANSFER_ACTIONS, transferControlMenu, transferCleanupMenu } from '#lib/features/transfers/transfer-actions.ts';

  type TaskTab = 'downloads' | 'uploads';
  type GroupAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'delete' | 'remove';
  type SectionHeaderRow = { kind: 'section'; section: TransferSectionKey; count: number };
  type DownloadPageRow = SectionHeaderRow | { kind: 'download'; row: DownloadTaskRow };
  type UploadPageRow =
    | SectionHeaderRow
    | { kind: 'upload'; task: UploadTaskDto; groupId?: string }
    | { kind: 'upload-group'; group: UploadTaskGroup };

  const MARQUEE_DRAG_THRESHOLD = 4;

  let activeTab = $state<TaskTab>('downloads');
  let searchQuery = $state('');
  let sectionFilter = $state<TransferSectionFilter>('all');
  let loading = $state(false);
  let errorMessage = $state('');
  let expandedGroups = $state(new Set<string>());
  let pendingDownloadActions = $state(new Set<string>());
  let pendingUploadActions = $state(new Set<string>());
  let pendingGroupActions = $state(new Map<string, GroupAction>());
  let directDownloadOpen = $state(false);
  let directDownloadBusy = $state(false);
  let directDownloadError = $state('');
  let selectedIds = $state(new Set<string>());
  let selectedBatches = $state(new Set<string>());
  let selectionAnchorId = $state<string | null>(null);
  let bulkBusy = $state(false);
  let bulkResult = $state<{ succeeded: number; failed: Array<{ name: string; error: string }> } | null>(null);
  let cleanupMenu = $state({ open: false, x: 0, y: 0, source: null as HTMLElement | null });

  let listShell = $state<HTMLElement | null>(null);
  let marquee = $state<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    currentClientX: number;
    currentClientY: number;
    startContentX: number;
    startContentY: number;
    active: boolean;
    baseIds: Set<string>;
    baseBatches: Set<string>;
    previewIds: Set<string>;
    previewBatches: Set<string>;
  } | null>(null);
  let marqueeStyle = $state('');
  let suppressNextClick = false;
  let autoScrollFrame: number | null = null;

  $effect(() => {
    activeTab; searchQuery; sectionFilter;
    untrack(() => {
      selectedIds = new Set();
      selectedBatches = new Set();
      selectionAnchorId = null;
      cleanupMenu.open = false;
    });
  });

  const downloadTasks = $derived([...downloadStore.tasks.values()]);
  const uploadTasks = $derived(uploadStore.allTasks);

  const downloadActiveTotal = $derived(downloadTasks.filter(t => downloadSection(t) === 'active').length);
  const downloadAttentionTotal = $derived(downloadTasks.filter(t => downloadSection(t) === 'attention').length);
  const uploadActiveTotal = $derived(uploadTasks.filter(t => uploadSection(t) === 'active').length);
  const uploadAttentionTotal = $derived(uploadTasks.filter(t => uploadSection(t) === 'attention').length);

  const queryMatchedDownloads = $derived(downloadTasks.filter((task) => matchesTransferQuery(task, searchQuery)));
  const queryMatchedUploads = $derived(uploadTasks.filter((task) => matchesTransferQuery(task, searchQuery)));
  const queryMatchedTasks = $derived<TransferTask[]>(activeTab === 'downloads' ? queryMatchedDownloads : queryMatchedUploads);

  const sectionCounts = $derived.by(() => {
    const counts: Record<TransferSectionFilter, number> = {
      all: queryMatchedTasks.length,
      attention: 0,
      active: 0,
      waiting: 0,
      history: 0,
    };
    if (activeTab === 'downloads') {
      for (const task of queryMatchedDownloads) counts[downloadSection(task)] += 1;
    } else {
      for (const task of queryMatchedUploads) counts[uploadSection(task)] += 1;
    }
    return counts;
  });

  const visibleDownloads = $derived(
    queryMatchedDownloads.filter((task) => sectionFilter === 'all' || downloadSection(task) === sectionFilter),
  );
  const visibleUploads = $derived(
    queryMatchedUploads.filter((task) => sectionFilter === 'all' || uploadSection(task) === sectionFilter),
  );
  const visibleTasks = $derived<TransferTask[]>(activeTab === 'downloads' ? visibleDownloads : visibleUploads);

  const effectiveSelectedIds = $derived.by(() => {
    if (!marquee?.active) return selectedIds;
    const merged = new Set(marquee.baseIds);
    for (const id of marquee.previewIds) merged.add(id);
    return merged;
  });

  const selectionMode = $derived(effectiveSelectedIds.size > 0);
  const scopeTasks = $derived(
    selectedIds.size > 0
      ? visibleTasks.filter(task => selectedIds.has(transferId(task)))
      : visibleTasks,
  );
  const allSelected = $derived(visibleTasks.length > 0 && visibleTasks.every(task => effectiveSelectedIds.has(transferId(task))));
  const someSelected = $derived(visibleTasks.some(task => effectiveSelectedIds.has(transferId(task))));

  const aggregateDownloadSpeed = $derived(
    activeTab === 'downloads'
      ? visibleDownloads.reduce((sum, task) => sum + (downloadStore.speeds.get(task.task_id) ?? 0), 0)
      : 0,
  );

  $effect(() => {
    const visibleIds = new Set(visibleTasks.map(transferId));
    untrack(() => {
      if ([...selectedIds].some(id => !visibleIds.has(id))) {
        selectedIds = new Set([...selectedIds].filter(id => visibleIds.has(id)));
      }
    });
  });

  const cleanupItems = $derived<ContextMenuItem[]>([
    ...(!selectionMode && visibleTasks.length > 0
      ? [
          {
            id: 'select-all',
            label: $t('tasks.selectAllMatching'),
            icon: 'selectAllOn' as const,
            disabled: bulkBusy,
            onSelect: () => selectMatching(true),
          },
          { type: 'divider' as const },
        ]
      : []),
    ...transferControlMenu({ count: controlCount, run: runBulkControl, translate: $t, busy: bulkBusy }),
    ...transferCleanupMenu({
      count: kind => kind === 'active'
        ? controlCount('cancel_and_remove')
        : scopeTasks.filter(task => matchesCleanup(task, kind)).length,
      run: runCleanup,
      translate: $t,
      busy: bulkBusy,
    }),
  ]);
  const hasCleanupMenuItems = $derived(cleanupItems.some(item => !('type' in item) && !item.hidden));
  const moreScopeLabel = $derived(
    $t(selectedIds.size > 0 ? 'tasks.moreSelectedActions' : 'tasks.moreFilteredActions', { values: { count: scopeTasks.length } }),
  );
  const pauseCount = $derived(controlCount('pause'));
  const resumeCount = $derived(controlCount('resume'));
  const retryCount = $derived(controlCount('retry'));
  const finishedSelectedCount = $derived(
    selectedIds.size > 0 ? scopeTasks.filter(task => matchesCleanup(task, 'finished')).length : 0,
  );

  const downloadRows = $derived.by(() => buildDownloadPageRows());
  const uploadRows = $derived.by(() => buildUploadPageRows());
  const currentRows = $derived(activeTab === 'downloads' ? downloadRows : uploadRows);
  const hasActiveFilter = $derived(Boolean(searchQuery.trim()) || sectionFilter !== 'all');

  onMount(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'uploads') activeTab = 'uploads';
    void refresh();
    return registerKeyboardCommands([
      {
        id: 'tasks.refresh', label: () => $t('common.refresh'), group: () => $t('tasks.title'),
        shortcuts: [{ key: 'F5' }, { key: 'r', primary: true }], scope: 'page',
        enabled: () => !loading && !bulkBusy, handler: refresh,
      },
      {
        id: 'tasks.selectAll', label: () => $t('tasks.selectAllMatching'), group: () => $t('tasks.title'),
        shortcuts: [{ key: 'a', primary: true }], scope: 'page',
        enabled: () => !bulkBusy && visibleTasks.length > 0 && !directDownloadOpen,
        handler: () => selectMatching(true),
      },
    ]);
  });

  onDestroy(() => {
    cancelMarqueeAutoScroll();
  });

  async function refresh() {
    if (bulkBusy) return;
    loading = true;
    errorMessage = '';
    try {
      const [downloads, uploads] = await Promise.all([getDownloadTasks(), getUploadTasks()]);
      downloadStore.setAll(downloads);
      uploadStore.setAll(uploads);
    } catch (error) {
      errorMessage = formatUserFacingError(error);
    } finally {
      loading = false;
    }
  }

  function downloadGroupSection(group: DownloadTaskGroup): TransferSectionKey {
    if (group.tasks.some(t => downloadSection(t) === 'attention') || group.failed > 0) return 'attention';
    if (group.preparing || group.tasks.some(t => downloadSection(t) === 'active')) return 'active';
    if (group.tasks.some(t => downloadSection(t) === 'waiting')) return 'waiting';
    return 'history';
  }

  function uploadGroupSection(group: UploadTaskGroup): TransferSectionKey {
    if (group.matching.some(t => uploadSection(t) === 'attention')) return 'attention';
    if (group.matching.some(t => uploadSection(t) === 'active')) return 'active';
    if (group.matching.some(t => uploadSection(t) === 'waiting')) return 'waiting';
    return 'history';
  }

  function insertSectionHeaders<T>(
    blocks: Array<{ section: TransferSectionKey; itemCount: number; rows: T[] }>,
  ): Array<SectionHeaderRow | T> {
    if (sectionFilter !== 'all') return blocks.flatMap(b => b.rows);
    const buckets = new Map<TransferSectionKey, { itemCount: number; rows: T[] }>();
    for (const key of TRANSFER_SECTION_ORDER) buckets.set(key, { itemCount: 0, rows: [] });
    for (const block of blocks) {
      const bucket = buckets.get(block.section)!;
      bucket.itemCount += block.itemCount;
      bucket.rows.push(...block.rows);
    }
    const nonEmpty = TRANSFER_SECTION_ORDER.filter(key => buckets.get(key)!.rows.length > 0);
    if (nonEmpty.length <= 1) return nonEmpty.flatMap(key => buckets.get(key)!.rows);
    const result: Array<SectionHeaderRow | T> = [];
    for (const key of nonEmpty) {
      const bucket = buckets.get(key)!;
      result.push({ kind: 'section', section: key, count: bucket.itemCount });
      result.push(...bucket.rows);
    }
    return result;
  }

  function buildDownloadPageRows(): DownloadPageRow[] {
    const visible = new Set(visibleDownloads.map(t => t.task_id));
    const expanded = searchQuery.trim() ? new Set(downloadTasks.map(t => t.batch_id ?? '')) : expandedGroups;
    const raw = buildDownloadTaskRows(downloadTasks, expanded, $downloadBatchSnapshots);
    const blocks: Array<{ section: TransferSectionKey; itemCount: number; rows: Array<{ kind: 'download'; row: DownloadTaskRow }> }> = [];
    let currentGroupBlock: { section: TransferSectionKey; itemCount: number; rows: Array<{ kind: 'download'; row: DownloadTaskRow }> } | null = null;

    for (const row of raw) {
      if (row.kind === 'group') {
        const matching = row.group.tasks.filter(t => visible.has(t.task_id));
        const nameMatches = row.group.name.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase());
        if (!matching.length && !(row.group.preparing && nameMatches && ['all', 'active'].includes(sectionFilter))) {
          currentGroupBlock = null;
          continue;
        }
        const filteredGroup = { ...row.group, tasks: matching };
        currentGroupBlock = {
          section: downloadGroupSection(filteredGroup),
          itemCount: Math.max(1, matching.length),
          rows: [{ kind: 'download', row: { ...row, group: filteredGroup } }],
        };
        blocks.push(currentGroupBlock);
      } else if (row.kind === 'group-task') {
        if (currentGroupBlock && visible.has(row.task.task_id)) {
          currentGroupBlock.rows.push({ kind: 'download', row });
        }
      } else {
        currentGroupBlock = null;
        if (visible.has(row.task.task_id)) {
          blocks.push({
            section: downloadSection(row.task),
            itemCount: 1,
            rows: [{ kind: 'download', row }],
          });
        }
      }
    }
    return insertSectionHeaders(blocks);
  }

  function buildUploadPageRows(): UploadPageRow[] {
    const raw = buildUploadTaskRows(uploadTasks, expandedGroups, searchQuery, sectionFilter);
    const blocks: Array<{
      section: TransferSectionKey;
      itemCount: number;
      rows: Array<{ kind: 'upload'; task: UploadTaskDto; groupId?: string } | { kind: 'upload-group'; group: UploadTaskGroup }>;
    }> = [];
    let currentGroupBlock: (typeof blocks)[number] | null = null;

    for (const row of raw) {
      if (row.kind === 'group') {
        currentGroupBlock = {
          section: uploadGroupSection(row.group),
          itemCount: row.group.matching.length,
          rows: [{ kind: 'upload-group', group: row.group }],
        };
        blocks.push(currentGroupBlock);
      } else if (row.groupId && currentGroupBlock) {
        currentGroupBlock.rows.push({ kind: 'upload', task: row.task, groupId: row.groupId });
      } else {
        currentGroupBlock = null;
        blocks.push({
          section: uploadSection(row.task),
          itemCount: 1,
          rows: [{ kind: 'upload', task: row.task }],
        });
      }
    }
    return insertSectionHeaders(blocks);
  }

  function selectTasks(tasks: TransferTask[], checked: boolean) {
    const next = new Set(selectedIds);
    for (const task of tasks) checked ? next.add(transferId(task)) : next.delete(transferId(task));
    selectedIds = next;
    if (checked && tasks.length > 0) selectionAnchorId = transferId(tasks[0]);
    if (!checked) selectedBatches = new Set([...selectedBatches].filter(id => !tasks.some(task => task.batch_id === id)));
  }
  function selectBatch(id: string, tasks: TransferTask[], checked: boolean) {
    selectTasks(tasks, checked);
    const next = new Set(selectedBatches);
    checked ? next.add(id) : next.delete(id);
    selectedBatches = next;
  }
  function selectMatching(checked: boolean) {
    selectTasks(visibleTasks, checked);
    selectedBatches = checked && !searchQuery.trim() && sectionFilter === 'all'
      ? new Set(visibleTasks.map(task => task.batch_id).filter((id): id is string => Boolean(id))) : new Set();
  }
  function clearSelection() {
    selectedIds = new Set();
    selectedBatches = new Set();
    selectionAnchorId = null;
  }
  function resetFilters() {
    searchQuery = '';
    sectionFilter = 'all';
  }
  function groupSelected(tasks: TransferTask[]) { return tasks.length > 0 && tasks.every(t => effectiveSelectedIds.has(transferId(t))); }
  function groupMixed(tasks: TransferTask[]) { return !groupSelected(tasks) && tasks.some(t => effectiveSelectedIds.has(transferId(t))); }

  function orderedVisibleTaskIds(): string[] {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const row of currentRows) {
      if (row.kind === 'section') continue;
      if (row.kind === 'upload-group') {
        for (const task of row.group.matching) {
          if (!seen.has(task.upload_id)) { seen.add(task.upload_id); ids.push(task.upload_id); }
        }
      } else if (row.kind === 'upload') {
        if (!seen.has(row.task.upload_id)) { seen.add(row.task.upload_id); ids.push(row.task.upload_id); }
      } else if (row.row.kind === 'group') {
        for (const task of row.row.group.tasks) {
          if (!seen.has(task.task_id)) { seen.add(task.task_id); ids.push(task.task_id); }
        }
      } else {
        const id = row.row.task.task_id;
        if (!seen.has(id)) { seen.add(id); ids.push(id); }
      }
    }
    return ids;
  }

  function handleTaskRowClick(event: MouseEvent, task: TransferTask) {
    if (suppressNextClick || bulkBusy) return;
    const id = transferId(task);
    if (event.shiftKey && selectionAnchorId) {
      const ordered = orderedVisibleTaskIds();
      const start = ordered.indexOf(selectionAnchorId);
      const end = ordered.indexOf(id);
      if (start !== -1 && end !== -1) {
        const [from, to] = start < end ? [start, end] : [end, start];
        const next = new Set(event.ctrlKey || event.metaKey ? selectedIds : []);
        for (let i = from; i <= to; i += 1) next.add(ordered[i]);
        selectedIds = next;
        return;
      }
    }
    if (event.ctrlKey || event.metaKey || selectedIds.size > 0) {
      const checked = !selectedIds.has(id);
      selectTasks([task], checked);
    }
  }

  function handleBatchRowClick(event: MouseEvent, batchId: string, tasks: TransferTask[]) {
    if (suppressNextClick || bulkBusy || tasks.length === 0) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || selectedIds.size > 0) {
      selectBatch(batchId, tasks, !groupSelected(tasks));
    }
  }

  function triggerTouchHaptic() {
    try {
      navigator.vibrate?.(10);
    } catch {
      // Haptics are optional.
    }
  }

  function handleTaskLongPress(task: TransferTask) {
    if (bulkBusy) return;
    triggerTouchHaptic();
    selectTasks([task], !selectedIds.has(transferId(task)));
  }

  function handleBatchLongPress(batchId: string, tasks: TransferTask[]) {
    if (bulkBusy || tasks.length === 0) return;
    triggerTouchHaptic();
    selectBatch(batchId, tasks, !groupSelected(tasks));
  }

  // --- Desktop marquee drag selection ---
  function getScrollViewport(): HTMLElement | null {
    return listShell?.querySelector<HTMLElement>('.task-list-viewport') ?? null;
  }

  function isInteractiveForMarquee(target: EventTarget | null) {
    return target instanceof Element && Boolean(
      target.closest('button, fluent-button, fluent-checkbox, input, a, summary, .cfms-choice-target, .task-details'),
    );
  }

  function viewportContentPoint(viewport: HTMLElement, clientX: number, clientY: number) {
    const bounds = viewport.getBoundingClientRect();
    return {
      x: clientX - bounds.left + viewport.scrollLeft,
      y: clientY - bounds.top + viewport.scrollTop,
    };
  }

  function handleListPointerDown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || bulkBusy || !visibleTasks.length) return;
    if (isInteractiveForMarquee(event.target)) return;
    const viewport = getScrollViewport();
    if (!viewport) return;

    const start = viewportContentPoint(viewport, event.clientX, event.clientY);
    const preserve = event.ctrlKey || event.metaKey;
    marquee = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      currentClientX: event.clientX,
      currentClientY: event.clientY,
      startContentX: start.x,
      startContentY: start.y,
      active: false,
      baseIds: preserve ? new Set(selectedIds) : new Set(),
      baseBatches: preserve ? new Set(selectedBatches) : new Set(),
      previewIds: new Set(),
      previewBatches: new Set(),
    };
  }

  function handleListPointerMove(event: PointerEvent) {
    if (!marquee || marquee.pointerId !== event.pointerId) return;
    marquee.currentClientX = event.clientX;
    marquee.currentClientY = event.clientY;

    if (!marquee.active) {
      const distance = Math.hypot(
        event.clientX - marquee.startClientX,
        event.clientY - marquee.startClientY,
      );
      if (distance < MARQUEE_DRAG_THRESHOLD) return;
      marquee.active = true;
      suppressNextClick = true;
      listShell?.setPointerCapture?.(event.pointerId);
    }

    event.preventDefault();
    updateMarqueeSelection();
    queueMarqueeAutoScroll();
  }

  function tasksForBatchId(batchId: string): TransferTask[] {
    return visibleTasks.filter(task => task.batch_id === batchId);
  }

  function updateMarqueeSelection() {
    if (!listShell || !marquee?.active) return;
    const viewport = getScrollViewport();
    if (!viewport) return;
    const shellBounds = listShell.getBoundingClientRect();
    const viewBounds = viewport.getBoundingClientRect();
    const startClientX = viewBounds.left + marquee.startContentX - viewport.scrollLeft;
    const startClientY = viewBounds.top + marquee.startContentY - viewport.scrollTop;
    const clientRect = createMarqueeRect(
      { x: startClientX, y: startClientY },
      { x: marquee.currentClientX, y: marquee.currentClientY },
    );
    const clampedLeft = Math.max(0, clientRect.left - shellBounds.left);
    const clampedTop = Math.max(0, clientRect.top - shellBounds.top);
    const clampedRight = Math.min(shellBounds.width, clientRect.right - shellBounds.left);
    const clampedBottom = Math.min(shellBounds.height, clientRect.bottom - shellBounds.top);
    marqueeStyle = `left:${clampedLeft}px;top:${clampedTop}px;width:${Math.max(0, clampedRight - clampedLeft)}px;height:${Math.max(0, clampedBottom - clampedTop)}px;`;

    const hitIds = new Set<string>();
    const hitBatches = new Set<string>();
    const rowElements = listShell.querySelectorAll<HTMLElement>('[data-transfer-row-id]');
    for (const el of rowElements) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= clientRect.top || rect.top >= clientRect.bottom) continue;
      if (rect.right <= clientRect.left || rect.left >= clientRect.right) continue;
      const kind = el.dataset.transferRowKind;
      const id = el.dataset.transferRowId;
      if (!id) continue;
      if (kind === 'group') {
        hitBatches.add(id);
        for (const task of tasksForBatchId(id)) hitIds.add(transferId(task));
      } else {
        hitIds.add(id);
      }
    }
    marquee.previewIds = hitIds;
    marquee.previewBatches = hitBatches;
  }

  function queueMarqueeAutoScroll() {
    if (autoScrollFrame !== null || !marquee?.active) return;
    const viewport = getScrollViewport();
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const verticalDelta = marqueeAutoScrollDelta(marquee.currentClientY, bounds.top, bounds.bottom);
    if (verticalDelta === 0) return;

    autoScrollFrame = window.requestAnimationFrame(() => {
      autoScrollFrame = null;
      const currentViewport = getScrollViewport();
      if (!currentViewport || !marquee?.active) return;
      const previousTop = currentViewport.scrollTop;
      currentViewport.scrollBy(0, verticalDelta);
      if (currentViewport.scrollTop !== previousTop) {
        updateMarqueeSelection();
        queueMarqueeAutoScroll();
      }
    });
  }

  function finishMarquee(event: PointerEvent) {
    if (!marquee || marquee.pointerId !== event.pointerId) return;
    if (marquee.active) {
      event.preventDefault();
      updateMarqueeSelection();
      const nextIds = new Set(marquee.baseIds);
      for (const id of marquee.previewIds) nextIds.add(id);
      const nextBatches = new Set(marquee.baseBatches);
      for (const id of marquee.previewBatches) nextBatches.add(id);
      selectedIds = nextIds;
      selectedBatches = nextBatches;
      if (nextIds.size > 0) selectionAnchorId = [...nextIds].at(-1) ?? null;
      window.setTimeout(() => { suppressNextClick = false; }, 0);
    }
    if (listShell?.hasPointerCapture?.(event.pointerId)) {
      listShell.releasePointerCapture(event.pointerId);
    }
    marquee = null;
    marqueeStyle = '';
    cancelMarqueeAutoScroll();
  }

  function cancelMarqueeAutoScroll() {
    if (autoScrollFrame === null) return;
    window.cancelAnimationFrame(autoScrollFrame);
    autoScrollFrame = null;
  }

  function handleListBlankClick(event: MouseEvent) {
    if (suppressNextClick || !selectedIds.size) return;
    const target = event.target;
    if (target instanceof Element && target.closest('[data-transfer-row-id], button, fluent-button, fluent-checkbox')) {
      return;
    }
    clearSelection();
  }

  function openCleanupMenu(event: MouseEvent) {
    const source = event.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    cleanupMenu = { open: true, x: rect.left, y: rect.bottom, source };
  }

  function producerBatches(tasks = scopeTasks) {
    if (activeTab !== 'downloads' || searchQuery.trim() || sectionFilter !== 'all') return [];
    if (selectedIds.size) return [...selectedBatches];
    const ids = new Set(tasks.filter((t): t is DownloadTaskDto => !('upload_id' in t)).map(t => t.batch_id).filter((id): id is string => Boolean(id)));
    if (tasks === scopeTasks) for (const batch of $downloadBatchSnapshots) ids.add(batch.batchId);
    return [...ids];
  }
  function controlCount(action: TransferControlAction) {
    const taskCount = scopeTasks.filter(t => canControlTransfer(t, action)).length;
    const live = $downloadBatchSnapshots.filter(b => action !== 'retry' && producerBatches().includes(b.batchId)
      && (action !== 'pause' || !b.paused) && (action !== 'resume' || b.paused));
    return taskCount + live.length;
  }

  async function runBulkControl(action: TransferControlAction, tasks = scopeTasks, explicitBatch?: string) {
    if (bulkBusy) return;
    const direction = activeTab === 'uploads' ? 'upload' : 'download';
    const targets = tasks.filter(task => canControlTransfer(task, action));
    const batches = explicitBatch && !searchQuery.trim() && sectionFilter === 'all'
      ? [explicitBatch] : producerBatches(tasks);
    if (!targets.length && !batches.length) return;
    bulkBusy = true;
    bulkResult = null;
    try {
      if (action === 'cancel_and_remove' && !await dialogStore.confirm({
        title: $t('tasks.stopAndClearTitle'),
        message: $t('tasks.stopAndClearConfirm', { values: { count: targets.length } }),
        confirmLabel: $t('tasks.cleanup.active'), cancelLabel: $t('common.cancel'), danger: true,
      })) return;
      const result = await controlTransferTasks(direction, targets.map(transferId), action, batches);
      await refreshDownloadBatches();
      if (action === 'cancel_and_remove') removeSucceeded(result);
      reportBulkResult(result, tasks, []);
      await (direction === 'upload' ? refreshUploads() : refreshDownloads());
    } catch (error) { errorMessage = formatUserFacingError(error); }
    finally { bulkBusy = false; }
  }

  async function runCleanup(kind: CleanupKind, tasks = scopeTasks) {
    if (kind === 'active') return runBulkControl('cancel_and_remove', tasks);
    if (bulkBusy) return;
    const targets = tasks.filter(t => matchesCleanup(t, kind));
    if (!targets.length) return;
    bulkBusy = true;
    bulkResult = null;
    try {
      const result = await removeTransferRecords(activeTab === 'uploads' ? 'upload' : 'download', targets.map(transferId));
      removeSucceeded(result);
      reportBulkResult(result, targets);
    } catch (error) { errorMessage = formatUserFacingError(error); }
    finally { bulkBusy = false; }
  }

  function removeSucceeded(result: BatchActionResult) {
    const next = new Set(selectedIds);
    for (const id of result.succeeded) {
      if (activeTab === 'uploads') uploadStore.remove(id); else downloadStore.remove(id);
      next.delete(id);
    }
    selectedIds = next;
  }
  function reportBulkResult(result: BatchActionResult, tasks: TransferTask[], extra: Array<{ name: string; error: string }> = []) {
    bulkResult = {
      succeeded: result.succeeded.length,
      failed: result.failed.map(item => {
        const task = tasks.find(t => transferId(t) === item.id);
        return { name: task ? ('file_name' in task ? task.file_name : task.filename) : item.id, error: formatUserFacingError(item.error) };
      }).concat(extra),
    };
  }

  function sectionLabel(section: TransferSectionKey) {
    return $t(`tasks.sections.${section}`);
  }

  function toggleGroup(groupId: string) {
    const next = new Set(expandedGroups);
    next.has(groupId) ? next.delete(groupId) : next.add(groupId);
    expandedGroups = next;
  }

  async function runDownload(id: string, action: () => Promise<unknown>, refreshAfter = true) {
    pendingDownloadActions = new Set(pendingDownloadActions).add(id);
    errorMessage = '';
    try { await action(); if (refreshAfter) await refreshDownloads(); }
    catch (error) { errorMessage = formatUserFacingError(error); }
    finally { const next = new Set(pendingDownloadActions); next.delete(id); pendingDownloadActions = next; }
  }

  async function refreshDownloads() {
    downloadStore.setAll(await getDownloadTasks());
  }

  async function refreshUploads() {
    uploadStore.setAll(await getUploadTasks());
  }

  function openDirectDownloadDialog() {
    directDownloadError = '';
    directDownloadOpen = true;
  }

  function closeDirectDownloadDialog() {
    if (directDownloadBusy) return;
    directDownloadOpen = false;
    directDownloadError = '';
  }

  async function handleDirectDownload(documentId: string) {
    if (directDownloadBusy) return;
    directDownloadBusy = true;
    directDownloadError = '';

    try {
      const { filename } = await getDocument(documentId);
      directDownloadOpen = false;
      activeTab = 'downloads';
      searchQuery = '';
      sectionFilter = 'all';
      notificationStore.success($t('tasks.downloadByIdQueued', { values: { name: filename } }));

      void refreshDownloads().catch((error) => {
        errorMessage = formatUserFacingError(error);
      });
    } catch (error) {
      directDownloadError = formatUserFacingError(error);
    } finally {
      directDownloadBusy = false;
    }
  }

  async function handleOpen(id: string) { await runDownload(id, () => openDownloadedFile(id)); }
  async function handlePause(id: string) { await runDownload(id, () => pauseDownload(id)); }
  async function handleResume(id: string) { await runDownload(id, () => resumeDownload(id)); }
  async function handleRetry(id: string) { await runDownload(id, () => retryDownload(id)); }
  async function handleCancel(id: string) { await runDownload(id, () => cancelDownload(id)); }
  async function handleRemoveDownload(id: string) {
    await runDownload(id, async () => {
      const result = await removeTransferRecords('download', [id]);
      if (result.failed.length) throw new Error(result.failed[0].error);
      downloadStore.remove(id);
    }, false);
  }
  async function handleDeleteFile(id: string) {
    const confirmed = await dialogStore.confirm({
      title: $t('tasks.deleteLocalFile'),
      message: $t('tasks.deleteLocalFileConfirm'),
      confirmLabel: $t('tasks.deleteLocalFile'),
      cancelLabel: $t('common.cancel'),
      danger: true,
    });
    if (!confirmed) return;
    await runDownload(id, async () => {
      const result = await deleteDownloadedFiles([id]);
      if (result.failed.length) throw new Error(result.failed[0].error);
    });
  }

  async function runUpload(id: string, action: () => Promise<unknown>, refreshAfter = true) {
    pendingUploadActions = new Set(pendingUploadActions).add(id);
    errorMessage = '';
    try { await action(); if (refreshAfter) await refreshUploads(); }
    catch (error) { errorMessage = formatUserFacingError(error); }
    finally { const next = new Set(pendingUploadActions); next.delete(id); pendingUploadActions = next; }
  }
  async function handlePauseUpload(id: string) { await runUpload(id, () => uploadStore.pause(id)); }
  async function handleResumeUpload(id: string) { await runUpload(id, () => uploadStore.resume(id)); }
  async function handleCancelUpload(id: string) { await runUpload(id, () => uploadStore.cancel(id)); }
  async function handleRestartUpload(id: string) {
    await runUpload(id, async () => {
      await retryUploadTask(id);
      await refreshUploads();
    }, false);
  }
  async function handleReselectUpload(id: string) {
    const task = uploadStore.tasks.get(id);
    if (!task) return;
    await runUpload(id, async () => {
      let sourcePath: string | null = null;
      if (task.kind === 'directory') {
        const selected = await pickDirectory({ title: $t('files.selectFolderToUpload') });
        sourcePath = selected?.path ?? null;
      } else {
        const selected = await open({
          multiple: false,
          directory: false,
          pickerMode: 'document',
          fileAccessMode: 'scoped',
          title: $t('files.selectFilesToUpload'),
        });
        sourcePath = typeof selected === 'string' ? selected : null;
      }
      if (!sourcePath) return;
      await retryUploadTask(id, sourcePath);
      await refreshUploads();
    }, false);
  }
  async function handleRemoveUpload(id: string) {
    await runUpload(id, async () => {
      const result = await removeTransferRecords('upload', [id]);
      if (result.failed.length) throw new Error(result.failed[0].error);
      uploadStore.remove(id);
    }, false);
  }

  function groupTasks(groupId: string) { return visibleDownloads.filter((task) => task.batch_id === groupId); }
  async function runGroup(groupId: string, actionName: GroupAction, action: () => Promise<void>) {
    pendingGroupActions = new Map(pendingGroupActions).set(groupId, actionName);
    try { await action(); await refreshDownloads(); }
    catch (error) { errorMessage = formatUserFacingError(error); }
    finally { const next = new Map(pendingGroupActions); next.delete(groupId); pendingGroupActions = next; }
  }
  async function handlePauseGroup(id: string) { await runBulkControl('pause', groupTasks(id), id); }
  async function handleResumeGroup(id: string) { await runBulkControl('resume', groupTasks(id), id); }
  async function handleRetryGroup(id: string) { await runBulkControl('retry', groupTasks(id), id); }
  async function handleCancelGroup(id: string) { await runBulkControl('cancel', groupTasks(id), id); }
  async function handleStopAndClearGroup(id: string) { await runBulkControl('cancel_and_remove', groupTasks(id), id); }
  async function handleDeleteGroupFiles(id: string) {
    const completedTasks = groupTasks(id).filter((task) => task.status === 'completed');
    if (completedTasks.length === 0) return;
    const confirmed = await dialogStore.confirm({
      title: $t('tasks.deleteBatchFilesTitle'),
      message: $t('tasks.deleteBatchFilesConfirm', { values: { count: completedTasks.length } }),
      confirmLabel: $t('tasks.deleteBatchFiles'),
      cancelLabel: $t('common.cancel'),
      danger: true,
    });
    if (!confirmed) return;
    await runGroup(id, 'delete', async () => {
      const result = await deleteDownloadedFiles(completedTasks.map((task) => task.task_id));
      reportBulkResult(result, groupTasks(id));
    });
  }
  async function handleRemoveGroupRecords(id: string) {
    const tasks = groupTasks(id);
    if (tasks.length === 0) return;
    const confirmed = await dialogStore.confirm({
      title: $t('tasks.removeBatchRecordsTitle'),
      message: $t('tasks.removeBatchRecordsConfirm', { values: { count: tasks.length } }),
      confirmLabel: $t('tasks.removeBatchRecords'),
      cancelLabel: $t('common.cancel'),
    });
    if (!confirmed) return;
    await runGroup(id, 'remove', async () => {
      const result = await removeTransferRecords('download', tasks.map((task) => task.task_id));
      removeSucceeded(result);
      reportBulkResult(result, groupTasks(id));
      if (result.failed.length === 0) {
        const next = new Set(expandedGroups);
        next.delete(id);
        expandedGroups = next;
      }
    });
  }

  function handleTabKeydown(event: KeyboardEvent) {
    const tabs: Array<'downloads' | 'uploads'> = ['downloads', 'uploads'];
    const current = tabs.indexOf(activeTab);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    activeTab = tabs[next];
    const buttons = event.currentTarget instanceof HTMLElement
      ? event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      : undefined;
    buttons?.[next]?.focus();
  }

  function handlePageKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && selectedIds.size > 0 && !cleanupMenu.open && !directDownloadOpen) {
      event.preventDefault();
      clearSelection();
    }
  }

  function rowKey(row: DownloadPageRow | UploadPageRow) {
    if (row.kind === 'section') return `section:${row.section}`;
    if (row.kind === 'upload-group') return `upload-group:${row.group.id}`;
    if (row.kind === 'upload') return `upload:${row.task.upload_id}`;
    const item = row.row;
    if (item.kind === 'group') return `group:${item.group.id}`;
    return `download:${item.task.task_id}`;
  }
  function estimateSize(index: number) {
    const row = currentRows[index];
    if (row?.kind === 'section') return 36;
    return 62;
  }

  const filterChips: ReadonlyArray<{ id: TransferSectionFilter; labelKey: string }> = [
    { id: 'all', labelKey: 'tasks.all' },
    { id: 'attention', labelKey: 'tasks.sections.attention' },
    { id: 'active', labelKey: 'tasks.sections.active' },
    { id: 'waiting', labelKey: 'tasks.sections.waiting' },
    { id: 'history', labelKey: 'tasks.sections.history' },
  ];
</script>

<svelte:window onkeydown={handlePageKeydown} />

<div class="workspace-page task-page">
  <header class="task-header">
    <div class="cfms-heading-copy">
      <h1>{$t('tasks.title')}</h1>
      <p>{$t('tasks.subtitle')}</p>
    </div>
    <div class="task-header-actions">
      <TaskActionButton
        presentation="labelled"
        icon="arrowDownload"
        label={$t('tasks.downloadByIdAction')}
        tone="primary"
        onclick={openDirectDownloadDialog}
      />
      <FluentButton
        data-fluent-owner="routes-home-tasks-page"
        onclick={refresh}
        disabled={loading || bulkBusy}
        title={$t('common.refresh')}
        aria-label={$t('common.refresh')}
        type="button"
        appearance="subtle"
        class="icon-button"
        iconOnly
      >
        <Icon name="arrowClockwise" size="20px" />
      </FluentButton>
    </div>
  </header>

  <div class="task-nav-bar">
    <div class="task-tabs" role="tablist" aria-label={$t('tasks.title')}>
      <button
        data-fluent-owner="routes-home-tasks-page"
        role="tab"
        disabled={bulkBusy}
        aria-selected={activeTab === 'downloads'}
        tabindex={activeTab === 'downloads' ? 0 : -1}
        class:active={activeTab === 'downloads'}
        onclick={() => (activeTab = 'downloads')}
        onkeydown={handleTabKeydown}
      >
        <Icon name="arrowDownload" size="16px" />
        <span>{$t('tasks.downloads')}</span>
        <span class="tab-count">{downloadTasks.length}</span>
        {#if downloadAttentionTotal > 0}
          <span class="tab-indicator danger" aria-hidden="true"></span>
        {:else if downloadActiveTotal > 0}
          <span class="tab-indicator active" aria-hidden="true"></span>
        {/if}
      </button>

      <button
        data-fluent-owner="routes-home-tasks-page"
        role="tab"
        disabled={bulkBusy}
        aria-selected={activeTab === 'uploads'}
        tabindex={activeTab === 'uploads' ? 0 : -1}
        class:active={activeTab === 'uploads'}
        onclick={() => (activeTab = 'uploads')}
        onkeydown={handleTabKeydown}
      >
        <Icon name="arrowUpload" size="16px" />
        <span>{$t('tasks.uploads')}</span>
        <span class="tab-count">{uploadTasks.length}</span>
        {#if uploadAttentionTotal > 0}
          <span class="tab-indicator danger" aria-hidden="true"></span>
        {:else if uploadActiveTotal > 0}
          <span class="tab-indicator active" aria-hidden="true"></span>
        {/if}
      </button>
    </div>

    <label class="search-field cfms-input-composite cfms-field-surface">
      <Icon name="search" size="16px" />
      <span class="sr-only">{$t('tasks.search')}</span>
      <input
        class="cfms-native-field"
        data-focus-ring="delegated"
        bind:value={searchQuery}
        disabled={bulkBusy}
        placeholder={$t('tasks.searchPlaceholder')}
      />
      {#if searchQuery}
        <span class="cfms-input-composite__end">
          <FluentButton
            data-fluent-owner="routes-home-tasks-page"
            onclick={() => (searchQuery = '')}
            aria-label={$t('common.clear')}
            type="button"
            appearance="subtle"
            class="cfms-control-action"
            iconOnly
          >
            <Icon name="dismiss" size="16px" />
          </FluentButton>
        </span>
      {/if}
    </label>
  </div>

  <div
    class="command-bar"
    class:is-selecting={selectionMode}
    role="toolbar"
    aria-label={$t('tasks.bulkActions')}
    aria-busy={bulkBusy}
  >
    <div class="command-left">
      {#if selectionMode}
        <MdCheckbox
          checked={allSelected}
          indeterminate={someSelected && !allSelected}
          disabled={bulkBusy || !visibleTasks.length}
          ariaLabel={$t('tasks.selectAllMatching')}
          onChange={selectMatching}
        />
        <span class="selection-count">
          {$t('tasks.selectedScope', { values: { count: effectiveSelectedIds.size } })}
        </span>
        <FluentButton
          data-fluent-owner="routes-home-tasks-page"
          appearance="subtle"
          type="button"
          class="clear-selection-btn"
          disabled={bulkBusy}
          onclick={clearSelection}
        >
          <Icon name="dismiss" size="14px" />
          <span>{$t('tasks.clearSelection')}</span>
        </FluentButton>
      {:else}
        <div class="filter-pills" role="group" aria-label={$t('tasks.filterByStatus')}>
          {#each filterChips as chip}
            {@const count = sectionCounts[chip.id]}
            <button
              type="button"
              class="filter-pill"
              class:active={sectionFilter === chip.id}
              class:tone-danger={chip.id === 'attention' && count > 0}
              class:tone-brand={chip.id === 'active' && count > 0}
              aria-pressed={sectionFilter === chip.id}
              disabled={bulkBusy}
              onclick={() => (sectionFilter = chip.id)}
            >
              <span>{$t(chip.labelKey)}</span>
              {#if chip.id === 'all' || count > 0}
                <span class="pill-count">{count}</span>
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <div class="command-right">
      {#if !selectionMode && aggregateDownloadSpeed > 0}
        <span class="live-speed" aria-live="polite">
          <Icon name="arrowDownload" size="14px" />
          <span>{formatByteRate(aggregateDownloadSpeed)}</span>
        </span>
      {/if}

      {#if pauseCount > 0}
        <TaskActionButton
          presentation={selectionMode ? 'labelled' : 'icon'}
          icon={TRANSFER_ACTIONS.pause.icon}
          tone="warning"
          label={$t(selectionMode ? 'tasks.actionOnSelected' : 'tasks.actionOnFiltered', {
            values: { action: $t(TRANSFER_ACTIONS.pause.label), count: pauseCount },
          })}
          disabled={bulkBusy}
          onclick={() => runBulkControl('pause')}
        />
      {/if}

      {#if resumeCount > 0}
        <TaskActionButton
          presentation={selectionMode ? 'labelled' : 'icon'}
          icon={TRANSFER_ACTIONS.resume.icon}
          tone="primary"
          label={$t(selectionMode ? 'tasks.actionOnSelected' : 'tasks.actionOnFiltered', {
            values: { action: $t(TRANSFER_ACTIONS.resume.label), count: resumeCount },
          })}
          disabled={bulkBusy}
          onclick={() => runBulkControl('resume')}
        />
      {/if}

      {#if selectionMode && retryCount > 0}
        <TaskActionButton
          presentation="labelled"
          icon={TRANSFER_ACTIONS.retry.icon}
          tone="primary"
          label={$t('tasks.actionOnSelected', {
            values: { action: $t(TRANSFER_ACTIONS.retry.label), count: retryCount },
          })}
          disabled={bulkBusy}
          onclick={() => runBulkControl('retry')}
        />
      {/if}

      {#if selectionMode && finishedSelectedCount > 0}
        <TaskActionButton
          presentation="icon"
          icon="broom"
          label={$t('tasks.cleanup.finished')}
          disabled={bulkBusy}
          onclick={() => runCleanup('finished')}
        />
      {/if}

      <FluentButton
        appearance="subtle"
        iconOnly
        class="bulk-menu-trigger"
        title={moreScopeLabel}
        aria-label={moreScopeLabel}
        onclick={openCleanupMenu}
        disabled={bulkBusy || !hasCleanupMenuItems}
        aria-haspopup="menu"
        aria-expanded={cleanupMenu.open}
      >
        <Icon name="moreHorizontal" size="18px" />
      </FluentButton>
    </div>
  </div>

  {#if bulkResult}
    <div class="bulk-result" role="status" in:flyScale={{ y: -4, duration: 160 }}>
      <div class="bulk-result-head">
        <span class="cfms-icon-text__icon">
          <Icon name={bulkResult.failed.length ? 'warning' : 'checkmarkCircle'} size="16px" />
        </span>
        <span class="bulk-result-text">
          {$t('tasks.bulkResult', { values: { succeeded: bulkResult.succeeded, failed: bulkResult.failed.length } })}
        </span>
        <FluentButton
          data-fluent-owner="routes-home-tasks-page"
          onclick={() => (bulkResult = null)}
          aria-label={$t('common.close')}
          type="button"
          appearance="subtle"
          class="banner-close"
          iconOnly
        >
          <Icon name="dismiss" size="14px" />
        </FluentButton>
      </div>
      {#if bulkResult.failed.length}
        <details>
          <summary>{$t('tasks.showFailureDetails')}</summary>
          <ul>
            {#each bulkResult.failed as item}
              <li><strong>{item.name}</strong>: {item.error}</li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  {/if}

  {#if errorMessage}
    <div class="error-banner" role="alert" in:flyScale={{ y: -4, duration: 180 }}>
      <span class="cfms-icon-text__icon"><Icon name="errorCircle" size="18px" /></span>
      <span>{errorMessage}</span>
      <FluentButton
        data-fluent-owner="routes-home-tasks-page"
        onclick={() => (errorMessage = '')}
        aria-label={$t('common.close')}
        type="button"
        appearance="subtle"
        class="banner-close"
        iconOnly
      >
        <Icon name="dismiss" size="16px" />
      </FluentButton>
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <section
    bind:this={listShell}
    class="task-list-shell"
    class:is-marquee-selecting={marquee?.active}
    aria-busy={loading}
    onclick={handleListBlankClick}
    onpointerdown={handleListPointerDown}
    onpointermove={handleListPointerMove}
    onpointerup={finishMarquee}
    onpointercancel={finishMarquee}
  >
    {#if currentRows.length > 0}
      <VirtualList
        items={currentRows}
        keyOf={rowKey}
        estimateSize={estimateSize}
        gap={0}
        overscan={8}
        threshold={32}
        resetKey={`${activeTab}:${sectionFilter}:${searchQuery}`}
        viewportClass="task-list-viewport"
        contentClass="task-list-content"
        itemClass="task-list-item"
        keyboardNavigation
        keyboardTargetSelector="button, fluent-button, fluent-checkbox"
      >
        {#snippet children(row)}
          {#if row.kind === 'section'}
            <div class="section-divider tone-{row.section}" role="heading" aria-level="2">
              <span class="section-divider-label">{sectionLabel(row.section)}</span>
              <span class="section-divider-count">{row.count}</span>
            </div>
          {:else if row.kind === 'upload-group'}
            <UploadTaskGroupHeader
              group={row.group}
              expanded={expandedGroups.has(row.group.id) || Boolean(searchQuery.trim())}
              pending={bulkBusy}
              selected={groupSelected(row.group.matching)}
              indeterminate={groupMixed(row.group.matching)}
              selectionActive={selectionMode}
              selectDisabled={bulkBusy}
              selectAriaLabel={$t('tasks.selectBatch', { values: { name: row.group.name } })}
              onSelectChange={checked => selectBatch(row.group.id, row.group.matching, checked)}
              onRowClick={event => handleBatchRowClick(event, row.group.id, row.group.matching)}
              onRowLongPress={() => handleBatchLongPress(row.group.id, row.group.matching)}
              onToggle={() => toggleGroup(row.group.id)}
              onControl={action => runBulkControl(action, row.group.matching)}
              onRemove={kind => runCleanup(kind, row.group.matching)}
            />
          {:else if row.kind === 'upload'}
            <UploadTaskCard
              task={row.task}
              onPause={handlePauseUpload}
              onResume={handleResumeUpload}
              onRestart={handleRestartUpload}
              onReselect={handleReselectUpload}
              onCancel={handleCancelUpload}
              onRemove={handleRemoveUpload}
              pending={bulkBusy || pendingUploadActions.has(row.task.upload_id)}
              selected={effectiveSelectedIds.has(row.task.upload_id)}
              selectionActive={selectionMode}
              selectDisabled={bulkBusy}
              selectAriaLabel={$t('tasks.selectTask', { values: { name: row.task.file_name } })}
              onSelectChange={checked => selectTasks([row.task], checked)}
              onRowClick={event => handleTaskRowClick(event, row.task)}
              onRowLongPress={() => handleTaskLongPress(row.task)}
              indented={Boolean(row.groupId)}
            />
          {:else if row.row.kind === 'group'}
            {@const group = row.row.group}
            <DownloadTaskGroupHeader
              group={group}
              expanded={expandedGroups.has(group.id) || Boolean(searchQuery.trim())}
              selected={groupSelected(group.tasks)}
              indeterminate={groupMixed(group.tasks)}
              selectionActive={selectionMode}
              selectDisabled={bulkBusy || !group.tasks.length}
              selectAriaLabel={$t('tasks.selectBatch', { values: { name: group.name } })}
              onSelectChange={checked => selectBatch(group.id, group.tasks, checked)}
              onRowClick={event => handleBatchRowClick(event, group.id, group.tasks)}
              onRowLongPress={() => handleBatchLongPress(group.id, group.tasks)}
              onToggle={toggleGroup}
              onPause={handlePauseGroup}
              onResume={handleResumeGroup}
              onRetry={handleRetryGroup}
              onCancel={handleCancelGroup}
              onStopAndClear={handleStopAndClearGroup}
              onDeleteFiles={handleDeleteGroupFiles}
              onRemoveRecords={handleRemoveGroupRecords}
              bytesPerSecond={group.tasks.reduce((sum, task) => sum + (downloadStore.speeds.get(task.task_id) ?? 0), 0)}
              pendingAction={bulkBusy ? 'cancel' : pendingGroupActions.get(group.id) ?? null}
            />
          {:else}
            {@const task = row.row.task}
            <DownloadTaskCard
              task={task}
              onPause={handlePause}
              onResume={handleResume}
              onRetry={handleRetry}
              onCancel={handleCancel}
              onOpen={handleOpen}
              onRemove={handleRemoveDownload}
              onDeleteFile={handleDeleteFile}
              bytesPerSecond={downloadStore.speeds.get(task.task_id) ?? 0}
              pendingAction={bulkBusy || pendingDownloadActions.has(task.task_id) ? 'cancel' : null}
              selected={effectiveSelectedIds.has(task.task_id)}
              selectionActive={selectionMode}
              selectDisabled={bulkBusy}
              selectAriaLabel={$t('tasks.selectTask', { values: { name: task.filename } })}
              onSelectChange={checked => selectTasks([task], checked)}
              onRowClick={event => handleTaskRowClick(event, task)}
              onRowLongPress={() => handleTaskLongPress(task)}
              indented={row.row.kind === 'group-task'}
            />
          {/if}
        {/snippet}
      </VirtualList>
    {:else if !loading}
      <div class="empty-state" in:flyScale={{ y: 8, duration: 220 }}>
        <span class="empty-icon" aria-hidden="true">
          <Icon name={hasActiveFilter ? 'filter' : activeTab === 'downloads' ? 'arrowDownload' : 'arrowUpload'} size="36px" />
        </span>
        <h2>{hasActiveFilter ? $t('tasks.noSearchResults') : activeTab === 'downloads' ? $t('tasks.noDownloadTasks') : $t('tasks.noUploadTasks')}</h2>
        {#if !hasActiveFilter}
          <p>{$t('tasks.emptyHint')}</p>
        {:else}
          <FluentButton
            data-fluent-owner="routes-home-tasks-page"
            appearance="subtle"
            type="button"
            class="empty-reset-btn"
            onclick={resetFilters}
          >
            <Icon name="eraser" size="16px" />
            <span>{$t('common.clear')}</span>
          </FluentButton>
        {/if}
      </div>
    {/if}

    {#if marquee?.active}
      <div class="task-marquee" style={marqueeStyle} aria-hidden="true"></div>
    {/if}
  </section>
</div>

<ContextMenu
  open={cleanupMenu.open}
  x={cleanupMenu.x}
  y={cleanupMenu.y}
  sourceElement={cleanupMenu.source}
  items={cleanupItems}
  onClose={() => (cleanupMenu.open = false)}
/>

<DocumentIdDownloadDialog
  open={directDownloadOpen}
  busy={directDownloadBusy}
  error={directDownloadError}
  onClose={closeDirectDownloadDialog}
  onSubmit={handleDirectDownload}
/>

<style>
  .task-page {
    display: flex;
    height: 100%;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    gap: 14px;
    overflow: hidden;
    padding: 24px clamp(1rem, 2vw, 1.5rem) 16px;
  }

  .task-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .task-header h1 {
    color: var(--colorNeutralForeground1);
    font: 600 28px/36px var(--fontFamilyBase);
  }

  .task-header p {
    max-width: 68ch;
    color: var(--colorNeutralForeground3);
    font: 400 14px/20px var(--fontFamilyBase);
  }

  .task-header-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
  }

  :global(.icon-button[data-fluent-owner="routes-home-tasks-page"]) {
    display: grid;
    width: 32px;
    height: 32px;
    flex: none;
    place-items: center;
    border-radius: var(--borderRadiusMedium);
    color: var(--colorNeutralForeground3);
    transition: color 120ms var(--motion-easing-standard), background-color 120ms var(--motion-easing-standard);
  }

  :global(.icon-button[data-fluent-owner="routes-home-tasks-page"]:hover:not(:is(:disabled, [disabled]))) {
    background: var(--colorNeutralBackground1Hover);
    color: var(--colorNeutralForeground1);
  }

  :global(.icon-button[data-fluent-owner="routes-home-tasks-page"]:is(:disabled, [disabled])) {
    opacity: 0.45;
  }

  .task-nav-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px 16px;
    border-bottom: 1px solid var(--colorNeutralStroke2);
    padding-bottom: 2px;
  }

  .task-tabs {
    display: flex;
    flex: none;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
    margin-bottom: -3px;
  }

  .task-tabs::-webkit-scrollbar {
    display: none;
  }

  .task-tabs button {
    position: relative;
    display: inline-flex;
    min-height: 38px;
    align-items: center;
    gap: 8px;
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: var(--borderRadiusMedium) var(--borderRadiusMedium) 0 0;
    padding: 0 12px;
    background: transparent;
    color: var(--colorNeutralForeground3);
    font: 600 13px/18px var(--fontFamilyBase);
    white-space: nowrap;
    cursor: pointer;
    transition: color 140ms var(--motion-easing-standard), border-color 160ms var(--motion-easing-standard), background-color 140ms var(--motion-easing-standard);
  }

  .task-tabs button:hover:not(:disabled) {
    color: var(--colorNeutralForeground1);
    background: var(--colorNeutralBackground1Hover);
  }

  .task-tabs button:focus-visible {
    outline: 2px solid var(--colorStrokeFocus2);
    outline-offset: -2px;
  }

  .task-tabs button.active {
    border-bottom-color: var(--colorCompoundBrandForeground1);
    color: var(--colorNeutralForeground1);
  }

  .tab-count {
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--colorNeutralForeground3);
  }

  .task-tabs button.active .tab-count {
    color: var(--colorBrandForeground1);
  }

  .tab-indicator {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    flex: none;
  }

  .tab-indicator.active {
    background: var(--colorCompoundBrandForeground1);
  }

  .tab-indicator.danger {
    background: var(--colorStatusDangerForeground1);
  }

  .search-field {
    display: flex;
    flex: 0 1 320px;
    min-width: 200px;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    border: 1px solid var(--colorNeutralStroke1);
    border-radius: var(--borderRadiusMedium);
    color: var(--colorNeutralForeground3);
    background: var(--cfms-field-background);
    transition: border-color 140ms var(--motion-easing-standard), box-shadow 140ms var(--motion-easing-standard);
  }

  .search-field:focus-within {
    border-color: var(--colorStrokeFocus2);
    box-shadow: inset 0 0 0 1px var(--colorStrokeFocus2);
  }

  .search-field input {
    min-width: 0;
    width: 100%;
    flex: 1;
    appearance: none;
    border: 0 !important;
    outline: 0;
    padding: 0;
    color: var(--colorNeutralForeground1);
    background: transparent;
    box-shadow: none !important;
    font: 400 13px/18px var(--fontFamilyBase);
  }

  .search-field input::placeholder {
    color: var(--colorNeutralForeground3);
    opacity: 1;
  }

  .command-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    min-height: 40px;
    padding: 4px 2px;
    border: 1px solid transparent;
    border-radius: var(--borderRadiusLarge);
    background: transparent;
    transition: background-color 140ms var(--motion-easing-standard), border-color 140ms var(--motion-easing-standard), padding 140ms var(--motion-easing-standard);
  }

  .command-bar.is-selecting {
    padding: 4px 10px;
    border-color: var(--colorNeutralStroke1);
    background: var(--colorNeutralBackground1);
  }

  .command-left {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    align-items: center;
    gap: 10px;
  }

  .command-right {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
  }

  .selection-count {
    color: var(--colorBrandForeground1);
    font: 600 13px/18px var(--fontFamilyBase);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  :global(.clear-selection-btn[data-fluent-owner="routes-home-tasks-page"]) {
    min-height: 28px;
    gap: 4px;
    padding: 0 8px;
    font-size: 12px;
    color: var(--colorNeutralForeground3);
  }

  :global(.clear-selection-btn[data-fluent-owner="routes-home-tasks-page"]:hover:not([disabled])) {
    color: var(--colorNeutralForeground1);
  }

  .filter-pills {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    padding-block: 2px;
  }

  .filter-pills::-webkit-scrollbar {
    display: none;
  }

  .filter-pill {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: 999px;
    background: transparent;
    color: var(--colorNeutralForeground2);
    font: 500 12px/16px var(--fontFamilyBase);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms var(--motion-easing-standard), border-color 120ms var(--motion-easing-standard), color 120ms var(--motion-easing-standard);
  }

  .filter-pill:hover:not(:disabled) {
    background: var(--colorNeutralBackground1Hover);
    color: var(--colorNeutralForeground1);
  }

  .filter-pill:focus-visible {
    outline: 2px solid var(--colorStrokeFocus2);
    outline-offset: 1px;
  }

  .filter-pill.active {
    border-color: var(--colorBrandStroke2);
    background: color-mix(in srgb, var(--colorBrandBackground2) 72%, transparent);
    color: var(--colorBrandForeground1);
    font-weight: 600;
  }

  .filter-pill.tone-danger:not(.active) {
    border-color: color-mix(in srgb, var(--colorStatusDangerForeground1) 35%, transparent);
    color: var(--colorStatusDangerForeground1);
  }

  .filter-pill.tone-brand:not(.active) {
    border-color: color-mix(in srgb, var(--colorCompoundBrandForeground1) 40%, transparent);
    color: var(--colorBrandForeground1);
  }

  .pill-count {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
  }

  .live-speed {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--colorBrandBackground2) 65%, transparent);
    color: var(--colorBrandForeground1);
    font: 600 12px/16px var(--fontFamilyBase);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .command-right :global(.bulk-menu-trigger[icon-only]) {
    inline-size: 32px;
    block-size: 32px;
  }

  .bulk-result {
    padding: 8px 12px;
    border: 1px solid var(--colorNeutralStroke2);
    border-radius: var(--borderRadiusLarge);
    background: color-mix(in srgb, var(--colorNeutralBackground1) 70%, transparent);
    font: 400 13px/18px var(--fontFamilyBase);
    color: var(--colorNeutralForeground1);
  }

  .bulk-result-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .bulk-result-text {
    flex: 1;
    min-width: 0;
  }

  .bulk-result details {
    margin-top: 6px;
    font-size: 12px;
    color: var(--colorNeutralForeground2);
  }

  .bulk-result ul {
    margin: 6px 0 0;
    padding-inline-start: 20px;
    max-height: 160px;
    overflow: auto;
  }

  .error-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    border: 1px solid color-mix(in srgb, var(--colorStatusDangerForeground1) 40%, transparent);
    border-radius: var(--borderRadiusLarge);
    padding: 8px 12px;
    color: var(--colorStatusDangerForeground1);
    background: color-mix(in srgb, var(--colorStatusDangerBackground1) 70%, transparent);
    font: 400 13px/18px var(--fontFamilyBase);
  }

  .error-banner span:nth-child(2) {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
  }

  :global(.banner-close[data-fluent-owner="routes-home-tasks-page"][icon-only]) {
    inline-size: 28px;
    block-size: 28px;
    flex: none;
  }

  .task-list-shell {
    position: relative;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    overflow: hidden;
    background: transparent;
  }

  .task-list-shell.is-marquee-selecting {
    cursor: crosshair;
    user-select: none;
  }

  .task-marquee {
    position: absolute;
    z-index: 8;
    border: 1px solid var(--colorCompoundBrandForeground1);
    border-radius: var(--borderRadiusMedium);
    background: color-mix(in srgb, var(--colorCompoundBrandForeground1) 16%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--colorCompoundBrandForeground1) 12%, transparent) inset;
    pointer-events: none;
  }

  :global(.task-list-viewport) {
    height: 100%;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .section-divider {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 10px 6px;
    color: var(--colorNeutralForeground3);
    font: 600 12px/16px var(--fontFamilyBase);
  }

  .section-divider.tone-attention {
    color: var(--colorStatusDangerForeground1);
  }

  .section-divider.tone-active {
    color: var(--colorBrandForeground1);
  }

  .section-divider-count {
    font-size: 12px;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    opacity: 0.78;
  }

  .empty-state {
    display: grid;
    min-height: 0;
    flex: 1;
    place-items: center;
    align-content: center;
    gap: 10px;
    padding: 2rem;
    color: var(--colorNeutralForeground3);
    text-align: center;
  }

  .empty-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--colorNeutralForeground3);
    opacity: 0.72;
  }

  .empty-state h2 {
    margin: 0;
    color: var(--colorNeutralForeground1);
    font: 600 15px/22px var(--fontFamilyBase);
  }

  .empty-state p {
    margin: 0;
    max-width: 52ch;
    font: 400 13px/18px var(--fontFamilyBase);
  }

  :global(.empty-reset-btn[data-fluent-owner="routes-home-tasks-page"]) {
    margin-top: 4px;
    gap: 6px;
  }

  @media (max-width: 780px) {
    .task-nav-bar {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
      border-bottom: 0;
      padding-bottom: 0;
    }

    .task-tabs {
      border-bottom: 1px solid var(--colorNeutralStroke2);
      margin-bottom: 0;
    }

    .search-field {
      flex: 1 1 auto;
      min-width: 0;
      margin-bottom: 0;
    }

    .command-bar {
      flex-wrap: wrap;
    }
  }

  @media (max-width: 520px) {
    .task-page {
      padding: 16px;
      gap: 12px;
    }

    .command-right {
      flex-basis: 100%;
      justify-content: flex-end;
    }
  }

  @media (pointer: coarse) {
    .command-right :global(.bulk-menu-trigger[icon-only]),
    :global(.icon-button[data-fluent-owner="routes-home-tasks-page"]) {
      width: 44px;
      height: 44px;
      inline-size: 44px;
      block-size: 44px;
    }

    .task-tabs button {
      min-height: 44px;
    }

    .filter-pill {
      height: 36px;
      padding: 0 12px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.icon-button[data-fluent-owner="routes-home-tasks-page"]),
    .task-tabs button,
    .search-field,
    .command-bar,
    .filter-pill {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .command-bar.is-selecting,
    .filter-pill.active,
    .task-marquee {
      border-color: Highlight;
    }
  }
</style>
