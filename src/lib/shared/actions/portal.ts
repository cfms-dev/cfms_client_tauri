import type { Attachment } from 'svelte/attachments';

/** Keep viewport overlays outside scrolling, material and animated ancestors. */
export const portal: Attachment<HTMLElement> = (node) => {
  document.body.appendChild(node);
  return () => { node.remove(); };
};
