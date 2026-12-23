import type {
  AttachmentPointer,
  ChatAttachmentRef,
  ClinicalKind,
  PreviewResponse,
} from '../transport/types';
import type { AckBinding } from './gate';
import type { PendingTempMount } from './tempMounts';

export type ThreadKey = string;

export function makeUnassignedThreadKey(sessionId?: string | null): ThreadKey {
  const sid = sessionId && sessionId.trim().length > 0 ? sessionId.trim() : 'new';
  return `unassigned:${encodeURIComponent(sid)}`;
}

export function makeCaseThreadKey(
  caseId: string,
  branch: string,
  sessionId?: string | null,
): ThreadKey {
  const sid = sessionId && sessionId.trim().length > 0 ? sessionId.trim() : 'new';
  return `case:${encodeURIComponent(caseId)}:${encodeURIComponent(branch)}:${encodeURIComponent(sid)}`;
}

export type ParsedThreadKey =
  | { kind: 'unassigned'; sessionId: string | null }
  | { kind: 'case'; caseId: string; branch: string; sessionId: string | null };

export function parseThreadKey(key: ThreadKey): ParsedThreadKey {
  const parts = key.split(':');
  if (parts[0] === 'unassigned') {
    const rawSid = decodeURIComponent(parts[1] ?? 'new');
    return {
      kind: 'unassigned',
      sessionId: rawSid === 'new' ? null : rawSid,
    };
  }
  if (parts[0] === 'case' && parts.length >= 4) {
    const caseId = decodeURIComponent(parts[1]!);
    const branch = decodeURIComponent(parts[2]!);
    const rawSid = decodeURIComponent(parts[3]!);
    return {
      kind: 'case',
      caseId,
      branch,
      sessionId: rawSid === 'new' ? null : rawSid,
    };
  }
  return { kind: 'unassigned', sessionId: null };
}

export interface ToolStep {
  id: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
  status: 'running' | 'completed' | 'error';
}

export interface UsageSnapshot {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  cachedTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}

export type TurnStatus = 'streaming' | 'done' | 'interrupted' | 'error';

export interface UserThreadMessage {
  id: string;
  kind: 'user';
  content: string;
  attachments?: ChatAttachmentRef[];
  tempMounts?: PendingTempMount[];
  timestamp?: string;
}

export interface AssistantThreadMessage {
  id: string;
  kind: 'assistant';
  reasoning: string;
  reasoningStartedAt: number | null;
  reasoningDurationMs: number | null;
  steps: ToolStep[];
  loopWarnings: string[];
  content: string;
  usage: UsageSnapshot | null;
  turnHasEdits: boolean;
  editedPaths: string[];
  status: TurnStatus;
  errorMessage?: string;
  timestamp?: string;
}

export interface SystemReceiptMessage {
  id: string;
  kind: 'system_receipt';
  subject: string;
  clinicalKind: ClinicalKind;
  occurredAt: string;
  confirmedBy?: string;
  confirmedAt?: string;
  verifiedSummary?: string;
  correctsCommit?: string | null;
  sessionRef?: string;
  mergeCommitOid: string;
  mergedBranchOid?: string;
  previousMainOid?: string;
  reportSha256: string;
  branchName: string;
}

export interface CompactionDividerMessage {
  id: string;
  kind: 'compaction_divider';
  epoch: number;
  foldedMessages: number;
  keptMessages: number;
  summary: string;
}

export type ThreadMessage =
  | UserThreadMessage
  | AssistantThreadMessage
  | SystemReceiptMessage
  | CompactionDividerMessage;

export interface PendingAttachment {
  localId: string;
  kind: 'file' | 'image';
  filename: string;
  status: 'uploading' | 'ready' | 'error';
  pointer?: AttachmentPointer;
  error?: string;
}

export interface ActiveStreamState {
  turnId: string;
  baselineBranchHead: string | null;
  startedAt: number;
}

export interface ThreadState {
  key: ThreadKey;
  sessionId: string | null;
  messages: ThreadMessage[];
  activeStream: ActiveStreamState | null;
  composerDraft: string;
  pendingAttachments: PendingAttachment[];
  pendingTempMounts: PendingTempMount[];
  activeTempMountAliases: string[];
  usage: UsageSnapshot | null;
  branchHead: string | null;
  preview: PreviewResponse | null;
  ackBinding: AckBinding | null;
}

export interface AppState {
  activeThreadKey: ThreadKey;
  threads: Record<ThreadKey, ThreadState>;
}
