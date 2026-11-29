import { formatUserFacingError } from '#lib/shared/errors/user-facing-errors.ts';
import { isPickerCancel } from '#lib/shared/format/values.ts';
import { open } from '#lib/shared/platform/native-dialog.ts';
import { isMobilePlatform } from '#lib/shared/platform/platform.ts';

export interface FilePickerFilter {
  name: string;
  extensions: string[];
}

export interface FilePickerOptions {
  title?: string;
  defaultPath?: string;
  filters?: FilePickerFilter[];
}

/**
 * Whether the current host supports selecting local filesystem paths via the
 * desktop native file dialog.
 */
export function supportsDesktopFilePicker(): boolean {
  try {
    return !isMobilePlatform();
  } catch {
    return false;
  }
}

/**
 * Open the desktop file dialog to select a single local filesystem path.
 *
 * Returns `null` when cancelled or on non-desktop platforms where native file
 * dialogs return content URIs rather than direct filesystem paths.
 */
export async function pickFile(
  options: FilePickerOptions = {},
): Promise<string | null> {
  if (!supportsDesktopFilePicker()) return null;

  try {
    const selected = await open({
      directory: false,
      multiple: false,
      title: options.title,
      defaultPath: options.defaultPath?.trim() || undefined,
      filters: options.filters,
    });
    if (typeof selected !== 'string' || !selected.trim()) return null;

    return selected.trim();
  } catch (error) {
    if (isPickerCancel(formatUserFacingError(error))) return null;
    throw error;
  }
}
