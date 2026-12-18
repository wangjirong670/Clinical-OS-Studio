import { useCallback, useEffect, useRef, useState } from 'react';
import { useActiveThread, useAppDispatch } from '../../state/store';
import type { ThreadKey } from '../../state/types';
import { resetSession, streamChat } from '../../transport/chat';
import { compactSession } from '../../transport/sessions';
import type { BranchInfo, ChatAttachmentRef, StreamEvent } from '../../transport/types';

export interface UseComposerControllerOptions {
  baseUrl: string;
  activeCaseId: string | null;
  activeBranch: string | null;
  onEnsureWorkBranch: (
    caseId: string,
  ) => Promise<{ branch: BranchInfo; threadKey: string }>;
  onSessionRegistered?: (
    sessionId: string,
    scope?: { caseId: string; branch: string },
  ) => void;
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
  onEnsureWorkBranch,
  onSessionRegistered,
}: UseComposerControllerOptions) {
  const dispatch = useAppDispatch();
  const activeThread = useActiveThread();

  const [compacting, setCompacting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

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
      dispatch({
        type: 'SET_COMPOSER_DRAFT',
        threadKey: activeThread.key,
        draft,
      });
    },
    [activeThread.key, dispatch],
  );

  const getApiScope = useCallback(() => {
    if (!activeCaseId) return { case_id: undefined, branch: undefined };
    if (!activeBranch || activeBranch === 'main') {
      return { case_id: activeCaseId, branch: undefined };
    }
    return { case_id: activeCaseId, branch: activeBranch };
  }, [activeBranch, activeCaseId]);

  const handleCompact = useCallback(async () => {
    if (isStreaming || compacting) return;
    const targetThreadKey = activeThread.key;
    const scope = getApiScope();
    setCompacting(true);
    setActionError(null);

    try {
      const res = await compactSession(
        {
          case_id: scope.case_id,
          branch: scope.branch,
          session_id: activeThread.sessionId ?? undefined,
        },
        baseUrl,
      );
      dispatch({
        type: 'RECORD_COMPACTION',
        threadKey: targetThreadKey,
        epoch: res.epoch,
        foldedMessages: res.folded_messages,
        keptMessages: res.kept_messages,
        summary: res.summary,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '压缩上下文失败');
    } finally {
      setCompacting(false);
    }
  }, [activeThread.key, activeThread.sessionId, baseUrl, compacting, dispatch, getApiScope, isStreaming]);

  const handleReset = useCallback(async () => {
    if (isStreaming || resetting) return;
    const targetThreadKey = activeThread.key;
    const scope = getApiScope();
    setResetting(true);
    setActionError(null);

    try {
      await resetSession(
        {
          case_id: scope.case_id,
          branch: scope.branch,
          session_id: activeThread.sessionId ?? undefined,
        },
        baseUrl,
      );
      dispatch({
        type: 'RESET_THREAD_MESSAGES',
        threadKey: targetThreadKey,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '重置会话失败');
    } finally {
      setResetting(false);
    }
  }, [activeThread.key, activeThread.sessionId, baseUrl, dispatch, getApiScope, isStreaming, resetting]);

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

    if (!trimmed && readyAttachments.length === 0) return;

    setActionError(null);

    if (trimmed === '/compact') {
      dispatch({ type: 'SET_COMPOSER_DRAFT', threadKey: activeThread.key, draft: '' });
      await handleCompact();
      return;
    }

    if (trimmed === '/reset') {
      dispatch({ type: 'SET_COMPOSER_DRAFT', threadKey: activeThread.key, draft: '' });
      await handleReset();
      return;
    }

    const messageText = trimmed ? rawDraft : '请结合所附观察材料查看。';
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

    const turnId = nextId('turn');
    const userMessageId = nextId('user');

    dispatch({
      type: 'START_TURN',
      threadKey: targetThreadKey,
      turnId,
      userMessageId,
      content: messageText,
      attachments: attachmentsPayload,
      baselineBranchHead,
    });

    const previousController = abortControllersRef.current.get(targetThreadKey);
    previousController?.abort();

    const controller = new AbortController();
    abortControllersRef.current.set(targetThreadKey, controller);

    let terminalSeen = false;

    try {
      await streamChat(
        {
          message: messageText,
          case_id: targetCaseId,
          branch: targetBranch,
          session_id: targetSessionId,
          attachments: attachmentsPayload,
        },
        {
          onSessionId: (sid) => {
            dispatch({
              type: 'SET_THREAD_SESSION_ID',
              threadKey: targetThreadKey,
              sessionId: sid,
            });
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
            }
            dispatch({
              type: 'STREAM_EVENT',
              threadKey: targetThreadKey,
              turnId,
              event,
            });
          },
        },
        controller.signal,
        baseUrl,
      );

      if (!terminalSeen && !controller.signal.aborted) {
        dispatch({
          type: 'STREAM_EVENT',
          threadKey: targetThreadKey,
          turnId,
          event: { type: 'done' },
        });
      }
    } catch (err) {
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAbort) {
        dispatch({
          type: 'ABORT_TURN',
          threadKey: targetThreadKey,
          turnId,
        });
      } else {
        dispatch({
          type: 'STREAM_EVENT',
          threadKey: targetThreadKey,
          turnId,
          event: {
            type: 'error',
            error: err instanceof Error ? err.message : '流式请求失败',
          },
        });
      }
    } finally {
      if (abortControllersRef.current.get(targetThreadKey) === controller) {
        abortControllersRef.current.delete(targetThreadKey);
      }
    }
  }, [
    activeBranch,
    activeCaseId,
    activeThread.branchHead,
    activeThread.composerDraft,
    activeThread.key,
    activeThread.sessionId,
    baseUrl,
    compacting,
    dispatch,
    handleCompact,
    handleReset,
    hasErrorAttachment,
    hasUploadingAttachment,
    isStreaming,
    onEnsureWorkBranch,
    onSessionRegistered,
    readyAttachments,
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
    hasUploadingAttachment,
    hasErrorAttachment,
    readyAttachmentCount: readyAttachments.length,
    setDraft,
    handleSend,
    handleAbort,
    handleCompact,
    handleReset,
  };
}
