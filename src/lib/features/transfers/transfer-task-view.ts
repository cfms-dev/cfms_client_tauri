import type {
  DownloadTaskDto, DownloadTaskStatus, UploadTaskDto, UploadTaskStatus,
} from '#lib/api.ts';
import type { IconName } from '#lib/shared/ui/icons.ts';

export type TransferSectionKey = 'attention' | 'active' | 'waiting' | 'history';
export type TransferSectionFilter = 'all' | TransferSectionKey;
export type TransferStatusTone = 'brand' | 'success' | 'warning' | 'danger' | 'neutral';

export const TRANSFER_SECTION_ORDER: TransferSectionKey[] = [
  'attention', 'active', 'waiting', 'history',
];

export const DOWNLOAD_RUNNING_STATUSES: ReadonlySet<DownloadTaskStatus> = new Set([
  'downloading', 'decrypting', 'verifying',
]);
export const DOWNLOAD_ACTIVE_STATUSES: ReadonlySet<DownloadTaskStatus> = new Set([
  'pending', 'scheduled', 'downloading', 'decrypting', 'verifying',
]);
export const DOWNLOAD_TERMINAL_STATUSES: ReadonlySet<DownloadTaskStatus> = new Set([
  'completed', 'deleted', 'failed', 'cancelled',
]);
export const UPLOAD_ACTIVE_STATUSES: ReadonlySet<UploadTaskStatus> = new Set([
  'pending', 'uploading',
]);
export const UPLOAD_FAILED_STATUSES: ReadonlySet<UploadTaskStatus> = new Set([
  'failed', 'interrupted',
]);
export const UPLOAD_TERMINAL_STATUSES: ReadonlySet<UploadTaskStatus> = new Set([
  'completed', 'failed', 'cancelled', 'skipped', 'interrupted',
]);

const DOWNLOAD_STATUS_KEYS: Record<DownloadTaskStatus, string> = {
  pending: 'tasks.pending',
  downloading: 'tasks.downloading',
  paused: 'tasks.paused',
  decrypting: 'tasks.decrypting',
  verifying: 'tasks.verifying',
  completed: 'tasks.completed',
  deleted: 'tasks.fileDeleted',
  failed: 'tasks.failed',
  cancelled: 'tasks.cancelled',
  scheduled: 'tasks.retryWaiting',
};

const UPLOAD_STATUS_KEYS: Record<UploadTaskStatus, string> = {
  pending: 'tasks.uploadQueued',
  uploading: 'tasks.uploading',
  paused: 'tasks.paused',
  interrupted: 'tasks.interrupted',
  completed: 'tasks.uploadCompleted',
  failed: 'tasks.failed',
  cancelled: 'tasks.cancelled',
  skipped: 'tasks.skipped',
};

export function downloadStatusVisual(status: DownloadTaskStatus): { icon: IconName; tone: TransferStatusTone } {
  const icon: IconName = ({
    pending: 'clock',
    downloading: 'arrowDownload',
    paused: 'pause',
    decrypting: 'lockOpen',
    verifying: 'shieldCheckmark',
    completed: 'checkmark',
    deleted: 'delete',
    failed: 'dismiss',
    cancelled: 'dismiss',
    scheduled: 'clock',
  } satisfies Record<DownloadTaskStatus, IconName>)[status];
  const tone: TransferStatusTone = status === 'failed'
    ? 'danger'
    : status === 'completed'
      ? 'success'
      : status === 'paused' || status === 'scheduled'
        ? 'warning'
        : DOWNLOAD_RUNNING_STATUSES.has(status)
          ? 'brand'
          : 'neutral';
  return { icon, tone };
}

export function uploadStatusVisual(status: UploadTaskStatus): { icon: IconName; tone: TransferStatusTone } {
  const icon: IconName = status === 'uploading'
    ? 'arrowUpload'
    : status === 'paused'
      ? 'pause'
      : status === 'interrupted'
        ? 'arrowCounterclockwise'
        : status === 'completed'
          ? 'checkmark'
          : status === 'failed' || status === 'cancelled' || status === 'skipped'
            ? 'dismiss'
            : 'clock';
  const tone: TransferStatusTone = status === 'failed' || status === 'interrupted'
    ? 'danger'
    : status === 'completed'
      ? 'success'
      : status === 'paused'
        ? 'warning'
        : status === 'uploading'
          ? 'brand'
          : 'neutral';
  return { icon, tone };
}

export function downloadStatusMessageKey(status: DownloadTaskStatus) {
  return DOWNLOAD_STATUS_KEYS[status];
}

export function uploadStatusMessageKey(status: UploadTaskStatus) {
  return UPLOAD_STATUS_KEYS[status];
}

export function downloadPhaseMessageKey(
  task: Pick<DownloadTaskDto, 'stage' | 'status'>,
): string | null {
  if (!DOWNLOAD_RUNNING_STATUSES.has(task.status)) return null;

  return ({
    0: 'tasks.phases.receiving',
    1: 'tasks.phases.decrypting',
    2: 'tasks.phases.cleaning',
    3: 'tasks.phases.verifying',
  } as Record<number, string>)[task.stage] ?? 'tasks.phases.transferring';
}

export function downloadSection(task: DownloadTaskDto): TransferSectionKey {
  if (task.status === 'failed') return 'attention';
  if (DOWNLOAD_RUNNING_STATUSES.has(task.status) || task.status === 'scheduled') return 'active';
  if (task.status === 'pending' || task.status === 'paused') return 'waiting';
  return 'history';
}

export function uploadSection(task: UploadTaskDto): TransferSectionKey {
  if (UPLOAD_FAILED_STATUSES.has(task.status)) return 'attention';
  if (task.status === 'uploading') return 'active';
  if (task.status === 'pending' || task.status === 'paused') return 'waiting';
  return 'history';
}

export function matchesTransferQuery(
  task: (Pick<DownloadTaskDto, 'filename' | 'file_path'> | Pick<UploadTaskDto, 'file_name' | 'source_path'>) & { batch_name?: string | null },
  query: string,
) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return true;
  const name = 'filename' in task ? task.filename : task.file_name;
  const path = 'file_path' in task ? task.file_path : task.source_path;
  return `${name}\n${path}\n${task.batch_name ?? ''}`.toLocaleLowerCase().includes(normalized);
}

export function downloadCapabilities(task: DownloadTaskDto) {
  return {
    pause: task.status === 'pending' || task.status === 'scheduled'
      || (task.status === 'downloading' && task.supports_resume),
    resume: task.status === 'paused',
    retry: task.status === 'failed',
    cancel: DOWNLOAD_ACTIVE_STATUSES.has(task.status) || task.status === 'paused',
    open: task.status === 'completed',
    deleteFile: task.status === 'completed',
    removeRecord: DOWNLOAD_TERMINAL_STATUSES.has(task.status),
  };
}

export function uploadCapabilities(task: UploadTaskDto) {
  return {
    pause: UPLOAD_ACTIVE_STATUSES.has(task.status),
    resume: task.status === 'paused',
    restart: UPLOAD_FAILED_STATUSES.has(task.status) && task.source_available,
    reselect: UPLOAD_FAILED_STATUSES.has(task.status),
    cancel: UPLOAD_ACTIVE_STATUSES.has(task.status) || task.status === 'paused',
    removeRecord: UPLOAD_TERMINAL_STATUSES.has(task.status),
  };
}

export function isTransferInProgress(task: { status: DownloadTaskStatus | UploadTaskStatus }) {
  return task.status === 'uploading'
    || task.status === 'scheduled'
    || (DOWNLOAD_RUNNING_STATUSES as ReadonlySet<string>).has(task.status);
}

export function compareTransferIds(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Display order only; queue scheduling and each batch's child order are independent. */
export function compareTransferEntries(
  a: { active: boolean; createdAt: number; id: string },
  b: { active: boolean; createdAt: number; id: string },
) {
  return Number(b.active) - Number(a.active)
    || b.createdAt - a.createdAt
    || compareTransferIds(a.id, b.id);
}
