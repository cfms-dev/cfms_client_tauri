import type {
  SearchDirectoryEntry,
  SearchDocumentEntry,
  ServerDirectoryEntry,
  ServerDocumentEntry,
  UserPreference,
} from '#lib/api.ts';
import {
  canAccessDacl,
  canWriteDacl,
  EFFECTIVE_OP,
  hasEffectiveOp,
} from '#lib/features/access/effective-permissions.ts';
import {
  directoryToRecord,
  documentToRecord,
  isFavoriteRecord,
  type FileRecord,
} from '#lib/features/files/file-preferences.ts';
import type { ContextMenuItem } from '#lib/shared/ui/context-menu.ts';
import { FILE_SHORTCUTS } from '#lib/shared/ui/keyboard.ts';

export type TranslateFn = (
  key: string,
  options?: { values?: Record<string, string | number> },
) => string;

export interface DocumentContextMenuHandlers {
  onOpenParentDirectory?: (doc: ServerDocumentEntry, parentId: string | null) => void | Promise<void>;
  onDownload: (doc: ServerDocumentEntry, parentId: string | null) => void | Promise<void>;
  onToggleFavorite: (record: FileRecord, favorite: boolean) => void | Promise<void>;
  onRename: (doc: ServerDocumentEntry) => void | Promise<void>;
  onMove: (doc: ServerDocumentEntry, parentId: string | null) => void | Promise<void>;
  onDelete: (doc: ServerDocumentEntry) => void | Promise<void>;
  onAccessRules: (doc: ServerDocumentEntry) => void | Promise<void>;
  onEditTags: (doc: ServerDocumentEntry) => void | Promise<void>;
  onUploadNewVersion: (doc: ServerDocumentEntry) => void | Promise<void>;
  onViewRevisions: (doc: ServerDocumentEntry) => void | Promise<void>;
  onProperties: (doc: ServerDocumentEntry) => void | Promise<void>;
}

export interface DirectoryContextMenuHandlers {
  onOpen: (folder: ServerDirectoryEntry) => void | Promise<void>;
  onDownload: (folder: ServerDirectoryEntry) => void | Promise<void>;
  onToggleFavorite: (record: FileRecord, favorite: boolean) => void | Promise<void>;
  onRename: (folder: ServerDirectoryEntry) => void | Promise<void>;
  onMove: (folder: ServerDirectoryEntry, parentId: string | null) => void | Promise<void>;
  onDelete: (folder: ServerDirectoryEntry) => void | Promise<void>;
  onAccessRules: (folder: ServerDirectoryEntry) => void | Promise<void>;
  onProperties: (folder: ServerDirectoryEntry) => void | Promise<void>;
}

/** Normalize a search document entry into a standard ServerDocumentEntry. */
export function searchDocumentToEntry(doc: SearchDocumentEntry): ServerDocumentEntry {
  return {
    id: doc.id,
    title: doc.name ?? doc.title ?? '',
    size: doc.size ?? null,
    last_modified: doc.last_modified ?? null,
    ...(typeof doc.effective_mask === 'number' ? { effective_mask: doc.effective_mask } : {}),
  };
}

/** Normalize a search directory entry into a standard ServerDirectoryEntry. */
export function searchDirectoryToEntry(directory: SearchDirectoryEntry): ServerDirectoryEntry {
  return {
    id: directory.id,
    name: directory.name,
    created_time: directory.created_time ?? null,
    ...(typeof directory.effective_mask === 'number'
      ? { effective_mask: directory.effective_mask }
      : {}),
  };
}

/** Build context menu items for a document gated by its Protocol 32 effective_mask. */
export function buildDocumentContextMenuItems(params: {
  doc: ServerDocumentEntry;
  parentId: string | null;
  userPreference: UserPreference | null;
  translate: TranslateFn;
  includeShortcuts?: boolean;
  canOpenParentDirectory?: boolean;
  handlers: DocumentContextMenuHandlers;
}): ContextMenuItem[] {
  const {
    doc,
    parentId,
    userPreference,
    translate,
    includeShortcuts = true,
    canOpenParentDirectory = true,
    handlers,
  } = params;
  const mask = doc.effective_mask;
  const record = documentToRecord(doc, parentId);
  const favorite = isFavoriteRecord(userPreference, record);

  return [
    ...(handlers.onOpenParentDirectory
      ? [
          {
            id: 'open-parent-directory',
            label: translate('files.searchGoToParentDirectory'),
            icon: 'skipForwardTab' as const,
            hidden: !canOpenParentDirectory,
            onSelect: () => handlers.onOpenParentDirectory!(doc, parentId),
          },
        ]
      : []),
    {
      id: 'download-document',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.activate } : {}),
      label: translate('common.download'),
      icon: 'arrowDownload',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.READ_CONTENT),
      onSelect: () => handlers.onDownload(doc, parentId),
    },
    {
      id: 'favorite-document',
      label: favorite ? translate('files.removeFavorite') : translate('files.addFavorite'),
      icon: 'star',
      iconFilled: favorite,
      onSelect: () => handlers.onToggleFavorite(record, !favorite),
    },
    { type: 'divider' },
    {
      id: 'rename-document',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.rename } : {}),
      label: translate('files.rename'),
      icon: 'edit',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.RENAME),
      onSelect: () => handlers.onRename(doc),
    },
    {
      id: 'move-document',
      label: translate('files.move'),
      icon: 'folderArrowRight',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.REPARENT),
      onSelect: () => handlers.onMove(doc, parentId),
    },
    {
      id: 'delete-document',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.delete } : {}),
      label: translate('common.delete'),
      icon: 'delete',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.DELETE),
      onSelect: () => handlers.onDelete(doc),
      danger: true,
    },
    { type: 'divider' },
    {
      id: 'document-rules',
      label: canWriteDacl(mask)
        ? translate('files.setPermissions')
        : translate('files.accessRules'),
      icon: 'settings',
      hidden: !canAccessDacl(mask),
      onSelect: () => handlers.onAccessRules(doc),
    },
    {
      id: 'edit-document-tags',
      label: translate('files.editTags'),
      icon: 'tag',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.WRITE_METADATA),
      onSelect: () => handlers.onEditTags(doc),
    },
    { type: 'divider' },
    {
      id: 'upload-document-revision',
      label: translate('files.uploadNewVersion'),
      icon: 'documentArrowUp',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.WRITE_CONTENT),
      onSelect: () => handlers.onUploadNewVersion(doc),
    },
    {
      id: 'view-document-revisions',
      label: translate('files.viewRevisions'),
      icon: 'history',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.LIST_REVISIONS),
      onSelect: () => handlers.onViewRevisions(doc),
    },
    { type: 'divider' },
    {
      id: 'document-properties',
      label: translate('files.properties'),
      icon: 'info',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.READ_METADATA),
      onSelect: () => handlers.onProperties(doc),
    },
  ];
}

/** Build context menu items for a directory gated by its Protocol 32 effective_mask. */
export function buildDirectoryContextMenuItems(params: {
  folder: ServerDirectoryEntry;
  parentId: string | null;
  userPreference: UserPreference | null;
  batchBusy?: boolean;
  translate: TranslateFn;
  includeShortcuts?: boolean;
  handlers: DirectoryContextMenuHandlers;
}): ContextMenuItem[] {
  const {
    folder,
    parentId,
    userPreference,
    batchBusy = false,
    translate,
    includeShortcuts = true,
    handlers,
  } = params;
  const mask = folder.effective_mask;
  const record = directoryToRecord(folder, parentId);
  const favorite = isFavoriteRecord(userPreference, record);

  return [
    {
      id: 'open-folder',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.activate } : {}),
      label: translate('common.open'),
      icon: 'folderOpen',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.LIST_DIRECTORY),
      onSelect: () => handlers.onOpen(folder),
    },
    {
      id: 'download-folder',
      label: translate('common.download'),
      icon: 'arrowDownload',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.LIST_DIRECTORY),
      disabled: batchBusy,
      onSelect: () => handlers.onDownload(folder),
    },
    {
      id: 'favorite-folder',
      label: favorite ? translate('files.removeFavorite') : translate('files.addFavorite'),
      icon: 'star',
      iconFilled: favorite,
      onSelect: () => handlers.onToggleFavorite(record, !favorite),
    },
    { type: 'divider' },
    {
      id: 'rename-folder',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.rename } : {}),
      label: translate('files.rename'),
      icon: 'edit',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.RENAME),
      onSelect: () => handlers.onRename(folder),
    },
    {
      id: 'move-folder',
      label: translate('files.move'),
      icon: 'folderArrowRight',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.REPARENT),
      onSelect: () => handlers.onMove(folder, parentId),
    },
    {
      id: 'delete-folder',
      ...(includeShortcuts ? { shortcuts: FILE_SHORTCUTS.delete } : {}),
      label: translate('common.delete'),
      icon: 'delete',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.DELETE),
      onSelect: () => handlers.onDelete(folder),
      danger: true,
    },
    { type: 'divider' },
    {
      id: 'folder-rules',
      label: canWriteDacl(mask)
        ? translate('files.setPermissions')
        : translate('files.accessRules'),
      icon: 'settings',
      hidden: !canAccessDacl(mask),
      onSelect: () => handlers.onAccessRules(folder),
    },
    { type: 'divider' },
    {
      id: 'folder-properties',
      label: translate('files.properties'),
      icon: 'info',
      hidden: !hasEffectiveOp(mask, EFFECTIVE_OP.READ_METADATA),
      onSelect: () => handlers.onProperties(folder),
    },
  ];
}
