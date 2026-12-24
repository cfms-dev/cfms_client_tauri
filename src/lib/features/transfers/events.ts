import { refreshDownloadBatches, resetDownloadBatches } from './download-batch-control';
import type { ServiceEvent, TransferDirection, UploadTaskDto } from '#lib/api.ts';
import { eventLog } from '#lib/features/diagnostics/event-log.svelte.ts';
import { shortIdentifier } from '#lib/shared/format/identifiers.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import { translate } from '#lib/shared/i18n/translate.ts';
import { downloadStore } from './download-state.svelte';
import { UPLOAD_FAILED_STATUSES, UPLOAD_TERMINAL_STATUSES } from './transfer-task-view';
import { uploadStore } from './upload-state.svelte';

export function handleTransferEvent(event: ServiceEvent): void {
  switch (event.event) {
      case 'DownloadBatchFinished': {
        const { queued, failed, stopped, rate_limited: rateLimited } = event.data;
        if (stopped) notificationStore.info(translate('files.batchDownloadStopped'));
        else if (failed && rateLimited > 0) notificationStore.error(rateLimited < failed
          ? translate('files.batchDownloadRateLimitedMixed', { rateLimited, other: failed - rateLimited })
          : translate('files.batchDownloadRateLimited', { count: rateLimited }));
        else if (failed) notificationStore.error(translate('files.batchDownloadPartialFailed', { count: failed }));
        else if (queued) notificationStore.success(translate('files.batchDownloadQueued', { count: queued }));
        break;
      }
      case 'DownloadBatchesChanged':
        void refreshDownloadBatches().catch(() => resetDownloadBatches());
        break;

      case "DownloadProgress": {
        const { task_id, phase, progress, message, current_bytes, total_bytes } = event.data;
        downloadStore.updateProgress(task_id, phase, progress, message, current_bytes, total_bytes);
        break;
      }

      case "DownloadTaskUpdated": {
        downloadStore.upsert(event.data.task);
        break;
      }

      case "DownloadTaskReplaced": {
        downloadStore.remove(event.data.old_task_id);
        downloadStore.upsert(event.data.task);
        eventLog.push(
          "info",
          `Download task renewed: ${shortIdentifier(event.data.old_task_id, 8)}… → ${shortIdentifier(event.data.task.task_id, 8)}…`,
        );
        break;
      }

      case "DownloadCompleted": {
        const { task_id, file_path } = event.data;
        downloadStore.markCompleted(task_id);
        eventLog.push("success", `Download complete: ${file_path}`);
        break;
      }

      case "DownloadFailed": {
        const { task_id, error } = event.data;
        downloadStore.markFailed(task_id, error);
        eventLog.push("error", `Download failed: ${error}`);
        notificationStore.error(translate("downloads.failedOne", { error }), 5000, {
          groupKey: "download-failed",
          groupTitle: translate("downloads.failedTitle"),
          itemText: error,
          summaryText: (count) => translate("downloads.failedSummary", { count }),
        });
        break;
      }

      case "DownloadPaused": {
        const { task_id } = event.data;
        downloadStore.markPaused(task_id);
        eventLog.push("info", `Download paused: ${shortIdentifier(task_id, 8)}…`);
        break;
      }

      case "DownloadCancelled": {
        const { task_id } = event.data;
        downloadStore.markCancelled(task_id);
        eventLog.push("info", `Download cancelled: ${shortIdentifier(task_id, 8)}…`);
        break;
      }

  }
}

export function handleUploadTask(task: UploadTaskDto): void {
    const previous = uploadStore.tasks.get(task.upload_id);
    if (!uploadStore.applyTask(task) || previous?.status === task.status) return;
    if (task.status === 'completed') eventLog.push('success', `Upload complete: ${task.file_name}`);
    if (task.status === 'failed') eventLog.push('error', `Upload failed: ${task.error ?? task.message ?? task.file_name}`);
    if (UPLOAD_TERMINAL_STATUSES.has(task.status)) {
      const batchId = task.batch_id;
      const batch = uploadStore.allTasks.filter(t => batchId ? t.batch_id === batchId : t.upload_id === task.upload_id);
      const finished = batch.every(t => UPLOAD_TERMINAL_STATUSES.has(t.status));
      if (finished) {
        const failed = batch.filter(t => UPLOAD_FAILED_STATUSES.has(t.status)).length;
        const message = translate(failed ? 'tasks.batchFinishedWithErrors' : 'tasks.batchFinished', { count: batch.length, failed });
        if (failed) notificationStore.error(message, 8000);
        else if (batch.length > 1) notificationStore.success(message);
      }
    }
}

export function handleRemovedRecords(payload: { direction: TransferDirection; ids: string[] }): void {
    for (const id of payload.ids) {
      if (payload.direction === 'upload') uploadStore.remove(id);
      else downloadStore.remove(id);
    }
}
