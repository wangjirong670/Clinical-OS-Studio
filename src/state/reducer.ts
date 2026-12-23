import type {
  ChatAttachmentRef,
  ClinicalKind,
  PreviewResponse,
  SessionRecord,
  StreamEvent,
  StreamToolCall,
  VerifyReport,
} from '../transport/types';
import { extractAckBinding, isAckValid } from './gate';
import type { PendingTempMount } from './tempMounts';
import {
  makeUnassignedThreadKey,
  parseThreadKey,
  type AppState,
  type AssistantThreadMessage,
  type PendingAttachment,
  type ThreadKey,
  type ThreadMessage,
  type ThreadState,
  type ToolStep,
  type UsageSnapshot,
} from './types';

const WRITE_TOOL_NAMES = new Set(['case_write', 'case_edit']);

export function createEmptyThreadState(key: ThreadKey, sessionId: string | null = null): ThreadState {
  return {
    key,
    sessionId,
    messages: [],
    activeStream: null,
    composerDraft: '',
    pendingAttachments: [],
    pendingTempMounts: [],
    activeTempMountAliases: [],
    usage: null,
    branchHead: null,
    preview: null,
    ackBinding: null,
  };
}

export function createInitialAppState(
  initialKey: ThreadKey = makeUnassignedThreadKey(null),
): AppState {
  const parsed = parseThreadKey(initialKey);
  return {
    activeThreadKey: initialKey,
    threads: {
      [initialKey]: createEmptyThreadState(initialKey, parsed.sessionId),
    },
  };
}

export type AppAction =
  | { type: 'SET_ACTIVE_THREAD'; threadKey: ThreadKey; sessionId?: string | null }
  | { type: 'SET_THREAD_SESSION_ID'; threadKey: ThreadKey; sessionId: string }
  | {
      type: 'MIGRATE_THREAD_SESSION';
      fromThreadKey: ThreadKey;
      toThreadKey: ThreadKey;
      sessionId: string;
    }
  | { type: 'SET_COMPOSER_DRAFT'; threadKey: ThreadKey; draft: string }
  | { type: 'ADD_PENDING_ATTACHMENT'; threadKey: ThreadKey; attachment: PendingAttachment }
  | {
      type: 'UPDATE_PENDING_ATTACHMENT';
      threadKey: ThreadKey;
      localId: string;
      patch: Partial<PendingAttachment>;
    }
  | { type: 'REMOVE_PENDING_ATTACHMENT'; threadKey: ThreadKey; localId: string }
  | { type: 'CLEAR_PENDING_ATTACHMENTS'; threadKey: ThreadKey }
  | { type: 'ADD_PENDING_TEMP_MOUNT'; threadKey: ThreadKey; mount: PendingTempMount }
  | { type: 'REMOVE_PENDING_TEMP_MOUNT'; threadKey: ThreadKey; alias: string }
  | { type: 'CLEAR_PENDING_TEMP_MOUNTS'; threadKey: ThreadKey }
  | { type: 'ADD_ACTIVE_TEMP_MOUNT_ALIASES'; threadKey: ThreadKey; aliases: string[] }
  | { type: 'REMOVE_ACTIVE_TEMP_MOUNT_ALIASES'; threadKey: ThreadKey; aliases: string[] }
  | { type: 'SYNC_TEMP_MOUNTS_WITH_SERVER'; validAliases: string[] }
  | {
      type: 'START_TURN';
      threadKey: ThreadKey;
      turnId: string;
      userMessageId: string;
      content: string;
      attachments?: ChatAttachmentRef[];
      tempMounts?: PendingTempMount[];
      baselineBranchHead: string | null;
      startedAt?: number;
    }
  | {
      type: 'STREAM_EVENT';
      threadKey: ThreadKey;
      turnId: string;
      event: StreamEvent;
      nowMs?: number;
    }
  | { type: 'ABORT_TURN'; threadKey: ThreadKey; turnId: string }
  | { type: 'SET_THREAD_BRANCH_HEAD'; threadKey: ThreadKey; branchHead: string | null }
  | { type: 'SET_PREVIEW'; threadKey: ThreadKey; preview: PreviewResponse | null }
  | { type: 'PATCH_PREVIEW_REPORT'; threadKey: ThreadKey; report: VerifyReport }
  | { type: 'SET_ACK_BINDING'; threadKey: ThreadKey; acknowledged: boolean }
  | { type: 'MARK_DRAFT_SAVED'; threadKey: ThreadKey; newHeadOid: string }
  | {
      type: 'RECORD_MERGE_SUCCESS';
      threadKey: ThreadKey;
      receiptId: string;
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
      convergeThreadKey?: ThreadKey;
    }
  | {
      type: 'HYDRATE_RESTORED_SESSION';
      threadKey: ThreadKey;
      sessionId: string;
      records: SessionRecord[];
    }
  | {
      type: 'RECORD_COMPACTION';
      threadKey: ThreadKey;
      epoch: number;
      foldedMessages: number;
      keptMessages: number;
      summary: string;
    }
  | { type: 'RESET_THREAD_MESSAGES'; threadKey: ThreadKey };

function getOrCreateThread(state: AppState, threadKey: ThreadKey): ThreadState {
  return state.threads[threadKey] ?? createEmptyThreadState(threadKey, null);
}

function updateThread(
  state: AppState,
  threadKey: ThreadKey,
  updater: (thread: ThreadState) => ThreadState,
): AppState {
  const existing = getOrCreateThread(state, threadKey);
  const next = updater(existing);
  if (next === existing && state.threads[threadKey] === existing) {
    return state;
  }
  return {
    ...state,
    threads: {
      ...state.threads,
      [threadKey]: next,
    },
  };
}

function tryParseObject(input: unknown): Record<string, unknown> | null {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function pushUnique(target: string[], candidate: unknown): void {
  if (typeof candidate !== 'string') return;
  const trimmed = candidate.trim();
  if (trimmed.length > 0 && !target.includes(trimmed)) {
    target.push(trimmed);
  }
}

/**
 * Extracts all file paths referenced by `case_write` (top-level `path` or `ops[].path`)
 * or `case_edit` (`path`). Returns `[]` for pure `proposal` updates with no file ops.
 */
function extractWritePathsFromArgs(args: unknown): string[] {
  const obj = tryParseObject(args);
  if (!obj) return [];

  const paths: string[] = [];
  if (Array.isArray(obj.ops)) {
    for (const op of obj.ops) {
      if (typeof op === 'object' && op !== null && !Array.isArray(op)) {
        pushUnique(paths, (op as Record<string, unknown>).path);
      }
    }
  }
  pushUnique(paths, obj.path);
  return paths;
}

/**
 * Extracts actual changed file paths from `case_write` (`files_written`) or
 * `case_edit` (`path`) JSON tool outputs.
 */
function extractWritePathsFromResult(result: unknown): string[] {
  const obj = tryParseObject(result);
  if (!obj) return [];

  const paths: string[] = [];
  if (Array.isArray(obj.files_written)) {
    for (const item of obj.files_written) {
      if (typeof item === 'string') {
        pushUnique(paths, item);
      } else if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        pushUnique(paths, (item as Record<string, unknown>).path);
      }
    }
  }
  pushUnique(paths, obj.path);
  return paths;
}

function mergeUniquePaths(existing: string[], additions: string[]): string[] {
  if (additions.length === 0) return existing;
  let next = existing;
  for (const p of additions) {
    if (!next.includes(p)) {
      if (next === existing) next = existing.slice();
      next.push(p);
    }
  }
  return next;
}

function asNullableNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function extractUsageSnapshot(event: Extract<StreamEvent, { type: 'usage' }>): UsageSnapshot {
  const nested =
    typeof event.usage === 'object' && event.usage !== null ? event.usage : undefined;

  const inputTokens =
    asNullableNumber(nested?.input_tokens) ?? asNullableNumber(event.input_tokens);
  const outputTokens =
    asNullableNumber(nested?.output_tokens) ?? asNullableNumber(event.output_tokens);
  const cacheReadTokens =
    asNullableNumber(nested?.cache_read_tokens) ??
    asNullableNumber(event.cache_read_tokens) ??
    asNullableNumber(event.cache_read_input_tokens) ??
    asNullableNumber(event.cached_tokens);
  const cacheWriteTokens =
    asNullableNumber(nested?.cache_write_tokens) ??
    asNullableNumber(event.cache_write_tokens) ??
    asNullableNumber(event.cache_creation_input_tokens);

  const explicitTotal = asNullableNumber(event.total_tokens);
  const totalTokens =
    explicitTotal ??
    (inputTokens !== null || outputTokens !== null
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : null);

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    cachedTokens: cacheReadTokens,
    cacheReadTokens,
    cacheWriteTokens,
  };
}

interface NormalizedToolCall {
  id: string;
  name: string;
  args?: unknown;
}

function normalizeToolCall(raw: unknown): NormalizedToolCall | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const fn =
    typeof obj.function === 'object' && obj.function !== null && !Array.isArray(obj.function)
      ? (obj.function as Record<string, unknown>)
      : undefined;

  const nameRaw = typeof fn?.name === 'string' ? fn.name : obj.name;
  if (typeof nameRaw !== 'string' || nameRaw.trim().length === 0) {
    return null;
  }

  const idRaw = typeof obj.id === 'string' ? obj.id : typeof obj.call_id === 'string' ? obj.call_id : '';
  const args =
    fn && fn.arguments !== undefined
      ? fn.arguments
      : obj.arguments !== undefined
        ? obj.arguments
        : obj.input;

  return {
    id: idRaw.trim(),
    name: nameRaw.trim(),
    args,
  };
}

function upsertToolStep(
  steps: ToolStep[],
  turnId: string,
  call: { id?: string; name: string; args?: unknown },
): ToolStep[] {
  const stepId =
    call.id && call.id.trim().length > 0
      ? call.id.trim()
      : `${turnId}-step-${call.name}-${steps.length}`;
  const existingIdx = call.id ? steps.findIndex((s) => s.id === call.id!.trim()) : -1;

  if (existingIdx >= 0) {
    const copy = steps.slice();
    const prev = copy[existingIdx]!;
    copy[existingIdx] = {
      ...prev,
      toolName: call.name,
      args: call.args !== undefined ? call.args : prev.args,
    };
    return copy;
  }

  return [
    ...steps,
    {
      id: stepId,
      toolName: call.name,
      args: call.args,
      status: 'running',
    },
  ];
}

function normalizeClinicalKind(value: unknown): ClinicalKind {
  if (value === 'estimate-change' || value === 'correction' || value === 'entry') {
    return value;
  }
  return 'entry';
}

function updateAssistantMessage(
  messages: ThreadMessage[],
  turnId: string,
  updater: (msg: AssistantThreadMessage) => AssistantThreadMessage,
): ThreadMessage[] {
  const idx = messages.findIndex((m) => m.id === turnId && m.kind === 'assistant');
  if (idx === -1) return messages;
  const target = messages[idx] as AssistantThreadMessage;
  const updated = updater(target);
  if (updated === target) return messages;
  const copy = messages.slice();
  copy[idx] = updated;
  return copy;
}

function applyStreamEvent(
  thread: ThreadState,
  turnId: string,
  event: StreamEvent,
  nowMs: number,
): ThreadState {
  if (!thread.activeStream || thread.activeStream.turnId !== turnId) {
    return thread;
  }

  switch (event.type) {
    case 'reasoning_delta': {
      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => {
          const startedAt = msg.reasoningStartedAt ?? nowMs;
          return {
            ...msg,
            reasoning: msg.reasoning + event.text,
            reasoningStartedAt: startedAt,
            reasoningDurationMs: Math.max(0, nowMs - startedAt),
          };
        }),
      };
    }

    case 'content_delta': {
      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          content: msg.content + event.text,
        })),
      };
    }

    case 'tool_call_started': {
      const callId = event.call_id ?? event.id;
      const args = event.arguments ?? event.input;
      if (typeof event.name !== 'string' || event.name.trim().length === 0) {
        return thread;
      }
      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          steps: upsertToolStep(msg.steps, turnId, {
            id: callId,
            name: event.name.trim(),
            args,
          }),
        })),
      };
    }

    case 'tool_call_completed': {
      const normalizedCalls: NormalizedToolCall[] = [];
      if (Array.isArray(event.calls)) {
        for (const item of event.calls) {
          const normalized = normalizeToolCall(item as StreamToolCall);
          if (normalized) {
            normalizedCalls.push(normalized);
          }
        }
      } else {
        const single = normalizeToolCall(event);
        if (single) {
          normalizedCalls.push(single);
        }
      }

      if (normalizedCalls.length === 0) {
        return thread;
      }

      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => {
          let nextSteps = msg.steps;
          for (const call of normalizedCalls) {
            nextSteps = upsertToolStep(nextSteps, turnId, call);
          }
          return {
            ...msg,
            steps: nextSteps,
          };
        }),
      };
    }

    case 'tool_call_result': {
      const callId = (event.call_id ?? event.id)?.trim();
      const resultPayload = event.output !== undefined ? event.output : event.result;
      const isError = event.is_error === true;
      const nextStatus = isError ? 'error' : 'completed';

      let didConfirmFileEdit = false;

      const nextMessages = updateAssistantMessage(thread.messages, turnId, (msg) => {
        let targetIdx = callId ? msg.steps.findIndex((s) => s.id === callId) : -1;
        if (targetIdx === -1) {
          for (let i = msg.steps.length - 1; i >= 0; i--) {
            if (msg.steps[i]!.toolName === event.name && msg.steps[i]!.status === 'running') {
              targetIdx = i;
              break;
            }
          }
        }

        const matchedStep = targetIdx >= 0 ? msg.steps[targetIdx] : undefined;
        let nextSteps: ToolStep[];
        if (targetIdx === -1) {
          nextSteps = [
            ...msg.steps,
            {
              id: callId || `${turnId}-result-${msg.steps.length}`,
              toolName: event.name,
              result: resultPayload,
              status: nextStatus,
            },
          ];
        } else {
          const copy = msg.steps.slice();
          copy[targetIdx] = {
            ...copy[targetIdx]!,
            result: resultPayload,
            status: nextStatus,
          };
          nextSteps = copy;
        }

        const effectiveToolName = matchedStep?.toolName ?? event.name;
        let nextTurnHasEdits = msg.turnHasEdits;
        let nextEditedPaths = msg.editedPaths;

        if (!isError && WRITE_TOOL_NAMES.has(effectiveToolName)) {
          const candidatePaths = mergeUniquePaths(
            extractWritePathsFromArgs(matchedStep?.args),
            extractWritePathsFromResult(resultPayload),
          );
          if (candidatePaths.length > 0) {
            didConfirmFileEdit = true;
            nextTurnHasEdits = true;
            nextEditedPaths = mergeUniquePaths(msg.editedPaths, candidatePaths);
          }
        }

        return {
          ...msg,
          steps: nextSteps,
          turnHasEdits: nextTurnHasEdits,
          editedPaths: nextEditedPaths,
        };
      });

      return {
        ...thread,
        ackBinding: didConfirmFileEdit ? null : thread.ackBinding,
        messages: nextMessages,
      };
    }

    case 'loop_warning': {
      const warningText = event.message ?? event.text ?? '检测到潜在循环调用警告';
      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          loopWarnings: [...msg.loopWarnings, warningText],
        })),
      };
    }

    case 'usage': {
      const snapshot = extractUsageSnapshot(event);
      return {
        ...thread,
        usage: snapshot,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          usage: snapshot,
        })),
      };
    }

    case 'compacted': {
      const divider: ThreadMessage = {
        id: `${turnId}-compact-${thread.messages.length}`,
        kind: 'compaction_divider',
        epoch: typeof event.epoch === 'number' ? event.epoch : 0,
        foldedMessages: typeof event.folded_messages === 'number' ? event.folded_messages : 0,
        keptMessages: typeof event.kept_messages === 'number' ? event.kept_messages : 0,
        summary: typeof event.summary === 'string' ? event.summary : '',
      };
      const streamingIdx = thread.messages.findIndex(
        (m) => m.id === turnId && m.kind === 'assistant',
      );
      if (streamingIdx >= 0) {
        const nextMessages = thread.messages.slice();
        nextMessages.splice(streamingIdx, 0, divider);
        return {
          ...thread,
          messages: nextMessages,
        };
      }
      return {
        ...thread,
        messages: [...thread.messages, divider],
      };
    }

    case 'done': {
      return {
        ...thread,
        activeStream: null,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          status: 'done',
        })),
      };
    }

    case 'interrupted': {
      return {
        ...thread,
        activeStream: null,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          status: 'interrupted',
        })),
      };
    }

    case 'error': {
      const errMsg = event.error ?? event.message ?? '流式响应异常中断';
      return {
        ...thread,
        activeStream: null,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => ({
          ...msg,
          status: 'error',
          errorMessage: errMsg,
        })),
      };
    }

    default:
      return thread;
  }
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_ACTIVE_THREAD': {
      const existing = state.threads[action.threadKey];
      const nextThread =
        existing ?? createEmptyThreadState(action.threadKey, action.sessionId ?? null);
      return {
        ...state,
        activeThreadKey: action.threadKey,
        threads: {
          ...state.threads,
          [action.threadKey]: nextThread,
        },
      };
    }

    case 'SET_THREAD_SESSION_ID': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        sessionId: action.sessionId,
      }));
    }

    case 'MIGRATE_THREAD_SESSION': {
      if (action.fromThreadKey === action.toThreadKey) {
        return updateThread(state, action.toThreadKey, (thread) => ({
          ...thread,
          sessionId: action.sessionId,
        }));
      }

      const sourceThread = state.threads[action.fromThreadKey];
      const targetThread = state.threads[action.toThreadKey];
      if (!sourceThread && !targetThread) {
        return {
          ...state,
          activeThreadKey:
            state.activeThreadKey === action.fromThreadKey
              ? action.toThreadKey
              : state.activeThreadKey,
          threads: {
            ...state.threads,
            [action.toThreadKey]: createEmptyThreadState(action.toThreadKey, action.sessionId),
          },
        };
      }

      const base = sourceThread ?? createEmptyThreadState(action.toThreadKey, action.sessionId);
      const merged: ThreadState = targetThread
        ? {
            ...targetThread,
            ...base,
            key: action.toThreadKey,
            sessionId: action.sessionId,
            messages: base.messages.length > 0 ? base.messages : targetThread.messages,
            composerDraft:
              base.composerDraft.length > 0 ? base.composerDraft : targetThread.composerDraft,
            pendingAttachments:
              base.pendingAttachments.length > 0
                ? base.pendingAttachments
                : targetThread.pendingAttachments,
            pendingTempMounts:
              base.pendingTempMounts.length > 0
                ? base.pendingTempMounts
                : targetThread.pendingTempMounts,
            activeTempMountAliases: Array.from(
              new Set([
                ...targetThread.activeTempMountAliases,
                ...base.activeTempMountAliases,
              ]),
            ),
            activeStream: base.activeStream ?? targetThread.activeStream,
            usage: base.usage ?? targetThread.usage,
            branchHead: base.branchHead ?? targetThread.branchHead,
            preview: base.preview ?? targetThread.preview,
            ackBinding: base.ackBinding ?? targetThread.ackBinding,
          }
        : {
            ...base,
            key: action.toThreadKey,
            sessionId: action.sessionId,
          };

      const nextThreads: Record<ThreadKey, ThreadState> = { ...state.threads };
      delete nextThreads[action.fromThreadKey];
      nextThreads[action.toThreadKey] = merged;

      return {
        ...state,
        activeThreadKey:
          state.activeThreadKey === action.fromThreadKey
            ? action.toThreadKey
            : state.activeThreadKey,
        threads: nextThreads,
      };
    }

    case 'SET_COMPOSER_DRAFT': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        composerDraft: action.draft,
      }));
    }

    case 'ADD_PENDING_ATTACHMENT': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        pendingAttachments: [...thread.pendingAttachments, action.attachment],
      }));
    }

    case 'UPDATE_PENDING_ATTACHMENT': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        pendingAttachments: thread.pendingAttachments.map((att) =>
          att.localId === action.localId ? { ...att, ...action.patch } : att,
        ),
      }));
    }

    case 'REMOVE_PENDING_ATTACHMENT': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        pendingAttachments: thread.pendingAttachments.filter(
          (att) => att.localId !== action.localId,
        ),
      }));
    }

    case 'CLEAR_PENDING_ATTACHMENTS': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        pendingAttachments: [],
      }));
    }

    case 'ADD_PENDING_TEMP_MOUNT': {
      return updateThread(state, action.threadKey, (thread) => {
        if (thread.pendingTempMounts.some((m) => m.alias === action.mount.alias)) {
          return thread;
        }
        return {
          ...thread,
          pendingTempMounts: [...thread.pendingTempMounts, action.mount],
        };
      });
    }

    case 'REMOVE_PENDING_TEMP_MOUNT': {
      return updateThread(state, action.threadKey, (thread) => {
        const next = thread.pendingTempMounts.filter((m) => m.alias !== action.alias);
        return next.length === thread.pendingTempMounts.length
          ? thread
          : { ...thread, pendingTempMounts: next };
      });
    }

    case 'CLEAR_PENDING_TEMP_MOUNTS': {
      return updateThread(state, action.threadKey, (thread) =>
        thread.pendingTempMounts.length === 0
          ? thread
          : { ...thread, pendingTempMounts: [] },
      );
    }

    case 'ADD_ACTIVE_TEMP_MOUNT_ALIASES': {
      if (action.aliases.length === 0) return state;
      return updateThread(state, action.threadKey, (thread) => {
        const next = Array.from(
          new Set([...thread.activeTempMountAliases, ...action.aliases]),
        );
        return next.length === thread.activeTempMountAliases.length
          ? thread
          : { ...thread, activeTempMountAliases: next };
      });
    }

    case 'REMOVE_ACTIVE_TEMP_MOUNT_ALIASES': {
      if (action.aliases.length === 0) return state;
      const toRemove = new Set(action.aliases);
      return updateThread(state, action.threadKey, (thread) => {
        const next = thread.activeTempMountAliases.filter((a) => !toRemove.has(a));
        return next.length === thread.activeTempMountAliases.length
          ? thread
          : { ...thread, activeTempMountAliases: next };
      });
    }

    case 'SYNC_TEMP_MOUNTS_WITH_SERVER': {
      const valid = new Set(action.validAliases);
      let changed = false;
      const nextThreads: Record<ThreadKey, ThreadState> = { ...state.threads };
      for (const [key, thread] of Object.entries(state.threads)) {
        const nextPending = thread.pendingTempMounts.filter((m) => valid.has(m.alias));
        const nextActive = thread.activeTempMountAliases.filter((a) => valid.has(a));
        if (
          nextPending.length !== thread.pendingTempMounts.length ||
          nextActive.length !== thread.activeTempMountAliases.length
        ) {
          changed = true;
          nextThreads[key] = {
            ...thread,
            pendingTempMounts: nextPending,
            activeTempMountAliases: nextActive,
          };
        }
      }
      return changed ? { ...state, threads: nextThreads } : state;
    }

    case 'START_TURN': {
      const startedAt = action.startedAt ?? Date.now();
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        activeStream: {
          turnId: action.turnId,
          baselineBranchHead: action.baselineBranchHead,
          startedAt,
        },
        messages: [
          ...thread.messages,
          {
            id: action.userMessageId,
            kind: 'user',
            content: action.content,
            attachments: action.attachments,
            ...(action.tempMounts && action.tempMounts.length > 0
              ? { tempMounts: action.tempMounts }
              : {}),
          },
          {
            id: action.turnId,
            kind: 'assistant',
            reasoning: '',
            reasoningStartedAt: null,
            reasoningDurationMs: null,
            steps: [],
            loopWarnings: [],
            content: '',
            usage: null,
            turnHasEdits: false,
            editedPaths: [],
            status: 'streaming',
          },
        ],
      }));
    }

    case 'STREAM_EVENT': {
      const nowMs = action.nowMs ?? Date.now();
      return updateThread(state, action.threadKey, (thread) =>
        applyStreamEvent(thread, action.turnId, action.event, nowMs),
      );
    }

    case 'ABORT_TURN': {
      return updateThread(state, action.threadKey, (thread) => {
        if (!thread.activeStream || thread.activeStream.turnId !== action.turnId) {
          return thread;
        }
        return {
          ...thread,
          activeStream: null,
          messages: updateAssistantMessage(thread.messages, action.turnId, (msg) => ({
            ...msg,
            status: 'interrupted',
          })),
        };
      });
    }

    case 'SET_THREAD_BRANCH_HEAD': {
      return updateThread(state, action.threadKey, (thread) => {
        const previewMatches =
          thread.preview !== null &&
          action.branchHead !== null &&
          thread.preview.preview.branch_head === action.branchHead;

        const ackStillValid =
          previewMatches &&
          thread.ackBinding !== null &&
          thread.ackBinding.branchHead === action.branchHead;

        let nextMessages = thread.messages;
        if (
          thread.activeStream &&
          thread.activeStream.baselineBranchHead !== null &&
          action.branchHead !== null &&
          action.branchHead !== thread.activeStream.baselineBranchHead
        ) {
          nextMessages = updateAssistantMessage(
            thread.messages,
            thread.activeStream.turnId,
            (msg) => ({
              ...msg,
              turnHasEdits: true,
            }),
          );
        }

        return {
          ...thread,
          branchHead: action.branchHead,
          preview: previewMatches ? thread.preview : null,
          ackBinding: ackStillValid ? thread.ackBinding : null,
          messages: nextMessages,
        };
      });
    }

    case 'SET_PREVIEW': {
      return updateThread(state, action.threadKey, (thread) => {
        const currentTuple = extractAckBinding(action.preview);
        const ackValid = isAckValid(thread.ackBinding, currentTuple);
        return {
          ...thread,
          preview: action.preview,
          branchHead: action.preview?.preview.branch_head ?? thread.branchHead,
          ackBinding: ackValid ? thread.ackBinding : null,
        };
      });
    }

    case 'PATCH_PREVIEW_REPORT': {
      return updateThread(state, action.threadKey, (thread) => {
        if (!thread.preview) return thread;
        const nextPreview: PreviewResponse = {
          ...thread.preview,
          report: action.report,
          preview: {
            ...thread.preview.preview,
            verify_report: action.report,
          },
        };
        const currentTuple = extractAckBinding(nextPreview);
        const ackValid = isAckValid(thread.ackBinding, currentTuple);
        return {
          ...thread,
          preview: nextPreview,
          ackBinding: ackValid ? thread.ackBinding : null,
        };
      });
    }

    case 'SET_ACK_BINDING': {
      return updateThread(state, action.threadKey, (thread) => {
        if (!action.acknowledged) {
          return { ...thread, ackBinding: null };
        }
        const tuple = extractAckBinding(thread.preview);
        return { ...thread, ackBinding: tuple };
      });
    }

    case 'MARK_DRAFT_SAVED': {
      return updateThread(state, action.threadKey, (thread) => {
        const previewMatches =
          thread.preview !== null &&
          thread.preview.preview.branch_head === action.newHeadOid;
        return {
          ...thread,
          branchHead: action.newHeadOid,
          preview: previewMatches ? thread.preview : null,
          ackBinding: null,
        };
      });
    }

    case 'RECORD_MERGE_SUCCESS': {
      const receipt: ThreadMessage = {
        id: action.receiptId,
        kind: 'system_receipt',
        subject: action.subject,
        clinicalKind: action.clinicalKind,
        occurredAt: action.occurredAt,
        confirmedBy: action.confirmedBy,
        confirmedAt: action.confirmedAt,
        verifiedSummary: action.verifiedSummary,
        correctsCommit: action.correctsCommit,
        sessionRef: action.sessionRef,
        mergeCommitOid: action.mergeCommitOid,
        mergedBranchOid: action.mergedBranchOid,
        previousMainOid: action.previousMainOid,
        reportSha256: action.reportSha256,
        branchName: action.branchName,
      };

      const sourceThread = getOrCreateThread(state, action.threadKey);
      const updatedSource: ThreadState = {
        ...sourceThread,
        ackBinding: null,
        preview: null,
        messages: [...sourceThread.messages, receipt],
      };

      if (action.convergeThreadKey && action.convergeThreadKey !== action.threadKey) {
        const targetExisting = getOrCreateThread(state, action.convergeThreadKey);
        const convergedTarget: ThreadState = {
          ...targetExisting,
          sessionId: null,
          activeStream: null,
          branchHead: action.mergeCommitOid,
          preview: null,
          ackBinding: null,
          messages: updatedSource.messages,
        };
        return {
          ...state,
          activeThreadKey: action.convergeThreadKey,
          threads: {
            ...state.threads,
            [action.threadKey]: updatedSource,
            [action.convergeThreadKey]: convergedTarget,
          },
        };
      }

      return {
        ...state,
        threads: {
          ...state.threads,
          [action.threadKey]: updatedSource,
        },
      };
    }

    case 'HYDRATE_RESTORED_SESSION': {
      const hydratedMessages: ThreadMessage[] = [];
      let lastAssistantIdx = -1;

      action.records.forEach((rec, idx) => {
        if ((rec.type === 'user_message' || rec.type === 'user_msg') && typeof rec.content === 'string') {
          const attachments: ChatAttachmentRef[] | undefined = Array.isArray(rec.attachments)
            ? rec.attachments
                .filter(
                  (a): a is Record<string, unknown> =>
                    typeof a === 'object' && a !== null && typeof (a as Record<string, unknown>).id === 'string',
                )
                .map((a) => ({
                  id: a.id as string,
                  filename: typeof a.filename === 'string' ? a.filename : undefined,
                }))
            : undefined;

          hydratedMessages.push({
            id: `restored-user-${idx}`,
            kind: 'user',
            content: rec.content,
            attachments: attachments && attachments.length > 0 ? attachments : undefined,
            timestamp: typeof rec.timestamp === 'string' ? rec.timestamp : undefined,
          });
          lastAssistantIdx = -1;
        } else if (rec.type === 'assistant_turn' && typeof rec.content === 'string') {
          const initialSteps: ToolStep[] = [];
          if (Array.isArray(rec.tool_calls)) {
            rec.tool_calls.forEach((tc, tcIdx) => {
              const normalized = normalizeToolCall(tc);
              if (normalized) {
                initialSteps.push({
                  id: normalized.id || `restored-${idx}-step-${tcIdx}`,
                  toolName: normalized.name,
                  args: normalized.args,
                  status: 'completed',
                });
              }
            });
          }

          hydratedMessages.push({
            id: `restored-assistant-${idx}`,
            kind: 'assistant',
            reasoning: typeof rec.reasoning === 'string' ? rec.reasoning : '',
            reasoningStartedAt: null,
            reasoningDurationMs: null,
            steps: initialSteps,
            loopWarnings: [],
            content: rec.content,
            usage: null,
            turnHasEdits: false,
            editedPaths: [],
            status: 'done',
            timestamp: typeof rec.timestamp === 'string' ? rec.timestamp : undefined,
          });
          lastAssistantIdx = hydratedMessages.length - 1;
        } else if (rec.type === 'tool_result') {
          if (lastAssistantIdx >= 0) {
            const assistant = hydratedMessages[lastAssistantIdx] as AssistantThreadMessage;
            const callId = typeof rec.call_id === 'string' ? rec.call_id.trim() : '';
            const toolName =
              typeof rec.tool_name === 'string' && rec.tool_name.trim().length > 0
                ? rec.tool_name.trim()
                : 'tool';
            const isError = rec.is_error === true;
            const resultContent = rec.content;

            let stepIdx = callId ? assistant.steps.findIndex((s) => s.id === callId) : -1;
            if (stepIdx === -1) {
              for (let i = assistant.steps.length - 1; i >= 0; i--) {
                if (
                  assistant.steps[i]!.toolName === toolName &&
                  assistant.steps[i]!.result === undefined
                ) {
                  stepIdx = i;
                  break;
                }
              }
            }

            const matchedStep = stepIdx >= 0 ? assistant.steps[stepIdx] : undefined;
            const nextSteps = assistant.steps.slice();
            if (stepIdx >= 0) {
              nextSteps[stepIdx] = {
                ...nextSteps[stepIdx]!,
                result: resultContent,
                status: isError ? 'error' : 'completed',
              };
            } else {
              nextSteps.push({
                id: callId || `restored-result-${idx}`,
                toolName,
                result: resultContent,
                status: isError ? 'error' : 'completed',
              });
            }

            let nextTurnHasEdits = assistant.turnHasEdits;
            let nextEditedPaths = assistant.editedPaths;
            const effectiveToolName = matchedStep?.toolName ?? toolName;
            if (!isError && WRITE_TOOL_NAMES.has(effectiveToolName)) {
              const candidatePaths = mergeUniquePaths(
                extractWritePathsFromArgs(matchedStep?.args),
                extractWritePathsFromResult(resultContent),
              );
              if (candidatePaths.length > 0) {
                nextTurnHasEdits = true;
                nextEditedPaths = mergeUniquePaths(assistant.editedPaths, candidatePaths);
              }
            }

            hydratedMessages[lastAssistantIdx] = {
              ...assistant,
              steps: nextSteps,
              turnHasEdits: nextTurnHasEdits,
              editedPaths: nextEditedPaths,
            };
          }
        } else if (rec.type === 'compaction_event') {
          hydratedMessages.push({
            id: `restored-compact-${idx}`,
            kind: 'compaction_divider',
            epoch: typeof rec.epoch === 'number' ? rec.epoch : 0,
            foldedMessages: typeof rec.folded_messages === 'number' ? rec.folded_messages : 0,
            keptMessages: typeof rec.kept_messages === 'number' ? rec.kept_messages : 0,
            summary: typeof rec.summary === 'string' ? rec.summary : '',
          });
          lastAssistantIdx = -1;
        } else if (rec.type === 'merge_event') {
          const outcome =
            typeof rec.outcome === 'object' && rec.outcome !== null && !Array.isArray(rec.outcome)
              ? (rec.outcome as Record<string, unknown>)
              : undefined;
          const report =
            outcome && typeof outcome.report === 'object' && outcome.report !== null
              ? (outcome.report as Record<string, unknown>)
              : undefined;
          const branchName = typeof rec.branch === 'string' ? rec.branch : '';
          const mergeCommitOid =
            typeof outcome?.merge_commit_oid === 'string' ? outcome.merge_commit_oid : '';
          const mergedBranchOid =
            typeof outcome?.merged_branch_oid === 'string' ? outcome.merged_branch_oid : undefined;
          const previousMainOid =
            typeof outcome?.previous_main_oid === 'string' ? outcome.previous_main_oid : undefined;
          const reportSha256 =
            typeof report?.report_sha256 === 'string' ? report.report_sha256 : '';
          const timestamp = typeof rec.timestamp === 'string' ? rec.timestamp : '';

          hydratedMessages.push({
            id: `restored-merge-${idx}`,
            kind: 'system_receipt',
            subject:
              typeof rec.subject === 'string' && rec.subject.trim().length > 0
                ? rec.subject
                : `已合入草稿 ${branchName}`.trim(),
            clinicalKind: normalizeClinicalKind(rec.kind),
            occurredAt:
              typeof rec.occurred_at === 'string' && rec.occurred_at.trim().length > 0
                ? rec.occurred_at
                : timestamp,
            confirmedBy: typeof rec.confirmed_by === 'string' ? rec.confirmed_by : undefined,
            confirmedAt:
              typeof rec.confirmed_at === 'string'
                ? rec.confirmed_at
                : timestamp || undefined,
            verifiedSummary:
              typeof rec.verified_summary === 'string' ? rec.verified_summary : undefined,
            correctsCommit:
              typeof rec.corrects_commit === 'string' || rec.corrects_commit === null
                ? rec.corrects_commit
                : undefined,
            sessionRef: typeof rec.session_ref === 'string' ? rec.session_ref : undefined,
            mergeCommitOid,
            mergedBranchOid,
            previousMainOid,
            reportSha256,
            branchName,
          });
          lastAssistantIdx = -1;
        }
      });

      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        sessionId: action.sessionId,
        activeStream: null,
        messages: hydratedMessages,
      }));
    }

    case 'RECORD_COMPACTION': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        messages: [
          ...thread.messages,
          {
            id: `${action.threadKey}-compact-${thread.messages.length}`,
            kind: 'compaction_divider',
            epoch: action.epoch,
            foldedMessages: action.foldedMessages,
            keptMessages: action.keptMessages,
            summary: action.summary,
          },
        ],
      }));
    }

    case 'RESET_THREAD_MESSAGES': {
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        sessionId: null,
        activeStream: null,
        messages: [],
        pendingTempMounts: [],
        activeTempMountAliases: [],
        usage: null,
      }));
    }

    default:
      return state;
  }
}
