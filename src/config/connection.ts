export const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
export const BASE_URL_STORAGE_KEY = 'clinical_os_studio.base_url';
export const DRAWER_WIDTH_STORAGE_KEY = 'clinical_os_studio.drawer_width';

export const DEFAULT_DRAWER_WIDTH = 440;
export const MIN_DRAWER_WIDTH = 320;
export const MAX_DRAWER_WIDTH = 760;

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

/**
 * Returns the user's explicitly saved backend base URL override from localStorage,
 * or null if no manual override has been persisted.
 * Managed desktop dynamic ports MUST NOT be written into localStorage.
 */
export function getStoredBaseUrlOverride(): string | null {
  const storage = getSafeStorage();
  const stored = storage?.getItem(BASE_URL_STORAGE_KEY);
  if (typeof stored === 'string' && stored.trim().length > 0) {
    return normalizeBaseUrl(stored);
  }
  return null;
}

/**
 * Clears any user-persisted backend base URL override so the app falls back
 * to the managed local backend (desktop) or default endpoint (web).
 */
export function clearStoredBaseUrlOverride(): void {
  clearBaseUrl();
}

/**
 * Resolves the clinical-os backend base URL.
 * Priority: VITE_CLINICAL_OS_URL -> localStorage -> http://127.0.0.1:3000
 */
export function resolveBaseUrl(envOverride?: string): string {
  const envUrl =
    envOverride !== undefined
      ? envOverride
      : (import.meta.env?.VITE_CLINICAL_OS_URL as string | undefined);

  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return normalizeBaseUrl(envUrl);
  }

  const stored = getStoredBaseUrlOverride();
  if (stored) {
    return stored;
  }

  return DEFAULT_BASE_URL;
}

export function persistBaseUrl(url: string): string {
  const normalized = normalizeBaseUrl(url);
  if (!normalized) {
    clearBaseUrl();
    return DEFAULT_BASE_URL;
  }
  const storage = getSafeStorage();
  storage?.setItem(BASE_URL_STORAGE_KEY, normalized);
  return normalized;
}

export function clearBaseUrl(): void {
  const storage = getSafeStorage();
  storage?.removeItem(BASE_URL_STORAGE_KEY);
}

/**
 * Returns true if the URL uses plaintext http:// to a non-loopback host,
 * which risks exposing clinical data and provider API keys in transit.
 */
export function isInsecureRemoteHttp(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return !LOCAL_HOSTNAMES.has(host);
  } catch {
    return false;
  }
}

export function clampDrawerWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DRAWER_WIDTH;
  return Math.min(MAX_DRAWER_WIDTH, Math.max(MIN_DRAWER_WIDTH, Math.round(width)));
}

export function getDrawerWidthPreference(): number {
  const storage = getSafeStorage();
  const raw = storage?.getItem(DRAWER_WIDTH_STORAGE_KEY);
  if (!raw) return DEFAULT_DRAWER_WIDTH;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampDrawerWidth(parsed) : DEFAULT_DRAWER_WIDTH;
}

export function setDrawerWidthPreference(width: number): number {
  const clamped = clampDrawerWidth(width);
  const storage = getSafeStorage();
  storage?.setItem(DRAWER_WIDTH_STORAGE_KEY, String(clamped));
  return clamped;
}
