import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  platform: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.open }));
vi.mock('@tauri-apps/plugin-os', () => ({ platform: mocks.platform }));

import { pickFile, supportsDesktopFilePicker } from '#lib/shared/platform/file-picker.ts';

describe('file-picker', () => {
  beforeEach(() => {
    mocks.open.mockReset();
    mocks.platform.mockReset();
  });

  it('reports desktop platforms as supported and mobile or unavailable platforms as unsupported', () => {
    mocks.platform.mockReturnValue('windows');
    expect(supportsDesktopFilePicker()).toBe(true);

    mocks.platform.mockReturnValue('android');
    expect(supportsDesktopFilePicker()).toBe(false);

    mocks.platform.mockReturnValue('ios');
    expect(supportsDesktopFilePicker()).toBe(false);

    mocks.platform.mockImplementation(() => {
      throw new TypeError('missing plugin internals');
    });
    expect(supportsDesktopFilePicker()).toBe(false);
  });

  it('opens a single-file desktop dialog and returns the trimmed path', async () => {
    mocks.platform.mockReturnValue('windows');
    mocks.open.mockResolvedValue('  C:\\certs\\client.pem  ');

    await expect(pickFile({
      title: 'Browse client certificate file',
      defaultPath: '  C:\\certs\\old.pem  ',
      filters: [{ name: 'Certificate files', extensions: ['pem', 'crt', 'cer'] }],
    })).resolves.toBe('C:\\certs\\client.pem');

    expect(mocks.open).toHaveBeenCalledWith({
      directory: false,
      multiple: false,
      title: 'Browse client certificate file',
      defaultPath: 'C:\\certs\\old.pem',
      filters: [{ name: 'Certificate files', extensions: ['pem', 'crt', 'cer'] }],
    });
  });

  it('returns null when cancelled or on mobile platforms', async () => {
    mocks.platform.mockReturnValue('android');
    await expect(pickFile()).resolves.toBeNull();
    expect(mocks.open).not.toHaveBeenCalled();

    mocks.platform.mockReturnValue('linux');
    mocks.open.mockResolvedValue(null);
    await expect(pickFile()).resolves.toBeNull();

    mocks.open.mockRejectedValue(new Error('File picker cancelled'));
    await expect(pickFile()).resolves.toBeNull();
  });

  it('rethrows unexpected dialog errors', async () => {
    mocks.platform.mockReturnValue('macos');
    mocks.open.mockRejectedValue(new Error('Permission denied'));

    await expect(pickFile()).rejects.toThrow('Permission denied');
  });
});
