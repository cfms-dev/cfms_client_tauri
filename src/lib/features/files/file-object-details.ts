import type { ServerDirectoryInfo, ServerDocumentInfo } from '#lib/api.ts';
import type { FileDetailRow } from '#lib/features/files/explorer-types.ts';
import type { TranslateFn } from '#lib/features/files/file-object-context-menu.ts';
import { formatBytes, formatDate } from '#lib/shared/format/values.ts';

export function formatDetailList(value: string[] | null | undefined, translate: TranslateFn): string {
  return value?.length ? value.join(', ') : translate('common.none');
}

export function buildDirectoryDetailRows(
  info: ServerDirectoryInfo,
  fallback: { id: string; name: string; createdTime: number | null },
  translate: TranslateFn,
  options: { includeName?: boolean } = {},
): FileDetailRow[] {
  const rows: FileDetailRow[] = [
    { label: translate('files.directoryId'), value: info.directory_id ?? fallback.id },
  ];
  if (options.includeName) {
    rows.push({ label: translate('files.directoryName'), value: info.name ?? fallback.name });
  }
  rows.push(
    { label: translate('files.childCount'), value: String(info.count_of_child ?? '-') },
    { label: translate('files.created'), value: formatDate(info.created_time ?? fallback.createdTime) },
    { label: translate('files.parentId'), value: info.parent_id ?? '-' },
  );
  return rows;
}

export function buildDocumentDetailRows(
  info: ServerDocumentInfo,
  fallback: { id: string; title: string; size: number | null; lastModified: number | null },
  translate: TranslateFn,
  options: { includeTitle?: boolean; includeParentAndModifier?: boolean } = {},
): FileDetailRow[] {
  const rows: FileDetailRow[] = [
    { label: translate('files.documentId'), value: info.document_id ?? fallback.id },
  ];
  if (options.includeTitle) {
    rows.push({ label: translate('files.documentTitle'), value: info.title ?? fallback.title });
  }
  rows.push(
    { label: translate('files.size'), value: formatBytes(info.size ?? fallback.size) },
    { label: translate('files.created'), value: formatDate(info.created_time ?? null) },
    { label: translate('files.modified'), value: formatDate(info.last_modified ?? fallback.lastModified) },
  );
  if (options.includeParentAndModifier) {
    rows.push({ label: translate('files.parentId'), value: info.parent_id ?? '-' });
  }
  rows.push({ label: translate('files.creator'), value: info.metadata?.creator ?? '-' });
  if (options.includeParentAndModifier) {
    rows.push({ label: translate('files.lastModifiedBy'), value: info.metadata?.last_modified_by ?? '-' });
  }
  rows.push({ label: translate('files.tags'), value: formatDetailList(info.metadata?.tags, translate) });
  return rows;
}
