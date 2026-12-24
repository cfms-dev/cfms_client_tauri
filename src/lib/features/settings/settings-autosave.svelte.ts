import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';

export interface AutoSaveOptions {
  onError?: (message: string) => void;
}

export function createAutoSave(options: AutoSaveOptions = {}) {
  let saving = $state(false);
  let running = false;
  let queuedAction: (() => Promise<void>) | null = null;
  const reportError = options.onError ?? ((message: string) => { notificationStore.error(message); });

  async function run(action: () => Promise<void>) {
    queuedAction = action;
    if (running) return;

    running = true;
    saving = true;

    while (queuedAction) {
      const nextAction = queuedAction;
      queuedAction = null;

      try {
        await nextAction();
      } catch (err) {
        reportError(formatUserFacingError(err));
      }
    }

    saving = false;
    running = false;
  }

  return {
    get saving() {
      return saving;
    },
    run,
  };
}
