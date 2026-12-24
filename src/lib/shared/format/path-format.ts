/** Strip Windows verbatim path prefixes (`\\?\` and `\\?\UNC\`) for readable UI display. */
export function formatDisplayPath(path: string): string {
  if (path.startsWith('\\\\?\\UNC\\') || path.startsWith('\\\\?\\unc\\')) {
    return `\\\\${path.slice(8)}`;
  }
  if (path.startsWith('\\\\?\\')) {
    return path.slice(4);
  }
  return path;
}

export function formatPathFilename(path: string): string {
  const clean = formatDisplayPath(path);
  const segments = clean.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments.at(-1) ?? clean;
}
