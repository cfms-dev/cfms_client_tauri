import '#lib/shared/i18n.ts';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { locale } from 'svelte-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListDirectoryPageResponse, UploadTaskDto } from '#lib/api.ts';
import { EFFECTIVE_OP } from '#lib/features/access/effective-permissions.ts';
import { authStore } from "#lib/features/authentication/auth-state.svelte.ts";
import { notificationStore } from "#lib/shared/notifications/notifications.svelte.ts";
import { serverStateStore } from "#lib/features/connection/connection-state.svelte.ts";
import { uploadStore } from "#lib/features/transfers/upload-state.svelte.ts";
import { fileManagerNavigationStore } from '#lib/features/files/file-manager-navigation.ts';
import { dialogStore } from '#lib/shared/ui/dialogs.svelte.ts';
import SnackBarHost from '#lib/shared/ui/SnackBarHost.svelte';
import FilesPage from '#lib/app/files/FileWorkspace.svelte';
import { deferred } from '../../../test/deferred';
import { replaceProperty, stubInstantAnimations } from '../../../test/dom-fixtures';
import { directoryPage } from '../../../test/directory-fixtures';

const mocks = vi.hoisted(() => ({
  listDirectoryPage: vi.fn(), listDirectory: vi.fn(), getDocumentInfo: vi.fn(),
  getDocument: vi.fn(), renameDocument: vi.fn(), deleteDocument: vi.fn(), moveDocument: vi.fn(),
  renameDirectory: vi.fn(), deleteDirectory: vi.fn(), moveDirectory: vi.fn(),
  listRevisions: vi.fn(), getNodeDacl: vi.fn(), setNodeDacl: vi.fn(),
  searchFiles: vi.fn(), open: vi.fn(), pickDirectory: vi.fn(),
  classifyUploadPath: vi.fn(), inspectUploadDirectoryConflicts: vi.fn(), goto: vi.fn(),
  events: new Map<string, (event: { payload: unknown }) => void>(),
  drop: null as ((event: { payload: unknown }) => void) | null,
}));
vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('$app/state', () => ({ page: { url: new URL('https://example.test/home/files') } }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    mocks.events.set(name, callback);
    return () => mocks.events.delete(name);
  }),
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async (callback: typeof mocks.drop) => { mocks.drop = callback; return vi.fn(); } }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.open }));
vi.mock('#lib/shared/platform/directory-picker.ts', () => ({ pickDirectory: mocks.pickDirectory }));
vi.mock('#lib/shared/platform/platform.ts', () => ({ isMobilePlatform: () => false, supportsKeyboardShortcuts: () => true }));
vi.mock('#lib/api.ts', async (original) => ({
  ...await original<typeof import('#lib/api.ts')>(),
  listDirectoryPage: mocks.listDirectoryPage, listDirectory: mocks.listDirectory,
  getDocumentInfo: mocks.getDocumentInfo,
  getDocument: mocks.getDocument,
  renameDocument: mocks.renameDocument,
  deleteDocument: mocks.deleteDocument,
  moveDocument: mocks.moveDocument,
  renameDirectory: mocks.renameDirectory,
  deleteDirectory: mocks.deleteDirectory,
  moveDirectory: mocks.moveDirectory,
  listRevisions: mocks.listRevisions,
  getNodeDacl: mocks.getNodeDacl,
  setNodeDacl: mocks.setNodeDacl,
  searchFiles: mocks.searchFiles,
  loadUserPreference: async () => ({}), classifyUploadPath: mocks.classifyUploadPath,
  mutateFilePreferences: async () => ({ recent_visits: [] }),
  inspectUploadDirectoryConflicts: mocks.inspectUploadDirectoryConflicts,
}));

function page(names: string[], cursor: string | null = null): ListDirectoryPageResponse {
  return directoryPage({
    documents: names.map((id, index) => ({ id, title: `${id}.txt`, size: index + 1, last_modified: 1 })),
    next_cursor: cursor, has_more: cursor !== null,
  });
}

function deferredPage() {
  return deferred<ListDirectoryPageResponse>();
}

async function openFiles() {
  const result = render(FilesPage);
  await vi.waitFor(() => screen.getByText('alpha.txt'));
  await tick();
  return result;
}

async function uploadCompleted() {
  vi.useFakeTimers();
  mocks.events.get('cfms:upload-task')!({ payload: { status: 'completed', target_parent_id: null } });
  await vi.advanceTimersByTimeAsync(250);
  await tick();
}

beforeEach(() => {
  stubInstantAnimations();
  replaceProperty(HTMLElement.prototype, 'scrollIntoView', { value: vi.fn() });
  locale.set('en');
  document.documentElement.dataset.reduceMotion = 'true';
  authStore.apply({ user_id: 'self', username: 'alice', nickname: 'Alice', has_token: true, token_exp: 1_900_000_000, permissions: [], groups: [] });
  serverStateStore.updateConnection(true, 'wss://files.test', false);
  fileManagerNavigationStore.rememberTimeline('wss://files.test', 'self', { entries: [], cursor: -1 });
  notificationStore.clear();
  mocks.events.clear();
  mocks.drop = null;
  mocks.listDirectoryPage.mockReset().mockResolvedValue(page(['alpha', 'beta']));
  mocks.listDirectory.mockReset().mockResolvedValue({ folders: [], documents: [], parent_id: null });
  mocks.getDocumentInfo.mockReset();
  mocks.getDocument.mockReset().mockResolvedValue({ task_id: 'dl-1', file_id: 'alpha', filename: 'alpha.txt', file_path: 'C:/dl/alpha.txt' });
  mocks.renameDocument.mockReset().mockResolvedValue(true);
  mocks.deleteDocument.mockReset().mockResolvedValue(true);
  mocks.moveDocument.mockReset().mockResolvedValue(true);
  mocks.renameDirectory.mockReset().mockResolvedValue(true);
  mocks.deleteDirectory.mockReset().mockResolvedValue(true);
  mocks.moveDirectory.mockReset().mockResolvedValue(true);
  mocks.listRevisions.mockReset().mockResolvedValue({ revisions: [] });
  mocks.getNodeDacl.mockReset().mockResolvedValue({
    dacl: 'inherit on;\n',
    inherit: true,
    fingerprint: 'fp',
  });
  mocks.setNodeDacl.mockReset().mockResolvedValue({
    dacl: 'inherit on;\n',
    inherit: true,
    fingerprint: 'fp',
    diagnostics: [],
    self_lockout_warning: false,
  });
  mocks.searchFiles.mockReset().mockResolvedValue({
    items: [
      { type: 'directory', id: 'dir-sys', name: '111', parent_id: null, created_time: 1_795_665_643 },
      { type: 'document', id: 'doc-crc', title: 'crc16.c', parent_id: null, size: 4_506, last_modified: 1_795_697_176 },
    ],
    total_count: 2,
    page_size: 24,
    next_cursor: null,
    has_more: false,
  });
  mocks.open.mockReset().mockResolvedValue(['C:/uploads/new.txt']);
  mocks.pickDirectory.mockReset().mockResolvedValue({ path: 'C:/uploads/folder', name: 'folder' });
  mocks.classifyUploadPath.mockReset().mockResolvedValue('file');
  mocks.inspectUploadDirectoryConflicts.mockReset().mockResolvedValue(undefined);
  mocks.goto.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  authStore.clear();
  serverStateStore.clear();
  notificationStore.clear();
  delete document.documentElement.dataset.reduceMotion;
});

describe('upload confirmation', () => {
  it.each(['file-drop', 'folder-drop', 'file-picker', 'folder-picker'])('silently queues one object for %s', async (source) => {
    const enqueue = vi.spyOn(uploadStore, 'addBatch').mockResolvedValue({ tasks: [{ upload_id: 'new' } as UploadTaskDto], failed: [] });
    mocks.classifyUploadPath.mockResolvedValue(source === 'folder-drop' ? 'directory' : 'file');
    const { container } = await openFiles();
    render(SnackBarHost);
    if (source.endsWith('drop')) mocks.drop!({ payload: { type: 'drop', paths: ['C:/uploads/new'] } });
    else await fireEvent.click(screen.getByRole('button', { name: source === 'file-picker' ? 'Upload files' : 'Upload folder' }));
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce());
    await tick();
    expect(notificationStore.entries).toHaveLength(0);
    expect(container.querySelector('.upload-queued-notice')).toBeNull();
    expect(screen.queryByRole('button', { name: 'View transfers' })).toBeNull();
  });

  it.each(['drop', 'picker'])('shows one actionable toast and no banner for multiple objects from %s', async (source) => {
    const enqueue = vi.spyOn(uploadStore, 'addBatch').mockResolvedValue({
      tasks: [{ upload_id: 'one' }, { upload_id: 'two' }] as UploadTaskDto[], failed: [],
    });
    mocks.open.mockResolvedValue(['C:/uploads/one', 'C:/uploads/two']);
    const { container } = await openFiles();
    render(SnackBarHost);
    if (source === 'drop') mocks.drop!({ payload: { type: 'drop', paths: ['C:/uploads/one', 'C:/uploads/two'] } });
    else await fireEvent.click(screen.getByRole('button', { name: 'Upload files' }));
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(notificationStore.entries[0].text).toContain('Added 2 uploads');
    expect(container.querySelector('.upload-queued-notice')).toBeNull();
    await fireEvent.click(await vi.waitFor(() => screen.getByRole('button', { name: 'View transfers' })));
    expect(mocks.goto).toHaveBeenCalledExactlyOnceWith('/home/tasks?tab=uploads');
    expect(notificationStore.entries).toHaveLength(0);
  });

  it('keeps enqueue errors and does not show success when no tasks were accepted', async () => {
    vi.spyOn(uploadStore, 'addBatch').mockResolvedValue({ tasks: [], failed: [{ id: 'new', error: 'offline' }] });
    await openFiles();
    mocks.drop!({ payload: { type: 'drop', paths: ['C:/uploads/new'] } });
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(notificationStore.entries[0].type).toBe('error');
    expect(notificationStore.entries[0].text).toContain('offline');
    expect(notificationStore.entries[0].action).toBeUndefined();
  });

  it('only reports errors when a multiple-object selection accepts one task', async () => {
    vi.spyOn(uploadStore, 'addBatch').mockResolvedValue({
      tasks: [{ upload_id: 'accepted' } as UploadTaskDto], failed: [{ id: 'failed', error: 'offline' }],
    });
    await openFiles();
    mocks.drop!({ payload: { type: 'drop', paths: ['C:/uploads/one', 'C:/uploads/two'] } });
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(notificationStore.entries[0].type).toBe('error');
    expect(notificationStore.entries[0].text).toContain('offline');
  });

  it('reports the actual accepted count alongside partial enqueue failures for multiple accepted tasks', async () => {
    vi.spyOn(uploadStore, 'addBatch').mockResolvedValue({
      tasks: [{ upload_id: 'one' }, { upload_id: 'two' }] as UploadTaskDto[], failed: [{ id: 'failed', error: 'offline' }],
    });
    await openFiles();
    mocks.drop!({ payload: { type: 'drop', paths: ['C:/uploads/one', 'C:/uploads/two', 'C:/uploads/three'] } });
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(2));
    expect(notificationStore.entries.find((entry) => entry.type === 'success')).toMatchObject({
      text: 'Added 2 uploads. Manage them in Transfers.', action: { label: 'View transfers' },
    });
    expect(notificationStore.entries.find((entry) => entry.type === 'error')?.text).toContain('offline');
  });
});

describe('background directory updates', () => {
  it('waits for explicit pagination to finish before refreshing and uses the latest chosen sort', async () => {
    const foreground = deferredPage();
    const background = deferredPage();
    mocks.listDirectoryPage.mockResolvedValueOnce(page(['alpha'], 'next')).mockReturnValueOnce(foreground.promise)
      .mockReturnValueOnce(background.promise);
    const { container } = await openFiles();
    await uploadCompleted();
    expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(2);
    foreground.resolve(page(['beta']));
    await vi.waitFor(() => expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(3));
    await fireEvent.click(container.querySelector('[data-sort-item]')!);
    background.resolve(page(['alpha', 'gamma', 'beta']));
    await vi.waitFor(() => screen.getByText('gamma.txt'));
    const names = [...container.querySelectorAll('[data-file-drag-handle]')].map((element) => element.textContent);
    expect(names).toEqual(['gamma.txt', 'beta.txt', 'alpha.txt']);
  });

  it('keeps rows, selection, focus and the viewport while collecting pages, then reconciles selection', async () => {
    const { container } = await openFiles();
    const alpha = screen.getByText('alpha.txt').closest<HTMLElement>('[data-file-row-index]')!;
    await fireEvent.click(alpha);
    alpha.focus();
    const viewport = container.querySelector<HTMLElement>('.file-table-scroll-viewport')!;
    viewport.scrollTop = 40;
    const first = deferredPage();
    const last = deferredPage();
    mocks.listDirectoryPage.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    await uploadCompleted();
    expect(screen.getByText('alpha.txt')).toBeTruthy();
    expect(alpha.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(alpha);
    expect(viewport.scrollTop).toBe(40);
    expect(screen.queryByText('Loading directory…')).toBeNull();
    first.resolve(page(['alpha', 'gamma'], 'next'));
    await vi.waitFor(() => expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(3));
    expect(screen.queryByText('gamma.txt')).toBeNull();
    last.resolve(page(['delta']));
    await vi.waitFor(() => screen.getByText('gamma.txt'));
    expect(screen.queryByText('beta.txt')).toBeNull();
    expect(alpha.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(alpha);
    expect(screen.getByText('alpha.txt').closest('[data-file-row-index]')).toBe(alpha);
    mocks.listDirectoryPage.mockResolvedValueOnce(page(['gamma']));
    await uploadCompleted();
    await vi.waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
    expect(container.querySelector('[data-file-row-index][aria-pressed="true"]')).toBeNull();
    expect(container.querySelector('[data-file-row-index][tabindex="0"]')).toBeTruthy();
  });

  it('retains the old list on failure and offers a background retry', async () => {
    await openFiles();
    mocks.listDirectoryPage.mockRejectedValueOnce(new Error('offline'));
    await uploadCompleted();
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(screen.getByText('alpha.txt')).toBeTruthy();
    expect(notificationStore.entries[0]).toMatchObject({ type: 'warning', action: { label: 'Retry' } });
    const pending = deferredPage();
    mocks.listDirectoryPage.mockReturnValueOnce(pending.promise);
    notificationStore.entries[0].action!.onClick();
    await tick();
    expect(screen.getByText('alpha.txt')).toBeTruthy();
    pending.resolve(page(['retry']));
    await vi.waitFor(() => screen.getByText('retry.txt'));
    expect(notificationStore.entries).toHaveLength(0);
  });

  it('keeps explicit refresh loading feedback and ignores a late background response', async () => {
    await openFiles();
    const background = deferredPage();
    const explicit = deferredPage();
    mocks.listDirectoryPage.mockReturnValueOnce(background.promise).mockReturnValueOnce(explicit.promise);
    await uploadCompleted();
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(screen.queryByText('alpha.txt')).toBeNull();
    expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(3);
    explicit.resolve(page(['explicit']));
    await vi.waitFor(() => screen.getByText('explicit.txt'));
    background.resolve(page(['stale']));
    await tick();
    await tick();
    expect(screen.queryByText('stale.txt')).toBeNull();
    expect(screen.getByText('explicit.txt')).toBeTruthy();
  });

  it('discards background results after navigating to another directory', async () => {
    const initial = page(['alpha']);
    initial.folders = [{ id: 'folder', name: 'Child', created_time: null }];
    mocks.listDirectoryPage.mockResolvedValueOnce(initial);
    await openFiles();
    const background = deferredPage();
    mocks.listDirectoryPage.mockReturnValueOnce(background.promise).mockResolvedValueOnce(page(['child']));
    await uploadCompleted();
    await fireEvent.doubleClick(screen.getByText('Child'));
    await vi.waitFor(() => screen.getByText('child.txt'));
    background.resolve(page(['stale']));
    await tick();
    await tick();
    expect(screen.queryByText('stale.txt')).toBeNull();
    expect(screen.getByText('child.txt')).toBeTruthy();
  });

  it('clears the scoped retry notification on navigation and cancels active work on unmount', async () => {
    const initial = page(['alpha']);
    initial.folders = [{ id: 'folder', name: 'Child', created_time: null }];
    mocks.listDirectoryPage.mockResolvedValueOnce(initial);
    const { unmount } = await openFiles();
    mocks.listDirectoryPage.mockRejectedValueOnce(new Error('offline'));
    await uploadCompleted();
    expect(notificationStore.entries).toHaveLength(1);
    mocks.listDirectoryPage.mockResolvedValueOnce(page(['child']));
    await fireEvent.doubleClick(screen.getByText('Child'));
    await vi.waitFor(() => screen.getByText('child.txt'));
    expect(notificationStore.entries).toHaveLength(0);
    const pending = deferredPage();
    mocks.listDirectoryPage.mockReturnValueOnce(pending.promise);
    vi.useFakeTimers();
    mocks.events.get('cfms:upload-task')!({ payload: { status: 'completed', target_parent_id: 'folder' } });
    await vi.advanceTimersByTimeAsync(250);
    unmount();
    pending.reject(new Error('late error'));
    await tick();
    await tick();
    expect(notificationStore.entries).toHaveLength(0);
  });

  it('uses the access-denied state when background refresh discovers revoked permission', async () => {
    await openFiles();
    mocks.listDirectoryPage.mockRejectedValueOnce(new Error('Access denied: permission revoked'));
    await uploadCompleted();
    await vi.waitFor(() => expect(screen.queryByText('alpha.txt')).toBeNull());
    expect(screen.getByText('You do not currently have permission to view the contents of this directory.')).toBeTruthy();
    expect(notificationStore.entries).toHaveLength(0);
  });
});

describe('jump to directory or document by ID', () => {
  it('falls back to document info on directory 404, opens parent directory, and selects the document', async () => {
    await openFiles();
    vi.spyOn(dialogStore, 'prompt').mockResolvedValueOnce('doc-target');
    mocks.listDirectoryPage
      .mockRejectedValueOnce(new Error('Server returned 404: Not found'))
      .mockResolvedValueOnce(page(['other', 'doc-target']));
    mocks.getDocumentInfo.mockResolvedValueOnce({
      document_id: 'doc-target',
      title: 'doc-target.txt',
      parent_id: 'parent-dir',
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Jump to directory' }));

    await vi.waitFor(() => expect(mocks.getDocumentInfo).toHaveBeenCalledWith('doc-target'));
    await vi.waitFor(() => expect(screen.getByText('doc-target.txt')).toBeTruthy());
    const targetRow = screen.getByText('doc-target.txt').closest<HTMLElement>('[data-file-row-index]')!;
    expect(targetRow.getAttribute('aria-pressed')).toBe('true');
    expect(notificationStore.entries.at(-1)?.text).toBe('Located doc-target.txt.');
  });

  it('offers a download without metadata and keeps the current directory', async () => {
    await openFiles();
    vi.spyOn(dialogStore, 'prompt').mockResolvedValueOnce('doc-target');
    const confirm = vi.spyOn(dialogStore, 'confirm').mockResolvedValueOnce(true);
    mocks.listDirectoryPage.mockRejectedValueOnce(new Error('Server returned 404: Not found'));
    mocks.getDocumentInfo.mockRejectedValueOnce(new Error('Server returned 403: Access denied'));

    await fireEvent.click(screen.getByRole('button', { name: 'Jump to directory' }));

    await vi.waitFor(() => expect(mocks.getDocument).toHaveBeenCalledWith('doc-target', undefined));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: 'Download' }));
    expect(screen.getByText('alpha.txt')).toBeTruthy();
    expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(2);
  });

  it('allows cancellation when the containing directory is inaccessible', async () => {
    await openFiles();
    vi.spyOn(dialogStore, 'prompt').mockResolvedValueOnce('doc-target');
    const confirm = vi.spyOn(dialogStore, 'confirm').mockResolvedValueOnce(false);
    mocks.listDirectoryPage
      .mockRejectedValueOnce(new Error('Server returned 404: Not found'))
      .mockRejectedValueOnce(new Error('Access denied: cannot list'));
    mocks.getDocumentInfo.mockResolvedValueOnce({ title: 'target.txt', parent_id: 'parent' });

    await fireEvent.click(screen.getByRole('button', { name: 'Jump to directory' }));

    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(screen.getByText('alpha.txt')).toBeTruthy();
  });

  it('reports unavailable error and preserves current listing when both directory and document return 404', async () => {
    await openFiles();
    vi.spyOn(dialogStore, 'prompt').mockResolvedValueOnce('missing-object');
    mocks.listDirectoryPage.mockRejectedValueOnce(new Error('Server returned 404: Not found'));
    mocks.getDocumentInfo.mockRejectedValueOnce(new Error('Server returned 404: Not found'));

    await fireEvent.click(screen.getByRole('button', { name: 'Jump to directory' }));

    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(notificationStore.entries[0].type).toBe('error');
    expect(notificationStore.entries[0].text).toBe(
      'The object does not exist or you do not have permission to access it.',
    );
    expect(screen.getByText('alpha.txt')).toBeTruthy();
    expect(screen.getByText('beta.txt')).toBeTruthy();
  });
});

describe('toolbar search preview', () => {
  beforeEach(() => {
    authStore.apply({
      user_id: 'self',
      username: 'alice',
      nickname: 'Alice',
      has_token: true,
      token_exp: 1_900_000_000,
      permissions: ['search'],
      groups: [],
    });
  });

  it('ignores Enter and form submit when search query is empty or whitespace-only', async () => {
    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    const form = input.closest('form')!;

    input.focus();
    await fireEvent.keyDown(input, { key: 'Enter' });
    await fireEvent.submit(form);
    expect(container.querySelector('[data-search-back]')).toBeNull();
    expect(mocks.searchFiles).not.toHaveBeenCalled();

    await fireEvent.input(input, { target: { value: '   ' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await fireEvent.submit(form);
    expect(container.querySelector('[data-search-back]')).toBeNull();
    expect(mocks.searchFiles).not.toHaveBeenCalled();

    await fireEvent.input(input, { target: { value: '1' } });
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledOnce());
    mocks.searchFiles.mockClear();

    await fireEvent.input(input, { target: { value: '' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await fireEvent.submit(form);
    expect(container.querySelector('[data-search-back]')).toBeNull();
    expect(mocks.searchFiles).not.toHaveBeenCalled();
  });

  it('stays closed on empty focus and renders a minimal Home-style preview list on non-empty input', async () => {
    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;

    // Focusing an empty search field must not pop up an empty preview box
    input.focus();
    await tick();
    expect(container.querySelector('#files-search-preview-panel')).toBeNull();
    expect(mocks.searchFiles).not.toHaveBeenCalled();

    // Entering a query shows the minimal preview panel without redundant filter, sort, or footer controls
    await fireEvent.input(input, { target: { value: '1' } });
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(screen.getByText('crc16.c')).toBeTruthy());

    expect(mocks.searchFiles).toHaveBeenCalledWith('1', {
      pageSize: 24,
      cursor: null,
      sortBy: 'name',
      sortOrder: 'asc',
      searchDocuments: true,
      searchDirectories: true,
    });

    const panel = container.querySelector<HTMLElement>('#files-search-preview-panel')!;
    expect(panel).not.toBeNull();
    expect(panel.querySelector('#files-search-preview-list')).not.toBeNull();
    expect(panel.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
    expect(panel.querySelectorAll('[data-search-sort]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Advanced search' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All results' })).toBeNull();
    expect(screen.getByText('111')).toBeTruthy();
    expect(screen.getByText('crc16.c')).toBeTruthy();
  });

  it('hides on blur, reopens on refocus, supports keyboard navigation, and opens ServerSearchView on Enter', async () => {
    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;

    input.focus();
    await fireEvent.input(input, { target: { value: '1' } });
    await vi.waitFor(() => expect(screen.getByText('crc16.c')).toBeTruthy());

    // Leaving focus hides the preview while keeping the typed query
    input.blur();
    await tick();
    expect(container.querySelector('#files-search-preview-panel')).toBeNull();
    expect(input.value).toBe('1');

    // Refocusing restores the preview immediately
    input.focus();
    await tick();
    expect(container.querySelector('#files-search-preview-panel')).not.toBeNull();

    // Escape dismisses while focused; ArrowDown reopens and highlights the first option
    await fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('#files-search-preview-panel')).toBeNull();

    await fireEvent.keyDown(input, { key: 'ArrowDown' });
    await tick();
    expect(container.querySelector('#files-search-preview-panel')).not.toBeNull();
    expect(input.getAttribute('aria-activedescendant')).toBe('files-search-preview-option-0');

    // Submitting via Enter without an active option opens the full ServerSearchView
    await fireEvent.keyDown(input, { key: 'Escape' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
  });

  it('opens ServerSearchView on Enter when only hovering a preview item, while ArrowDown + Enter navigates', async () => {
    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    const initialDirectoryCalls = mocks.listDirectoryPage.mock.calls.length;

    input.focus();
    await fireEvent.input(input, { target: { value: '1' } });
    await vi.waitFor(() => expect(screen.getByText('crc16.c')).toBeTruthy());

    const docRow = screen.getByText('crc16.c').closest('button')!;
    await fireEvent.mouseEnter(docRow);
    await tick();

    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    expect(docRow.getAttribute('aria-selected')).toBe('false');
    expect(docRow.classList.contains('search-preview-row--active')).toBe(false);

    await fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
    expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(initialDirectoryCalls);

    // Return to Files view and verify explicit keyboard selection still navigates on Enter
    await fireEvent.click(container.querySelector<HTMLButtonElement>('[data-search-back]')!);
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).toBeNull());
    await vi.waitFor(() => expect(screen.getByText('111')).toBeTruthy());

    const reopenedInput = screen.getByRole('combobox') as HTMLInputElement;
    reopenedInput.focus();
    await tick();

    await fireEvent.keyDown(reopenedInput, { key: 'ArrowDown' });
    await tick();
    expect(reopenedInput.getAttribute('aria-activedescendant')).toBe('files-search-preview-option-0');

    await fireEvent.keyDown(reopenedInput, { key: 'Enter' });
    await vi.waitFor(() =>
      expect(mocks.listDirectoryPage).toHaveBeenCalledWith('dir-sys', null, expect.any(Number)),
    );
    expect(container.querySelector('[data-search-back]')).toBeNull();
  });
});

describe('effective_mask capability hiding', () => {
  it('hides disallowed directory toolbar actions and blank context menu items', async () => {
    mocks.listDirectoryPage.mockResolvedValueOnce(
      directoryPage({
        folders: [
          {
            id: 'folder-ro',
            name: 'Shared',
            created_time: 1,
            effective_mask: EFFECTIVE_OP.LIST_DIRECTORY | EFFECTIVE_OP.READ_METADATA,
          },
        ],
        documents: [
          {
            id: 'alpha',
            title: 'alpha.txt',
            size: 10,
            last_modified: 1,
            effective_mask: EFFECTIVE_OP.READ_CONTENT | EFFECTIVE_OP.READ_METADATA,
          },
        ],
        effective_mask: EFFECTIVE_OP.LIST_DIRECTORY | EFFECTIVE_OP.READ_METADATA,
      }),
    );

    const { container } = await openFiles();

    expect(screen.queryByRole('button', { name: 'Create folder' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload files' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload folder' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recycle bin' })).toBeNull();

    const filesPage = container.querySelector<HTMLElement>('.files-page')!;
    await fireEvent.contextMenu(filesPage);
    await tick();

    expect(screen.getByRole('menuitem', { name: /^Refresh\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Properties' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /^Create folder\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Upload files' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Upload folder' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Set permissions' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Access rules' })).toBeNull();
  });

  it('hides disallowed selection toolbar and document/folder context menu items based on effective_mask', async () => {
    mocks.listDirectoryPage.mockResolvedValueOnce(
      directoryPage({
        folders: [
          {
            id: 'folder-zero',
            name: 'LockedFolder',
            created_time: 1,
            effective_mask: 0,
          },
        ],
        documents: [
          {
            id: 'alpha',
            title: 'alpha.txt',
            size: 10,
            last_modified: 1,
            effective_mask:
              EFFECTIVE_OP.READ_CONTENT
              | EFFECTIVE_OP.RENAME
              | EFFECTIVE_OP.LIST_REVISIONS
              | EFFECTIVE_OP.READ_DACL,
          },
        ],
        effective_mask: EFFECTIVE_OP.LIST_DIRECTORY,
      }),
    );

    await openFiles();

    const docRow = screen.getByText('alpha.txt').closest<HTMLElement>('[data-file-row-index]')!;
    await fireEvent.click(docRow);
    await tick();

    expect(screen.getByRole('button', { name: 'Download selected' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move selected' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set permissions' })).toBeNull();

    await fireEvent.contextMenu(docRow);
    await tick();

    expect(screen.getByRole('menuitem', { name: /^Download\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^Rename\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'View revisions' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Access rules' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Move' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Delete\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Edit tags' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Upload new version' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Properties' })).toBeNull();

    const folderRow = screen.getByText('LockedFolder').closest<HTMLElement>('[data-file-row-index]')!;
    await fireEvent.contextMenu(folderRow);
    await tick();

    expect(screen.queryByRole('menuitem', { name: /^Open\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Download\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Rename\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Move' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Delete\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Set permissions' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Access rules' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Properties' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Add to favorites' })).toBeTruthy();
  });

  it('hides revision actions and opens document DACL in read-only mode when only READ_DACL is granted', async () => {
    mocks.listDirectoryPage.mockResolvedValueOnce(
      directoryPage({
        documents: [
          {
            id: 'alpha',
            title: 'alpha.txt',
            size: 10,
            last_modified: 1,
            effective_mask: EFFECTIVE_OP.LIST_REVISIONS | EFFECTIVE_OP.READ_DACL,
          },
        ],
        effective_mask: EFFECTIVE_OP.LIST_DIRECTORY,
      }),
    );
    mocks.listRevisions.mockResolvedValueOnce({
      revisions: [
        { id: 'rev-2', parent_id: 'rev-1', created_time: 2, is_current: true },
        { id: 'rev-1', parent_id: null, created_time: 1, is_current: false },
      ],
      effective_mask: EFFECTIVE_OP.LIST_REVISIONS | EFFECTIVE_OP.READ_REVISION,
    });
    mocks.getNodeDacl.mockResolvedValueOnce({
      dacl: 'inherit on;\n',
      inherit: true,
      fingerprint: 'fp-1',
      effective_mask: EFFECTIVE_OP.READ_DACL,
    });

    await openFiles();
    const docRow = screen.getByText('alpha.txt').closest<HTMLElement>('[data-file-row-index]')!;

    await fireEvent.contextMenu(docRow);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'View revisions' }));

    await vi.waitFor(() => expect(mocks.listRevisions).toHaveBeenCalledWith('alpha'));
    await tick();
    // Only the historical revision (READ_REVISION) is downloadable; current (READ_CONTENT), set-current, and delete are hidden.
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Set current' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete revision' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await tick();

    await fireEvent.contextMenu(docRow);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Access rules' }));

    await vi.waitFor(() => expect(mocks.getNodeDacl).toHaveBeenCalledWith('document', 'alpha', true));
    await tick();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('dialog').querySelector('.dacl-footer')?.textContent).toContain('Close');
  });
});

describe('ServerSearchView context menu and effective_masks', () => {
  beforeEach(() => {
    authStore.apply({
      user_id: 'self',
      username: 'alice',
      nickname: 'Alice',
      has_token: true,
      token_exp: 1_900_000_000,
      permissions: ['search'],
      groups: [],
    });
  });

  it('shows context menu on search results gated by effective_mask, but not on search preview or parent directory headers', async () => {
    mocks.searchFiles.mockResolvedValue({
      items: [
        {
          type: 'directory',
          id: 'dir-locked',
          name: 'LockedSearchFolder',
          parent_id: 'parent-1',
          created_time: 100,
          effective_mask: 0,
        },
        {
          type: 'document',
          id: 'doc-search',
          name: 'Plan.md',
          parent_id: 'parent-1',
          size: 512,
          last_modified: 200,
          effective_mask:
            EFFECTIVE_OP.READ_CONTENT
            | EFFECTIVE_OP.RENAME
            | EFFECTIVE_OP.REPARENT
            | EFFECTIVE_OP.DELETE
            | EFFECTIVE_OP.READ_DACL,
        },
      ],
      total_count: 2,
      page_size: 24,
      next_cursor: null,
      has_more: false,
    });

    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'Plan' } });
    await vi.waitFor(() => expect(container.querySelector('#files-search-preview-panel')).not.toBeNull());

    // Search preview items do not open a context menu
    const previewItem = container.querySelector('#files-search-preview-option-1')!;
    await fireEvent.contextMenu(previewItem);
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();

    // Open full ServerSearchView
    await fireEvent.keyDown(input, { key: 'Escape' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
    await vi.waitFor(() => expect(screen.getByText('Plan.md')).toBeTruthy());

    // Parent directory header area does not open a context menu
    const parentHeader = container.querySelector<HTMLElement>('[data-search-group-header="parent-1"]')!;
    await fireEvent.contextMenu(parentHeader);
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();

    // Directory search result with effective_mask: 0 hides all permission-gated operations
    const dirRow = container.querySelector<HTMLElement>('[data-search-result-kind="directory"]')!;
    await fireEvent.contextMenu(dirRow);
    await tick();
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /^Open\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Download\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Rename\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Move' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Delete\b/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Access rules' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Properties' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Add to favorites' })).toBeTruthy();

    // Document search result exposes "Go to containing folder" at the top (with skipForwardTab) plus effective_mask-gated items
    const docRow = container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!;
    await fireEvent.contextMenu(docRow);
    await tick();
    const docMenuItems = screen.getAllByRole('menuitem');
    expect(docMenuItems[0].textContent).toContain('Go to containing folder');
    expect(docMenuItems[0].querySelector('[data-icon="skipForwardTab"]')).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: /^Download\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^Rename\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Move' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^Delete\b/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Access rules' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Edit tags' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Upload new version' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'View revisions' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Properties' })).toBeNull();
  });

  it('hides Go to containing folder when parent directory lacks LIST_DIRECTORY, and navigates when allowed', async () => {
    mocks.searchFiles.mockResolvedValue({
      items: [
        {
          type: 'document',
          id: 'doc-denied-parent',
          name: 'Secret.md',
          parent_id: 'parent-denied',
          size: 64,
          last_modified: 100,
          effective_mask: EFFECTIVE_OP.READ_CONTENT,
        },
        {
          type: 'document',
          id: 'doc-allowed-parent',
          name: 'Public.md',
          parent_id: 'parent-allowed',
          size: 64,
          last_modified: 100,
          effective_mask: EFFECTIVE_OP.READ_CONTENT,
        },
      ],
      parent_effective_masks: {
        'parent-denied': EFFECTIVE_OP.TRAVERSE,
        'parent-allowed': EFFECTIVE_OP.TRAVERSE | EFFECTIVE_OP.LIST_DIRECTORY,
      },
      total_count: 2,
      page_size: 128,
      next_cursor: null,
      has_more: false,
    });

    const { container } = await openFiles();
    // Normal FileTable document context menu does NOT include Go to containing folder
    const tableDocRow = screen.getByText('alpha.txt').closest<HTMLElement>('[data-file-row-index]')!;
    await fireEvent.contextMenu(tableDocRow);
    await tick();
    expect(screen.queryByRole('menuitem', { name: 'Go to containing folder' })).toBeNull();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'md' } });
    await fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() => expect(screen.getByText('Secret.md')).toBeTruthy());

    // Parent lacking LIST_DIRECTORY hides Go to containing folder
    const deniedRow = container.querySelector<HTMLElement>('[data-search-result-id="doc-denied-parent"]')!;
    await fireEvent.contextMenu(deniedRow);
    await tick();
    expect(screen.queryByRole('menuitem', { name: 'Go to containing folder' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Download' })).toBeTruthy();

    // Parent granting LIST_DIRECTORY shows Go to containing folder at the top and navigates on click
    const allowedRow = container.querySelector<HTMLElement>('[data-search-result-id="doc-allowed-parent"]')!;
    await fireEvent.contextMenu(allowedRow);
    await tick();
    const goToParentItem = screen.getByRole('menuitem', { name: 'Go to containing folder' });
    expect(screen.getAllByRole('menuitem')[0]).toBe(goToParentItem);

    mocks.listDirectoryPage.mockResolvedValueOnce(page(['sibling']));
    await fireEvent.click(goToParentItem);
    await vi.waitFor(() =>
      expect(mocks.listDirectoryPage).toHaveBeenCalledWith('parent-allowed', null, expect.any(Number)),
    );
    await vi.waitFor(() => expect(screen.getByText('sibling.txt')).toBeTruthy());
    expect(container.querySelector('[data-search-back]')).toBeNull();
  });

  it('executes rename, move (using result parent_id), and delete from search results and refreshes search', async () => {
    let searchItems = [
      {
        type: 'document' as const,
        id: 'doc-search',
        name: 'Draft.md',
        parent_id: 'other-parent' as string | null,
        size: 128,
        last_modified: 200,
        effective_mask: EFFECTIVE_OP.RENAME | EFFECTIVE_OP.REPARENT | EFFECTIVE_OP.DELETE,
      },
    ];
    mocks.searchFiles.mockImplementation(async () => ({
      items: searchItems.map((item) => ({ ...item })),
      total_count: searchItems.length,
      page_size: 128,
      next_cursor: null,
      has_more: false,
    }));
    mocks.renameDocument.mockImplementation(async (_id: string, nextTitle: string) => {
      searchItems = searchItems.map((item) => ({ ...item, name: nextTitle }));
      return true;
    });
    mocks.moveDocument.mockImplementation(async (_id: string, targetParentId: string | null) => {
      searchItems = searchItems.map((item) => ({ ...item, parent_id: targetParentId }));
      return true;
    });
    mocks.deleteDocument.mockImplementation(async (id: string) => {
      searchItems = searchItems.filter((item) => item.id !== id);
      return true;
    });

    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'Draft' } });
    await fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() => expect(screen.getByText('Draft.md')).toBeTruthy());

    // Rename from search context menu
    vi.spyOn(dialogStore, 'prompt').mockResolvedValueOnce('Final.md');
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    await vi.waitFor(() => expect(mocks.renameDocument).toHaveBeenCalledWith('doc-search', 'Final.md'));
    await vi.waitFor(() => expect(screen.getByText('Final.md')).toBeTruthy());

    // Move from search context menu: root (currentFolderId) is allowed because item's parent_id is 'other-parent'
    mocks.listDirectory.mockResolvedValueOnce({
      folders: [],
      documents: [],
      parent_id: null,
      effective_mask: EFFECTIVE_OP.CREATE_DOCUMENT | EFFECTIVE_OP.CREATE_DIRECTORY,
    });
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Move' }));
    const moveHereBtn = await screen.findByRole('button', { name: 'Move Here' });
    await vi.waitFor(() => expect((moveHereBtn as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(moveHereBtn);
    await vi.waitFor(() => expect(mocks.moveDocument).toHaveBeenCalledWith('doc-search', null));
    await vi.waitFor(() =>
      expect(container.querySelector('[data-search-group-header]')?.getAttribute('data-search-group-header')).toBe('/'),
    );

    // Delete from search context menu
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await vi.waitFor(() => expect(mocks.deleteDocument).toHaveBeenCalledWith('doc-search'));
    await vi.waitFor(() => expect(screen.queryByText('Final.md')).toBeNull());
  });

  it('opens properties, revisions, DACL, and navigates into a directory from search context menu', async () => {
    mocks.searchFiles.mockResolvedValue({
      items: [
        {
          type: 'directory',
          id: 'dir-target',
          name: 'TargetDir',
          parent_id: 'parent-x',
          created_time: 100,
          effective_mask: EFFECTIVE_OP.LIST_DIRECTORY | EFFECTIVE_OP.READ_METADATA,
        },
        {
          type: 'document',
          id: 'doc-target',
          name: 'Report.pdf',
          parent_id: 'parent-x',
          size: 2048,
          last_modified: 200,
          effective_mask:
            EFFECTIVE_OP.READ_METADATA
            | EFFECTIVE_OP.LIST_REVISIONS
            | EFFECTIVE_OP.READ_REVISION
            | EFFECTIVE_OP.READ_DACL,
        },
      ],
      total_count: 2,
      page_size: 128,
      next_cursor: null,
      has_more: false,
    });
    mocks.getDocumentInfo.mockResolvedValueOnce({
      document_id: 'doc-target',
      title: 'Report.pdf',
      size: 2048,
      created_time: 100,
      last_modified: 200,
      parent_id: 'parent-x',
      metadata: { tags: ['finance'], creator: 'alice', last_modified_by: 'alice' },
    });
    mocks.listRevisions.mockResolvedValueOnce({
      revisions: [{ id: 'rev-1', parent_id: null, created_time: 100, is_current: true }],
      effective_mask: EFFECTIVE_OP.LIST_REVISIONS,
    });
    mocks.getNodeDacl.mockResolvedValueOnce({
      dacl: 'inherit on;\n',
      inherit: true,
      fingerprint: 'fp-search',
      effective_mask: EFFECTIVE_OP.READ_DACL,
    });

    const { container } = await openFiles();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'Target' } });
    await fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() => expect(screen.getByText('Report.pdf')).toBeTruthy());

    // Document properties
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Properties' }));
    await vi.waitFor(() => expect(mocks.getDocumentInfo).toHaveBeenCalledWith('doc-target'));
    expect(await screen.findByText('finance')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await tick();

    // Document revisions
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'View revisions' }));
    await vi.waitFor(() => expect(mocks.listRevisions).toHaveBeenCalledWith('doc-target'));
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await tick();

    // Document read-only DACL
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Access rules' }));
    await vi.waitFor(() => expect(mocks.getNodeDacl).toHaveBeenCalledWith('document', 'doc-target', true));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await tick();

    // Open directory from search context menu
    mocks.listDirectoryPage.mockResolvedValueOnce(page(['inside']));
    await fireEvent.contextMenu(container.querySelector<HTMLElement>('[data-search-result-kind="directory"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    await vi.waitFor(() => expect(mocks.listDirectoryPage).toHaveBeenCalledWith('dir-target', null, expect.any(Number)));
    await vi.waitFor(() => expect(screen.getByText('inside.txt')).toBeTruthy());
    expect(container.querySelector('[data-search-back]')).toBeNull();
  });
});
