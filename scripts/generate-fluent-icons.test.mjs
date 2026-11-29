import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildGeneratedIconsModule,
  flattenIconRegistry,
  slugToIconName,
} from './generate-fluent-icons.mjs';

test('converts snake_case Fluent slugs to camelCase icon names', () => {
  assert.equal(slugToIconName('dismiss'), 'dismiss');
  assert.equal(slugToIconName('arrow_clockwise'), 'arrowClockwise');
  assert.equal(slugToIconName('cellular_data_1'), 'cellularData1');
  assert.equal(slugToIconName('inprivate_account'), 'inprivateAccount');
});

test('rejects duplicate Fluent slugs across categories', () => {
  assert.throws(
    () =>
      flattenIconRegistry({
        navigation: { dismiss: {} },
        status: { dismiss: {} },
      }),
    /Duplicate Fluent icon slug "dismiss"/,
  );
});

test('rejects unsorted entries within a category', () => {
  assert.throws(
    () =>
      flattenIconRegistry({
        actions: { edit: {}, add: {} },
      }),
    /not sorted alphabetically/,
  );
});

test('rejects non-snake_case slugs', () => {
  assert.throws(
    () =>
      flattenIconRegistry({
        actions: { arrowLeft: {} },
      }),
    /Invalid Fluent icon slug/,
  );
});

test('generates deduplicated variants with fallback sizes and duotone metadata', () => {
  const existing = new Set([
    'flag_checkered_20_regular.svg',
    'flag_checkered_20_filled.svg',
    'copy_24_regular.svg',
    'copy_24_filled.svg',
    'copy_20_regular.svg',
    'copy_20_filled.svg',
    'duotone/copy_24.svg',
    'duotone/copy_20.svg',
  ]);

  const output = buildGeneratedIconsModule(
    {
      actions: { copy: { duotone: 'brand' } },
      timeAndMedia: { flag_checkered: {} },
    },
    {
      assetExists: (url) => {
        const path = url.pathname;
        if (path.includes('/duotone/')) {
          return existing.has(`duotone/${path.split('/').pop()}`);
        }
        return existing.has(path.split('/').pop());
      },
    },
  );

  assert.match(output, /copy: \{ regular: svg0, filled: svg1, small: svg2, smallFilled: svg3, duotone: duotone0, smallDuotone: duotone1, primaryTone: 'brand' \}/);
  assert.match(output, /flagCheckered: \{ regular: svg4, filled: svg5, small: svg4, smallFilled: svg5 \}/);
});
