import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import { copyText } from '#lib/shared/platform/clipboard.ts';

export const DEFAULT_COPY_FEEDBACK_DURATION_MS = 1600;

export interface CopyFeedbackOptions {
	/** Duration in milliseconds to keep the copied checkmark visible. */
	durationMs?: number;
	/** Localized error message shown when copying fails. */
	errorMessage?: string | (() => string | undefined);
}

export interface CopyFeedback {
	readonly copied: boolean;
	copy(value: string | null | undefined, overrideErrorMessage?: string): Promise<boolean>;
	reset(): void;
	dispose(): void;
}

/** Manage transient checkmark feedback and error reporting for copy actions. */
export function createCopyFeedback(options: CopyFeedbackOptions = {}): CopyFeedback {
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let sequence = 0;
	let disposed = false;

	function clearTimer() {
		clearTimeout(timer);
		timer = undefined;
	}

	function reset() {
		sequence += 1;
		clearTimer();
		copied = false;
	}

	function dispose() {
		disposed = true;
		reset();
	}

	async function copy(
		value: string | null | undefined,
		overrideErrorMessage?: string
	): Promise<boolean> {
		if (!value || disposed) return false;
		const callSequence = ++sequence;
		try {
			await copyText(value);
			if (disposed || callSequence !== sequence) return false;
			clearTimer();
			copied = true;
			const durationMs = options.durationMs ?? DEFAULT_COPY_FEEDBACK_DURATION_MS;
			timer = setTimeout(() => {
				if (!disposed && callSequence === sequence) {
					copied = false;
					timer = undefined;
				}
			}, durationMs);
			return true;
		} catch {
			if (disposed || callSequence !== sequence) return false;
			clearTimer();
			copied = false;
			const fallback =
				typeof options.errorMessage === 'function' ? options.errorMessage() : options.errorMessage;
			const message = overrideErrorMessage ?? fallback;
			if (message) notificationStore.error(message);
			return false;
		}
	}

	return {
		get copied() {
			return copied;
		},
		copy,
		reset,
		dispose
	};
}

export interface KeyedCopyFeedback<K = string> {
	readonly copiedKey: K | null;
	copy(key: K, value: string | null | undefined, overrideErrorMessage?: string): Promise<boolean>;
	reset(): void;
	dispose(): void;
}

/** Manage transient checkmark feedback when a list renders multiple copyable rows. */
export function createKeyedCopyFeedback<K = string>(
	options: CopyFeedbackOptions = {}
): KeyedCopyFeedback<K> {
	let copiedKey = $state<K | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let sequence = 0;
	let disposed = false;

	function clearTimer() {
		clearTimeout(timer);
		timer = undefined;
	}

	function reset() {
		sequence += 1;
		clearTimer();
		copiedKey = null;
	}

	function dispose() {
		disposed = true;
		reset();
	}

	async function copy(
		key: K,
		value: string | null | undefined,
		overrideErrorMessage?: string
	): Promise<boolean> {
		if (!value || disposed) return false;
		const callSequence = ++sequence;
		try {
			await copyText(value);
			if (disposed || callSequence !== sequence) return false;
			clearTimer();
			copiedKey = key;
			const durationMs = options.durationMs ?? DEFAULT_COPY_FEEDBACK_DURATION_MS;
			timer = setTimeout(() => {
				if (!disposed && callSequence === sequence) {
					copiedKey = null;
					timer = undefined;
				}
			}, durationMs);
			return true;
		} catch {
			if (disposed || callSequence !== sequence) return false;
			clearTimer();
			copiedKey = null;
			const fallback =
				typeof options.errorMessage === 'function' ? options.errorMessage() : options.errorMessage;
			const message = overrideErrorMessage ?? fallback;
			if (message) notificationStore.error(message);
			return false;
		}
	}

	return {
		get copiedKey() {
			return copiedKey;
		},
		copy,
		reset,
		dispose
	};
}
