import { replaceProperty } from '../../../test/dom-fixtures';
// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileTable from '#lib/features/files/FileTable.svelte';

vi.mock('svelte-i18n', () => ({
  _: {
    subscribe(run: (translate: (key: string) => string) => void) {
      run((key) => key);
      return () => undefined;
    },
  },
}));

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderTable(
  folders = [{ id: 'folder-1', name: 'Folder', created_time: null }],
  documents: Array<{ id: string; title: string; size: number | null; last_modified: number | null }> = [],
  options: {
    canMoveItems?: boolean;
    canDropItems?: (items: { folderIds: string[]; documentIds: string[] }, targetFolderId: string) => boolean;
    selectedFolderIds?: Set<string>;
    selectedDocumentIds?: Set<string>;
  } = {},
) {
  const onFolderClick = vi.fn();
  const onMarqueeSelection = vi.fn();
  const onRowKeydown = vi.fn();
  const onDragSelection = vi.fn();
  const onMoveItems = vi.fn();
  const result = render(FileTable, {
    props: {
      loading: false,
      resetKey: 0,
      folders,
      documents,
      marqueeEnabled: true,
      selectMode: false,
      selectedFolderIds: options.selectedFolderIds ?? new Set<string>(),
      selectedDocumentIds: options.selectedDocumentIds ?? new Set<string>(),
      sortTitle: (field) => field,
      sortIcon: () => 'arrowSort',
      onSort: vi.fn(),
      onMarqueeSelection,
      onFolderClick,
      onDocumentClick: vi.fn(),
      onFolderActivate: vi.fn(),
      onDocumentActivate: vi.fn(),
      onRowKeydown,
      onBlankClick: vi.fn(),
      onBlankContextMenu: vi.fn(),
      onFolderContextMenu: vi.fn(),
      onDocumentContextMenu: vi.fn(),
      canMoveItems: options.canMoveItems ?? true,
      canDropItems: options.canDropItems,
      onDragSelection,
      onMoveItems,
    },
  });

  const viewport = result.container.querySelector<HTMLElement>('.file-table-scroll-viewport')!;
  const typeCell = result.container.querySelector<HTMLElement>('.file-table-type')!;
  const nameCell = result.container.querySelector<HTMLElement>('[data-file-drag-handle]')!;
  const setPointerCapture = vi.fn();
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, value: 520 },
    clientWidth: { configurable: true, value: 800 },
    setPointerCapture: { configurable: true, value: setPointerCapture },
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: vi.fn() },
    getBoundingClientRect: {
      configurable: true,
      value: () => ({ left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500 }),
    },
  });
  return {
    ...result,
    viewport,
    typeCell,
    nameCell,
    setPointerCapture,
    onFolderClick,
    onMarqueeSelection,
    onRowKeydown,
    onDragSelection,
    onMoveItems,
  };
}

describe('FileTable marquee activation', () => {
  it('keeps a short press in the marquee-capable columns as a normal row click', async () => {
    const { typeCell, setPointerCapture, onFolderClick } = renderTable();

    await fireEvent.pointerDown(typeCell, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 620,
      clientY: 56,
    });
    expect(setPointerCapture).not.toHaveBeenCalled();

    await fireEvent.pointerUp(typeCell, { pointerId: 7, pointerType: 'mouse', isPrimary: true });
    await fireEvent.click(typeCell);
    expect(onFolderClick).toHaveBeenCalledOnce();
  });

  it('captures the pointer only after movement crosses the marquee threshold', async () => {
    const { typeCell, setPointerCapture, onMarqueeSelection } = renderTable();

    await fireEvent.pointerDown(typeCell, {
      pointerId: 8,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 620,
      clientY: 56,
    });
    await fireEvent.pointerMove(typeCell, {
      pointerId: 8,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 630,
      clientY: 66,
    });

    expect(setPointerCapture).toHaveBeenCalledWith(8);
    expect(onMarqueeSelection).not.toHaveBeenCalled();

    await fireEvent.pointerUp(typeCell, {
      pointerId: 8,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 630,
      clientY: 66,
    });
    expect(onMarqueeSelection).toHaveBeenCalledOnce();
    expect(onMarqueeSelection).toHaveBeenCalledWith(expect.any(Set), expect.any(Set));
  });

  it('starts marquee selection from row content outside the item name', async () => {
    const { container, setPointerCapture } = renderTable();
    const icon = container.querySelector<HTMLElement>('.file-table-icon')!;

    await fireEvent.pointerDown(icon, {
      pointerId: 9,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 14,
      clientY: 56,
    });
    await fireEvent.pointerMove(icon, {
      pointerId: 9,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 24,
      clientY: 66,
    });

    expect(setPointerCapture).toHaveBeenCalledWith(9);
  });

  it('reserves dragging from the item name for item movement', async () => {
    const { nameCell, viewport, setPointerCapture, onDragSelection, onMarqueeSelection } = renderTable();
    replaceProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => nameCell,
    });

    await fireEvent.pointerDown(nameCell, {
      pointerId: 10,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 80,
      clientY: 56,
    });
    await fireEvent.pointerMove(nameCell, {
      pointerId: 10,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 100,
      clientY: 76,
    });

    expect(setPointerCapture).toHaveBeenCalledWith(10);
    expect(viewport.classList.contains('is-item-dragging')).toBe(true);
    expect(onDragSelection).toHaveBeenCalledWith({ folderIds: ['folder-1'], documentIds: [] });
    expect(onMarqueeSelection).not.toHaveBeenCalled();
  });

  it('reserves the full row for dragging when the item is already selected', async () => {
    const { typeCell, viewport, setPointerCapture, onMarqueeSelection } = renderTable(
      [{ id: 'folder-1', name: 'Folder', created_time: null }],
      [],
      { selectedFolderIds: new Set(['folder-1']) },
    );
    replaceProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => typeCell,
    });

    await fireEvent.pointerDown(typeCell, {
      pointerId: 11,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 620,
      clientY: 56,
    });
    await fireEvent.pointerMove(typeCell, {
      pointerId: 11,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 640,
      clientY: 76,
    });

    expect(setPointerCapture).toHaveBeenCalledWith(11);
    expect(viewport.classList.contains('is-item-dragging')).toBe(true);
    expect(onMarqueeSelection).not.toHaveBeenCalled();
  });
});

function pointAt(target: Element) {
  replaceProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => target,
  });
}

async function beginPointerDrag(source: Element, target: Element, pointerId: number) {
  pointAt(target);
  await fireEvent.pointerDown(source, {
    pointerId,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    clientX: 80,
    clientY: 56,
  });
  await fireEvent.pointerMove(source, {
    pointerId,
    pointerType: 'mouse',
    isPrimary: true,
    clientX: 120,
    clientY: 96,
  });
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

async function finishPointerDrag(source: Element, target: Element, pointerId: number) {
  pointAt(target);
  await fireEvent.pointerUp(source, {
    pointerId,
    pointerType: 'mouse',
    isPrimary: true,
    clientX: 120,
    clientY: 96,
  });
}

describe('FileTable item movement', () => {
  const folders = [
    { id: 'folder-1', name: 'Source', created_time: null },
    { id: 'folder-2', name: 'Target', created_time: null },
  ];

  it('moves an item dragged by its name into a directory', async () => {
    const { container, viewport, onDragSelection, onMoveItems } = renderTable(folders);
    const sourceName = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-1"] [data-file-drag-handle]')!;
    const targetRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-2"]')!;

    expect(viewport.classList.contains('is-item-dragging')).toBe(false);
    await beginPointerDrag(sourceName, targetRow, 20);
    expect(viewport.classList.contains('is-item-dragging')).toBe(true);

    expect(onDragSelection).toHaveBeenCalledWith({ folderIds: ['folder-1'], documentIds: [] });
    expect(targetRow.classList.contains('file-table-row--drop-target')).toBe(true);

    await finishPointerDrag(sourceName, targetRow, 20);
    expect(viewport.classList.contains('is-item-dragging')).toBe(false);
    expect(onMoveItems).toHaveBeenCalledWith(
      { folderIds: ['folder-1'], documentIds: [] },
      'folder-2',
    );
  });

  it('uses the forbidden drop state and stays silent without move permission', async () => {
    const { container, viewport, onMoveItems } = renderTable(folders, [], { canMoveItems: false });
    const sourceName = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-1"] [data-file-drag-handle]')!;
    const targetRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-2"]')!;

    await beginPointerDrag(sourceName, targetRow, 21);

    expect(targetRow.classList.contains('file-table-row--drop-forbidden')).toBe(true);
    expect(viewport.classList.contains('is-item-drop-forbidden')).toBe(true);

    await finishPointerDrag(sourceName, targetRow, 21);
    expect(onMoveItems).not.toHaveBeenCalled();
  });

  it('uses per-target canDropItems permission checks for drag-and-drop moves', async () => {
    const canDropItems = vi.fn((_items, targetFolderId: string) => targetFolderId !== 'folder-2');
    const { container, viewport, onMoveItems } = renderTable(folders, [], { canDropItems });
    const sourceName = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-1"] [data-file-drag-handle]')!;
    const targetRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-2"]')!;

    await beginPointerDrag(sourceName, targetRow, 211);

    expect(canDropItems).toHaveBeenCalledWith({ folderIds: ['folder-1'], documentIds: [] }, 'folder-2');
    expect(targetRow.classList.contains('file-table-row--drop-forbidden')).toBe(true);
    expect(viewport.classList.contains('is-item-drop-forbidden')).toBe(true);

    await finishPointerDrag(sourceName, targetRow, 211);
    expect(onMoveItems).not.toHaveBeenCalled();
  });

  it('keeps the move cursor while the drag is still over its source row', async () => {
    const { container, onMoveItems } = renderTable(folders, [], {
      selectedFolderIds: new Set(['folder-1']),
    });
    const sourceRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-1"]')!;
    const sourceType = sourceRow.querySelector<HTMLElement>('.file-table-type')!;

    await beginPointerDrag(sourceType, sourceRow, 22);

    expect(sourceRow.classList.contains('file-table-row--drop-forbidden')).toBe(false);

    await finishPointerDrag(sourceType, sourceRow, 22);
    expect(onMoveItems).not.toHaveBeenCalled();
  });

  it('moves the full selection when dragging anywhere on a selected row', async () => {
    const documents = [{ id: 'document-1', title: 'Report.pdf', size: 20, last_modified: null }];
    const { container, onDragSelection, onMoveItems } = renderTable(folders, documents, {
      selectedFolderIds: new Set(['folder-1']),
      selectedDocumentIds: new Set(['document-1']),
    });
    const documentType = container.querySelector<HTMLElement>('[data-selection-key="document:document-1"] .file-table-type')!;
    const targetRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-2"]')!;

    await beginPointerDrag(documentType, targetRow, 23);
    await finishPointerDrag(documentType, targetRow, 23);

    expect(onDragSelection).not.toHaveBeenCalled();
    expect(onMoveItems).toHaveBeenCalledWith(
      { folderIds: ['folder-1'], documentIds: ['document-1'] },
      'folder-2',
    );
  });

  it('coalesces repeated pointer moves into one hit test per animation frame', async () => {
    const { container } = renderTable(folders);
    const sourceName = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-1"] [data-file-drag-handle]')!;
    const targetRow = container.querySelector<HTMLElement>('[data-selection-key="folder:folder-2"]')!;
    const callbacks: FrameRequestCallback[] = [];
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });
    const hitTest = vi.fn(() => targetRow);
    replaceProperty(document, 'elementFromPoint', {
      configurable: true,
      value: hitTest,
    });

    await fireEvent.pointerDown(sourceName, {
      pointerId: 24,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 80,
      clientY: 56,
    });
    for (const clientX of [100, 110, 120, 130]) {
      await fireEvent.pointerMove(sourceName, {
        pointerId: 24,
        pointerType: 'mouse',
        isPrimary: true,
        clientX,
        clientY: 96,
      });
    }

    expect(requestFrame).toHaveBeenCalledOnce();
    expect(hitTest).not.toHaveBeenCalled();
    callbacks[0](0);
    expect(hitTest).toHaveBeenCalledOnce();
    requestFrame.mockRestore();
  });
});

describe('FileTable column resizing', () => {
  it('moves a desktop column boundary while preserving the adjacent pair width', async () => {
    const { container } = renderTable();
    const columnWidths = [300, 168, 112, 100];
    const columns = Array.from(container.querySelectorAll<HTMLElement>('[data-file-column]'));
    columns.forEach((column, index) => {
      Object.defineProperty(column, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ width: columnWidths[index] }),
      });
    });
    const handle = container.querySelector<HTMLButtonElement>('.file-table-resize-handle')!;
    Object.defineProperties(handle, {
      setPointerCapture: { configurable: true, value: vi.fn() },
      hasPointerCapture: { configurable: true, value: () => false },
    });

    await fireEvent.pointerDown(handle, {
      pointerId: 12,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 300,
    });
    await fireEvent.pointerMove(handle, {
      pointerId: 12,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 340,
    });

    const contentStyle = container.querySelector<HTMLElement>('.file-table-content')!.getAttribute('style');
    expect(contentStyle).toContain('--file-name-width: 340px');
    expect(contentStyle).toContain('--file-name-min-width: 340px');
    expect(contentStyle).toContain('--file-modified-width: 128px');
    expect(contentStyle).not.toContain('--file-table-content-width');
  });
});

describe('FileTable keyboard navigation', () => {
  function setCompactViewportLayout(
    container: HTMLElement,
    viewport: HTMLElement,
  ) {
    const header = container.querySelector<HTMLElement>('.file-table-header')!;
    const listSpace = container.querySelector<HTMLElement>('.file-table-list-space')!;
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 120 },
    });
    Object.defineProperties(header, {
      offsetHeight: { configurable: true, value: 36 },
    });
    Object.defineProperties(listSpace, {
      offsetTop: { configurable: true, value: 36 },
    });
  }

  it('enters the table at the first row when the document has lost row focus', async () => {
    const { container, onRowKeydown } = renderTable([
      { id: 'folder-1', name: 'First', created_time: null },
      { id: 'folder-2', name: 'Second', created_time: null },
    ]);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));

    expect(document.activeElement).toBe(document.body);
    await fireEvent.keyDown(document.body, { key: 'ArrowDown' });

    expect(document.activeElement).toBe(rows[0]);
    expect(onRowKeydown).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'ArrowDown' }),
      expect.objectContaining({ kind: 'folder', folder: expect.objectContaining({ id: 'folder-1' }) }),
    );
  });

  it('uses a roving tab stop and moves to the next row with ArrowDown', async () => {
    const { container, onRowKeydown } = renderTable([
      { id: 'folder-1', name: 'First', created_time: null },
      { id: 'folder-2', name: 'Second', created_time: null },
    ]);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));
    expect(rows.map((row) => row.tabIndex)).toEqual([0, -1]);

    rows[0].focus();
    await fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1].tabIndex).toBe(0);
    expect(onRowKeydown).toHaveBeenCalledWith(expect.objectContaining({ key: 'ArrowDown' }), expect.objectContaining({ kind: 'folder' }));
  });

  it('scrolls down only enough to reveal the complete keyboard target row', async () => {
    const folders = Array.from({ length: 4 }, (_, index) => ({
      id: `folder-${index}`,
      name: `Folder ${index}`,
      created_time: null,
    }));
    const { container, viewport } = renderTable(folders);
    setCompactViewportLayout(container, viewport);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));

    rows[1].focus();
    await fireEvent.keyDown(rows[1], { key: 'ArrowDown' });

    expect(document.activeElement).toBe(rows[2]);
    expect(viewport.scrollTop).toBe(36);
  });

  it('scrolls up only enough to uncover a row hidden by the sticky header', async () => {
    const folders = Array.from({ length: 4 }, (_, index) => ({
      id: `folder-${index}`,
      name: `Folder ${index}`,
      created_time: null,
    }));
    const { container, viewport } = renderTable(folders);
    setCompactViewportLayout(container, viewport);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));
    viewport.scrollTop = 80;

    rows[2].focus();
    await fireEvent.keyDown(rows[2], { key: 'ArrowUp' });

    expect(document.activeElement).toBe(rows[1]);
    expect(viewport.scrollTop).toBe(40);
  });

  it('keeps the viewport still when the keyboard target is already fully visible', async () => {
    const folders = Array.from({ length: 4 }, (_, index) => ({
      id: `folder-${index}`,
      name: `Folder ${index}`,
      created_time: null,
    }));
    const { container, viewport } = renderTable(folders);
    setCompactViewportLayout(container, viewport);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));

    rows[0].focus();
    await fireEvent.keyDown(rows[0], { key: 'ArrowDown' });

    expect(document.activeElement).toBe(rows[1]);
    expect(viewport.scrollTop).toBe(0);
  });

  it('moves by one viewport page without constructing a row-key array', async () => {
    const folders = Array.from({ length: 20 }, (_, index) => ({
      id: `folder-${index}`,
      name: `Folder ${index}`,
      created_time: null,
    }));
    const { container } = renderTable(folders);
    const rows = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-file-table-row]'));

    rows[0].focus();
    await fireEvent.keyDown(rows[0], { key: 'PageDown' });

    expect(document.activeElement).toBe(rows[12]);
  });

  it('does not reset scroll position when a row is focused or clicked', async () => {
    const { container, viewport } = renderTable();
    const row = container.querySelector<HTMLButtonElement>('[data-file-table-row]')!;
    viewport.scrollTop = 240;

    row.focus();
    await fireEvent.click(row);

    expect(viewport.scrollTop).toBe(240);
  });
});

describe('FileTable viewport anchoring', () => {
  it('keeps the first row at the same position when a page is appended at zero scroll', async () => {
    const { component, container, viewport } = renderTable([
      { id: 'folder-1', name: 'First', created_time: null },
      { id: 'folder-2', name: 'Second', created_time: null },
    ]);
    const header = container.querySelector<HTMLElement>('.file-table-header')!;
    const listSpace = container.querySelector<HTMLElement>('.file-table-list-space')!;
    Object.defineProperties(header, {
      offsetHeight: { configurable: true, value: 36 },
    });
    Object.defineProperties(listSpace, {
      offsetTop: { configurable: true, value: 36 },
    });
    viewport.scrollTop = 0;

    const anchor = component.captureViewportAnchor();
    expect(anchor).toEqual({ key: 'folder:folder-1', offset: 0 });

    await component.restoreViewportAnchor(0, anchor!.offset);
    expect(viewport.scrollTop).toBe(0);
  });

  it('preserves the anchored row offset when its sorted index changes', async () => {
    const { component, container, viewport } = renderTable([
      { id: 'folder-1', name: 'First', created_time: null },
      { id: 'folder-2', name: 'Second', created_time: null },
      { id: 'folder-3', name: 'Third', created_time: null },
    ]);
    const header = container.querySelector<HTMLElement>('.file-table-header')!;
    const listSpace = container.querySelector<HTMLElement>('.file-table-list-space')!;
    Object.defineProperties(header, {
      offsetHeight: { configurable: true, value: 36 },
    });
    Object.defineProperties(listSpace, {
      offsetTop: { configurable: true, value: 36 },
    });
    viewport.scrollTop = 17;

    const anchor = component.captureViewportAnchor();
    expect(anchor).toEqual({ key: 'folder:folder-1', offset: 17 });

    await component.restoreViewportAnchor(2, anchor!.offset);
    expect(viewport.scrollTop).toBe(97);
  });
});

describe('FileTable large directory virtualization', () => {
  it.each([10_000, 50_000])('keeps DOM rows bounded for %i entries', async (count) => {
    const documents = Array.from({ length: count }, (_, index) => ({
      id: `document-${index}`,
      title: `Document ${index}`,
      size: index,
      last_modified: index,
    }));
    const { container, viewport } = renderTable([], documents);
    await fireEvent.scroll(viewport);
    await waitFor(() => expect(container.querySelectorAll('[data-file-table-row]').length).toBeGreaterThan(0));
    expect(container.querySelectorAll('[data-file-table-row]').length).toBeLessThanOrEqual(40);
  });
});

describe('FileTable programmatic row reveal', () => {
  it.each([30, 500])('keeps touch density and viewport anchoring in the same row coordinates for %i entries', async (count) => {
    vi.mocked(window.matchMedia).mockReturnValue({
      matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } as unknown as MediaQueryList);
    const documents = Array.from({ length: count }, (_, index) => ({
      id: `document-${index}`, title: `Document ${index}`, size: 0, last_modified: null,
    }));
    const { component, viewport } = renderTable([], documents);
    await component.restoreViewportAnchor(10, 12);
    expect(viewport.scrollTop).toBe(10 * 48 + 12);
    expect(component.captureViewportAnchor()).toMatchObject({ key: 'document:document-10', offset: 12 });
  });

  it('reveals and focuses a non-virtualized row', async () => {
    const { component, container } = renderTable([], [
      { id: 'document-1', title: 'Document', size: 1, last_modified: null },
    ]);

    await expect(component.revealRow('document:document-1', true)).resolves.toBe(true);
    expect(document.activeElement).toBe(
      container.querySelector('[data-selection-key="document:document-1"]'),
    );
    await expect(component.revealRow('document:missing', true)).resolves.toBe(false);
  });

  it('reveals a row through the virtualizer', async () => {
    const documents = Array.from({ length: 500 }, (_, index) => ({
      id: `document-${index}`,
      title: `Document ${index}`,
      size: index,
      last_modified: index,
    }));
    const { component, viewport } = renderTable([], documents);

    await expect(component.revealRow('document:document-320', true)).resolves.toBe(true);
    expect(viewport.scrollTop).toBeGreaterThan(0);
  });
});
