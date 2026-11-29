---
version: 1
slug: "src-routes-home-settings-page-svelte"
primary_target: "src/routes/home/settings/+page.svelte"
related_targets: ["src/lib/components/SettingsPageHeader.svelte", "src/lib/fluent/surfaces.css"]
---

# Settings

- Mode: Operate. Find and change device/account preferences while understanding security and persistence scope.
- Authority: DESIGN.md. Overview entries use two equal columns within each group at workspace widths of 800px and above, and one column below, in row-major order. At entry widths of 360px and above, title/description sit beside right-aligned status/scope; narrower entries put status below description with an 8px gap. Entries without status reserve no status track. Wrap status and descriptive text inside each entry. Overview and subpages stay transparent above the shared workspace Mica or solid fallback: subpages use a 60rem (960px) reading shell, borderless hairline-separated sections, 16/22px section headings, horizontal property rows (with compact 240px desktop selects), borderless vertical radio lists (`SettingsRadioGroup`) with a sliding selection highlight and `3px` left Fluent pill, compact Fluent inline text links (`.settings-text-link` / `.settings-related-note`) for cross-page references, borderless tonal callouts, and 4px fields. Appearance color-scheme options retain minimal-border 3-column visual preview swatches with accent stroke on selection. Preserve existing serif locations, autosave and reset behavior.
- Shared headings group titles and descriptions in one text column with a 4px gap; the leading icon centers vertically against that entire block. Refresh actions stay on the right, beside any status indicator. Language uses Local Language Globe; selected radio artwork includes a Filled center dot in language, appearance, motion, behavior and update-channel options.
- Every settings subpage follows the shared section/row/field contract. Non-sensitive paths use the Fluent text adapter. Passwords, tokens, PINs, verification data and potentially credential-bearing proxy URLs remain native.
- Preserve connection/account scoping, unavailable/permission states. Compact desktop layout adapts to touch and narrow windows without hiding explanatory or security copy.
- Implementation/validation inventory: FLUENT-MIGRATION.md.
