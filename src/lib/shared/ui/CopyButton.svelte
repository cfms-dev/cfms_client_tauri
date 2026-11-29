<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { ComponentProps } from 'svelte';
	import { _ as t } from 'svelte-i18n';
	import FluentButton from '#lib/shared/ui/FluentButton.svelte';
	import Icon from '#lib/shared/ui/Icon.svelte';
	import { createCopyFeedback, type CopyFeedback } from '#lib/shared/ui/copy-feedback.svelte.ts';

	interface Props extends Omit<
		ComponentProps<typeof FluentButton>,
		'iconOnly' | 'onclick' | 'children' | 'value'
	> {
		value: string | null | undefined;
		label: string;
		errorMessage?: string;
		size?: number | string;
		durationMs?: number;
		feedback?: CopyFeedback;
	}

	let {
		value,
		label,
		errorMessage,
		size = '18px',
		durationMs,
		feedback,
		appearance = 'subtle',
		disabled = false,
		...attributes
	}: Props = $props();

	const ownedFeedback = createCopyFeedback({
		durationMs: untrack(() => durationMs),
		errorMessage: () => errorMessage ?? $t('common.copyFailed')
	});
	const activeFeedback = $derived(feedback ?? ownedFeedback);
	const copied = $derived(activeFeedback.copied);

	let previousValue = untrack(() => value);
	$effect(() => {
		if (value !== previousValue) {
			previousValue = value;
			ownedFeedback.reset();
		}
	});

	onDestroy(() => {
		ownedFeedback.dispose();
	});

	function handleClick() {
		if (!value || disabled) return;
		void activeFeedback.copy(value, errorMessage);
	}
</script>

<FluentButton
	{...attributes}
	{appearance}
	iconOnly
	disabled={disabled || !value}
	aria-label={label}
	title={label}
	onclick={handleClick}
>
	<Icon name={copied ? 'checkmark' : 'copy'} {size} />
</FluentButton>
