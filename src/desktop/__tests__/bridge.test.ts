import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getManagedBackendStatus,
  isMacDesktop,
  isTauriDesktop,
  pickDirectory,
  restartManagedBackend,
} from '../bridge';

const mockInvoke = vi.fn();
const mockDialogOpen = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
}));

const win = window as unknown as Record<string, unknown>;
const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'platform');

function setNavigatorPlatform(value: string) {
  Object.defineProperty(window.navigator, 'platform', {
    configurable: true,
    value,
  });
}

describe('desktop bridge (Web fallback & Tauri 2 IPC)', () => {
  beforeEach(() => {
    delete win.__TAURI_INTERNALS__;
    mockInvoke.mockReset();
    mockDialogOpen.mockReset();
    setNavigatorPlatform('Win32');
  });

  afterEach(() => {
    delete win.__TAURI_INTERNALS__;
    if (originalPlatformDescriptor) {
      Object.defineProperty(window.navigator, 'platform', originalPlatformDescriptor);
    }
  });

  it('gracefully degrades in plain Web browsers without invoking Tauri APIs', async () => {
    expect(isTauriDesktop()).toBe(false);
    expect(isMacDesktop()).toBe(false);

    await expect(getManagedBackendStatus()).resolves.toEqual({
      managed: false,
      url: null,
      pid: null,
      bin_path: null,
      error: null,
    });
    await expect(restartManagedBackend()).resolves.toEqual({
      managed: false,
      url: null,
      pid: null,
      bin_path: null,
      error: null,
    });
    await expect(pickDirectory('选择目录')).resolves.toBeNull();

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockDialogOpen).not.toHaveBeenCalled();
  });

  it('detects Tauri desktop and macOS platform accurately', () => {
    win.__TAURI_INTERNALS__ = {};
    setNavigatorPlatform('Win32');
    expect(isTauriDesktop()).toBe(true);
    expect(isMacDesktop()).toBe(false);

    setNavigatorPlatform('MacIntel');
    expect(isMacDesktop()).toBe(true);
  });

  it('calls Tauri IPC commands for managed backend status and restart', async () => {
    win.__TAURI_INTERNALS__ = {};
    mockInvoke.mockResolvedValueOnce({
      managed: true,
      url: 'http://127.0.0.1:49201',
      pid: 4321,
      bin_path: 'C:\\bin\\clinical-os.exe',
      error: null,
    });
    mockInvoke.mockResolvedValueOnce({
      managed: true,
      url: 'http://127.0.0.1:49202',
      pid: 4399,
      bin_path: 'C:\\bin\\clinical-os.exe',
      error: null,
    });

    const status = await getManagedBackendStatus();
    expect(mockInvoke).toHaveBeenNthCalledWith(1, 'get_managed_backend_status');
    expect(status).toEqual({
      managed: true,
      url: 'http://127.0.0.1:49201',
      pid: 4321,
      bin_path: 'C:\\bin\\clinical-os.exe',
      error: null,
    });

    const restarted = await restartManagedBackend();
    expect(mockInvoke).toHaveBeenNthCalledWith(2, 'restart_managed_backend');
    expect(restarted.url).toBe('http://127.0.0.1:49202');
    expect(restarted.pid).toBe(4399);
  });

  it('normalizes native directory picker results across string, array, blank, and null', async () => {
    win.__TAURI_INTERNALS__ = {};

    mockDialogOpen.mockResolvedValueOnce('D:\\Guidelines\\Cardio');
    await expect(pickDirectory('选择只读临床资料目录')).resolves.toBe('D:\\Guidelines\\Cardio');
    expect(mockDialogOpen).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: '选择只读临床资料目录',
    });

    mockDialogOpen.mockResolvedValueOnce(['/Users/doc/Guidelines']);
    await expect(pickDirectory()).resolves.toBe('/Users/doc/Guidelines');

    mockDialogOpen.mockResolvedValueOnce('   ');
    await expect(pickDirectory()).resolves.toBeNull();

    mockDialogOpen.mockResolvedValueOnce(null);
    await expect(pickDirectory()).resolves.toBeNull();
  });
});
