// @vitest-environment jsdom
import '#lib/shared/i18n.ts';
import { locale } from 'svelte-i18n';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TextInput } from '@fluentui/web-components';
import ConnectionSettings from '#lib/app/settings/ConnectionSettingsPage.svelte';
import { serverStateStore } from '#lib/features/connection/connection-state.svelte.ts';
import { notificationStore } from '#lib/shared/notifications/notifications.svelte.ts';
import { stubInstantAnimations } from '../../../test/dom-fixtures';

const mocks = vi.hoisted(() => ({
  save: vi.fn(async () => {}),
  load: vi.fn(async () => ({
    enable_proxy: false,
    follow_system_proxy: false,
    custom_proxy: '',
    force_ipv4: false,
    client_cert_path: '',
    client_key_path: '',
    remember_connection_addresses: false,
    recent_connection_addresses: [],
    crl_allowed_hosts: [],
  })),
  pickFile: vi.fn(),
  supportsDesktopFilePicker: vi.fn(() => true),
}));
vi.mock('#lib/api.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('#lib/api.ts')>(),
  getConnectionSettings: mocks.load,
  getCaCertificateStatus: async () => ({ caDir: '/ca', certificateCount: 1, lastChecked: null }),
  setConnectionSettings: mocks.save,
  updateCaCertificates: vi.fn(),
}));
vi.mock('#lib/shared/platform/file-picker.ts', () => ({
  pickFile: mocks.pickFile,
  supportsDesktopFilePicker: mocks.supportsDesktopFilePicker,
}));

beforeEach(() => {
  stubInstantAnimations();
  notificationStore.clear();
  mocks.supportsDesktopFilePicker.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  mocks.save.mockClear();
  mocks.load.mockClear();
  mocks.pickFile.mockReset();
  mocks.supportsDesktopFilePicker.mockReset();
  notificationStore.clear();
  serverStateStore.clear();
});

it.each(['checking', 'checked', 'unknown', 'revoked', 'skipped'] as const)(
  'shows %s connection status below the page title and outside all settings cards', async (state) => {
    locale.set('en');
    serverStateStore.revocation = {
      state,
      reasons: state === 'skipped' ? ['verification_disabled'] : [],
      checked_at: 1,
      valid_until: 1000,
    };
    render(ConnectionSettings);
    await waitFor(() => expect(document.getElementById('crl-allowed-hosts')!.hasAttribute('disabled')).toBe(false));
    const notice = screen.getByRole('status');
    const title = screen.getByRole('heading', { name: 'Connection', level: 1 });
    const list = document.querySelector('.settings-section-list')!;
    expect(notice.closest('.settings-section')).toBeNull();
    expect(notice.parentElement).toBe(list.parentElement);
    expect(title.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.nextElementSibling).toBe(list);
    expect(notice.textContent).toContain('Last checked');
    expect(notice.textContent).toContain('CRL valid until');
    if (state === 'skipped') expect(notice.textContent).toContain('verification is disabled');
  },
);

it('preserves delimiters while editing and saves multiple exact CRL hosts on blur', async () => {
  locale.set('en'); render(ConnectionSettings);
  const field = document.getElementById('crl-allowed-hosts') as TextInput;
  await waitFor(() => expect(field.hasAttribute('disabled')).toBe(false));
  field.value = 'ca.internal, ';
  await fireEvent.input(field);
  expect(field.value).toBe('ca.internal, ');
  expect(mocks.save).not.toHaveBeenCalled();
  field.value = 'ca.internal, 192.168.1.10';
  await fireEvent.input(field);
  await fireEvent.focusOut(field);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ crl_allowed_hosts: ['ca.internal', '192.168.1.10'] })));
});

it('switches proxy modes with progressive disclosure and saves custom proxy on blur or Enter', async () => {
  locale.set('en');
  render(ConnectionSettings);

  const directRadio = await screen.findByRole('radio', { name: /No proxy/ }) as HTMLButtonElement;
  const systemRadio = screen.getByRole('radio', { name: /Follow system proxy/ }) as HTMLButtonElement;
  const customRadio = screen.getByRole('radio', { name: /Custom proxy/ }) as HTMLButtonElement;

  await waitFor(() => expect(directRadio.disabled).toBe(false));
  expect(directRadio.getAttribute('aria-checked')).toBe('true');
  expect(document.getElementById('connection-custom-proxy')).toBeNull();

  await fireEvent.click(systemRadio);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    enable_proxy: true,
    follow_system_proxy: true,
  })));
  expect(document.getElementById('connection-custom-proxy')).toBeNull();

  mocks.save.mockClear();
  await fireEvent.click(customRadio);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    enable_proxy: true,
    follow_system_proxy: false,
  })));

  const proxyInput = document.getElementById('connection-custom-proxy') as HTMLInputElement;
  expect(proxyInput).toBeTruthy();

  mocks.save.mockClear();
  proxyInput.value = '  socks5h://127.0.0.1:1080  ';
  await fireEvent.input(proxyInput);
  expect(mocks.save).not.toHaveBeenCalled();

  await fireEvent.focusOut(proxyInput);
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    enable_proxy: true,
    follow_system_proxy: false,
    custom_proxy: 'socks5h://127.0.0.1:1080',
  })));
});

it('toggles Force IPv4 and Connection History and renders GitHub API as a compact text link', async () => {
  locale.set('en');
  render(ConnectionSettings);

  const forceIpv4Switch = await screen.findByRole('switch', { name: 'Force IPv4' });
  const historySwitch = screen.getByRole('switch', { name: 'Remember server addresses' });
  await waitFor(() => expect(forceIpv4Switch.getAttribute('aria-disabled')).toBeNull());

  (forceIpv4Switch as HTMLElement & { checked: boolean }).checked = true;
  await fireEvent(forceIpv4Switch, new Event('change', { bubbles: true }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ force_ipv4: true })));

  mocks.save.mockClear();
  (historySwitch as HTMLElement & { checked: boolean }).checked = true;
  await fireEvent(historySwitch, new Event('change', { bubbles: true }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    remember_connection_addresses: true,
  })));

  const githubLink = screen.getByRole('link', { name: /GitHub API credentials/ });
  expect(githubLink.getAttribute('href')).toBe('/home/settings/github-api');
  expect(githubLink.classList.contains('settings-text-link')).toBe(true);
  expect(document.querySelector('.settings-link-row')).toBeNull();
});

it('picks client certificate and key paths via trailing browse buttons on desktop', async () => {
  locale.set('en');
  mocks.load.mockResolvedValueOnce({
    enable_proxy: false,
    follow_system_proxy: false,
    custom_proxy: '',
    force_ipv4: false,
    client_cert_path: 'C:\\existing\\cert.pem',
    client_key_path: '',
    remember_connection_addresses: false,
    recent_connection_addresses: [],
    crl_allowed_hosts: [],
  });

  render(ConnectionSettings);

  const certButton = screen.getByRole('button', { name: 'Browse client certificate file' }) as HTMLElement & { disabled: boolean };
  const keyButton = screen.getByRole('button', { name: 'Browse client private key file' }) as HTMLElement & { disabled: boolean };
  expect(certButton.closest('.cfms-field__end')).not.toBeNull();
  expect(keyButton.closest('.cfms-field__end')).not.toBeNull();

  await waitFor(() => expect(certButton.disabled).toBe(false));
  expect(keyButton.disabled).toBe(false);

  mocks.pickFile.mockResolvedValueOnce('C:\\certs\\client.crt');
  await fireEvent.click(certButton);

  await waitFor(() => expect(mocks.pickFile).toHaveBeenCalledWith({
    title: 'Browse client certificate file',
    defaultPath: 'C:\\existing\\cert.pem',
    filters: [
      { name: 'Certificate files', extensions: ['pem', 'crt', 'cer'] },
      { name: 'All files', extensions: ['*'] },
    ],
  }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    client_cert_path: 'C:\\certs\\client.crt',
  })));
  expect((document.getElementById('connection-client-cert-path') as TextInput).value).toBe('C:\\certs\\client.crt');

  mocks.save.mockClear();
  mocks.pickFile.mockResolvedValueOnce('C:\\certs\\client.key');
  await fireEvent.click(keyButton);

  await waitFor(() => expect(mocks.pickFile).toHaveBeenLastCalledWith({
    title: 'Browse client private key file',
    defaultPath: undefined,
    filters: [
      { name: 'Private key files', extensions: ['pem', 'key'] },
      { name: 'All files', extensions: ['*'] },
    ],
  }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    client_cert_path: 'C:\\certs\\client.crt',
    client_key_path: 'C:\\certs\\client.key',
  })));
  expect((document.getElementById('connection-client-key-path') as TextInput).value).toBe('C:\\certs\\client.key');
});

it('keeps existing paths on cancel and reports file picker errors without saving', async () => {
  locale.set('en');
  mocks.load.mockResolvedValueOnce({
    enable_proxy: false,
    follow_system_proxy: false,
    custom_proxy: '',
    force_ipv4: false,
    client_cert_path: '/certs/current.pem',
    client_key_path: '/certs/current.key',
    remember_connection_addresses: false,
    recent_connection_addresses: [],
    crl_allowed_hosts: [],
  });

  render(ConnectionSettings);

  const certButton = screen.getByRole('button', { name: 'Browse client certificate file' }) as HTMLElement & { disabled: boolean };
  const keyButton = screen.getByRole('button', { name: 'Browse client private key file' }) as HTMLElement & { disabled: boolean };
  await waitFor(() => expect(certButton.disabled).toBe(false));

  mocks.pickFile.mockResolvedValueOnce(null);
  await fireEvent.click(certButton);
  await waitFor(() => expect(mocks.pickFile).toHaveBeenCalledOnce());
  expect(mocks.save).not.toHaveBeenCalled();
  expect((document.getElementById('connection-client-cert-path') as TextInput).value).toBe('/certs/current.pem');

  mocks.pickFile.mockRejectedValueOnce(new Error('Dialog unavailable'));
  await fireEvent.click(keyButton);
  await waitFor(() => expect(notificationStore.entries).toHaveLength(1));
  expect(notificationStore.entries[0]).toMatchObject({ type: 'error', text: 'Dialog unavailable' });
  expect(mocks.save).not.toHaveBeenCalled();
  expect((document.getElementById('connection-client-key-path') as TextInput).value).toBe('/certs/current.key');
});

it('omits client identity file picker buttons on mobile platforms', async () => {
  locale.set('en');
  mocks.supportsDesktopFilePicker.mockReturnValue(false);
  render(ConnectionSettings);

  await waitFor(() => expect(document.getElementById('connection-client-cert-path')!.hasAttribute('disabled')).toBe(false));
  expect(screen.queryByRole('button', { name: 'Browse client certificate file' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Browse client private key file' })).toBeNull();
});
