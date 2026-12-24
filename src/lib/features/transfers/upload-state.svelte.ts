import { cancelUpload, enqueueUploadBatch, pauseUpload, resumeUpload, type UploadEnqueueRequest, type UploadTaskDto } from "#lib/api.ts";
import { UPLOAD_ACTIVE_STATUSES } from '#lib/features/transfers/transfer-task-view.ts';

export class UploadStoreImpl {
  tasks = $state<Map<string, UploadTaskDto>>(new Map());
  private removed = new Set<string>();
  private scopeKey: string | null = null;

  syncScope(scopeKey: string) {
    if (this.scopeKey === scopeKey) return;
    if (this.scopeKey !== null) this.clear();
    this.scopeKey = scopeKey;
  }

  async addBatch(requests: UploadEnqueueRequest[]) {
    const result = await enqueueUploadBatch(requests);
    for (const task of result.tasks) this.applyTask(task);
    return result;
  }

  setAll(tasks: UploadTaskDto[]) {
    // Events can arrive while an IPC snapshot is in flight. Keep newer revisions.
    for (const task of tasks) this.applyTask(task);
  }

  applyTask(task: UploadTaskDto) {
    if (this.removed.has(task.upload_id)) return false;
    const old = this.tasks.get(task.upload_id);
    if (old && (old.revision ?? 0) > (task.revision ?? 0)) return false;
    this.tasks = new Map(this.tasks).set(task.upload_id, task);
    return true;
  }

  async pause(id: string) { return pauseUpload(id); }
  async resume(id: string) { return resumeUpload(id); }
  async cancel(id: string) { return cancelUpload(id); }

  remove(id: string) {
    this.removed.add(id);
    const next = new Map(this.tasks);
    next.delete(id);
    this.tasks = next;
  }

  clear() { this.tasks = new Map(); this.removed.clear(); }
  get allTasks() { return [...this.tasks.values()].sort((a, b) => b.created_at - a.created_at); }
  get activeTasks() { return this.allTasks.filter(t => UPLOAD_ACTIVE_STATUSES.has(t.status)); }
}

export const uploadStore = new UploadStoreImpl();
