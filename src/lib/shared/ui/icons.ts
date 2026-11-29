// Canonical Fluent System Icons backed by locally bundled SVG variants.
import { ICON_VARIANTS } from '#lib/shared/fluent/icons.generated.ts';
export { ICON_VARIANTS };
export { ICON_CATEGORIES, type IconCategory } from '#lib/shared/fluent/icon-registry.ts';
export type IconName = keyof typeof ICON_VARIANTS;
// Raw SVG strings also serve non-Svelte consumers such as CodeMirror.
export const ICONS = Object.fromEntries(Object.entries(ICON_VARIANTS).map(([key, icon]) => [key, icon.regular])) as Record<IconName, string>;
