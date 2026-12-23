export const TEMP_MOUNT_PREFIX = 'session-tmp-';
export const TEMP_MOUNT_TOOLTIP = '仅本条消息引用，合入或切会话后自动卸载';

export interface PendingTempMount {
  alias: string;
  displayName: string;
  path: string;
}

export function isTempMountAlias(alias: string): boolean {
  return alias.startsWith(TEMP_MOUNT_PREFIX);
}

export function extractDisplayNameFromPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return 'folder';
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

function randomHex4(): string {
  const buf = new Uint8Array(2);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
  } else {
    buf[0] = Math.floor(Math.random() * 256);
    buf[1] = Math.floor(Math.random() * 256);
  }
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Builds a backend-safe temporary mount alias matching `[a-z0-9_-]`,
 * prefixed with `session-tmp-` and suffixed with 4 random hex chars to avoid collisions.
 */
export function buildTempMountAlias(folderName: string): string {
  const slug = folderName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 28)
    .replace(/-+$/g, '');
  const base = slug || 'dir';
  return `${TEMP_MOUNT_PREFIX}${base}-${randomHex4()}`;
}

export function formatTempMountsPromptSuffix(mounts: PendingTempMount[]): string {
  if (mounts.length === 0) return '';
  return mounts
    .map((m) => `[临时挂载只读文件夹: @source:${m.alias}/ (${m.displayName})]`)
    .join('\n');
}
