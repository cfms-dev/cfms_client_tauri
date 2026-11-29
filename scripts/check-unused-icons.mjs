import { readFileSync, readdirSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parse } from 'svelte/compiler';
import { ICON_CATEGORIES } from '../src/lib/shared/fluent/icon-registry.ts';
import { flattenIconRegistry } from './generate-fluent-icons.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.svelte', '.ts']);
const IGNORED_FILES = new Set([
  resolve(ROOT, 'src/lib/shared/fluent/icon-registry.ts'),
  resolve(ROOT, 'src/lib/shared/fluent/icons.generated.ts'),
  resolve(ROOT, 'src/lib/shared/ui/icons.ts'),
]);

function isTestFile(filePath) {
  return /(?:^|\.)(?:test|spec)\.[^.]+$/.test(filePath) || filePath.startsWith(resolve(ROOT, 'src/test'));
}

function listSourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(fullPath));
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(extname(entry.name))) continue;
    if (IGNORED_FILES.has(fullPath) || isTestFile(fullPath)) continue;
    files.push(fullPath);
  }
  return files;
}

/** Collect referenced identifiers from string literals and `ICON_VARIANTS`/`ICONS` property access. */
export function collectIconReferences(sources) {
  const referenced = new Set();

  for (const { source, filename = 'source.ts' } of sources) {
    const scripts = filename.endsWith('.svelte')
      ? (() => {
          const ast = parse(source, { modern: true });
          for (const match of source.matchAll(/<(?:Icon|IconButton)\b[^>]*?\b(?:name|icon)\s*=\s*["']([A-Za-z0-9_]+)["']/g)) {
            referenced.add(match[1]);
          }
          return [ast.instance, ast.module]
            .filter(Boolean)
            .map(({ content }) => source.slice(content.start, content.end));
        })()
      : [source];

    for (const script of scripts) {
      const ast = ts.createSourceFile(filename, script, ts.ScriptTarget.Latest, true);
      function visit(node) {
        if (ts.isStringLiteralLike(node)) {
          referenced.add(node.text);
        } else if (ts.isPropertyAccessExpression(node)) {
          const target = node.expression.getText(ast);
          if (target === 'ICON_VARIANTS' || target === 'ICONS') {
            referenced.add(node.name.text);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(ast);
    }

    if (filename.endsWith('.svelte')) {
      // Svelte template expressions (e.g. `name={cond ? 'a' : 'b'}`) sit outside <script>.
      for (const match of source.matchAll(/(['"])([A-Za-z][A-Za-z0-9_]*)\1/g)) {
        referenced.add(match[2]);
      }
    }
  }

  return referenced;
}

/** Return registered icon names that are not referenced anywhere in runtime sources. */
export function findUnusedIcons(registeredNames, referencedNames) {
  return [...registeredNames]
    .filter((name) => !referencedNames.has(name))
    .sort((left, right) => left.localeCompare(right));
}

export function run() {
  const registered = flattenIconRegistry(ICON_CATEGORIES).map((entry) => entry.name);
  const files = listSourceFiles(resolve(ROOT, 'src'));
  const referenced = collectIconReferences(
    files.map((filename) => ({ filename, source: readFileSync(filename, 'utf8') })),
  );
  const unused = findUnusedIcons(registered, referenced);

  if (unused.length === 0) {
    console.log(`✓ Fluent icons: all ${registered.length} registered icons are referenced.`);
    return 0;
  }

  console.error(`Found ${unused.length} unused Fluent icon(s):`);
  for (const name of unused) console.error(`  - ${name}`);
  return 1;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  process.exitCode = run();
}
