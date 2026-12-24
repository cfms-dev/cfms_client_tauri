import { describe, expect, it } from 'vitest';
import { formatDisplayPath, formatPathFilename } from '#lib/shared/format/path-format.ts';

describe('path formatting', () => {
  it('strips Windows verbatim prefixes for display', () => {
    expect(formatDisplayPath('\\\\?\\C:\\Users\\alice\\Downloads\\note.txt')).toBe('C:\\Users\\alice\\Downloads\\note.txt');
    expect(formatDisplayPath('\\\\?\\UNC\\server\\share\\file.pdf')).toBe('\\\\server\\share\\file.pdf');
    expect(formatDisplayPath('/home/alice/file.pdf')).toBe('/home/alice/file.pdf');
  });

  it('extracts clean filenames without verbatim prefixes', () => {
    expect(formatPathFilename('\\\\?\\C:\\Users\\alice\\Downloads\\note.txt')).toBe('note.txt');
  });
});
