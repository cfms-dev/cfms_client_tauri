import { stubInstantAnimations } from '../../../test/dom-fixtures';
// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadStore } from "#lib/features/transfers/download-state.svelte.ts";
import type { DownloadTaskDto } from '#lib/api.ts';
import TasksPage from '#lib/app/transfers/TransfersPage.svelte';

const mocks = vi.hoisted(() => ({
  getDocumentInfo: vi.fn(),
  getDocument: vi.fn(),
  getDownloadTasks: vi.fn(),
  getUploadTasks: vi.fn(),
  setDownloads: vi.fn(),
  setUploads: vi.fn(),
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
  confirmDialog: vi.fn(),
  deleteDownloadedFiles: vi.fn(),
  removeTransferRecords: vi.fn(),
  controlTransferTasks: vi.fn(),
}));

vi.mock('#lib/api.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('#lib/api.ts')>(),
  cancelDownload: vi.fn(),
  controlTransferTasks: mocks.controlTransferTasks,
  deleteDownloadedFiles: mocks.deleteDownloadedFiles,
  getDocument: mocks.getDocument,
  getDocumentInfo: mocks.getDocumentInfo,
  getDownloadTasks: mocks.getDownloadTasks,
  getUploadTasks: mocks.getUploadTasks,
  openDownloadedFile: vi.fn(),
  pauseDownload: vi.fn(),
  removeTransferRecords: mocks.removeTransferRecords,
  resumeDownload: vi.fn(),
  retryDownload: vi.fn(),
  retryUploadTask: vi.fn(),
}));

vi.mock('#lib/features/transfers/download-state.svelte.ts', () => ({
  downloadStore: {
    tasks: new Map(),
    speeds: new Map(),
    setAll: mocks.setDownloads,
    remove: vi.fn(),
  }
}));
vi.mock('#lib/features/transfers/upload-state.svelte.ts', () => ({
  uploadStore: {
    allTasks: [],
    tasks: new Map(),
    setAll: mocks.setUploads,
    remove: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    registerRunner: vi.fn(),
  }
}));
vi.mock('#lib/shared/notifications/notifications.svelte.ts', () => ({
  notificationStore: {
    success: mocks.notifySuccess,
    error: mocks.notifyError,
  }
}));

vi.mock('#lib/shared/ui/dialogs.svelte.ts', () => ({
  dialogStore: { confirm: mocks.confirmDialog },
}));

vi.mock('#lib/features/transfers/download-batch-control.ts', () => ({
  downloadBatchSnapshots: {
    subscribe(run: (value: never[]) => void) {
      run([]);
      return () => undefined;
    },
  },
  refreshDownloadBatches: vi.fn().mockResolvedValue(undefined),
  resumeActiveDownloadBatches: vi.fn(),
  stopActiveDownloadBatch: vi.fn(),
  stopDownloadBatchAndWait: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('#lib/shared/ui/keyboard.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('#lib/shared/ui/keyboard.ts')>(),
  registerKeyboardCommands: () => () => undefined,
}));

vi.mock('#lib/shared/motion/transitions.ts', () => ({
  flyScale: () => ({ duration: 0 }),
  menuScale: () => ({ duration: 0 }),
}));

vi.mock('svelte-i18n', () => ({
  _: {
    subscribe(run: (translate: (key: string, options?: { values?: { name?: string } }) => string) => void) {
      run((key, options) => options?.values?.name ? `${key}:${options.values.name}` : key);
      return () => undefined;
    },
  },
}));

beforeEach(stubInstantAnimations);

beforeEach(() => {
  mocks.getDocument.mockResolvedValue({
    task_id: 'task-1',
    file_id: 'document-42',
    filename: 'Report.pdf',
    file_path: 'downloads/Report.pdf',
  });
  mocks.getDownloadTasks.mockResolvedValue([]);
  mocks.getUploadTasks.mockResolvedValue([]);
  mocks.confirmDialog.mockResolvedValue(true);
  mocks.deleteDownloadedFiles.mockResolvedValue({ succeeded: [], failed: [] });
  mocks.removeTransferRecords.mockResolvedValue({ succeeded: [], failed: [] });
  mocks.controlTransferTasks.mockResolvedValue({ succeeded: [], failed: [] });
});

describe('bulk selection and cleanup', () => {
  async function openManagement() {
    await fireEvent.click(screen.getByRole('button', { name: /tasks.more(Selected|Filtered)Actions/ }));
  }
  async function selectAll() {
    await openManagement();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.selectAllMatching' }));
  }

  it('hides checkboxes at rest and avoids a duplicate all-finished cleanup action', async () => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    await renderLoadedPage();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    const actions = screen.getByRole('toolbar', { name: 'tasks.bulkActions' });
    expect(within(actions).queryAllByRole('button', { name: 'tasks.actionOnFiltered' })).toHaveLength(0);
    await openManagement();
    expect(screen.getAllByRole('menuitem').map(item => item.textContent?.trim())).toEqual([
      'tasks.selectAllMatching',
      'tasks.cleanup.completed (1)',
    ]);
  });

  it('restores focus to the more button after Escape without changing batch expansion', async () => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    await renderLoadedPage();
    const trigger = screen.getByRole('button', { name: 'tasks.moreFilteredActions' });
    trigger.focus();
    await fireEvent.click(trigger);
    const firstItem = screen.getByRole('menuitem', { name: 'tasks.selectAllMatching' });
    await waitFor(() => expect(document.activeElement).toBe(firstItem));
    await fireEvent.keyDown(firstItem, { key: 'Escape' });
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByRole('button', { name: /tasks.expandBatchNamed/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('selects a batch via Ctrl+Click without expanding its children', async () => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    await renderLoadedPage();
    const batchHeading = screen.getByText('Evidence bundle');
    await fireEvent.click(batchHeading, { ctrlKey: true });
    expect(screen.getByText('tasks.selectedScope')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /tasks.selectBatch/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /tasks.expandBatchNamed/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('selects intersecting tasks via desktop marquee drag selection', async () => {
    downloadStore.tasks.set('a', { ...batchTask('a', 'completed'), batch_id: null });
    downloadStore.tasks.set('b', { ...batchTask('b', 'completed'), batch_id: null });
    downloadStore.tasks.set('c', { ...batchTask('c', 'completed'), batch_id: null });
    const { container } = await renderLoadedPage();
    const shell = container.querySelector('.task-list-shell') as HTMLElement;
    const viewport = container.querySelector('.task-list-viewport') as HTMLElement;
    const rect = (top: number, bottom: number) => ({
      left: 0, right: 600, top, bottom, width: 600, height: bottom - top, x: 0, y: top, toJSON: () => ({}),
    });
    vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue(rect(0, 400));
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(rect(0, 400));
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-transfer-row-id]'));
    rows.forEach((row, index) => {
      vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect(index * 60, (index + 1) * 60));
    });

    await fireEvent.pointerDown(shell, { pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse', clientX: 20, clientY: 10 });
    await fireEvent.pointerMove(shell, { pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse', clientX: 120, clientY: 95 });
    expect(container.querySelector('.task-marquee')).toBeTruthy();
    await fireEvent.pointerUp(shell, { pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse', clientX: 120, clientY: 95 });

    expect(screen.getByText('tasks.selectedScope')).toBeTruthy();
    expect(container.querySelectorAll('.task-row-selected')).toHaveLength(2);
  });

  it('enters selection mode via touch long-press and cancels when scrolling', async () => {
    vi.useFakeTimers();
    try {
      downloadStore.tasks.set('a', { ...batchTask('a', 'completed'), batch_id: null });
      const { container } = await renderLoadedPage();
      const row = container.querySelector('[data-transfer-row-id="a"]') as HTMLElement;

      // Moving finger cancels long-press so scrolling does not select
      await fireEvent.pointerDown(row, { pointerId: 2, pointerType: 'touch', clientX: 40, clientY: 40 });
      await fireEvent.pointerMove(row, { pointerId: 2, pointerType: 'touch', clientX: 40, clientY: 80 });
      vi.advanceTimersByTime(500);
      expect(screen.queryByText('tasks.selectedScope')).toBeNull();

      // Holding steady selects the row and reveals checkboxes
      await fireEvent.pointerDown(row, { pointerId: 3, pointerType: 'touch', clientX: 40, clientY: 40 });
      vi.advanceTimersByTime(460);
      await fireEvent.pointerUp(row, { pointerId: 3, pointerType: 'touch', clientX: 40, clientY: 40 });
      expect(screen.getByText('tasks.selectedScope')).toBeTruthy();
      expect(screen.getByRole('checkbox', { name: /tasks.selectTask/ })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('selects and clears all 67 matches beyond the rendered virtual rows', async () => {
    const tasks = Array.from({ length: 67 }, (_, i) => ({ ...batchTask(`file-${i}`, 'completed'), batch_id: null }));
    for (const task of tasks) downloadStore.tasks.set(task.task_id, task);
    await renderLoadedPage();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    await selectAll();
    expect(screen.getAllByRole('checkbox').length).toBeLessThan(68);
    await openManagement();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.cleanup.completed (67)' }));
    await waitFor(() => expect(mocks.removeTransferRecords).toHaveBeenCalledWith('download', tasks.map(t => t.task_id)));
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(screen.queryByText('tasks.bulkResult')).toBeNull();
  });

  it('clears selection when filters change and only acts on matching failed tasks', async () => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    downloadStore.tasks.set('failed', batchTask('failed', 'failed'));
    await renderLoadedPage();
    await selectAll();
    expect(screen.getByText('tasks.selectedScope')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'tasks.clearSelection' }));
    expect(screen.queryByText('tasks.selectedScope')).toBeNull();
    const attentionPill = screen.getByRole('button', { name: /tasks\.sections\.attention/ });
    await fireEvent.click(attentionPill);
    expect(attentionPill.getAttribute('aria-pressed')).toBe('true');
    await openManagement();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.cleanup.failed (1)' }));
    await waitFor(() => expect(mocks.removeTransferRecords).toHaveBeenCalledWith('download', ['failed']));
  });

  it('clears selection on Escape and switches back to status filter pills', async () => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    await renderLoadedPage();
    await selectAll();
    expect(screen.getByText('tasks.selectedScope')).toBeTruthy();
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('tasks.selectedScope')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByRole('group', { name: 'tasks.filterByStatus' })).toBeTruthy();
  });

  it('omits dead progress bars, status pills, and paths on terminal rows and keeps remove actions hover-consistent', async () => {
    downloadStore.tasks.set('complete', { ...batchTask('complete', 'completed'), batch_id: null, file_path: '\\\\?\\C:\\Downloads\\report.pdf' });
    downloadStore.tasks.set('deleted', { ...batchTask('deleted', 'deleted'), batch_id: null, file_path: '\\\\?\\C:\\Downloads\\old.txt' });
    downloadStore.tasks.set('active', { ...batchTask('active', 'downloading'), batch_id: null, progress: 0.4, current_bytes: 4, total_bytes: 10 });
    const { container } = await renderLoadedPage();

    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 2, name: /tasks\.sections\.active/ })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /tasks\.sections\.history/ })).toBeTruthy();
    expect(screen.queryByText(/Downloads/)).toBeNull();
    expect(container.querySelectorAll('.status-pill')).toHaveLength(0);
    expect(container.querySelectorAll('.row-actions-group')).toHaveLength(3);

    const completeRow = container.querySelector('[data-transfer-row-id="complete"]') as HTMLElement;
    const deletedRow = container.querySelector('[data-transfer-row-id="deleted"]') as HTMLElement;
    expect(deletedRow.classList.contains('task-row-deleted')).toBe(true);
    expect(deletedRow.querySelector('.inline-status')).toBeNull();
    expect(within(deletedRow).getByRole('button', { name: 'tasks.removeRecord' })).toBeTruthy();
    expect(within(deletedRow).queryByRole('button', { name: 'tasks.deleteLocalFile' })).toBeNull();

    expect(within(completeRow).getByRole('button', { name: 'tasks.deleteLocalFile' })).toBeTruthy();
    expect(within(completeRow).queryByRole('button', { name: 'tasks.removeRecord' })).toBeNull();

    await fireEvent.click(within(completeRow).getByRole('button', { name: 'common.showMore' }));
    expect(completeRow.querySelector('.task-details')).toBeTruthy();
    expect(completeRow.querySelector('.detail-actions')).toBeNull();

    await fireEvent.click(within(completeRow).getByRole('button', { name: 'tasks.deleteLocalFile' }));
    await waitFor(() => expect(mocks.deleteDownloadedFiles).toHaveBeenCalledWith(['complete']));
  });

  it('confirms stopping work and waits for acknowledgement before removing records', async () => {
    const tasks = ['pending', 'downloading', 'paused'].map((status, i) => batchTask(`file-${i}`, status as DownloadTaskDto['status']));
    for (const task of tasks) downloadStore.tasks.set(task.task_id, task);
    let acknowledge!: (result: { succeeded: string[]; failed: Array<{ id: string; error: string }> }) => void;
    mocks.controlTransferTasks.mockReturnValue(new Promise(resolve => { acknowledge = resolve; }));
    await renderLoadedPage();
    await openManagement();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.cleanup.active (3)' }));
    await waitFor(() => expect(mocks.controlTransferTasks).toHaveBeenCalledWith('download', tasks.map(t => t.task_id), 'cancel_and_remove', ['batch-1']));
    expect(mocks.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'tasks.stopAndClearTitle', danger: true }));
    expect(downloadStore.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('tab', { name: /tasks.uploads/ }).hasAttribute('disabled')).toBe(true));
    acknowledge({ succeeded: ['file-0', 'file-1'], failed: [{ id: 'file-2', error: 'Cancellation timeout' }] });
    await waitFor(() => expect(downloadStore.remove).toHaveBeenCalledWith('file-0'));
    expect(downloadStore.remove).not.toHaveBeenCalledWith('file-2');
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith(
      expect.stringContaining('Cancellation timeout'),
      8000,
      expect.objectContaining({ groupTitle: 'tasks.bulkResult' }),
    ));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('leaves the queue intact when stopping is not confirmed', async () => {
    downloadStore.tasks.set('pending', batchTask('pending', 'pending'));
    mocks.confirmDialog.mockResolvedValueOnce(false);
    await renderLoadedPage();
    await openManagement();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.cleanup.active (1)' }));
    expect(mocks.controlTransferTasks).not.toHaveBeenCalled();
    expect(downloadStore.remove).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  cleanup();
  downloadStore.tasks.clear();
  vi.clearAllMocks();
});

async function renderLoadedPage() {
  const view = render(TasksPage);
  await waitFor(() => {
    expect(mocks.getDownloadTasks).toHaveBeenCalledOnce();
    expect(mocks.getUploadTasks).toHaveBeenCalledOnce();
  });
  return view;
}

async function openDialogAndSubmit(documentId = 'document-42') {
  await fireEvent.click(screen.getByRole('button', { name: 'tasks.downloadByIdAction' }));
  const dialog = screen.getByRole('dialog', { name: 'tasks.downloadByIdTitle' });
  const input = within(dialog).getByRole('textbox', { name: 'files.documentId' });
  await fireEvent.input(input, { target: { value: documentId } });
  await fireEvent.click(within(dialog).getByRole('button', { name: 'tasks.downloadByIdAction' }));
  return { dialog, input };
}

function batchTask(taskId: string, status: DownloadTaskDto['status']): DownloadTaskDto {
  return {
    task_id: taskId,
    file_id: `file-${taskId}`,
    filename: `${taskId}.pdf`,
    file_path: `C:/Downloads/${taskId}.pdf`,
    status,
    progress: status === 'completed' ? 1 : 0,
    current_bytes: status === 'completed' ? 10 : 0,
    total_bytes: 10,
    message: null,
    error: status === 'failed' ? 'server rejected request' : null,
    created_at: 1,
    started_at: null,
    completed_at: 2,
    priority: 0,
    retry_count: 0,
    max_retries: 3,
    scheduled_time: null,
    stage: status === 'completed' ? 4 : 0,
    bandwidth_limit: null,
    pause_position: null,
    supports_resume: true,
    batch_id: 'batch-1',
    batch_name: 'Evidence bundle',
    batch_created_at: 1,
    batch_estimated_total: 2,
  };
}

describe('direct document ID downloads', () => {
  it('queues by ID alone and reveals the task using its returned filename', async () => {
    await renderLoadedPage();

    await fireEvent.click(screen.getByRole('tab', { name: /tasks.uploads/ }));
    const search = screen.getByPlaceholderText('tasks.searchPlaceholder') as HTMLInputElement;
    const historyFilter = screen.getByRole('button', { name: /tasks\.sections\.history/ });
    await fireEvent.input(search, { target: { value: 'old filter' } });
    await fireEvent.click(historyFilter);
    expect(historyFilter.getAttribute('aria-pressed')).toBe('true');

    await openDialogAndSubmit();

    await waitFor(() => expect(mocks.getDocument).toHaveBeenCalledOnce());
    expect(mocks.getDocumentInfo).not.toHaveBeenCalled();
    expect(mocks.getDocument).toHaveBeenCalledWith('document-42');
    expect(mocks.notifySuccess).toHaveBeenCalledWith('tasks.downloadByIdQueued:Report.pdf');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('tab', { name: /tasks.downloads/ }).getAttribute('aria-selected')).toBe('true');
    expect(search.value).toBe('');
    expect(screen.getByRole('button', { name: /tasks\.all/ }).getAttribute('aria-pressed')).toBe('true');
    expect(mocks.getDownloadTasks).toHaveBeenCalledTimes(2);
  });

  it('keeps the dialog open when the server rejects the download', async () => {
    mocks.getDocument.mockRejectedValueOnce(new Error('Document not found'));
    await renderLoadedPage();

    const { input } = await openDialogAndSubmit('missing-document');

    expect((await screen.findByRole('alert')).textContent).toContain('Document not found');
    expect((input as HTMLInputElement).value).toBe('missing-document');
    expect(mocks.getDocumentInfo).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps the entered ID available when queueing fails', async () => {
    mocks.getDocument.mockRejectedValue(new Error('Queue unavailable'));
    await renderLoadedPage();

    const { input } = await openDialogAndSubmit();

    expect((await screen.findByRole('alert')).textContent).toContain('Queue unavailable');
    expect((input as HTMLInputElement).value).toBe('document-42');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('terminal download batch cleanup', () => {
  beforeEach(() => {
    downloadStore.tasks.set('complete', batchTask('complete', 'completed'));
    downloadStore.tasks.set('failed', batchTask('failed', 'failed'));
  });

  it('offers separate file deletion and record removal for a mixed-result batch', async () => {
    const { container } = await renderLoadedPage();
    await fireEvent.click(screen.getByRole('button', { name: /tasks.expandBatchNamed/ }));

    const batchRow = container.querySelector('[data-transfer-row-kind="group"]') as HTMLElement;
    await fireEvent.contextMenu(batchRow);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.deleteBatchFiles (1)' }));
    await waitFor(() => expect(mocks.deleteDownloadedFiles).toHaveBeenCalledWith(['complete']));
    expect(mocks.confirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: 'tasks.deleteBatchFilesTitle',
      danger: true,
    }));

    await waitFor(() => expect(batchRow.getAttribute('aria-busy')).toBe('false'));
    await fireEvent.contextMenu(batchRow);
    const removeButton = screen.getByRole('menuitem', { name: 'tasks.removeBatchRecords (2)' });
    await waitFor(() => expect(removeButton.hasAttribute('disabled')).toBe(false));
    await fireEvent.click(removeButton);
    await waitFor(() => expect(mocks.removeTransferRecords).toHaveBeenCalledWith(
      'download',
      expect.arrayContaining(['complete', 'failed']),
    ));
    expect(mocks.confirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({
      title: 'tasks.removeBatchRecordsTitle',
    }));
  });

  it('does nothing when destructive file deletion is not confirmed', async () => {
    mocks.confirmDialog.mockResolvedValueOnce(false);
    const { container } = await renderLoadedPage();
    await fireEvent.click(screen.getByRole('button', { name: /tasks.expandBatchNamed/ }));
    const batchRow = container.querySelector('[data-transfer-row-kind="group"]') as HTMLElement;
    await fireEvent.contextMenu(batchRow);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'tasks.deleteBatchFiles (1)' }));

    expect(mocks.deleteDownloadedFiles).not.toHaveBeenCalled();
  });
});
