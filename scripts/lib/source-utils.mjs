import { readdirSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { parse } from 'svelte/compiler';

export const TEST_FILE_PATTERN = /(?:^|\.)(?:test|spec)\.[^.]+$/;

export function isTestFilePath(filePath, testRoot) {
  return TEST_FILE_PATTERN.test(filePath) || (Boolean(testRoot) && filePath.startsWith(testRoot));
}

export function listFiles(directory, { extensions, ignore } = {}) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(fullPath, { extensions, ignore }));
      continue;
    }
    if (extensions && !extensions.has(extname(entry.name))) continue;
    if (ignore?.(fullPath, entry.name)) continue;
    files.push(fullPath);
  }
  return files;
}

export function extractSvelteScripts(source) {
  const ast = parse(source, { modern: true });
  return [ast.instance, ast.module]
    .filter(Boolean)
    .map(({ content }) => ({
      source: source.slice(content.start, content.end),
      offset: content.start,
    }));
}
