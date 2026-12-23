import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearStoredBaseUrlOverride,
  getStoredBaseUrlOverride,
  persistBaseUrl,
  resolveBaseUrl,
} from '../../config/connection';
import {
  getManagedBackendStatus,
  installManagedBackend,
  isTauriDesktop,
  pickExecutableFile,
  restartManagedBackend,
  useLocalBackendBinary,
  type ManagedBackendStatus,
} from '../../desktop/bridge';
import { makeDraftBranchName, pickDefaultWorkBranch } from '../../state/branching';
import { useAppDispatch, useAppState } from '../../state/store';
import { isTempMountAlias } from '../../state/tempMounts';
import { makeCaseThreadKey, makeUnassignedThreadKey } from '../../state/types';
import {
  createBranch,
  createLedger,
  deleteBranch,
  getLedger,
  listLedgers,
} from '../../transport/ledgers';
import { ApiError, checkHealth } from '../../transport/client';
import { deleteSession, getSession, listSessions, restoreSession } from '../../transport/sessions';
import {
  getProviderConfig,
  getWorkspaceStatus,
  listSourceMounts,
  listSources,
  removeSourceMount,
} from '../../transport/sources';
import { activateProviderProfile, listProviderProfiles } from '../../transport/system';
import {
  formatTranscriptToMarkdown,
  makeSessionMetaKey,
  removeSessionMeta,
} from './sessionMeta';
import type {
  BranchInfo,
  CaseDetail,
  CaseSummary,
  ClinicalKind,
  HealthResponse,
  MergeOutcome,
  ProviderConfig,
  ProviderProfileView,
  SessionRecord,
  SessionScope,
  SourceMountsOverview,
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

export interface SessionActionTarget {
  sessionId: string;
  label?: string;
  scope?: { caseId: string; branch: string };
}

function summarizeRecords(records: SessionRecord[]): string | null {
  for (const rec of records) {
    if ((rec.type === 'user_message' || rec.type === 'user_msg') && typeof rec.content === 'string') {
      const cleaned = rec.content.replace(/\s+/g, ' ').trim();
      if (cleaned.length > 0) {
        return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
      }
    }
  }
  return null;
}

function getSessionCacheKey(sessionId: string, caseId?: string, branch?: string): string {
  return makeSessionMetaKey(
    sessionId,
    caseId ? { caseId, branch: branch ?? 'main' } : undefined,
  );
}

export function useWorkspaceController() {
  const dispatch = useAppDispatch();
  const appState = useAppState();
  const threadsRef = useRef(appState.threads);
  threadsRef.current = appState.threads;
  const activeThreadKeyRef = useRef(appState.activeThreadKey);
  activeThreadKeyRef.current = appState.activeThreadKey;

  const isDesktop = isTauriDesktop();
  const [baseUrl, setBaseUrl] = useState<string>(() => resolveBaseUrl());
  const baseUrlRef = useRef(baseUrl);
  baseUrlRef.current = baseUrl;
  const [managedBackend, setManagedBackend] = useState<ManagedBackendStatus | null>(null);
  const [usingManagedBackend, setUsingManagedBackend] = useState<boolean>(
    () => isDesktop && !getStoredBaseUrlOverride(),
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connecting');
  const [connectionError, setConnectionError] = useState<ConnectionErrorInfo | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [providerConfig, setProviderConfig] = useState<ProviderConfig | null>(null);
  const [providerProfiles, setProviderProfiles] = useState<ProviderProfileView[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatus | null>(null);
  const [sourceFiles, setSourceFiles] = useState<string[]>([]);
  const [sourceMounts, setSourceMounts] = useState<SourceMountsOverview | null>(null);

  const collectTrackedTempMountAliases = useCallback((): Set<string> => {
    const tracked = new Set<string>();
    for (const thread of Object.values(threadsRef.current)) {
      for (const m of thread.pendingTempMounts) {
        if (isTempMountAlias(m.alias)) tracked.add(m.alias);
      }
      for (const alias of thread.activeTempMountAliases) {
        if (isTempMountAlias(alias)) tracked.add(alias);
      }
    }
    return tracked;
  }, []);

  const applyServerMounts = useCallback(
    (overview: SourceMountsOverview) => {
      setSourceMounts(overview);
      dispatch({
        type: 'SYNC_TEMP_MOUNTS_WITH_SERVER',
        validAliases: overview.saved_mounts.map((m) => m.alias),
      });
    },
    [dispatch],
  );

  const refreshSourceMounts = useCallback(
    async (
      targetBaseUrl?: string,
      options?: { cleanupOrphans?: boolean },
    ): Promise<SourceMountsOverview | null> => {
      const url = targetBaseUrl ?? baseUrlRef.current;
      try {
        const res = await listSourceMounts(url);
        let latest = res.mounts;
        if (options?.cleanupOrphans) {
          const tracked = collectTrackedTempMountAliases();
          const orphans = latest.saved_mounts
            .map((m) => m.alias)
            .filter((alias) => isTempMountAlias(alias) && !tracked.has(alias));
          if (orphans.length > 0) {
            await Promise.allSettled(
              orphans.map((alias) => removeSourceMount(alias, url)),
            );
            const refreshed = await listSourceMounts(url).catch(() => null);
            if (refreshed) {
              latest = refreshed.mounts;
            } else {
              const orphanSet = new Set(orphans);
              latest = {
                ...latest,
                saved_mounts: latest.saved_mounts.filter((m) => !orphanSet.has(m.alias)),
              };
            }
          }
        }
        applyServerMounts(latest);
        return latest;
      } catch {
        return null;
      }
    },
    [applyServerMounts, collectTrackedTempMountAliases],
  );

  const cleanupTempMountAliases = useCallback(
    async (aliases: string[], targetBaseUrl?: string) => {
      const targets = Array.from(new Set(aliases.filter((a) => isTempMountAlias(a))));
      if (targets.length === 0) return;
      const url = targetBaseUrl ?? baseUrlRef.current;
      await Promise.allSettled(targets.map((alias) => removeSourceMount(alias, url)));
      await Promise.allSettled([
        refreshSourceMounts(url),
        listSources(url)
          .then((res) => setSourceFiles(res.files.map((f) => f.rel_path)))
          .catch(() => {}),
      ]);
    },
    [refreshSourceMounts],
  );

  const cleanupThreadTempMounts = useCallback(
    (threadKey: string, targetBaseUrl?: string) => {
      const thread = threadsRef.current[threadKey];
      if (!thread) return;
      const pendingAliases = thread.pendingTempMounts.map((m) => m.alias);
      const activeAliases = thread.activeTempMountAliases;
      const all = Array.from(new Set([...pendingAliases, ...activeAliases]));
      if (all.length === 0) return;
      if (pendingAliases.length > 0) {
        dispatch({ type: 'CLEAR_PENDING_TEMP_MOUNTS', threadKey });
      }
      if (activeAliases.length > 0) {
        dispatch({
          type: 'REMOVE_ACTIVE_TEMP_MOUNT_ALIASES',
          threadKey,
          aliases: activeAliases,
        });
      }
      void cleanupTempMountAliases(all, targetBaseUrl);
    },
    [cleanupTempMountAliases, dispatch],
  );

  const removeSourceMountAndSync = useCallback(
    async (alias: string) => {
      try {
        const res = await removeSourceMount(alias, baseUrlRef.current);
        applyServerMounts(res.mounts);
      } catch {
        await refreshSourceMounts(baseUrlRef.current);
      }
      try {
        const sourcesRes = await listSources(baseUrlRef.current);
        setSourceFiles(sourcesRes.files.map((f) => f.rel_path));
      } catch {
        // Non-fatal
      }
    },
    [applyServerMounts, refreshSourceMounts],
  );

  useEffect(() => {
    const handleBeforeUnload = () => {
      const tracked = collectTrackedTempMountAliases();
      if (tracked.size === 0) return;
      const url = baseUrlRef.current.replace(/\/+$/, '');
      for (const alias of tracked) {
        try {
          void fetch(`${url}/api/sources/mounts/${encodeURIComponent(alias)}`, {
            method: 'DELETE',
            keepalive: true,
          }).catch(() => {});
        } catch {
          // Best-effort unload cleanup
        }
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [collectTrackedTempMountAliases]);

  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [unassignedSessions, setUnassignedSessions] = useState<string[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [activeCaseDetail, setActiveCaseDetail] = useState<CaseDetail | null>(null);
  const [activeBranch, setActiveBranch] = useState<string | null>(null);
  const [hasMultipleWorkBranches, setHasMultipleWorkBranches] = useState(false);
  const [branchSessions, setBranchSessions] = useState<string[]>([]);
  const [sessionSummaries, setSessionSummaries] = useState<Record<string, string>>({});
  const fetchedSummaryKeysRef = useRef<Set<string>>(new Set());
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
        fetchedSummaryKeysRef.current.clear();
        setSessionSummaries({});
        setLastMergeNotice(null);
        dispatch({
          type: 'SET_ACTIVE_THREAD',
          threadKey: makeUnassignedThreadKey(null),
          sessionId: null,
        });

        const [configRes, profilesRes, casesRes, scratchRes, statusRes, sourcesRes] =
          await Promise.allSettled([
            getProviderConfig(targetBaseUrl),
            listProviderProfiles(targetBaseUrl),
            listLedgers(targetBaseUrl),
            listSessions(undefined, targetBaseUrl),
            getWorkspaceStatus(targetBaseUrl),
            listSources(targetBaseUrl),
          ]);

        if (seq !== connectSeqRef.current) return;

        if (
          casesRes.status === 'rejected' &&
          casesRes.reason instanceof ApiError &&
          casesRes.reason.status === 404
        ) {
          throw new ApiError({
            status: 404,
            code: 'contract_mismatch',
            error:
              '当前连接的后端未提供 /api/ledgers 接口（检测到旧版核心），请升级核心至 Clinical-OS v1.0.0+（LuoYin 内核）后再连接。',
          });
        }

        const nextConfig = configRes.status === 'fulfilled' ? configRes.value : null;
        setProviderConfig(nextConfig);
        if (profilesRes.status === 'fulfilled') {
          setProviderProfiles(profilesRes.value.profiles);
          setActiveProfileId(profilesRes.value.active_profile_id ?? null);
        } else {
          setProviderProfiles([]);
          setActiveProfileId(nextConfig?.active_profile_id ?? nextHealth.active_profile_id ?? null);
        }
        setCases(casesRes.status === 'fulfilled' ? casesRes.value : []);
        setUnassignedSessions(scratchRes.status === 'fulfilled' ? scratchRes.value : []);
        setWorkspaceStatus(statusRes.status === 'fulfilled' ? statusRes.value : null);
        setSourceFiles(
          sourcesRes.status === 'fulfilled'
            ? sourcesRes.value.files.map((f) => f.rel_path)
            : [],
        );
        void refreshSourceMounts(targetBaseUrl, { cleanupOrphans: true });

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
        setProviderProfiles([]);
        setActiveProfileId(null);
        setWorkspaceStatus(null);
        setSourceFiles([]);
        setSourceMounts(null);
        setCases([]);
        setUnassignedSessions([]);
        setConnectionStatus('offline');
        setConnectionError({ message, isIncompatible });
      }
    },
    [dispatch, refreshSourceMounts],
  );

  useEffect(() => {
    let cancelled = false;

    if (!isDesktop) {
      void connectToBackend(resolveBaseUrl());
      return () => {
        cancelled = true;
      };
    }

    const envUrl = (import.meta.env?.VITE_CLINICAL_OS_URL as string | undefined)?.trim();
    const hasExplicitOverride = Boolean(envUrl || getStoredBaseUrlOverride());

    void (async () => {
      try {
        const status = await getManagedBackendStatus();
        if (cancelled) return;
        setManagedBackend(status);

        if (hasExplicitOverride) {
          const target = resolveBaseUrl();
          setUsingManagedBackend(false);
          setBaseUrl(target);
          void connectToBackend(target);
          return;
        }

        setUsingManagedBackend(true);
        if (status.url) {
          // NEVER write dynamic desktop managed ports into localStorage.
          setBaseUrl(status.url);
          void connectToBackend(status.url);
        } else {
          setConnectionStatus('offline');
          setConnectionError({
            message: status.error || '本机托管服务未启动或未就绪',
            isIncompatible: false,
          });
        }
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : '读取本机托管服务状态失败';
        setManagedBackend({
          managed: false,
          url: null,
          pid: null,
          bin_path: null,
          error: message,
        });
        if (hasExplicitOverride) {
          const target = resolveBaseUrl();
          setUsingManagedBackend(false);
          setBaseUrl(target);
          void connectToBackend(target);
        } else {
          setUsingManagedBackend(true);
          setConnectionStatus('offline');
          setConnectionError({ message, isIncompatible: false });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [connectToBackend, isDesktop]);

  const reconnect = useCallback(
    (nextRawUrl: string) => {
      const saved = persistBaseUrl(nextRawUrl);
      setUsingManagedBackend(false);
      setBaseUrl(saved);
      void connectToBackend(saved);
    },
    [connectToBackend],
  );

  const useManagedBackend = useCallback(async () => {
    clearStoredBaseUrlOverride();
    if (!isDesktop) {
      const fallback = resolveBaseUrl();
      setUsingManagedBackend(false);
      setBaseUrl(fallback);
      void connectToBackend(fallback);
      return;
    }

    setConnectionStatus('connecting');
    setConnectionError(null);
    setUsingManagedBackend(true);
    try {
      const status = await getManagedBackendStatus();
      setManagedBackend(status);
      if (status.url) {
        setBaseUrl(status.url);
        void connectToBackend(status.url);
      } else {
        setConnectionStatus('offline');
        setConnectionError({
          message: status.error || '本机托管服务未启动或未就绪',
          isIncompatible: false,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '读取本机托管服务状态失败';
      setManagedBackend({
        managed: false,
        url: null,
        pid: null,
        bin_path: null,
        error: message,
      });
      setConnectionStatus('offline');
      setConnectionError({ message, isIncompatible: false });
    }
  }, [connectToBackend, isDesktop]);

  const restartLocalBackend = useCallback(async (): Promise<ManagedBackendStatus | null> => {
    if (!isDesktop) return null;
    const shouldFollowManaged = usingManagedBackend || !getStoredBaseUrlOverride();
    if (shouldFollowManaged) {
      setConnectionStatus('connecting');
      setConnectionError(null);
    }
    try {
      const status = await restartManagedBackend();
      setManagedBackend(status);
      if (shouldFollowManaged) {
        setUsingManagedBackend(true);
        if (status.url) {
          setBaseUrl(status.url);
          void connectToBackend(status.url);
        } else {
          setConnectionStatus('offline');
          setConnectionError({
            message: status.error || '重启本机托管服务失败',
            isIncompatible: false,
          });
        }
      }
      return status;
    } catch (err) {
      const message = err instanceof Error ? err.message : '重启本机托管服务失败';
      const failed: ManagedBackendStatus = {
        managed: false,
        url: null,
        pid: null,
        bin_path: null,
        error: message,
      };
      setManagedBackend(failed);
      if (shouldFollowManaged) {
        setUsingManagedBackend(true);
        setConnectionStatus('offline');
        setConnectionError({ message, isIncompatible: false });
      }
      return failed;
    }
  }, [connectToBackend, isDesktop, usingManagedBackend]);

  const applyManagedBackendResult = useCallback(
    (status: ManagedBackendStatus, fallbackError: string) => {
      setManagedBackend(status);
      setUsingManagedBackend(true);
      if (status.url) {
        clearStoredBaseUrlOverride();
        setBaseUrl(status.url);
        void connectToBackend(status.url);
      } else {
        setConnectionStatus('offline');
        setConnectionError({
          message: status.error || fallbackError,
          isIncompatible: false,
        });
      }
      return status;
    },
    [connectToBackend],
  );

  const installLocalBackend = useCallback(async (): Promise<ManagedBackendStatus | null> => {
    if (!isDesktop) return null;
    try {
      const status = await installManagedBackend();
      return applyManagedBackendResult(status, '下载并启动核心服务失败');
    } catch (err) {
      const message = err instanceof Error ? err.message : '下载并启动核心服务失败';
      return applyManagedBackendResult(
        { managed: false, url: null, pid: null, bin_path: null, error: message },
        message,
      );
    }
  }, [applyManagedBackendResult, isDesktop]);

  const selectLocalBackendBinary = useCallback(async (): Promise<ManagedBackendStatus | null> => {
    if (!isDesktop) return null;
    const picked = await pickExecutableFile('选择本机 clinical-os 可执行文件');
    if (!picked) return null;
    try {
      const status = await useLocalBackendBinary(picked);
      return applyManagedBackendResult(status, '启动所选本机核心失败');
    } catch (err) {
      const message = err instanceof Error ? err.message : '启动所选本机核心失败';
      return applyManagedBackendResult(
        { managed: false, url: null, pid: null, bin_path: null, error: message },
        message,
      );
    }
  }, [applyManagedBackendResult, isDesktop]);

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
          ? { ledger_id: detail.ledger_id }
          : { ledger_id: detail.ledger_id, branch: branchName };

      const sessions = await listSessions(scope, targetBaseUrl);
      if (seq !== caseSeqRef.current) return;

      activeBranchRef.current = branchName;
      setActiveBranch(branchName);
      setBranchSessions(sessions);

      const threadKey = makeCaseThreadKey(detail.ledger_id, branchName, null);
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
      if (caseId !== activeCaseIdRef.current) {
        cleanupThreadTempMounts(activeThreadKeyRef.current, baseUrl);
      }
      const seq = ++caseSeqRef.current;
      activeCaseIdRef.current = caseId;
      setActiveCaseId(caseId);
      setLoadingCase(true);
      setWorkspaceError(null);
      setLastMergeNotice((prev) => (prev && prev.caseId === caseId ? prev : null));

      try {
        const detail = await getLedger(caseId, baseUrl);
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
    [baseUrl, cleanupThreadTempMounts, loadBranchContext],
  );

  const selectBranch = useCallback(
    async (branchName: string) => {
      if (!activeCaseDetail) return;
      if (branchName !== activeBranchRef.current) {
        cleanupThreadTempMounts(activeThreadKeyRef.current, baseUrl);
      }
      const caseId = activeCaseDetail.ledger_id;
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
    [activeCaseDetail, baseUrl, cleanupThreadTempMounts, loadBranchContext],
  );

  const createNewCase = useCallback(
    async (name: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = name.trim();
      if (!trimmed) {
        return { ok: false, error: '请输入病例名称' };
      }

      try {
        const created = await createLedger(trimmed, baseUrl);
        const freshCases = await listLedgers(baseUrl).catch(() => null);
        if (freshCases) {
          setCases(freshCases);
        } else {
          setCases((prev) => [created, ...prev.filter((c) => c.ledger_id !== created.ledger_id)]);
        }
        await selectCase(created.ledger_id);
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
        const detail = await getLedger(targetCaseId, baseUrl);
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
        const freshDetail = await getLedger(targetCaseId, baseUrl);
        if (activeCaseIdRef.current !== targetCaseId) {
          return { ok: true };
        }
        setActiveCaseDetail(freshDetail);
        const picked = pickDefaultWorkBranch(freshDetail.branches);
        setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

        if (activeBranch === branchName) {
          cleanupThreadTempMounts(activeThreadKeyRef.current, baseUrl);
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
    [activeBranch, baseUrl, cleanupThreadTempMounts, loadBranchContext],
  );

  const startNewUnassignedSession = useCallback(() => {
    cleanupThreadTempMounts(activeThreadKeyRef.current, baseUrl);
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
  }, [baseUrl, cleanupThreadTempMounts, dispatch]);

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
          if (!prev || prev.ledger_id !== caseId) return prev;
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
            ? { ledger_id: scope.caseId }
            : { ledger_id: scope.caseId, branch: scope.branch };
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

      if (threadKey !== activeThreadKeyRef.current) {
        cleanupThreadTempMounts(activeThreadKeyRef.current, baseUrl);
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
    [baseUrl, cleanupThreadTempMounts, dispatch],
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
      const activeAliasesToCleanup = Array.from(
        new Set(threadsRef.current[params.threadKey]?.activeTempMountAliases ?? []),
      );
      if (activeAliasesToCleanup.length > 0) {
        dispatch({
          type: 'REMOVE_ACTIVE_TEMP_MOUNT_ALIASES',
          threadKey: params.threadKey,
          aliases: activeAliasesToCleanup,
        });
      }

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

      if (activeAliasesToCleanup.length > 0) {
        void cleanupTempMountAliases(activeAliasesToCleanup, baseUrl);
      }

      if (params.outcome.branch_deleted && activeCaseIdRef.current === params.caseId) {
        activeBranchRef.current = 'main';
        setActiveBranch('main');
      }

      try {
        const [freshDetail, freshCases] = await Promise.all([
          getLedger(params.caseId, baseUrl),
          listLedgers(baseUrl).catch(() => null),
        ]);
        if (freshCases) {
          setCases(freshCases);
        }
        // Guard against race if user switched to another case while awaiting getLedger.
        if (activeCaseIdRef.current === params.caseId) {
          setActiveCaseDetail(freshDetail);
          const picked = pickDefaultWorkBranch(freshDetail.branches);
          setHasMultipleWorkBranches(picked.hasMultipleWorkBranches);

          if (params.outcome.branch_deleted) {
            const mainSessions = await listSessions({ ledger_id: params.caseId }, baseUrl).catch(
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
    [baseUrl, cleanupTempMountAliases, dispatch],
  );

  const refreshProviderAndHealth = useCallback(async () => {
    const [healthRes, configRes, profilesRes, statusRes] = await Promise.allSettled([
      checkHealth(baseUrl),
      getProviderConfig(baseUrl),
      listProviderProfiles(baseUrl),
      getWorkspaceStatus(baseUrl),
    ]);
    if (healthRes.status === 'fulfilled') setHealth(healthRes.value);
    if (configRes.status === 'fulfilled') setProviderConfig(configRes.value);
    if (profilesRes.status === 'fulfilled') {
      setProviderProfiles(profilesRes.value.profiles);
      setActiveProfileId(profilesRes.value.active_profile_id ?? null);
    } else if (configRes.status === 'fulfilled') {
      setActiveProfileId(configRes.value.active_profile_id ?? null);
    } else if (healthRes.status === 'fulfilled') {
      setActiveProfileId(healthRes.value.active_profile_id ?? null);
    }
    if (statusRes.status === 'fulfilled') setWorkspaceStatus(statusRes.value);
  }, [baseUrl]);

  const switchProviderProfile = useCallback(
    async (
      profileId: string,
    ): Promise<{ ok: boolean; error?: string; code?: string; config?: ProviderConfig }> => {
      try {
        const updated = await activateProviderProfile(profileId, baseUrl);
        setProviderConfig(updated);
        setActiveProfileId(updated.active_profile_id ?? profileId);
        setHealth((prev) =>
          prev
            ? {
                ...prev,
                provider: updated.provider,
                model: updated.model,
                base_url: updated.base_url,
                model_display_name: updated.model_display_name,
                context_window_tokens: updated.context_window_tokens,
                auto_compact_percent: updated.auto_compact_percent,
                input_modalities: updated.input_modalities,
                reasoning_effort: updated.reasoning_effort ?? null,
                active_profile_id: updated.active_profile_id ?? profileId,
              }
            : prev,
        );
        void refreshProviderAndHealth();
        return { ok: true, config: updated };
      } catch (err) {
        const code = err instanceof ApiError ? err.code : undefined;
        const message = err instanceof Error ? err.message : '切换模型档案失败';
        return { ok: false, error: message, code };
      }
    },
    [baseUrl, refreshProviderAndHealth],
  );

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

  const deleteSessions = useCallback(
    async (
      targets: SessionActionTarget[],
    ): Promise<{ ok: boolean; deletedCount: number; error?: string }> => {
      if (targets.length === 0) return { ok: true, deletedCount: 0 };
      let deletedCount = 0;
      const deletedScratch = new Set<string>();
      const deletedCaseKeys = new Set<string>();
      let activeDeleted = false;

      for (const target of targets) {
        const threadKey = target.scope
          ? makeCaseThreadKey(target.scope.caseId, target.scope.branch, target.sessionId)
          : makeUnassignedThreadKey(target.sessionId);
        if (appState.threads[threadKey]?.activeStream) {
          return {
            ok: false,
            deletedCount,
            error: '该会话正在生成回复中，请先停止生成后再删除。',
          };
        }

        const apiScope: SessionScope | undefined = target.scope
          ? target.scope.branch === 'main'
            ? { ledger_id: target.scope.caseId }
            : { ledger_id: target.scope.caseId, branch: target.scope.branch }
          : undefined;
        try {
          await deleteSession(target.sessionId, apiScope, baseUrl);
          deletedCount += 1;
          removeSessionMeta(target.sessionId, target.scope);
          if (target.scope) {
            deletedCaseKeys.add(`${target.scope.caseId}:${target.scope.branch}:${target.sessionId}`);
            if (
              activeCaseIdRef.current === target.scope.caseId &&
              activeBranchRef.current === target.scope.branch &&
              appState.threads[appState.activeThreadKey]?.sessionId === target.sessionId
            ) {
              activeDeleted = true;
            }
          } else {
            deletedScratch.add(target.sessionId);
            if (
              activeCaseIdRef.current === null &&
              appState.threads[appState.activeThreadKey]?.sessionId === target.sessionId
            ) {
              activeDeleted = true;
            }
          }
        } catch (err) {
          if (err instanceof ApiError) {
            if (err.status === 409 || err.code === 'active_turn_conflict') {
              return {
                ok: false,
                deletedCount,
                error: '该会话正在生成回复中，请先停止生成后再删除。',
              };
            }
            if (err.status === 404 && err.code === 'session_not_found') {
              removeSessionMeta(target.sessionId, target.scope);
              if (target.scope) {
                deletedCaseKeys.add(`${target.scope.caseId}:${target.scope.branch}:${target.sessionId}`);
              } else {
                deletedScratch.add(target.sessionId);
              }
              continue;
            }
            if (err.status === 405 || (err.status === 404 && !err.code)) {
              const msg = '当前 clinical-os 后端版本暂不支持删除会话，请升级核心服务后再试。';
              return { ok: false, deletedCount, error: msg };
            }
          }
          const msg = err instanceof Error ? err.message : '删除会话失败';
          return { ok: false, deletedCount, error: msg };
        }
      }

      if (deletedScratch.size > 0) {
        setUnassignedSessions((prev) => prev.filter((id) => !deletedScratch.has(id)));
      }
      if (deletedCaseKeys.size > 0 && activeCaseIdRef.current && activeBranchRef.current) {
        const cid = activeCaseIdRef.current;
        const br = activeBranchRef.current;
        setBranchSessions((prev) => prev.filter((id) => !deletedCaseKeys.has(`${cid}:${br}:${id}`)));
      }
      if (activeDeleted) {
        if (activeCaseIdRef.current && activeBranchRef.current) {
          dispatch({
            type: 'SET_ACTIVE_THREAD',
            threadKey: makeCaseThreadKey(activeCaseIdRef.current, activeBranchRef.current, null),
            sessionId: null,
          });
        } else {
          dispatch({
            type: 'SET_ACTIVE_THREAD',
            threadKey: makeUnassignedThreadKey(null),
            sessionId: null,
          });
        }
      }
      return { ok: true, deletedCount };
    },
    [baseUrl, dispatch, appState.activeThreadKey, appState.threads],
  );

  const exportSessionsMarkdown = useCallback(
    async (targets: SessionActionTarget[]): Promise<{ ok: boolean; error?: string }> => {
      if (targets.length === 0) return { ok: true };
      try {
        const chunks: string[] = [];
        for (const target of targets) {
          const apiScope: SessionScope | undefined = target.scope
            ? target.scope.branch === 'main'
              ? { ledger_id: target.scope.caseId }
              : { ledger_id: target.scope.caseId, branch: target.scope.branch }
            : undefined;
          const detail = await getSession(target.sessionId, apiScope, baseUrl);
          chunks.push(
            formatTranscriptToMarkdown(
              target.label?.trim() || target.sessionId,
              target.sessionId,
              detail.records,
            ),
          );
        }
        const markdown = chunks.join('\n\n---\n\n');
        const safeSingleName =
          (targets[0]?.label?.trim() || targets[0]?.sessionId || 'session')
            .replace(/[\\/:*?"<>|]/g, '_')
            .slice(0, 48);
        const filename =
          targets.length === 1
            ? `${safeSingleName}.md`
            : `clinical-sessions-${new Date().toISOString().slice(0, 10)}.md`;

        if (typeof window !== 'undefined' && typeof Blob !== 'undefined' && URL.createObjectURL) {
          const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '导出会话失败';
        return { ok: false, error: msg };
      }
    },
    [baseUrl],
  );

  // Background low-concurrency prefetch of human-readable titles for sessions missing cached autoTitle.
  useEffect(() => {
    if (connectionStatus !== 'online') return;

    const pending: Array<{
      sessionId: string;
      scope?: { caseId: string; branch: string };
      cacheKey: string;
    }> = [];

    for (const sid of unassignedSessions) {
      const cacheKey = getSessionCacheKey(sid);
      if (!sessionSummaries[cacheKey] && !fetchedSummaryKeysRef.current.has(cacheKey)) {
        pending.push({ sessionId: sid, cacheKey });
      }
    }

    if (activeCaseId && activeBranch) {
      const scope = { caseId: activeCaseId, branch: activeBranch };
      for (const sid of branchSessions) {
        const cacheKey = getSessionCacheKey(sid, activeCaseId, activeBranch);
        if (!sessionSummaries[cacheKey] && !fetchedSummaryKeysRef.current.has(cacheKey)) {
          pending.push({ sessionId: sid, scope, cacheKey });
        }
      }
    }

    if (pending.length === 0) return;

    let cancelled = false;
    let cursor = 0;
    const CONCURRENCY = 3;

    const worker = async () => {
      while (!cancelled) {
        const idx = cursor++;
        const item = pending[idx];
        if (!item) return;
        fetchedSummaryKeysRef.current.add(item.cacheKey);

        const apiScope: SessionScope | undefined = item.scope
          ? item.scope.branch === 'main'
            ? { ledger_id: item.scope.caseId }
            : { ledger_id: item.scope.caseId, branch: item.scope.branch }
          : undefined;

        try {
          const detail = await getSession(item.sessionId, apiScope, baseUrl);
          if (cancelled) return;
          const summary = summarizeRecords(detail.records);
          if (summary) {
            setSessionSummaries((prev) =>
              prev[item.cacheKey] === summary ? prev : { ...prev, [item.cacheKey]: summary },
            );
          }
        } catch {
          // Non-fatal: leave raw sessionId fallback if backend endpoint is unavailable
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => worker());
    void Promise.allSettled(workers);

    return () => {
      cancelled = true;
    };
  }, [activeBranch, activeCaseId, baseUrl, branchSessions, connectionStatus, sessionSummaries, unassignedSessions]);

  const isReadOnlyNoKey = Boolean(
    health &&
      providerConfig &&
      (providerConfig.provider || health.provider) !== 'mock' &&
      providerConfig.has_api_key === false,
  );

  return {
    baseUrl,
    isDesktop,
    managedBackend,
    usingManagedBackend,
    connectionStatus,
    connectionError,
    health,
    providerConfig,
    providerProfiles,
    activeProfileId,
    workspaceStatus,
    sourceFiles,
    sourceMounts,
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
    useManagedBackend,
    restartLocalBackend,
    installLocalBackend,
    selectLocalBackendBinary,
    refreshProviderAndHealth,
    switchProviderProfile,
    refreshWorkspaceStatus,
    refreshSourceFiles,
    refreshSourceMounts,
    removeSourceMountAndSync,
    cleanupTempMountAliases,
    cleanupThreadTempMounts,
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
    deleteSessions,
    exportSessionsMarkdown,
    handleMergeSucceeded,
    getSessionSummary: (sessionId: string, caseId?: string, branch?: string) =>
      sessionSummaries[getSessionCacheKey(sessionId, caseId, branch)] ?? null,
  };
}
