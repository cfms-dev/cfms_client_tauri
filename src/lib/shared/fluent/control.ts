import type { Attachment } from 'svelte/attachments';

// Checkable Fluent controls distinguish their disabled property from the
// disabled HTML attribute. Set the attribute so connectedCallback cannot reset
// an initially disabled control when Svelte upgrades/connects it.
export function disabledAttribute(disabled: boolean): Attachment<HTMLElement> {
  return (node) => {
    node.toggleAttribute('disabled', disabled);
  };
}
