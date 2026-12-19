// @vitest-environment jsdom
import '#lib/shared/i18n.ts';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { locale } from 'svelte-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authStore } from '#lib/features/authentication/auth-state.svelte.ts';
import { EFFECTIVE_OP } from '#lib/features/access/effective-permissions.ts';
import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import OverviewPage from './OverviewPage.svelte';
import { deferred } from '../../test/deferred';
import { replaceProperty, stubInstantAnimations } from '../../test/dom-fixtures';

const mocks = vi.hoisted(() => ({
  goto: vi.fn(),
  getDirectoryInfo: vi.fn(),
  startDownloadBatch: vi.fn(),
  getDocument: vi.fn(),
  getDocumentInfo: vi.fn(),
  listDirectoryPage: vi.fn(),
  loadUserPreference: vi.fn(),
  mutateFilePreferences: vi.fn(),
  deleteDocument: vi.fn(),
  searchFiles: vi.fn(),
}));

vi.mock('$app/navigation', () => ({ goto: mocks.goto }));
vi.mock('#lib/api.ts', async (original) => ({
  ...(await original<typeof import('#lib/api.ts')>()),
  getDirectoryInfo: mocks.getDirectoryInfo,
  startDownloadBatch: mocks.startDownloadBatch,
  getDocument: mocks.getDocument,
  getDocumentInfo: mocks.getDocumentInfo,
  listDirectoryPage: mocks.listDirectoryPage,
  loadUserPreference: mocks.loadUserPreference,
  mutateFilePreferences: mocks.mutateFilePreferences,
  deleteDocument: mocks.deleteDocument,
  searchFiles: mocks.searchFiles,
}));

beforeEach(() => {
  stubInstantAnimations();
  replaceProperty(HTMLElement.prototype, 'scrollIntoView', { value: vi.fn() });
  locale.set('en');
  document.documentElement.dataset.reduceMotion = 'true';
  authStore.apply({
    user_id: 'self',
    username: 'alice',
    nickname: 'Alice',
    has_token: true,
    token_exp: 1_900_000_000,
    permissions: ['search'],
    groups: [],
  });
  serverStateStore.apply({
    connection_id: 1,
    connected: true,
    server_address: 'wss://files.test',
    server_name: 'The Document Database of CFMS',
    protocol_version: 30,
    lockdown: false,
    lockdown_reason: null,
    extension_flags: [],
  });
  notificationStore.clear();
  mocks.goto.mockReset();
  mocks.getDirectoryInfo.mockReset().mockResolvedValue({ directory_id: 'dir-1', name: '111' });
  mocks.getDocument.mockReset().mockResolvedValue({
    task_id: 't-1',
    file_id: 'doc-1',
    filename: 'Hello.txt',
    file_path: 'C:/downloads/Hello.txt',
  });
  mocks.getDocumentInfo.mockReset();
  mocks.listDirectoryPage.mockReset();
  mocks.loadUserPreference.mockReset().mockResolvedValue({
    record_recent_visits: true,
    recent_visits: [
      { type: 'directory', id: 'dir-recent', name: '111', visitedAt: 1_795_665_643_000 },
    ],
    favourites: {
      directories: { 'dir-fav': '222' },
      files: {},
    },
  });
  mocks.mutateFilePreferences.mockReset().mockResolvedValue({
    recent_visits: [],
    favorites: [],
  });
  mocks.searchFiles.mockReset().mockResolvedValue({
    items: [
      {
        type: 'directory',
        id: 'dir-sys',
        name: 'System Folder',
        parent_id: 'parent-folder-1',
        created_time: 1_791_389_663,
      },
      {
        type: 'document',
        id: 'doc-hello',
        title: 'Hello World',
        parent_id: 'parent-folder-1',
        size: 365_803,
        last_modified: 1_795_586_521,
      },
    ],
    total_count: 2,
    page_size: 24,
    next_cursor: null,
    has_more: false,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  authStore.clear();
  serverStateStore.clear();
  notificationStore.clear();
  delete document.documentElement.dataset.reduceMotion;
});

describe('OverviewPage redesign', () => {
  it('renders the server name with Google Sans Flex and sans-serif panel titles', async () => {
    const { container } = render(OverviewPage);
    await vi.waitFor(() => expect(screen.getByText('111')).toBeTruthy());

    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'The Document Database of CFMS',
    });
    expect(heading.classList.contains('home-server-title')).toBe(true);

    const panelHeadings = container.querySelectorAll('.blueprint-panel h2');
    expect(panelHeadings).toHaveLength(2);
    for (const h2 of panelHeadings) {
      expect(h2.getAttribute('style')).toContain('var(--font-md3-sans)');
    }
  });

  it('defaults to search mode with search permission and only shows submit when input has text', async () => {
    const { container } = render(OverviewPage);
    await tick();

    const modeBtn = container.querySelector<HTMLButtonElement>('[data-home-mode-toggle]')!;
    expect(modeBtn.getAttribute('aria-label')).toContain('Search mode');
    expect(container.querySelector('[data-home-submit]')).toBeNull();

    const input = screen.getByRole('combobox');
    await fireEvent.input(input, { target: { value: '122' } });
    expect(container.querySelector('[data-home-submit]')).not.toBeNull();
  });

  it('falls back to jump mode when the user lacks search permission', async () => {
    authStore.apply({
      user_id: 'self',
      username: 'alice',
      nickname: 'Alice',
      has_token: true,
      token_exp: 1_900_000_000,
      permissions: [],
      groups: [],
    });
    const { container } = render(OverviewPage);
    await tick();

    const modeBtn = container.querySelector<HTMLButtonElement>('[data-home-mode-toggle]')!;
    expect(modeBtn.getAttribute('aria-label')).toContain('Jump mode');
  });

  it('transitions to search preview on input, preserves text when switching modes, and opens search dialog on submit', async () => {
    const { container } = render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: '122' } });

    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());

    const root = container.querySelector('.home-overview')!;
    const panels = container.querySelector('.home-panels')!;
    expect(root.classList.contains('home-overview--preview')).toBe(true);
    expect(panels.classList.contains('home-panels--hidden')).toBe(true);

    // Toggle to jump mode: preserves input text and collapses preview back to Figure 1 state
    const modeBtn = container.querySelector<HTMLButtonElement>('[data-home-mode-toggle]')!;
    await fireEvent.click(modeBtn);
    expect(input.value).toBe('122');
    expect(root.classList.contains('home-overview--preview')).toBe(false);
    expect(panels.classList.contains('home-panels--hidden')).toBe(false);
    expect(container.querySelector('#home-search-preview-list')).toBeNull();

    // Toggle back to search mode: immediately restores Figure 2 search preview
    await fireEvent.click(modeBtn);
    await vi.waitFor(() => expect(root.classList.contains('home-overview--preview')).toBe(true));
    expect(container.querySelector('#home-search-preview-list')).not.toBeNull();

    // Submit in search mode: opens the in-pane ServerSearchView directly on the Home page
    const submitBtn = container.querySelector<HTMLButtonElement>('[data-home-submit]')!;
    await fireEvent.click(submitBtn);
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
    await vi.waitFor(() =>
      expect(container.querySelector('[data-search-count]')?.textContent).toContain('2 results'),
    );

    // Consecutive results sharing parent-folder-1 are merged under one clickable parent heading
    const groupHeaders = container.querySelectorAll('[data-search-group-header]');
    expect(groupHeaders).toHaveLength(1);
    expect(groupHeaders[0].getAttribute('data-search-group-header')).toBe('parent-folder-1');

    // Clicking back returns cleanly to the Overview view
    await fireEvent.click(container.querySelector<HTMLButtonElement>('[data-search-back]')!);
    await vi.waitFor(() => expect(container.querySelector('.home-overview')).not.toBeNull());
  });

  it('only shows the search preview dropdown while the search box is focused', async () => {
    const { container } = render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    const root = container.querySelector('.home-overview')!;
    const panels = container.querySelector('.home-panels')!;

    // Input value without focus does not open the preview dropdown
    await fireEvent.input(input, { target: { value: '122' } });
    expect(container.querySelector('#home-search-preview-list')).toBeNull();
    expect(root.classList.contains('home-overview--preview')).toBe(false);
    expect(panels.classList.contains('home-panels--hidden')).toBe(false);

    // Focusing the search box opens the dropdown and hides home panels
    input.focus();
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());
    expect(container.querySelector('#home-search-preview-list')).not.toBeNull();
    expect(root.classList.contains('home-overview--preview')).toBe(true);
    expect(panels.classList.contains('home-panels--hidden')).toBe(true);

    // Moving focus to another control inside the search card keeps the dropdown open
    const submitBtn = container.querySelector<HTMLButtonElement>('[data-home-submit]')!;
    await fireEvent.focusOut(input, { relatedTarget: submitBtn });
    expect(container.querySelector('#home-search-preview-list')).not.toBeNull();

    // Leaving focus hides the dropdown, preserves query text, and restores home panels
    input.blur();
    await tick();
    expect(container.querySelector('#home-search-preview-list')).toBeNull();
    expect(input.value).toBe('122');
    expect(root.classList.contains('home-overview--preview')).toBe(false);
    expect(panels.classList.contains('home-panels--hidden')).toBe(false);

    // Refocusing restores the dropdown with the preserved query
    input.focus();
    await tick();
    expect(container.querySelector('#home-search-preview-list')).not.toBeNull();
    expect(screen.getByText('Hello World')).toBeTruthy();
  });

  it('navigates to folder or document parent when clicking a search preview item', async () => {
    render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: '122' } });
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());

    await fireEvent.click(screen.getByText('Hello World'));
    await vi.waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith('/home/files?folder=parent-folder-1'),
    );
    expect(notificationStore.entries.at(-1)?.text).toContain(
      'Opened the parent folder for Hello World.',
    );

    await fireEvent.click(screen.getByText('System Folder'));
    await vi.waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith('/home/files?folder=dir-sys&name=System+Folder'),
    );
  });

  async function openJumpMode() {
    render(OverviewPage);
    await fireEvent.click(screen.getByRole('button', { name: /Search mode/ }));
    const input = screen.getByRole('textbox');
    return async (id: string) => {
      await fireEvent.input(input, { target: { value: id } });
      await fireEvent.click(screen.getByRole('button', { name: 'Look up ID' }));
    };
  }

  const notFound = new Error('Server returned 404: Not found');
  const denied = new Error('Server returned 403: Access denied');

  it('previews directories before opening and keeps the root shortcut', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockResolvedValueOnce({ effective_mask: EFFECTIVE_OP.LIST_DIRECTORY });
    await lookup('dir-82eb30');
    expect(await screen.findByText('Directory · dir-82e')).toBeTruthy();
    expect(mocks.getDirectoryInfo).not.toHaveBeenCalled();
    expect(mocks.goto).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Jump' }));
    expect(mocks.goto).toHaveBeenCalledWith('/home/files?folder=dir-82eb30');
    await lookup('/');
    expect(mocks.goto).toHaveBeenLastCalledWith('/home/files?folder=%2F');
  });

  it('uses the existing batch downloader for an accessible directory', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockResolvedValueOnce({ effective_mask: EFFECTIVE_OP.LIST_DIRECTORY | EFFECTIVE_OP.READ_METADATA });
    mocks.getDirectoryInfo.mockResolvedValueOnce({ name: 'Reports' });
    await lookup('dir-id');
    expect(await screen.findByText('Reports')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(mocks.startDownloadBatch).toHaveBeenCalledExactlyOnceWith(
      [{ kind: 'directory', id: 'dir-id', name: 'Reports' }], 'Reports', 'dir-id',
    );
  });

  it('shows the name of a directory with no listing permission and hides both actions', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(denied);
    mocks.getDirectoryInfo.mockResolvedValueOnce({ name: 'Restricted' });
    await lookup('restricted-id');
    expect(await screen.findByText('Restricted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Jump' })).toBeNull();
    expect(mocks.getDocumentInfo).not.toHaveBeenCalled();
  });

  it('offers both actions for an accessible document in the root and clears them on edit', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(notFound).mockResolvedValueOnce({});
    mocks.getDocumentInfo.mockResolvedValueOnce({
      title: 'Report.pdf', parent_id: null,
      effective_mask: EFFECTIVE_OP.READ_CONTENT | EFFECTIVE_OP.READ_METADATA,
    });
    await lookup('doc');
    expect(await screen.findByText('Report.pdf')).toBeTruthy();
    expect(mocks.listDirectoryPage).toHaveBeenLastCalledWith(null, null, 1);
    for (const [name, icon] of [['Download', 'arrowDownload'], ['Jump', 'folderOpen']]) {
      const button = screen.getByRole('button', { name });
      expect(button.getAttribute('title')).toBe(name);
      expect(button.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe(icon);
      expect(button.textContent?.trim()).toBe('');
    }
    await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'other' } });
    expect(screen.queryByText('Report.pdf')).toBeNull();
  });

  it('shows only Jump for metadata-only documents in listable folders', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(notFound).mockResolvedValueOnce({});
    mocks.getDocumentInfo.mockResolvedValueOnce({
      title: 'Confidential.pdf', size: 1024, parent_id: 'folder-parent-9',
      effective_mask: EFFECTIVE_OP.READ_METADATA,
    });
    await lookup('doc-82eb30');
    expect(await screen.findByText('Document · 1.0 KiB')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(mocks.goto).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Jump' }));
    expect(mocks.goto).toHaveBeenCalledWith(
      '/home/files?folder=folder-parent-9&document=doc-82eb30&documentName=Confidential.pdf',
    );
  });

  it('offers an explicit download when metadata is denied, without creating a task during lookup', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(notFound);
    mocks.getDocumentInfo.mockRejectedValueOnce(denied);
    await lookup(' doc-secret ');
    expect(await screen.findByText('Details unavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Jump' })).toBeNull();
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(mocks.listDirectoryPage).toHaveBeenCalledOnce();
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(mocks.getDocument).toHaveBeenCalledWith('doc-secret', undefined);
    expect(notificationStore.entries.at(-1)?.text).toContain('Hello.txt');
    expect(mocks.goto).not.toHaveBeenCalled();
  });

  it('removes the download action if the server denies content access too', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(notFound);
    mocks.getDocumentInfo.mockRejectedValueOnce(new Error('Access denied: metadata'));
    mocks.getDocument.mockRejectedValueOnce(denied);
    await lookup('private');
    await fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByText('You cannot open or download this item.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  });

  it('keeps download when listing the parent is denied', async () => {
    const lookup = await openJumpMode();
    mocks.listDirectoryPage.mockRejectedValueOnce(notFound).mockRejectedValueOnce(denied);
    mocks.getDocumentInfo.mockResolvedValueOnce({
      title: 'notes.txt', parent_id: 'private', effective_mask: EFFECTIVE_OP.READ_CONTENT,
    });
    await lookup('doc');
    expect(await screen.findByText('notes.txt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Jump' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(mocks.getDocument).toHaveBeenCalledWith('doc', 'notes.txt');
  });

  it('stops a pending lookup before querying metadata under another account', async () => {
    const lookup = await openJumpMode();
    const directory = deferred<never>();
    mocks.listDirectoryPage.mockReturnValueOnce(directory.promise);
    await lookup('old-id');
    authStore.apply({
      user_id: 'other', username: 'bob', nickname: 'Bob', has_token: true,
      token_exp: 1_900_000_000, permissions: [], groups: [],
    });
    await tick();
    directory.reject(notFound);
    await tick();
    expect(mocks.getDocumentInfo).not.toHaveBeenCalled();
    expect(notificationStore.entries).toHaveLength(0);
  });

  it('ignores a stale response and reports a missing ID without offering actions', async () => {
    const lookup = await openJumpMode();
    const first = deferred<{ title: string; parent_id: string }>();
    mocks.listDirectoryPage.mockRejectedValue(notFound);
    mocks.getDocumentInfo.mockReturnValueOnce(first.promise).mockRejectedValueOnce(notFound);
    await lookup('old-id');
    await lookup('missing-id');
    await vi.waitFor(() => expect(notificationStore.entries).toHaveLength(1));
    expect(notificationStore.entries[0].text).toBe(
      'The object does not exist or you do not have permission to access it.',
    );
    first.resolve({ title: 'Stale.txt', parent_id: 'old-parent' });
    await first.promise;
    await tick();
    expect(screen.queryByText('Stale.txt')).toBeNull();
    expect(mocks.listDirectoryPage).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    expect(mocks.goto).not.toHaveBeenCalled();
  });

  it('collapses home panels out of flow during preview and restores them when preview closes', async () => {
    vi.useFakeTimers();
    try {
      delete document.documentElement.dataset.reduceMotion;
      const { container } = render(OverviewPage);
      await tick();

      const input = screen.getByRole('combobox') as HTMLInputElement;
      const panels = container.querySelector<HTMLElement>('.home-panels')!;
      expect(panels.classList.contains('home-panels--hidden')).toBe(false);
      expect(panels.classList.contains('home-panels--collapsed')).toBe(false);

      input.focus();
      await fireEvent.input(input, { target: { value: '111' } });
      expect(panels.classList.contains('home-panels--hidden')).toBe(true);
      expect(panels.classList.contains('home-panels--collapsed')).toBe(false);

      await vi.advanceTimersByTimeAsync(200);
      expect(panels.classList.contains('home-panels--collapsed')).toBe(true);

      await fireEvent.input(input, { target: { value: '' } });
      expect(panels.classList.contains('home-panels--hidden')).toBe(false);
      expect(panels.classList.contains('home-panels--collapsed')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not select a preview item on hover when pressing Enter to submit search, while ArrowDown + Enter navigates', async () => {
    const { container } = render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    const form = container.querySelector<HTMLFormElement>('.home-search-row')!;
    input.focus();
    await fireEvent.input(input, { target: { value: '122' } });
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());

    const docRow = screen.getByText('Hello World').closest('button')!;
    await fireEvent.mouseEnter(docRow);
    await tick();

    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    expect(docRow.getAttribute('aria-selected')).toBe('false');
    expect(docRow.classList.contains('search-preview-row--active')).toBe(false);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    input.dispatchEvent(enterEvent);
    await tick();
    expect(enterEvent.defaultPrevented).toBe(false);
    expect(mocks.goto).not.toHaveBeenCalled();

    await fireEvent.submit(form);
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
    expect(mocks.goto).not.toHaveBeenCalled();

    // Return to Overview and verify explicit keyboard selection still navigates on Enter
    await fireEvent.click(container.querySelector<HTMLButtonElement>('[data-search-back]')!);
    await vi.waitFor(() => expect(container.querySelector('.home-overview')).not.toBeNull());

    const reopenedInput = screen.getByRole('combobox') as HTMLInputElement;
    reopenedInput.focus();
    await tick();
    await vi.waitFor(() => expect(screen.getByText('System Folder')).toBeTruthy());

    await fireEvent.keyDown(reopenedInput, { key: 'ArrowDown' });
    await tick();
    expect(reopenedInput.getAttribute('aria-activedescendant')).toBe('home-search-preview-option-0');

    const navEnterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    reopenedInput.dispatchEvent(navEnterEvent);
    expect(navEnterEvent.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith('/home/files?folder=dir-sys&name=System+Folder'),
    );
    expect(container.querySelector('[data-search-back]')).toBeNull();
  });

  it('opens effective_mask-gated context menu on ServerSearchView result rows and refreshes after delete', async () => {
    mocks.deleteDocument.mockReset().mockResolvedValue(true);
    mocks.searchFiles
      .mockResolvedValue({
        items: [
          {
            type: 'document',
            id: 'doc-hello',
            name: 'Hello World',
            parent_id: 'parent-folder-1',
            size: 365_803,
            last_modified: 1_795_586_521,
            effective_mask: EFFECTIVE_OP.READ_CONTENT | EFFECTIVE_OP.DELETE,
          },
        ],
        total_count: 1,
        page_size: 24,
        next_cursor: null,
        has_more: false,
      });

    const { container } = render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'Hello' } });
    await vi.waitFor(() => expect(container.querySelector('#home-search-preview-list')).not.toBeNull());

    // Search preview item does not open a context menu
    await fireEvent.contextMenu(container.querySelector('#home-search-preview-option-0')!);
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();

    // Open full ServerSearchView
    await fireEvent.submit(container.querySelector<HTMLFormElement>('.home-search-row')!);
    await vi.waitFor(() => expect(container.querySelector('[data-search-back]')).not.toBeNull());
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());

    // Parent header does not open a context menu
    await fireEvent.contextMenu(container.querySelector('[data-search-group-header="parent-folder-1"]')!);
    await tick();
    expect(screen.queryByRole('menu')).toBeNull();

    // Document search result opens context menu gated by effective_mask with Go to containing folder at top
    await fireEvent.contextMenu(container.querySelector('[data-search-result-kind="document"]')!);
    await tick();
    const menuItems = screen.getAllByRole('menuitem');
    expect(menuItems[0].textContent).toContain('Go to containing folder');
    expect(menuItems[0].querySelector('[data-icon="skipForwardTab"]')).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Download' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Add to favorites' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Move' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Properties' })).toBeNull();

    mocks.searchFiles.mockResolvedValueOnce({
      items: [],
      total_count: 0,
      page_size: 128,
      next_cursor: null,
      has_more: false,
    });
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await vi.waitFor(() => expect(mocks.deleteDocument).toHaveBeenCalledWith('doc-hello'));
    await vi.waitFor(() => expect(screen.queryByText('Hello World')).toBeNull());
  });

  it('navigates to document containing folder from OverviewPage search context menu', async () => {
    mocks.searchFiles.mockResolvedValue({
      items: [
        {
          type: 'document',
          id: 'doc-hello',
          name: 'Hello World',
          parent_id: 'parent-folder-1',
          size: 365_803,
          last_modified: 1_795_586_521,
          effective_mask: EFFECTIVE_OP.READ_CONTENT,
        },
      ],
      total_count: 1,
      page_size: 24,
      next_cursor: null,
      has_more: false,
    });

    const { container } = render(OverviewPage);
    await tick();

    const input = screen.getByRole('combobox') as HTMLInputElement;
    input.focus();
    await fireEvent.input(input, { target: { value: 'Hello' } });
    await fireEvent.submit(container.querySelector<HTMLFormElement>('.home-search-row')!);
    await vi.waitFor(() => expect(screen.getByText('Hello World')).toBeTruthy());

    await fireEvent.contextMenu(container.querySelector('[data-search-result-kind="document"]')!);
    await tick();
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Go to containing folder' }));
    await vi.waitFor(() =>
      expect(mocks.goto).toHaveBeenCalledWith('/home/files?folder=parent-folder-1'),
    );
  });
});
