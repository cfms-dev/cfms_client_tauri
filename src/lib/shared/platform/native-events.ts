import { listen, type EventCallback, type UnlistenFn } from '@tauri-apps/api/event';

export { listen };
export type { UnlistenFn };

/**
 * Subscribe to a native Tauri event and return a synchronous disposer that
 * safely cleans up even if invoked before `listen()` resolves or outside Tauri.
 */
export function subscribeNativeEvent<T>(
  event: string,
  handler: EventCallback<T>,
): UnlistenFn {
  let disposed = false;
  let unlisten: UnlistenFn | null = null;
  try {
    void listen<T>(event, (payload) => {
      if (!disposed) handler(payload);
    })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        /* Ignore when native event runtime is unavailable (e.g. non-Tauri tests). */
      });
  } catch {
    /* Ignore synchronous errors outside Tauri runtime. */
  }
  return () => {
    disposed = true;
    unlisten?.();
    unlisten = null;
  };
}
