// @vitest-environment jsdom

import '#lib/shared/i18n.ts';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { locale } from 'svelte-i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import CopyButton from '#lib/shared/ui/CopyButton.svelte';

const writeText = vi.fn();
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(() => {
	vi.useFakeTimers();
	locale.set('en');
	writeText.mockReset().mockResolvedValue(undefined);
	notificationStore.clear();
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	notificationStore.clear();
	if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
	else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('CopyButton', () => {
	it('confirms copies with a temporary checkmark and restarts its duration on repeat clicks', async () => {
		render(CopyButton, {
			value: 'user-123',
			label: 'Copy user ID',
			errorMessage: 'Failed to copy user ID.'
		});
		const button = screen.getByRole('button', { name: 'Copy user ID' });
		expect(button.querySelector('[data-icon="copy"]')).toBeTruthy();

		await fireEvent.click(button);
		await vi.advanceTimersByTimeAsync(0);
		expect(writeText).toHaveBeenCalledExactlyOnceWith('user-123');
		expect(button.querySelector('[data-icon="checkmark"]')).toBeTruthy();
		expect(notificationStore.entries).toHaveLength(0);

		await vi.advanceTimersByTimeAsync(1000);
		await fireEvent.click(button);
		await vi.advanceTimersByTimeAsync(1000);
		expect(button.querySelector('[data-icon="checkmark"]')).toBeTruthy();

		await vi.advanceTimersByTimeAsync(600);
		expect(button.querySelector('[data-icon="copy"]')).toBeTruthy();
		expect(writeText).toHaveBeenCalledTimes(2);
		expect(notificationStore.entries).toHaveLength(0);
	});

	it('resets the checkmark when the value changes', async () => {
		const view = render(CopyButton, { value: 'user-1', label: 'Copy user ID' });
		const button = screen.getByRole('button', { name: 'Copy user ID' });

		await fireEvent.click(button);
		await vi.advanceTimersByTimeAsync(0);
		expect(button.querySelector('[data-icon="checkmark"]')).toBeTruthy();

		await view.rerender({ value: 'user-2', label: 'Copy user ID' });
		expect(button.querySelector('[data-icon="copy"]')).toBeTruthy();
	});

	it('reports clipboard failure via notificationStore without flipping to a checkmark', async () => {
		writeText.mockRejectedValueOnce(new Error('denied'));
		render(CopyButton, {
			value: 'user-123',
			label: 'Copy user ID',
			errorMessage: 'Failed to copy user ID.'
		});
		const button = screen.getByRole('button', { name: 'Copy user ID' });

		await fireEvent.click(button);
		await vi.advanceTimersByTimeAsync(0);
		expect(button.querySelector('[data-icon="copy"]')).toBeTruthy();
		expect(notificationStore.entries).toHaveLength(1);
		expect(notificationStore.entries[0]).toMatchObject({
			type: 'error',
			text: 'Failed to copy user ID.'
		});
	});

	it('falls back to common.copyFailed when no custom errorMessage is provided', async () => {
		writeText.mockRejectedValueOnce(new Error('denied'));
		render(CopyButton, { value: 'user-123', label: 'Copy' });
		const button = screen.getByRole('button', { name: 'Copy' });

		await fireEvent.click(button);
		await vi.advanceTimersByTimeAsync(0);
		expect(notificationStore.entries[0]).toMatchObject({
			type: 'error',
			text: 'Failed to copy to clipboard.'
		});
	});
});
