import { useCallback, useEffect, useRef, useState } from 'react';
import { useActiveThread, useAppDispatch } from '../../state/store';
import {
  formatTempMountsPromptSuffix,
  type PendingTempMount,
} from '../../state/tempMounts';
import {
  makeCaseThreadKey,
  makeUnassignedThreadKey,
  parseThreadKey,
  type PendingAttachment,
  type ThreadKey,
} from '../../state/types';
import { listBranches } from '../../transport/ledgers';
import { streamChat, resetSession } from '../../transport/chat';
import { ApiError } from '../../transport/client';
import { compactSession } from '../../transport/sessions';
import type {
  BranchInfo,
  ChatAttachmentRef,
  ReasoningEffort,
  StreamEvent,
} from '../../transport/types';

export interface UseComposerControllerOptions {
  baseUrl: string;
  activeCaseId: string | null;
  activeBranch: string | null;
  reasoningEffortOverride?: ReasoningEffort | null;
  defaultReasoningEffort?: ReasoningEffort | null;
  onEnsureWorkBranch: (
    caseId: string,
  ) => Promise<{ branch: BranchInfo; threadKey: string }>;
  onSessionRegistered?: (
    sessionId: string,
    scope?: { caseId: string; branch: string },
  ) => void;
  onCleanupTempMounts?: (threadKey: string) => void;
}

let turnCounter = 0;
function nextId(prefix: string): string {
  turnCounter += 1;
  return `${prefix}-${Date.now()}-${turnCounter}`;
}

export function useComposerController({
  baseUrl,
  activeCaseId,
  activeBranch,
  reasoningEffortOverride = null,
  defaultReasoningEffort = null,
  onEnsureWorkBranch,
  onSessionRegistered,
  onCleanupTempMounts,
}: UseComposerControllerOptions) {
  const dispatch = useAppDispatch();
  const activeThread = useActiveThread();

  const [compacting, setCompacting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const abortControllersRef = useRef<Map<ThreadKey, AbortController>>(new Map());

  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  const isStreaming = activeThread.activeStream !== null;
  const hasUploadingAttachment = activeThread.pendingAttachments.some(
    (a) => a.status === 'uploading',
  );
  const hasErrorAttachment = activeThread.pendingAttachments.some(
    (a) => a.status === 'error',
  );
  const readyAttachments: ChatAttachmentRef[] = activeThread.pendingAttachments
    .filter((a) => a.status === 'ready' && a.pointer)
    .map((a) => ({
      id: a.pointer!.id,
      filename: a.pointer!.filename,
    }));

  const setDraft = useCallback(
    (draft: string) => {
      setActionError(null);
      setActionNotice(null);
      dispatch({
        type: 'SET_COMPOSER_DRAFT',
        threadKey: activeThread.key,
        draft,
      });
    },
    [activeThread.key, dispatch],
  );

  const getApiScope = useCallback(() => {
    if (!activeCaseId) return { ledger_id: undefined, branch: undefined };
    if (!activeBranch || activeBranch === 'main') {
      return { ledger_id: activeCaseId, branch: undefined };
    }
    return { ledger_id: activeCaseId, branch: activeBranch };
  }, [activeBranch, activeCaseId]);

  const handleCompact = useCallback(
    async (instruction?: string) => {
      if (isStreaming || compacting) return;
      const targetThreadKey = activeThread.key;
      const scope = getApiScope();
      const trimmedInstruction = instruction?.trim() || undefined;
      setCompacting(true);
      setActionError(null);
      setActionNotice(null);

      try {
        const res = await compactSession(
          {
            ledger_id: scope.ledger_id,
            branch: scope.branch,
            session_id: activeThread.sessionId ?? undefined,
            instruction: trimmedInstruction,
          },
          baseUrl,
        );
        if (res.compacted) {
          dispatch({
            type: 'RECORD_COMPACTION',
            threadKey: targetThreadKey,
            epoch: res.epoch,
            foldedMessages: res.folded_messages,
            keptMessages: res.kept_messages,
            summary: res.summary,
          });
        } else {
          setActionNotice(res.message || '当前消息较少，无需压缩');
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '压缩上下文失败');
      } finally {
        setCompacting(false);
      }
    },
    [activeThread.key, activeThread.sessionId, baseUrl, compacting, dispatch, getApiScope, isStreaming],
  );

  const handleReset = useCallback(async () => {
    if (isStreaming || resetting) return;
    const targetThreadKey = activeThread.key;
    const scope = getApiScope();
    setResetting(true);
    setActionError(null);
    setActionNotice(null);

    try {
      await resetSession(
        {
          ledger_id: scope.ledger_id,
          branch: scope.branch,
          session_id: activeThread.sessionId ?? undefined,
        },
        baseUrl,
      );
      onCleanupTempMounts?.(targetThreadKey);
      dispatch({
        type: 'RESET_THREAD_MESSAGES',
        threadKey: targetThreadKey,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '重置会话失败');
    } finally {
      setResetting(false);
    }
  }, [activeThread.key, activeThread.sessionId, baseUrl, dispatch, getApiScope, isStreaming, onCleanupTempMounts, resetting]);

  const handleAbort = useCallback(() => {
    if (!activeThread.activeStream) return;
    const controller = abortControllersRef.current.get(activeThread.key);
    controller?.abort();
    dispatch({
      type: 'ABORT_TURN',
      threadKey: activeThread.key,
      turnId: activeThread.activeStream.turnId,
    });
  }, [activeThread.activeStream, activeThread.key, dispatch]);

  const handleSend = useCallback(async () => {
    const rawDraft = activeThread.composerDraft;
    const trimmed = rawDraft.trim();
    if (isStreaming || compacting || resetting) return;

    if (hasUploadingAttachment) {
      setActionError('有观察附件仍在上传，请等待完成后再发送');
      return;
    }
    if (hasErrorAttachment) {
      setActionError('存在上传失败的附件，请先重试或移除后再发送');
      return;
    }

    const pendingTempMountsSnapshot: PendingTempMount[] = activeThread.pendingTempMounts.slice();
    if (!trimmed && readyAttachments.length === 0 && pendingTempMountsSnapshot.length === 0) return;

    setActionError(null);
    setActionNotice(null);

    const compactMatch = /^\/compact(?:\s+(.*))?$/s.exec(trimmed);
    if (compactMatch) {
      dispatch({ type: 'SET_COMPOSER_DRAFT', threadKey: activeThread.key, draft: '' });
      await handleCompact(compactMatch[1]?.trim() || undefined);
      return;
    }

    if (trimmed === '/reset') {
      dispatch({ type: 'SET_COMPOSER_DRAFT', threadKey: activeThread.key, draft: '' });
      await handleReset();
      return;
    }

    const messageText = trimmed
      ? rawDraft
      : readyAttachments.length > 0
        ? '请结合所附观察材料查看。'
        : '请结合临时挂载的只读文件夹查看。';
    const tempMountAliases = pendingTempMountsSnapshot.map((m) => m.alias);
    const backendMessage =
      pendingTempMountsSnapshot.length > 0
        ? `${messageText}\n\n${formatTempMountsPromptSuffix(pendingTempMountsSnapshot)}`
        : messageText;
    const pendingSnapshot: PendingAttachment[] = activeThread.pendingAttachments.slice();
    const attachmentsPayload = readyAttachments.length > 0 ? readyAttachments : undefined;

    let targetThreadKey = activeThread.key;
    let targetCaseId = activeCaseId ?? undefined;
    let targetBranch = activeBranch ?? undefined;
    let targetSessionId = activeThread.sessionId ?? undefined;
    let baselineBranchHead = activeThread.branchHead;

    if (activeCaseId && (!activeBranch || activeBranch === 'main')) {
      try {
        const ensured = await onEnsureWorkBranch(activeCaseId);
        targetThreadKey = ensured.threadKey;
        targetCaseId = activeCaseId;
        targetBranch = ensured.branch.name;
        targetSessionId = undefined;
        baselineBranchHead = ensured.branch.head_oid;
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '自动创建草稿分支失败');
        return;
      }
    }

    dispatch({ type: 'SET_COMPOSER_DRAFT', threadKey: activeThread.key, draft: '' });
    if (attachmentsPayload) {
      dispatch({ type: 'CLEAR_PENDING_ATTACHMENTS', threadKey: activeThread.key });
    }
    if (pendingTempMountsSnapshot.length > 0) {
      dispatch({ type: 'CLEAR_PENDING_TEMP_MOUNTS', threadKey: activeThread.key });
      dispatch({
        type: 'ADD_ACTIVE_TEMP_MOUNT_ALIASES',
        threadKey: targetThreadKey,
        aliases: tempMountAliases,
      });
    }

    const turnId = nextId('turn');
    const userMessageId = nextId('user');

    dispatch({
      type: 'START_TURN',
      threadKey: targetThreadKey,
      turnId,
      userMessageId,
      content: messageText,
      attachments: attachmentsPayload,
      tempMounts: pendingTempMountsSnapshot.length > 0 ? pendingTempMountsSnapshot : undefined,
      baselineBranchHead,
    });

    const previousController = abortControllersRef.current.get(targetThreadKey);
    previousController?.abort();

    const controller = new AbortController();
    abortControllersRef.current.set(targetThreadKey, controller);

    let currentThreadKey = targetThreadKey;
    let migrated = false;
    let terminalSeen = false;
    let shouldRefreshBranchHead = false;

    const refreshWorkBranchHead = async () => {
      if (!targetCaseId || !targetBranch || targetBranch === 'main') return;
      try {
        const branches = await listBranches(targetCaseId, baseUrl);
        const matched = branches.find((b) => b.name === targetBranch);
        if (matched?.head_oid) {
          dispatch({
            type: 'SET_THREAD_BRANCH_HEAD',
            threadKey: currentThreadKey,
            branchHead: matched.head_oid,
          });
        }
      } catch {
        // Non-fatal: keep existing branch head snapshot
      }
    };

    try {
      await streamChat(
        {
          message: backendMessage,
          ledger_id: targetCaseId,
          branch: targetBranch,
          session_id: targetSessionId,
          attachments: attachmentsPayload,
          ...(reasoningEffortOverride ? { reasoning_effort: reasoningEffortOverride } : {}),
        },
        {
          onSessionId: (sid) => {
            const parsed = parseThreadKey(currentThreadKey);
            if (!migrated && parsed.sessionId === null) {
              const nextThreadKey =
                parsed.kind === 'case'
                  ? makeCaseThreadKey(parsed.caseId, parsed.branch, sid)
                  : makeUnassignedThreadKey(sid);
              if (nextThreadKey !== currentThreadKey) {
                dispatch({
                  type: 'MIGRATE_THREAD_SESSION',
                  fromThreadKey: currentThreadKey,
                  toThreadKey: nextThreadKey,
                  sessionId: sid,
                });
                const existingCtrl = abortControllersRef.current.get(currentThreadKey);
                if (existingCtrl) {
                  abortControllersRef.current.delete(currentThreadKey);
                  abortControllersRef.current.set(nextThreadKey, existingCtrl);
                }
                currentThreadKey = nextThreadKey;
                migrated = true;
              } else {
                dispatch({
                  type: 'SET_THREAD_SESSION_ID',
                  threadKey: currentThreadKey,
                  sessionId: sid,
                });
              }
            } else {
              dispatch({
                type: 'SET_THREAD_SESSION_ID',
                threadKey: currentThreadKey,
                sessionId: sid,
              });
            }
            onSessionRegistered?.(
              sid,
              targetCaseId && targetBranch
                ? { caseId: targetCaseId, branch: targetBranch }
                : undefined,
            );
          },
          onEvent: (event: StreamEvent) => {
            if (
              event.type === 'done' ||
              event.type === 'interrupted' ||
              event.type === 'error'
            ) {
              terminalSeen = true;
              if (event.type === 'done' || event.type === 'interrupted') {
                shouldRefreshBranchHead = true;
              }
            }
            dispatch({
              type: 'STREAM_EVENT',
              threadKey: currentThreadKey,
              turnId,
              event,
            });
          },
        },
        controller.signal,
        baseUrl,
      );

      if (!terminalSeen && !controller.signal.aborted) {
        shouldRefreshBranchHead = true;
        dispatch({
          type: 'STREAM_EVENT',
          threadKey: currentThreadKey,
          turnId,
          event: { type: 'done' },
        });
      }

      if (shouldRefreshBranchHead) {
        await refreshWorkBranchHead();
      }
    } catch (err) {
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const isConflict =
        err instanceof ApiError &&
        (err.status === 409 || err.code === 'active_turn_conflict');

      if (isAbort) {
        dispatch({
          type: 'ABORT_TURN',
          threadKey: currentThreadKey,
          turnId,
        });
        await refreshWorkBranchHead();
      } else if (isConflict) {
        const conflictMessage = '当前有正在进行的回复，请稍候或先中止';
        dispatch({
          type: 'STREAM_EVENT',
          threadKey: currentThreadKey,
          turnId,
          event: {
            type: 'error',
            error: conflictMessage,
          },
        });
        // Restore user draft and staged attachments on HTTP 409 conflict
        dispatch({
          type: 'SET_COMPOSER_DRAFT',
          threadKey: currentThreadKey,
          draft: rawDraft,
        });
        if (attachmentsPayload) {
          for (const item of pendingSnapshot) {
            dispatch({
              type: 'ADD_PENDING_ATTACHMENT',
              threadKey: currentThreadKey,
              attachment: item,
            });
          }
        }
        if (pendingTempMountsSnapshot.length > 0) {
          dispatch({
            type: 'REMOVE_ACTIVE_TEMP_MOUNT_ALIASES',
            threadKey: currentThreadKey,
            aliases: tempMountAliases,
          });
          for (const mount of pendingTempMountsSnapshot) {
            dispatch({
              type: 'ADD_PENDING_TEMP_MOUNT',
              threadKey: currentThreadKey,
              mount,
            });
          }
        }
        setActionError(conflictMessage);
      } else {
        const effectiveEffort = reasoningEffortOverride ?? defaultReasoningEffort;
        const baseErrorMsg = err instanceof Error ? err.message : '流式请求失败';
        const isOff400 =
          err instanceof ApiError && err.status === 400 && effectiveEffort === 'off';
        dispatch({
          type: 'STREAM_EVENT',
          threadKey: currentThreadKey,
          turnId,
          event: {
            type: 'error',
            error: isOff400
              ? `${baseErrorMsg}（若当前模型不支持关闭思考，请切回“默认”后重试）`
              : baseErrorMsg,
          },
        });
      }
    } finally {
      if (abortControllersRef.current.get(currentThreadKey) === controller) {
        abortControllersRef.current.delete(currentThreadKey);
      }
    }
  }, [
    activeBranch,
    activeCaseId,
    activeThread.branchHead,
    activeThread.composerDraft,
    activeThread.key,
    activeThread.pendingAttachments,
    activeThread.pendingTempMounts,
    activeThread.sessionId,
    baseUrl,
    compacting,
    defaultReasoningEffort,
    dispatch,
    handleCompact,
    handleReset,
    hasErrorAttachment,
    hasUploadingAttachment,
    isStreaming,
    onEnsureWorkBranch,
    onSessionRegistered,
    readyAttachments,
    reasoningEffortOverride,
    resetting,
  ]);

  return {
    draft: activeThread.composerDraft,
    usage: activeThread.usage,
    branchHead: activeThread.branchHead,
    isStreaming,
    compacting,
    resetting,
    actionError,
    actionNotice,
    hasUploadingAttachment,
    hasErrorAttachment,
    readyAttachmentCount: readyAttachments.length,
    pendingTempMountCount: activeThread.pendingTempMounts.length,
    setDraft,
    handleSend,
    handleAbort,
    handleCompact,
    handleReset,
  };
}
