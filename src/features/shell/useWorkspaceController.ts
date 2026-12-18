import { useCallback, useEffect, useRef, useState } from 'react';
import { persistBaseUrl, resolveBaseUrl } from '../../config/connection';
import { makeDraftBranchName, pickDefaultWorkBranch } from '../../state/branching';
import { useAppDispatch, useAppState } from '../../state/store';
import { makeCaseThreadKey, makeUnassignedThreadKey } from '../../state/types';
import {
  createBranch,
  createCase,
  deleteBranch,
  getCase,
  listCases,
} from '../../transport/cases';
import { ApiError, checkHealth } from '../../transport/client';
import { getSession, listSessions, restoreSession } from '../../transport/sessions';
import { getProviderConfig, getWorkspaceStatus, listSources } from '../../transport/sources';
import type {
  BranchInfo,
  CaseDetail,
  CaseSummary,
  ClinicalKind,
  HealthResponse,
  MergeOutcome,
  ProviderConfig,
  SessionRecord,
  SessionScope,
  WorkspaceStatus,
} from '../../transport/types';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface ConnectionErrorInfo {
  message: string;
  isIncompatible: boolean;
}

export interface LastMergeNotice {
  caseId: string;
  subject: string;
  occurredAt: string;
  shortOid: string;
}

function summarizeRecords(records: SessionRecord[]): string | null {
  for (const rec of records) {
    if (rec.type === 'user_msg' && typeof rec.content === 'string') {
      const cleaned = rec.content.replace(/\s+/g, ' ').trim();
      if (cleaned.length > 0) {
        return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
      }
    }
  }
  return null;
}

function getSessionCacheKey(sessionId: string, caseId?: string, branch?: string): string {
  if (caseId) {
    return `case:${caseId}:${branch ?? 'main'}:${sessionId}`;
  }
  return `unassigned:${sessionId}`;
}

export function useWorkspaceController() {
  const dispatch = useAppDispatch();
  const appState = useAppState();
  const threadsRef = useRef(appState.threads);
  threadsRef.current = appState.threads;

  const [baseUrl, setBaseUrl] = useState<string>(() => resolveBaseUrl());
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [connectionError, setConnectionError] = useState<ConnectionErrorInfo | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [providerConfig, setProviderConfig] = useState<ProviderConfig | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatus | null>(null);
  const [sourceFiles, setSourceFiles] = useState<string[]>([]);

  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [unassignedSessions, setUnassignedSessions] = useState<string[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [activeCaseDetail, setActiveCaseDetail] = useState<CaseDetail | null>(null);
  const [activeBranch, setActiveBranch] = useState<string | null>(null);
  const [hasMultipleWorkBranches, setHasMultipleWorkBranches] = useState(false);
  const [branchSessions, setBranchSessions] = useState<string[]>([]);
  const [sessionSummaries, setSessionSummaries] = useState<Record<string, string>>({});
  const [lastMergeNotice, setLastMergeNotice] = useState<LastMergeNotice | null>(null);

  const [loadingCase, setLoadingCase] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const activeCaseIdRef = useRef<string | null>(activeCaseId);
  activeCaseIdRef.current = activeCaseId;
  const activeBranchRef = useRef<string | null>(activeBranch);
  activeBranchRef.current = activeBranch;
  const connectSeqRef = useRef(0);
  const caseSeqRef = useRef(0);
  const sessionSeqRef = useRef(0);

  const connectToBackend = useCallback(
    async (targetBaseUrl: string) => {
      const seq = ++connectSeqRef.current;
      setConnectionStatus('connecting');
      setConnectionError(null);
      setWorkspaceError(null);

      try {
        const nextHealth = await checkHealth(targetBaseUrl);
        if (seq !== connectSeqRef.current) return;

        setHealth(nextHealth);
        setConnectionStatus('online');
        activeCaseIdRef.current = null;
        activeBranchRef.current = null;
        setActiveCaseId(null);
        setActiveCaseDetail(null);
        setActiveBranch(null);
        setHasMultipleWorkBranches(false);
        setBranchSessions([]);
        setSessionSummaries({});
        setLastMergeNotice(null);
        dispatch({
          type: 'SET_ACTIVE_THREAD',
          threadKey: makeUnassignedThreadKey(null),
          sessionId: null,
        });

        const [configRes, casesRes, scratchRes, statusRes, sourcesRes] = await Promise.allSettled([
          getProviderConfig(targetBaseUrl),
          listCases(targetBaseUrl),
          listSessions(undefined, targetBaseUrl),
          getWorkspaceStatus(targetBaseUrl),
          listSources(targetBaseUrl),
        ]);

        if (seq !== connectSeqRef.current) return;

        setProviderConfig(configRes.status === 'fulfilled' ? configRes.value : null);
        setCases(casesRes.status === 'fulfilled' ? casesRes.value : []);
        setUnassignedSessions(scratchRes.status === 'fulfilled' ? scratchRes.value : []);
        setWorkspaceStatus(statusRes.status === 'fulfilled' ? statusRes.value : null);
        setSourceFiles(
          sourcesRes.status === 'fulfilled'
            ? sourcesRes.value.files.map((f) => f.rel_path)
            : [],
        );

        if (casesRes.status === 'rejected') {
          setWorkspaceError(
            casesRes.reason instanceof Error ? casesRes.reason.message : '加载病例列表失败',
          );
        }
      } catch (err) {
        if (seq !== connectSeqRef.current) return;
        const isIncompatible =
          err instanceof ApiError && err.code === 'contract_mismatch';
        const message =
          err instanceof Error ? err.message : '无法连接到后端服务';
        setHealth(null);
        setProviderConfig(null);
        setWorkspaceStatus(null);
        setSourceFiles([]);
        setCases([]);
        setUnassignedSessions([]);
        setConnectionStatus('offline');
        setConnectionError({ message, isIncompatible });
      }
    },
    [dispatch],
  );

  useEffect(() => {
    void connectToBackend(baseUrl);
  }, [baseUrl, connectToBackend]);

  const reconnect = useCallback(
    (nextRawUrl: string) => {
      const saved = persistBaseUrl(nextRawUrl);
      if (saved === baseUrl) {
        void connectToBackend(saved);
      } else {
        setBaseUrl(saved);
      }
    },
    [baseUrl, connectToBackend],
  );

  const loadBranchContext = useCallback(
    async (
      detail: CaseDetail,
      branchName: string,
      branchHeadOid: string | null,
      seq: number,
      targetBaseUrl: string,
    ) => {
      const scope: SessionScope =
        branchName === 'main'
          ? { case_id: detail.case_id }
          : { case_id: detail.case_id, branch: branchName };

      const sessions = await listSessions(scope, targetBaseUrl);
      if (seq !== caseSeqRef.current) return;

      activeBranchRef.current = branchName;
      setActiveBranch(branchName);
      setBranchSessions(sessions);

      const threadKey = makeCaseThreadKey(detail.case_id, branchName, null);
      dispatch({ type: 'SET_ACTIVE_THREAD', threadKey, sessionId: null });
      dispatch({
        type: 'SET_THREAD_BRANCH_HEAD',
        threadKey,
        branchHead: branchHeadOid,
      });
    },
    [dispatch],
  );

  const selectCase = useCallback(
    async (caseId: string) => {
      const seq = ++caseSeqRef.current;
      activeCaseIdRef.current = caseId;
      setActiveCaseId(caseId);
      setLoadingCase(true);
      setWorkspaceError(null);
      setLastMergeNotice((prev) => (prev && prev.caseId === caseId ? prev : null));

      try {
        const detail = await getCase(caseId, baseUrl);
        if (seq !== caseSeqRef.current || activeCaseIdRef.current !== caseId) return;

        setActiveCaseDetail(detail);
        const picked = pickDefaultWorkBranch(detail.branches);
        setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

        const targetBranch = picked.branch ? picked.branch.name : 'main';
        const targetHead = picked.branch ? picked.branch.head_oid : detail.main_head;
        await loadBranchContext(detail, targetBranch, targetHead, seq, baseUrl);
      } catch (err) {
        if (seq !== caseSeqRef.current) return;
        setWorkspaceError(err instanceof Error ? err.message : '加载病例详情失败');
      } finally {
        if (seq === caseSeqRef.current) {
          setLoadingCase(false);
        }
      }
    },
    [baseUrl, loadBranchContext],
  );

  const selectBranch = useCallback(
    async (branchName: string) => {
      if (!activeCaseDetail) return;
      const caseId = activeCaseDetail.case_id;
      const seq = ++caseSeqRef.current;
      setLoadingCase(true);
      setWorkspaceError(null);

      try {
        const matched = activeCaseDetail.branches.find((b) => b.name === branchName);
        const headOid =
          matched?.head_oid ?? (branchName === 'main' ? activeCaseDetail.main_head : null);
        await loadBranchContext(activeCaseDetail, branchName, headOid, seq, baseUrl);
        if (activeCaseIdRef.current !== caseId) return;
      } catch (err) {
        if (seq !== caseSeqRef.current) return;
        setWorkspaceError(err instanceof Error ? err.message : '切换草稿分支失败');
      } finally {
        if (seq === caseSeqRef.current) {
          setLoadingCase(false);
        }
      }
    },
    [activeCaseDetail, baseUrl, loadBranchContext],
  );

  const createNewCase = useCallback(
    async (name: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return { ok: false, error: '请输入病例名称' };
      }

      try {
        const created = await createCase(trimmed, baseUrl);
        const freshCases = await listCases(baseUrl).catch(() => null);
        if (freshCases) {
          setCases(freshCases);
        } else {
          setCases((prev) => [created, ...prev.filter((c) => c.case_id !== created.case_id)]);
        }
        await selectCase(created.case_id);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '新建病例失败',
        };
      }
    },
    [baseUrl, selectCase],
  );

  const createNewWorkBranch = useCallback(
    async (
      customName?: string,
      explicitCaseId?: string,
    ): Promise<{ ok: boolean; error?: string }> => {
      const targetCaseId = explicitCaseId ?? activeCaseIdRef.current;
      if (!targetCaseId) {
        return { ok: false, error: '请先选择病例' };
      }
      const targetName =
        typeof customName === 'string' && customName.trim().length > 0
          ? customName.trim()
          : makeDraftBranchName();

      try {
        const created = await createBranch(targetCaseId, targetName, baseUrl);
        const detail = await getCase(targetCaseId, baseUrl);
        if (activeCaseIdRef.current !== targetCaseId) {
          return { ok: true };
        }
        setActiveCaseDetail(detail);
        const picked = pickDefaultWorkBranch(detail.branches);
        setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

        const seq = ++caseSeqRef.current;
        await loadBranchContext(detail, created.name, created.head_oid, seq, baseUrl);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '创建草稿失败',
        };
      }
    },
    [baseUrl, loadBranchContext],
  );

  const startNewDraftInCase = useCallback(
    async (caseId: string): Promise<{ ok: boolean; error?: string }> => {
      activeCaseIdRef.current = caseId;
      setActiveCaseId(caseId);
      setWorkspaceError(null);
      return createNewWorkBranch(undefined, caseId);
    },
    [createNewWorkBranch],
  );

  const deleteWorkBranch = useCallback(
    async (branchName: string): Promise<{ ok: boolean; error?: string }> => {
      const targetCaseId = activeCaseIdRef.current;
      if (!targetCaseId) {
        return { ok: false, error: '请先选择病例' };
      }
      if (!branchName || branchName === 'main') {
        return { ok: false, error: '不能删除正式病历' };
      }

      try {
        await deleteBranch(targetCaseId, branchName, baseUrl);
        const freshDetail = await getCase(targetCaseId, baseUrl);
        if (activeCaseIdRef.current !== targetCaseId) {
          return { ok: true };
        }
        setActiveCaseDetail(freshDetail);
        const picked = pickDefaultWorkBranch(freshDetail.branches);
        setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

        if (activeBranch === branchName) {
          const nextBranch = picked.branch ? picked.branch.name : 'main';
          const nextHead = picked.branch ? picked.branch.head_oid : freshDetail.main_head;
          const seq = ++caseSeqRef.current;
          await loadBranchContext(freshDetail, nextBranch, nextHead, seq, baseUrl);
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '删除草稿失败',
        };
      }
    },
    [activeBranch, baseUrl, loadBranchContext],
  );

  const startNewUnassignedSession = useCallback(() => {
    caseSeqRef.current += 1;
    activeCaseIdRef.current = null;
    activeBranchRef.current = null;
    setActiveCaseId(null);
    setActiveCaseDetail(null);
    setActiveBranch(null);
    setHasMultipleWorkBranches(false);
    setBranchSessions([]);
    setWorkspaceError(null);
    setLastMergeNotice(null);
    const key = makeUnassignedThreadKey(null);
    const existing = threadsRef.current[key];
    if (existing && !existing.activeStream && (existing.messages.length > 0 || existing.sessionId)) {
      dispatch({ type: 'RESET_THREAD_MESSAGES', threadKey: key });
    }
    dispatch({
      type: 'SET_ACTIVE_THREAD',
      threadKey: key,
      sessionId: null,
    });
  }, [dispatch]);

  const ensureWorkBranchForSend = useCallback(
    async (
      caseId: string,
    ): Promise<{ branch: BranchInfo; threadKey: string }> => {
      const branchName = makeDraftBranchName();
      const created = await createBranch(caseId, branchName, baseUrl);
      const threadKey = makeCaseThreadKey(caseId, created.name, null);

      if (activeCaseIdRef.current === caseId) {
        activeBranchRef.current = created.name;
        setActiveBranch(created.name);
        setBranchSessions([]);
        setActiveCaseDetail((prev) => {
          if (!prev || prev.case_id !== caseId) return prev;
          const nextBranches = [
            ...prev.branches.filter((b) => b.name !== created.name),
            created,
          ];
          const picked = pickDefaultWorkBranch(nextBranches);
          setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);
          return { ...prev, branches: nextBranches };
        });
      }

      dispatch({ type: 'SET_ACTIVE_THREAD', threadKey, sessionId: null });
      dispatch({
        type: 'SET_THREAD_BRANCH_HEAD',
        threadKey,
        branchHead: created.head_oid,
      });

      return { branch: created, threadKey };
    },
    [baseUrl, dispatch],
  );

  const registerSessionId = useCallback(
    (sessionId: string, scope?: { caseId: string; branch: string }) => {
      if (!sessionId) return;
      if (scope) {
        if (activeCaseIdRef.current === scope.caseId && activeBranchRef.current === scope.branch) {
          setBranchSessions((prev) => (prev.includes(sessionId) ? prev : [sessionId, ...prev]));
        }
      } else {
        setUnassignedSessions((prev) => (prev.includes(sessionId) ? prev : [sessionId, ...prev]));
      }
    },
    [],
  );

  const selectSession = useCallback(
    async (sessionId: string, scope?: { caseId: string; branch: string }) => {
      const seq = ++sessionSeqRef.current;
      let threadKey: string;
      let apiScope: SessionScope | undefined;

      if (scope) {
        threadKey = makeCaseThreadKey(scope.caseId, scope.branch, sessionId);
        apiScope =
          scope.branch === 'main'
            ? { case_id: scope.caseId }
            : { case_id: scope.caseId, branch: scope.branch };
      } else {
        caseSeqRef.current += 1;
        activeCaseIdRef.current = null;
        activeBranchRef.current = null;
        setActiveCaseId(null);
        setActiveCaseDetail(null);
        setActiveBranch(null);
        setHasMultipleWorkBranches(false);
        setBranchSessions([]);
        setLastMergeNotice(null);
        threadKey = makeUnassignedThreadKey(sessionId);
        apiScope = undefined;
      }

      dispatch({ type: 'SET_ACTIVE_THREAD', threadKey, sessionId });

      // Preserve live streaming messages if this thread is already streaming
      if (threadsRef.current[threadKey]?.activeStream) {
        return;
      }

      try {
        const [detail, restored] = await Promise.all([
          getSession(sessionId, apiScope, baseUrl),
          restoreSession(sessionId, apiScope, baseUrl).catch(() => null),
        ]);
        if (seq !== sessionSeqRef.current) return;

        const records =
          restored && restored.records.length > 0 ? restored.records : detail.records;

        dispatch({
          type: 'HYDRATE_RESTORED_SESSION',
          threadKey,
          sessionId,
          records,
        });

        const summary = summarizeRecords(records);
        if (summary) {
          const cacheKey = getSessionCacheKey(sessionId, scope?.caseId, scope?.branch);
          setSessionSummaries((prev) => ({ ...prev, [cacheKey]: summary }));
        }
      } catch (err) {
        if (seq !== sessionSeqRef.current) return;
        setWorkspaceError(err instanceof Error ? err.message : '读取会话记录失败');
      }
    },
    [baseUrl, dispatch],
  );

  const handleMergeSucceeded = useCallback(
    async (params: {
      caseId: string;
      branchName: string;
      threadKey: string;
      receiptId: string;
      subject: string;
      clinicalKind: ClinicalKind;
      occurredAt: string;
      confirmedBy?: string;
      confirmedAt: string;
      verifiedSummary: string;
      correctsCommit: string | null;
      sessionRef: string;
      outcome: MergeOutcome;
    }) => {
      const convergeThreadKey = params.outcome.branch_deleted
        ? makeCaseThreadKey(params.caseId, 'main', null)
        : undefined;

      dispatch({
        type: 'RECORD_MERGE_SUCCESS',
        threadKey: params.threadKey,
        receiptId: params.receiptId,
        subject: params.subject,
        clinicalKind: params.clinicalKind,
        occurredAt: params.occurredAt,
        confirmedBy: params.confirmedBy,
        confirmedAt: params.confirmedAt,
        verifiedSummary: params.verifiedSummary,
        correctsCommit: params.correctsCommit,
        sessionRef: params.sessionRef,
        mergeCommitOid: params.outcome.merge_commit_oid,
        mergedBranchOid: params.outcome.merged_branch_oid,
        previousMainOid: params.outcome.previous_main_oid,
        reportSha256: params.outcome.report.report_sha256,
        branchName: params.branchName,
        convergeThreadKey,
      });

      setLastMergeNotice({
        caseId: params.caseId,
        subject: params.subject,
        occurredAt: params.occurredAt,
        shortOid: params.outcome.merge_commit_oid.slice(0, 8),
      });

      if (params.outcome.branch_deleted && activeCaseIdRef.current === params.caseId) {
        activeBranchRef.current = 'main';
        setActiveBranch('main');
      }

      try {
        const [freshDetail, freshCases] = await Promise.all([
          getCase(params.caseId, baseUrl),
          listCases(baseUrl).catch(() => null),
        ]);
        if (freshCases) {
          setCases(freshCases);
        }
        // Guard against race if user switched to another case while awaiting getCase.
        if (activeCaseIdRef.current === params.caseId) {
          setActiveCaseDetail(freshDetail);
          const picked = pickDefaultWorkBranch(freshDetail.branches);
          setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

          if (params.outcome.branch_deleted) {
            const mainSessions = await listSessions({ case_id: params.caseId }, baseUrl).catch(
              () => [],
            );
            if (activeCaseIdRef.current === params.caseId) {
              setBranchSessions(mainSessions);
            }
          }
        }
      } catch (err) {
        if (activeCaseIdRef.current === params.caseId) {
          setWorkspaceError(err instanceof Error ? err.message : '刷新病例状态失败');
        }
      }
    },
    [baseUrl, dispatch],
  );

  const refreshProviderAndHealth = useCallback(async () => {
    const [healthRes, configRes, statusRes] = await Promise.allSettled([
      checkHealth(baseUrl),
      getProviderConfig(baseUrl),
      getWorkspaceStatus(baseUrl),
    ]);
    if (healthRes.status === 'fulfilled') setHealth(healthRes.value);
    if (configRes.status === 'fulfilled') setProviderConfig(configRes.value);
    if (statusRes.status === 'fulfilled') setWorkspaceStatus(statusRes.value);
  }, [baseUrl]);

  const refreshWorkspaceStatus = useCallback(async () => {
    try {
      const next = await getWorkspaceStatus(baseUrl);
      setWorkspaceStatus(next);
    } catch {
      // Non-fatal: keep existing workspace status
    }
  }, [baseUrl]);

  const refreshSourceFiles = useCallback(async () => {
    try {
      const res = await listSources(baseUrl);
      setSourceFiles(res.files.map((f) => f.rel_path));
    } catch {
      // Non-fatal: keep existing source file list
    }
  }, [baseUrl]);

  const isReadOnlyNoKey = Boolean(
    health &&
      providerConfig &&
      (providerConfig.provider || health.provider) !== 'mock' &&
      providerConfig.has_api_key === false,
  );

  return {
    baseUrl,
    connectionStatus,
    connectionError,
    health,
    providerConfig,
    workspaceStatus,
    sourceFiles,
    isReadOnlyNoKey,
    cases,
    unassignedSessions,
    activeCaseId,
    activeCaseDetail,
    activeBranch,
    hasMultipleWorkBranches,
    branchSessions,
    sessionSummaries,
    lastMergeNotice,
    dismissLastMergeNotice: () => setLastMergeNotice(null),
    loadingCase,
    workspaceError,
    reconnect,
    refreshProviderAndHealth,
    refreshWorkspaceStatus,
    refreshSourceFiles,
    selectCase,
    selectBranch,
    createNewCase,
    createNewWorkBranch,
    startNewDraftInCase,
    deleteWorkBranch,
    ensureWorkBranchForSend,
    registerSessionId,
    startNewUnassignedSession,
    selectSession,
    handleMergeSucceeded,
    getSessionSummary: (sessionId: string, caseId?: string, branch?: string) =>
      sessionSummaries[getSessionCacheKey(sessionId, caseId, branch)] ?? null,
  };
}
