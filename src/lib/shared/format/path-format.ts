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

/** Return the cleaned parent directory path without repeating the trailing filename. */
export function formatParentDirectory(path: string): string {
  const clean = formatDisplayPath(path).trim();
  if (!clean) return '';
  const trimmed = clean.replace(/[\\/]+$/, '');
  const sepIndex = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (sepIndex <= 0) return clean;
  const parent = trimmed.slice(0, sepIndex);
  // Keep drive root trailing backslash (e.g. `C:\`)
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}
