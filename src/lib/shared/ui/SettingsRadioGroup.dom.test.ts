// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SettingsRadioGroup, { type SettingsRadioOption } from '#lib/shared/ui/SettingsRadioGroup.svelte';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});

const options: SettingsRadioOption<'a' | 'b' | 'c'>[] = [
  { value: 'a', label: 'Option A', description: 'First choice' },
  { value: 'b', label: 'Option B', description: 'Second choice', disabled: true },
  { value: 'c', label: 'Option C', description: 'Third choice' },
];

function stubRadioMetrics() {
  const topSpy = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    const items = Array.from(this.parentElement?.querySelectorAll<HTMLElement>('[data-radio-item]') ?? []);
    const index = items.indexOf(this);
    return index >= 0 ? index * 64 : 0;
  });
  const heightSpy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-radio-item') ? 60 : 0;
  });
  return () => {
    topSpy.mockRestore();
    heightSpy.mockRestore();
  };
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.reduceMotion;
  vi.restoreAllMocks();
});

describe('SettingsRadioGroup', () => {
  it('renders options, skips disabled items on roving navigation, and invokes onSelect', async () => {
    const onSelect = vi.fn();
    render(SettingsRadioGroup, {
      props: {
        options,
        value: 'a',
        ariaLabel: 'Sample choices',
        onSelect,
      },
    });

    const radioA = screen.getByRole('radio', { name: /Option A/ }) as HTMLButtonElement;
    const radioB = screen.getByRole('radio', { name: /Option B/ }) as HTMLButtonElement;
    const radioC = screen.getByRole('radio', { name: /Option C/ }) as HTMLButtonElement;

    expect(radioA.getAttribute('aria-checked')).toBe('true');
    expect(radioB.disabled).toBe(true);
    expect(radioB.getAttribute('aria-disabled')).toBe('true');

    radioA.focus();
    await fireEvent.keyDown(radioA, { key: 'ArrowDown' });

    expect(document.activeElement).toBe(radioC);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('c');
  });

  it('positions the sliding highlight and enables motion only on interactive changes', async () => {
    const restoreMetrics = stubRadioMetrics();
    const view = render(SettingsRadioGroup, {
      props: {
        options,
        value: 'a',
        ariaLabel: 'Sample choices',
        loading: true,
        onSelect: vi.fn(),
      },
    });

    const group = screen.getByRole('radiogroup', { name: 'Sample choices' });
    const highlight = group.querySelector('.settings-radio-list__highlight') as HTMLElement;

    await waitFor(() => expect(group.hasAttribute('data-highlight-ready')).toBe(true));
    expect(group.hasAttribute('data-motion-ready')).toBe(false);
    expect(highlight.style.getPropertyValue('--radio-highlight-y')).toBe('0px');
    expect(highlight.style.getPropertyValue('--radio-highlight-h')).toBe('60px');

    // Hydrating the initial value when loading finishes should snap without sliding.
    await view.rerender({
      options,
      value: 'c',
      ariaLabel: 'Sample choices',
      loading: false,
      onSelect: vi.fn(),
    });

    await waitFor(() => expect(highlight.style.getPropertyValue('--radio-highlight-y')).toBe('128px'));
    expect(group.hasAttribute('data-motion-ready')).toBe(false);

    // Interactive switching after hydration enables smooth vertical sliding.
    await view.rerender({
      options,
      value: 'a',
      ariaLabel: 'Sample choices',
      loading: false,
      onSelect: vi.fn(),
    });

    await waitFor(() => expect(highlight.style.getPropertyValue('--radio-highlight-y')).toBe('0px'));
    expect(group.hasAttribute('data-motion-ready')).toBe(true);

    restoreMetrics();
  });

  it('keeps highlight motion disabled when reduced motion is enabled', async () => {
    const restoreMetrics = stubRadioMetrics();
    document.documentElement.dataset.reduceMotion = 'true';

    const view = render(SettingsRadioGroup, {
      props: {
        options,
        value: 'a',
        ariaLabel: 'Sample choices',
        loading: false,
        onSelect: vi.fn(),
      },
    });

    const group = screen.getByRole('radiogroup', { name: 'Sample choices' });
    const highlight = group.querySelector('.settings-radio-list__highlight') as HTMLElement;

    await waitFor(() => expect(group.hasAttribute('data-highlight-ready')).toBe(true));
    expect(group.hasAttribute('data-motion-ready')).toBe(false);

    await view.rerender({
      options,
      value: 'c',
      ariaLabel: 'Sample choices',
      loading: false,
      onSelect: vi.fn(),
    });

    await waitFor(() => expect(highlight.style.getPropertyValue('--radio-highlight-y')).toBe('128px'));
    expect(group.hasAttribute('data-motion-ready')).toBe(false);

    restoreMetrics();
  });
});
