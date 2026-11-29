import assert from 'node:assert/strict';
import test from 'node:test';

import { collectIconReferences, findUnusedIcons } from './check-unused-icons.mjs';

test('collects icon names from Svelte attributes, expressions, TS strings, and ICON_VARIANTS access', () => {
  const refs = collectIconReferences([
    {
      filename: 'Demo.svelte',
      source: `
        <script lang="ts">
          const fallback = 'info';
        </script>
        <Icon name="dismiss" />
        <IconButton icon={ok ? 'checkmark' : 'warning'} label="ok" />
      `,
    },
    {
      filename: 'theme.ts',
      source: `
        const a = ICON_VARIANTS.errorCircle.smallFilled;
        const b = ICONS.chevronDown;
      `,
    },
  ]);

  assert.equal(refs.has('info'), true);
  assert.equal(refs.has('dismiss'), true);
  assert.equal(refs.has('checkmark'), true);
  assert.equal(refs.has('warning'), true);
  assert.equal(refs.has('errorCircle'), true);
  assert.equal(refs.has('chevronDown'), true);
});

test('returns sorted unused icon names', () => {
  const unused = findUnusedIcons(
    ['dismiss', 'vault', 'add'],
    new Set(['dismiss']),
  );

  assert.deepEqual(unused, ['add', 'vault']);
});
