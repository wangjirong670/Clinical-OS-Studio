import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import defaultCapabilities from '../../../src-tauri/capabilities/default.json';
import tauriConf from '../../../src-tauri/tauri.conf.json';
import {
  getManagedBackendStatus,
  inspectDroppedPath,
  installManagedBackend,
  isMacDesktop,
  isTauriDesktop,
  listenNativeDragDrop,
  pickDirectory,
  pickExecutableFile,
  restartManagedBackend,
  syncDesktopWindowTheme,
  useLocalBackendBinary,
} from '../bridge';

const mockInvoke = vi.fn();
const mockDialogOpen = vi.fn();
const mockSetWindowTheme = vi.fn();
const mockOnDragDropEvent = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTheme: (...args: unknown[]) => mockSetWindowTheme(...args),
  }),
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (...args: unknown[]) => mockOnDragDropEvent(...args),
  }),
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
    mockSetWindowTheme.mockReset();
    mockOnDragDropEvent.mockReset();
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
    await expect(syncDesktopWindowTheme('dark')).resolves.toBeUndefined();

    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockDialogOpen).not.toHaveBeenCalled();
    expect(mockSetWindowTheme).not.toHaveBeenCalled();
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

  it('syncs native desktop window titlebar theme and configures HTML5 drag-drop & theme capability', async () => {
    win.__TAURI_INTERNALS__ = {};
    mockSetWindowTheme.mockResolvedValue(undefined);

    await syncDesktopWindowTheme('dark');
    await syncDesktopWindowTheme('light');
    expect(mockSetWindowTheme).toHaveBeenNthCalledWith(1, 'dark');
    expect(mockSetWindowTheme).toHaveBeenNthCalledWith(2, 'light');

    expect(tauriConf.app.windows[0]?.dragDropEnabled).toBe(true);
    expect(defaultCapabilities.permissions).toContain('core:window:allow-set-theme');
  });

  it('inspects dropped paths via IPC and routes native webview drag-drop events with clean browser fallback', async () => {
    const noopCleanup = await listenNativeDragDrop({ onDrop: () => {} });
    expect(typeof noopCleanup).toBe('function');
    noopCleanup();
    expect(mockOnDragDropEvent).not.toHaveBeenCalled();

    win.__TAURI_INTERNALS__ = {};
    mockInvoke.mockResolvedValueOnce({
      kind: 'directory',
      path: 'D:\\Cases\\CT',
      name: 'CT',
    });
    await expect(inspectDroppedPath('D:\\Cases\\CT')).resolves.toEqual({
      kind: 'directory',
      path: 'D:\\Cases\\CT',
      name: 'CT',
    });
    expect(mockInvoke).toHaveBeenCalledWith('inspect_dropped_path', { path: 'D:\\Cases\\CT' });

    let capturedCb: ((event: { payload: Record<string, unknown> }) => void) | null = null;
    const unlistenSpy = vi.fn();
    mockOnDragDropEvent.mockImplementationOnce((cb) => {
      capturedCb = cb;
      return Promise.resolve(unlistenSpy);
    });
    const onEnter = vi.fn();
    const onLeave = vi.fn();
    const onDrop = vi.fn();

    const cleanup = await listenNativeDragDrop({ onEnter, onLeave, onDrop });
    capturedCb!({ payload: { type: 'enter' } });
    capturedCb!({ payload: { type: 'over' } });
    capturedCb!({ payload: { type: 'leave' } });
    capturedCb!({ payload: { type: 'drop', paths: ['D:\\Cases\\CT'] } });

    expect(onEnter).toHaveBeenCalledTimes(2);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(['D:\\Cases\\CT']);
    cleanup();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it('calls Tauri IPC for AGPL core download, local executable picker, and custom local binary', async () => {
    win.__TAURI_INTERNALS__ = {};
    mockInvoke.mockResolvedValueOnce({
      managed: true,
      url: 'http://127.0.0.1:49203',
      pid: 5511,
      bin_path: 'C:\\Users\\doc\\.clinical-os\\bin\\clinical-os.exe',
      error: null,
    });
    mockDialogOpen.mockResolvedValueOnce('D:\\Tools\\clinical-os.exe');
    mockInvoke.mockResolvedValueOnce({
      managed: true,
      url: 'http://127.0.0.1:49204',
      pid: 5512,
      bin_path: 'D:\\Tools\\clinical-os.exe',
      error: null,
    });

    const installed = await installManagedBackend();
    expect(mockInvoke).toHaveBeenNthCalledWith(1, 'install_managed_backend');
    expect(installed.url).toBe('http://127.0.0.1:49203');

    const picked = await pickExecutableFile('选择本机 clinical-os 可执行文件');
    expect(picked).toBe('D:\\Tools\\clinical-os.exe');
    expect(mockDialogOpen).toHaveBeenCalledWith({
      directory: false,
      multiple: false,
      title: '选择本机 clinical-os 可执行文件',
    });

    const custom = await useLocalBackendBinary('D:\\Tools\\clinical-os.exe');
    expect(mockInvoke).toHaveBeenNthCalledWith(2, 'use_local_backend_bin', {
      path: 'D:\\Tools\\clinical-os.exe',
    });
    expect(custom.url).toBe('http://127.0.0.1:49204');
  });
});
