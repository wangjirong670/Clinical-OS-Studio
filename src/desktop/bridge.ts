import { invoke } from '@tauri-apps/api/core';

export const CORE_RELEASE_VERSION = 'v1.2.0';
export const CORE_REPO_URL = 'https://github.com/wangjirong670/Clinical-OS';
export const CORE_LICENSE_URL = 'https://github.com/wangjirong670/Clinical-OS/blob/main/LICENSE';

export interface ManagedBackendStatus {
  managed: boolean;
  url: string | null;
  pid: number | null;
  bin_path: string | null;
  error: string | null;
}

export type DroppedPathInfo =
  | { kind: 'directory'; path: string; name: string }
  | { kind: 'file'; path: string; name: string; bytes: number[] };

export interface NativeDragDropHandlers {
  onEnter?: () => void;
  onLeave?: () => void;
  onDrop: (paths: string[]) => void;
}

const UNMANAGED_STATUS: ManagedBackendStatus = {
  managed: false,
  url: null,
  pid: null,
  bin_path: null,
  error: null,
};

/**
 * Returns true when running inside the Tauri 2 desktop webview.
 * Safe in SSR and plain browser environments.
 */
export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Returns true when running inside the Tauri 2 desktop webview on macOS,
 * used to reserve native traffic-light spacing and drag regions.
 */
export function isMacDesktop(): boolean {
  if (!isTauriDesktop() || typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac/i.test(platform);
}

/**
 * Queries the thin Tauri Rust host for the locally managed clinical-os backend status.
 * Gracefully degrades to an unmanaged status in plain browsers.
 */
export async function getManagedBackendStatus(): Promise<ManagedBackendStatus> {
  if (!isTauriDesktop()) {
    return { ...UNMANAGED_STATUS };
  }
  return invoke<ManagedBackendStatus>('get_managed_backend_status');
}

/**
 * Requests the Tauri Rust host to restart the locally managed clinical-os backend.
 * Gracefully degrades to an unmanaged status in plain browsers.
 */
export async function restartManagedBackend(): Promise<ManagedBackendStatus> {
  if (!isTauriDesktop()) {
    return { ...UNMANAGED_STATUS };
  }
  return invoke<ManagedBackendStatus>('restart_managed_backend');
}

/**
 * Downloads the pinned official AGPL-3.0 clinical-os core binary (after user consent),
 * verifies its SHA-256 checksum, installs into ~/.clinical-os/bin/, and starts it.
 */
export async function installManagedBackend(): Promise<ManagedBackendStatus> {
  if (!isTauriDesktop()) {
    return { ...UNMANAGED_STATUS };
  }
  return invoke<ManagedBackendStatus>('install_managed_backend');
}

/**
 * Points the Tauri desktop host at an existing local clinical-os executable and starts it.
 */
export async function useLocalBackendBinary(path: string): Promise<ManagedBackendStatus> {
  if (!isTauriDesktop()) {
    return { ...UNMANAGED_STATUS };
  }
  return invoke<ManagedBackendStatus>('use_local_backend_bin', { path });
}

/**
 * Opens a native OS file picker dialog via @tauri-apps/plugin-dialog.
 * Returns null when cancelled or when running in a plain browser.
 */
export async function pickExecutableFile(title?: string): Promise<string | null> {
  if (!isTauriDesktop()) {
    return null;
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected: unknown = await open({
    directory: false,
    multiple: false,
    title,
  });
  if (typeof selected === 'string') {
    const trimmed = selected.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(selected) && typeof selected[0] === 'string') {
    const trimmed = selected[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/**
 * Opens a native OS directory picker dialog via @tauri-apps/plugin-dialog.
 * Returns null when cancelled or when running in a plain browser.
 */
export async function pickDirectory(title?: string): Promise<string | null> {
  if (!isTauriDesktop()) {
    return null;
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected: unknown = await open({
    directory: true,
    multiple: false,
    title,
  });
  if (typeof selected === 'string') {
    const trimmed = selected.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(selected) && typeof selected[0] === 'string') {
    const trimmed = selected[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

/**
 * Syncs the native desktop window chrome (e.g. Windows DWM title bar) with the
 * resolved light/dark theme. Gracefully no-ops in plain web browsers.
 */
export async function syncDesktopWindowTheme(
  theme: 'light' | 'dark' | null,
): Promise<void> {
  if (!isTauriDesktop()) {
    return;
  }
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTheme(theme);
  } catch {
    // Ignore unsupported platform/window errors so UI theme switching never fails.
  }
}

/**
 * Inspects a native OS file or directory path dropped onto the Tauri desktop window.
 */
export async function inspectDroppedPath(path: string): Promise<DroppedPathInfo> {
  return invoke<DroppedPathInfo>('inspect_dropped_path', { path });
}

/**
 * Subscribes to native Tauri webview drag-and-drop events.
 * Returns a cleanup function that safely unsubscribes even when resolved asynchronously.
 * Gracefully returns a no-op cleanup function in plain web browsers.
 */
export async function listenNativeDragDrop(
  handlers: NativeDragDropHandlers,
): Promise<() => void> {
  if (!isTauriDesktop()) {
    return () => {};
  }
  try {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'enter' || payload.type === 'over') {
        handlers.onEnter?.();
      } else if (payload.type === 'leave') {
        handlers.onLeave?.();
      } else if (payload.type === 'drop') {
        handlers.onDrop(payload.paths);
      }
    });
    return () => {
      unlisten();
    };
  } catch {
    return () => {};
  }
}
