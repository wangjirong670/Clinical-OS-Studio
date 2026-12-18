import type { BranchInfo } from '../transport/types';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function random4Hex(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(2);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.floor(Math.random() * 0x10000)
    .toString(16)
    .padStart(4, '0');
}

export function makeDraftBranchName(now: Date = new Date(), randHex?: string): string {
  const y = now.getFullYear();
  const m = pad2(now.getMonth() + 1);
  const d = pad2(now.getDate());
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  const suffix =
    typeof randHex === 'string' && randHex.trim().length > 0
      ? randHex.trim().toLowerCase().slice(0, 8)
      : random4Hex();

  return `work/draft-${y}${m}${d}-${hh}${mm}${ss}-${suffix}`;
}

const AUTO_DRAFT_RE = /^work\/draft-(\d{8})-(\d{2})(\d{2})\d{2}(?:-[0-9a-f]+)?$/i;

export function formatBranchHumanLabel(branchName: string): string {
  if (branchName === 'main') {
    return '正式病历';
  }
  const match = AUTO_DRAFT_RE.exec(branchName);
  if (match) {
    return `草稿 · ${match[2]}:${match[3]}`;
  }
  if (branchName.startsWith('work/')) {
    const rest = branchName.slice(5);
    return rest ? `草稿 · ${rest}` : '草稿';
  }
  return branchName;
}

function extractDraftTimestampKey(branchName: string): string | null {
  const match = /^work\/draft-(\d{8})-(\d{6})(?:-|$)/i.exec(branchName);
  if (!match) return null;
  return `${match[1]}${match[2]}`;
}

export interface DefaultWorkBranchPick {
  branch: BranchInfo | null;
  hasMultipleWorkBranches: boolean;
}

export function pickDefaultWorkBranch(branches: BranchInfo[]): DefaultWorkBranchPick {
  const workBranches = branches.filter((b) => !b.is_main && b.name !== 'main');
  if (workBranches.length === 0) {
    return { branch: null, hasMultipleWorkBranches: false };
  }
  if (workBranches.length === 1) {
    return { branch: workBranches[0]!, hasMultipleWorkBranches: false };
  }

  let best: BranchInfo | null = null;
  let bestKey = '';

  for (const branch of workBranches) {
    const tsKey = extractDraftTimestampKey(branch.name);
    if (tsKey !== null && tsKey > bestKey) {
      bestKey = tsKey;
      best = branch;
    }
  }

  return {
    branch: best ?? workBranches[0]!,
    hasMultipleWorkBranches: true,
  };
}
