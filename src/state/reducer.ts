import type {
  ChatAttachmentRef,
  ClinicalKind,
  PreviewResponse,
  SessionRecord,
  StreamEvent,
  VerifyReport,
} from '../transport/types';
import { extractAckBinding, isAckValid } from './gate';
import {
  makeUnassignedThreadKey,
  parseThreadKey,
  type AppState,
  type AssistantThreadMessage,
  type PendingAttachment,
  type ThreadKey,
  type ThreadMessage,
  type ThreadState,
  type UsageSnapshot,
} from './types';

const WRITE_TOOL_NAMES = new Set([
  'case_write',
  'case_edit',
  'write_file',
  'edit_file',
]);

export function createEmptyThreadState(key: ThreadKey, sessionId: string | null = null): ThreadState {
  return {
    key,
    sessionId,
    messages: [],
    activeStream: null,
    composerDraft: '',
    pendingAttachments: [],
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
  | {
      type: 'START_TURN';
      threadKey: ThreadKey;
      turnId: string;
      userMessageId: string;
      content: string;
      attachments?: ChatAttachmentRef[];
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

function extractWritePath(args: unknown): string | null {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) {
    const candidate = (args as Record<string, unknown>).path;
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate;
    }
  }
  if (typeof args === 'string') {
    try {
      const parsed = JSON.parse(args) as Record<string, unknown>;
      if (typeof parsed.path === 'string' && parsed.path.trim().length > 0) {
        return parsed.path;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function asNullableNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function extractUsageSnapshot(event: Extract<StreamEvent, { type: 'usage' }>): UsageSnapshot {
  const cached =
    asNullableNumber(event.cached_tokens) ?? asNullableNumber(event.cache_read_input_tokens);
  return {
    inputTokens: asNullableNumber(event.input_tokens),
    outputTokens: asNullableNumber(event.output_tokens),
    totalTokens: asNullableNumber(event.total_tokens),
    cachedTokens: cached,
  };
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

    case 'tool_call_started':
    case 'tool_call_completed': {
      const isWrite = WRITE_TOOL_NAMES.has(event.name);
      const args = event.arguments ?? event.input;
      const writePath = isWrite ? extractWritePath(args) : null;
      const stepId = event.id ?? `${turnId}-step-${event.name}-${thread.messages.length}`;

      return {
        ...thread,
        ackBinding: isWrite ? null : thread.ackBinding,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => {
          const existingIdx = event.id
            ? msg.steps.findIndex((s) => s.id === event.id)
            : -1;
          let nextSteps = msg.steps;
          if (existingIdx >= 0) {
            const copy = msg.steps.slice();
            const prev = copy[existingIdx]!;
            copy[existingIdx] = {
              ...prev,
              args: args !== undefined ? args : prev.args,
            };
            nextSteps = copy;
          } else {
            nextSteps = [
              ...msg.steps,
              {
                id: stepId,
                toolName: event.name,
                args,
                status: 'running',
              },
            ];
          }

          const nextPaths =
            writePath && !msg.editedPaths.includes(writePath)
              ? [...msg.editedPaths, writePath]
              : msg.editedPaths;

          return {
            ...msg,
            steps: nextSteps,
            turnHasEdits: msg.turnHasEdits || isWrite,
            editedPaths: nextPaths,
          };
        }),
      };
    }

    case 'tool_call_result': {
      const resultPayload = event.result ?? event.output;
      const nextStatus = event.is_error ? 'error' : 'completed';
      return {
        ...thread,
        messages: updateAssistantMessage(thread.messages, turnId, (msg) => {
          let targetIdx = event.id
            ? msg.steps.findIndex((s) => s.id === event.id)
            : -1;
          if (targetIdx === -1) {
            for (let i = msg.steps.length - 1; i >= 0; i--) {
              if (msg.steps[i]!.toolName === event.name && msg.steps[i]!.status === 'running') {
                targetIdx = i;
                break;
              }
            }
          }
          if (targetIdx === -1) {
            return {
              ...msg,
              steps: [
                ...msg.steps,
                {
                  id: event.id ?? `${turnId}-result-${msg.steps.length}`,
                  toolName: event.name,
                  result: resultPayload,
                  status: nextStatus,
                },
              ],
            };
          }
          const copy = msg.steps.slice();
          copy[targetIdx] = {
            ...copy[targetIdx]!,
            result: resultPayload,
            status: nextStatus,
          };
          return { ...msg, steps: copy };
        }),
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
        const ackStillValid =
          thread.ackBinding !== null &&
          action.branchHead !== null &&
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
      return updateThread(state, action.threadKey, (thread) => ({
        ...thread,
        branchHead: action.newHeadOid,
        ackBinding: null,
      }));
    }

    case 'RECORD_MERGE_SUCCESS': {
      const receipt: ThreadMessage = {
        id: action.receiptId,
        kind: 'system_receipt',
        subject: action.subject,
        clinicalKind: action.clinicalKind,
        occurredAt: action.occurredAt,
        confirmedBy: action.confirmedBy,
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
      action.records.forEach((rec, idx) => {
        if (rec.type === 'user_msg' && typeof rec.content === 'string') {
          hydratedMessages.push({
            id: `restored-user-${idx}`,
            kind: 'user',
            content: rec.content,
            timestamp: typeof rec.timestamp === 'string' ? rec.timestamp : undefined,
          });
        } else if (rec.type === 'assistant_turn' && typeof rec.content === 'string') {
          hydratedMessages.push({
            id: `restored-assistant-${idx}`,
            kind: 'assistant',
            reasoning: typeof rec.reasoning === 'string' ? rec.reasoning : '',
            reasoningStartedAt: null,
            reasoningDurationMs: null,
            steps: [],
            loopWarnings: [],
            content: rec.content,
            usage: null,
            turnHasEdits: false,
            editedPaths: [],
            status: 'done',
            timestamp: typeof rec.timestamp === 'string' ? rec.timestamp : undefined,
          });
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
        usage: null,
      }));
    }

    default:
      return state;
  }
}
