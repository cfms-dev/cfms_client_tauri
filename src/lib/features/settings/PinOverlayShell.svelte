<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fade } from 'svelte/transition';
  import Icon from '#lib/shared/ui/Icon.svelte';
  import type { IconName } from '#lib/shared/ui/icons.ts';
  import ViewportScaleFrame from '#lib/shared/ui/ViewportScaleFrame.svelte';

  interface Props {
    title: string;
    icon: IconName;
    overlayClass?: string;
    contentClass?: string;
    children: Snippet;
  }

  let {
    title,
    icon,
    overlayClass = '',
    contentClass = '',
    children,
  }: Props = $props();
</script>

<div
  class="pin-overlay-shell fixed inset-0 z-[90] flex min-h-full items-center justify-center overflow-auto px-5 py-10 text-white {overlayClass}"
  role="dialog"
  aria-modal="true"
  aria-label={title}
  transition:fade|global={{ duration: 180 }}
>
  <ViewportScaleFrame inlinePadding={40} blockPadding={136} mobileBlockPadding={36}>
    <div class="pin-overlay-content flex flex-col items-center text-center {contentClass}">
      <div class="mb-8 rounded-[2rem] bg-white/12 p-5 shadow-2xl shadow-black/20">
        <Icon name={icon} size="64px" />
      </div>

      <h2 class="text-3xl font-light tracking-normal sm:text-4xl" style="font-family: var(--font-md3-sans);">
        {title}
      </h2>

      {@render children()}
    </div>
  </ViewportScaleFrame>
</div>

<style>
  .pin-overlay-shell {
    min-block-size: 100dvh;
    padding-block-start: calc(var(--safe-area-top, 0px) + 2rem);
    padding-block-end: calc(var(--safe-area-bottom, 0px) + 2rem);
    padding-inline-start: max(1.25rem, var(--safe-area-left, 0px));
    padding-inline-end: max(1.25rem, var(--safe-area-right, 0px));
    font-family: var(--font-md3-serif);
    background:
      linear-gradient(145deg, rgba(14, 19, 50, 0.98), rgba(43, 16, 55, 0.98) 58%, rgba(30, 20, 39, 0.98)),
      radial-gradient(circle at 18% 14%, rgba(103, 80, 164, 0.28), transparent 34%);
    -webkit-backdrop-filter: blur(20px);
    backdrop-filter: blur(20px);
  }

  :global(html[data-theme='light']) .pin-overlay-shell {
    color: var(--color-md3-on-surface);
    background:
      linear-gradient(145deg, rgba(248, 250, 252, 0.98), rgba(224, 231, 255, 0.98) 58%, rgba(241, 245, 249, 0.98)),
      radial-gradient(circle at 18% 14%, rgba(0, 103, 192, 0.12), transparent 34%);
  }

  :global(html[data-theme='light']) .pin-overlay-shell :global(.text-white\/88) {
    color: color-mix(in srgb, var(--color-md3-on-surface) 88%, transparent);
  }

  .pin-overlay-content {
    inline-size: 520px;
    animation: pin-overlay-enter 360ms var(--motion-easing-emphasized-decelerate) both;
  }

  @keyframes pin-overlay-enter {
    from {
      opacity: 0;
      transform: translateY(16px) scale(0.98);
      filter: blur(8px);
    }

    to {
      opacity: 1;
      transform: translateY(0) scale(1);
      filter: blur(0);
    }
  }
</style>
