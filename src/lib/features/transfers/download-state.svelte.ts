import type { DownloadTaskDto } from "#lib/api.ts";
import { DOWNLOAD_ACTIVE_STATUSES } from '#lib/features/transfers/transfer-task-view.ts';
import { resetDownloadBatches } from './download-batch-control';
import { TransferSpeedTracker } from "#lib/features/transfers/transfer-speed.ts";

class DownloadStoreImpl {
  private removed = new Set<string>();
  clear() { resetDownloadBatches(); this.tasks = new Map(); this.speeds = new Map(); this.removed.clear(); }
  tasks = $state<Map<string, DownloadTaskDto>>(new Map());
  speeds = $state<Map<string, number>>(new Map());
  private speedTracker = new TransferSpeedTracker();

  /** Replace the entire task map (batch update from backend). */
  setAll(tasks: DownloadTaskDto[]) {
    const next = new Map<string, DownloadTaskDto>();
    for (const t of tasks) {
      if (!this.removed.has(t.task_id)) next.set(t.task_id, t);
    }
    this.tasks = next;
    const runningIds = new Set(tasks.filter((task) => task.status === "downloading").map((task) => task.task_id));
    this.speedTracker.retain(runningIds);
    this.speeds = new Map([...this.speeds].filter(([id]) => runningIds.has(id)));
  }

  /** Upsert a single task into the map. */
  upsert(task: DownloadTaskDto) {
    if (this.removed.has(task.task_id)) return;
    this.tasks = new Map(this.tasks).set(task.task_id, task);
  }

  /** Remove a task from the map. */
  remove(taskId: string) {
    this.removed.add(taskId);
    const next = new Map(this.tasks);
    next.delete(taskId);
    this.tasks = next;
    this.clearSpeed(taskId);
  }

  /** Update progress for a single task (from DownloadProgress event). */
  updateProgress(
    taskId: string,
    phase: string,
    progress: number,
    message: string,
    currentBytes: number,
    totalBytes: number,
  ) {
    const oldTask = this.tasks.get(taskId);
    if (!oldTask) return;
    if (["completed", "failed", "cancelled", "paused"].includes(oldTask.status)) return;

    const newTask = { ...oldTask };
    newTask.progress = progress;
    if (currentBytes > 0) newTask.current_bytes = currentBytes;
    if (totalBytes > 0) newTask.total_bytes = totalBytes;
    newTask.message = message;

    if (phase === "downloading") newTask.status = "downloading";
    else if (phase === "decrypting") newTask.status = "decrypting";
    else if (phase === "cleaning" || phase === "verifying") newTask.status = "verifying";

    this.tasks = new Map(this.tasks).set(taskId, newTask);

    if (phase === "downloading") {
      const nextSpeeds = new Map(this.speeds);
      nextSpeeds.set(taskId, this.speedTracker.update(taskId, currentBytes));
      this.speeds = nextSpeeds;
    } else {
      this.clearSpeed(taskId);
    }
  }

  /** Mark a task as completed. */
  markCompleted(taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task) return;
    this.tasks = new Map(this.tasks).set(taskId, { ...task, status: "completed", progress: 1.0 });
    this.clearSpeed(taskId);
  }

  /** Mark a task as failed. */
  markFailed(taskId: string, error: string) {
    const task = this.tasks.get(taskId);
    if (!task) return;
    this.tasks = new Map(this.tasks).set(taskId, { ...task, status: "failed", error });
    this.clearSpeed(taskId);
  }

  /** Mark a task as paused. */
  markPaused(taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task) return;
    this.tasks = new Map(this.tasks).set(taskId, { ...task, status: "paused" });
    this.clearSpeed(taskId);
  }

  /** Mark a task as cancelled. */
  markCancelled(taskId: string) {
    const task = this.tasks.get(taskId);
    if (!task) return;
    this.tasks = new Map(this.tasks).set(taskId, { ...task, status: "cancelled" });
    this.clearSpeed(taskId);
  }

  private clearSpeed(taskId: string) {
    this.speedTracker.forget(taskId);
    if (!this.speeds.has(taskId)) return;
    const nextSpeeds = new Map(this.speeds);
    nextSpeeds.delete(taskId);
    this.speeds = nextSpeeds;
  }

  // Derived views
  get activeTasks(): DownloadTaskDto[] {
    return [...this.tasks.values()].filter((t) => DOWNLOAD_ACTIVE_STATUSES.has(t.status));
  }
}

export const downloadStore = new DownloadStoreImpl();
