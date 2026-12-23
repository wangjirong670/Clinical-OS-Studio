import {
  AlertTriangle,
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FolderOpen,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  RefreshCw,
  Settings,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { DEFAULT_BASE_URL, isInsecureRemoteHttp } from '../../config/connection';
import { isMacDesktop } from '../../desktop/bridge';
import { normalizeProviderKind } from '../../transport/client';
import { getLedgerDisplayName } from '../../transport/ledgers';
import type { CaseSummary, HealthResponse } from '../../transport/types';
import {
  loadSessionMetaMap,
  makeSessionMetaKey,
  setSessionCustomTitle,
  setSessionPinned,
  sortSessionsWithPins,
  type SessionMetaEntry,
} from './sessionMeta';
import type { ConnectionStatus, SessionActionTarget } from './useWorkspaceController';

function formatSidebarProviderLabel(
  provider: string | undefined,
  connectionStatus: ConnectionStatus,
): string {
  if (!provider) {
    return connectionStatus === 'connecting' ? '连接中…' : '未连接';
  }
  switch (normalizeProviderKind(provider)) {
    case 'openai-chat':
      return 'OpenAI 兼容';
    case 'openai-responses':
      return 'OpenAI Responses';
    case 'anthropic-messages':
      return 'Anthropic';
    case 'mock':
      return 'Mock';
  }
}

export interface LeftSidebarProps {
  collapsed: boolean;
  onCollapse: () => void;
  cases: CaseSummary[];
  unassignedSessions: string[];
  activeCaseId: string | null;
  activeBranch: string | null;
  branchSessions: string[];
  activeSessionId: string | null;
  loadingCase: boolean;
  baseUrl: string;
  connectionStatus: ConnectionStatus;
  health: HealthResponse | null;
  getSessionSummary: (sessionId: string, caseId?: string, branch?: string) => string | null;
  onStartNewSession: () => void;
  onStartNewDraftInCase?: (caseId: string) => void;
  onSelectCase: (caseId: string) => void;
  onCreateCase: (name: string) => Promise<{ ok: boolean; error?: string }>;
  onSelectSession: (sessionId: string, scope?: { caseId: string; branch: string }) => void;
  onDeleteSessions?: (
    targets: SessionActionTarget[],
  ) => Promise<{ ok: boolean; deletedCount: number; error?: string }>;
  onExportSessions?: (targets: SessionActionTarget[]) => Promise<{ ok: boolean; error?: string }>;
  onReconnect: (nextUrl: string) => void;
  onOpenSourcesMounts?: () => void;
  onOpenPlugins?: () => void;
  onOpenSettings?: () => void;
}

interface SessionMenuState {
  x: number;
  y: number;
  target: SessionActionTarget;
}

export function LeftSidebar({
  collapsed,
  onCollapse,
  cases,
  unassignedSessions,
  activeCaseId,
  activeBranch,
  branchSessions,
  activeSessionId,
  loadingCase,
  baseUrl,
  connectionStatus,
  health,
  getSessionSummary,
  onStartNewSession,
  onStartNewDraftInCase,
  onSelectCase,
  onCreateCase,
  onSelectSession,
  onDeleteSessions,
  onExportSessions,
  onReconnect,
  onOpenSourcesMounts,
  onOpenPlugins,
  onOpenSettings,
}: LeftSidebarProps) {
  const branding = getBrandingConfig();
  const macDesktop = isMacDesktop();
  const [creatingCase, setCreatingCase] = useState(false);
  const [newCaseName, setNewCaseName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [submittingCase, setSubmittingCase] = useState(false);
  const [collapsedCaseIds, setCollapsedCaseIds] = useState<Record<string, boolean>>({});
  const prevActiveCaseIdRef = useRef<string | null>(activeCaseId);

  useEffect(() => {
    if (activeCaseId && activeCaseId !== prevActiveCaseIdRef.current) {
      setCollapsedCaseIds((prev) => {
        if (!prev[activeCaseId]) return prev;
        const next = { ...prev };
        delete next[activeCaseId];
        return next;
      });
    }
    prevActiveCaseIdRef.current = activeCaseId;
  }, [activeCaseId]);

  const [sessionMetaMap, setSessionMetaMap] = useState<Record<string, SessionMetaEntry>>(() =>
    loadSessionMetaMap(),
  );
  const [contextMenu, setContextMenu] = useState<SessionMenuState | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedSessionMap, setSelectedSessionMap] = useState<Record<string, SessionActionTarget>>(
    {},
  );
  const [confirmDeleteTargets, setConfirmDeleteTargets] = useState<SessionActionTarget[] | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [actionHint, setActionHint] = useState<string | null>(null);

  const [connPopoverOpen, setConnPopoverOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const popoverRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftUrl(baseUrl);
  }, [baseUrl]);

  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!actionHint) return;
    const timer = window.setTimeout(() => setActionHint(null), 2600);
    return () => window.clearTimeout(timer);
  }, [actionHint]);

  const sortedUnassignedSessions = useMemo(
    () => sortSessionsWithPins(unassignedSessions, sessionMetaMap),
    [unassignedSessions, sessionMetaMap],
  );

  const sortedBranchSessions = useMemo(
    () =>
      activeCaseId && activeBranch
        ? sortSessionsWithPins(branchSessions, sessionMetaMap, {
            caseId: activeCaseId,
            branch: activeBranch,
          })
        : branchSessions,
    [activeBranch, activeCaseId, branchSessions, sessionMetaMap],
  );

  const selectedTargets = useMemo(
    () => Object.values(selectedSessionMap),
    [selectedSessionMap],
  );

  const resolveSessionLabel = (
    sessionId: string,
    scope?: { caseId: string; branch: string },
  ): string => {
    const meta = sessionMetaMap[makeSessionMetaKey(sessionId, scope)];
    if (meta?.title) return meta.title;
    return getSessionSummary(sessionId, scope?.caseId, scope?.branch) ?? sessionId;
  };

  const openSessionContextMenu = (
    e: ReactMouseEvent,
    target: SessionActionTarget,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 176;
    const menuHeight = 224;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = Math.max(8, Math.min(e.clientX, vw - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, vh - menuHeight - 8));
    setContextMenu({ x, y, target });
  };

  const renderCaseRow = (item: CaseSummary) => {
    const isActive = item.ledger_id === activeCaseId;
    const isExpanded = isActive && !collapsedCaseIds[item.ledger_id];
    const displayLabel = getLedgerDisplayName(item);
    const hasAlias = Boolean(item.display_name?.trim() && item.display_name.trim() !== item.name);

    const handleCaseRowClick = () => {
      if (isActive) {
        setCollapsedCaseIds((prev) => ({
          ...prev,
          [item.ledger_id]: !prev[item.ledger_id],
        }));
        return;
      }
      setCollapsedCaseIds((prev) => {
        if (!prev[item.ledger_id]) return prev;
        const next = { ...prev };
        delete next[item.ledger_id];
        return next;
      });
      onSelectCase(item.ledger_id);
    };

    return (
      <li key={item.ledger_id}>
        <div
          className="group relative flex items-center gap-0.5"
          style={{
            backgroundColor: isActive ? 'var(--bg-selection)' : 'transparent',
            borderRadius: 'var(--radius-sm)',
            boxShadow: isActive ? 'inset 2px 0 0 var(--accent)' : 'none',
          }}
        >
          <button
            type="button"
            aria-expanded={isExpanded}
            title={hasAlias ? `${displayLabel}（目录：${item.name}）` : item.name}
            onClick={handleCaseRowClick}
            className="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-primary)',
              fontWeight: isActive ? 500 : 400,
              paddingBlock: 'var(--space-sidebar-row-y)',
              fontSize: 'var(--font-size-sidebar)',
            }}
          >
            {isExpanded ? (
              <ChevronDown
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--ink-muted)' }}
                aria-hidden="true"
              />
            ) : (
              <ChevronRight
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--ink-muted)' }}
                aria-hidden="true"
              />
            )}
            <FolderOpen
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--ink-secondary)' }}
              aria-hidden="true"
            />
            <span className="truncate">{displayLabel}</span>
          </button>
        </div>

        {isExpanded && activeBranch && (
          <div className="mt-0.5 space-y-0.5 pl-6 pr-1">
            {onStartNewDraftInCase && (
              <button
                type="button"
                onClick={() => onStartNewDraftInCase(item.ledger_id)}
                className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>开新草稿对话</span>
              </button>
            )}

            {loadingCase ? (
              <p
                className="px-2 py-1 text-[11px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                加载分支会话…
              </p>
            ) : sortedBranchSessions.length === 0 ? (
              <p
                className="px-2 py-1 text-[11px]"
                style={{ color: 'var(--ink-muted)' }}
              >
                当前草稿暂无会话
              </p>
            ) : (
              sortedBranchSessions.map((sid) =>
                renderSessionRow(sid, { caseId: item.ledger_id, branch: activeBranch }, true),
              )
            )}
          </div>
        )}
      </li>
    );
  };

  const toggleSelectTarget = (target: SessionActionTarget) => {
    const key = makeSessionMetaKey(target.sessionId, target.scope);
    setSelectedSessionMap((prev) => {
      const next = { ...prev };
      if (key in next) {
        delete next[key];
      } else {
        next[key] = target;
      }
      return next;
    });
  };

  const enterMultiSelectWith = (target?: SessionActionTarget) => {
    setMultiSelectMode(true);
    if (target) {
      const key = makeSessionMetaKey(target.sessionId, target.scope);
      setSelectedSessionMap((prev) => ({ ...prev, [key]: target }));
    }
  };

  const exitMultiSelect = () => {
    setMultiSelectMode(false);
    setSelectedSessionMap({});
    setConfirmDeleteTargets(null);
  };

  const startRename = (target: SessionActionTarget) => {
    const key = makeSessionMetaKey(target.sessionId, target.scope);
    setRenamingKey(key);
    setRenameDraft(resolveSessionLabel(target.sessionId, target.scope));
    setContextMenu(null);
  };

  const commitRename = (target: SessionActionTarget) => {
    const nextMap = setSessionCustomTitle(target.sessionId, renameDraft, target.scope);
    setSessionMetaMap(nextMap);
    setRenamingKey(null);
  };

  const handleTogglePin = (target: SessionActionTarget) => {
    const key = makeSessionMetaKey(target.sessionId, target.scope);
    const currentlyPinned = Boolean(sessionMetaMap[key]?.pinned);
    setSessionMetaMap(setSessionPinned(target.sessionId, !currentlyPinned, target.scope));
    setContextMenu(null);
  };

  const handleCopySessionId = async (sessionId: string) => {
    setContextMenu(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(sessionId);
        setActionHint('已复制会话 ID');
      }
    } catch {
      setActionHint('复制失败，请手动复制');
    }
  };

  const handleExportTargets = async (targets: SessionActionTarget[]) => {
    setContextMenu(null);
    if (!onExportSessions || targets.length === 0) return;
    const res = await onExportSessions(targets);
    if (res.ok) {
      setActionHint(targets.length === 1 ? '已导出会话 Markdown' : `已导出 ${targets.length} 条会话`);
    }
  };

  const handleBatchPin = () => {
    if (selectedTargets.length === 0) return;
    let nextMap = sessionMetaMap;
    const allPinned = selectedTargets.every(
      (t) => nextMap[makeSessionMetaKey(t.sessionId, t.scope)]?.pinned,
    );
    for (const target of selectedTargets) {
      nextMap = setSessionPinned(target.sessionId, !allPinned, target.scope);
    }
    setSessionMetaMap(nextMap);
    setActionHint(allPinned ? '已取消置顶所选会话' : `已置顶 ${selectedTargets.length} 条会话`);
  };

  const handleExecuteDelete = async () => {
    if (!confirmDeleteTargets || !onDeleteSessions || deleting) return;
    setDeleting(true);
    const res = await onDeleteSessions(confirmDeleteTargets);
    setDeleting(false);
    setConfirmDeleteTargets(null);
    if (res.ok) {
      setSessionMetaMap(loadSessionMetaMap());
      setActionHint(`已删除 ${res.deletedCount} 条会话`);
      if (multiSelectMode) {
        exitMultiSelect();
      }
    } else if (res.error) {
      setActionHint(res.error);
    }
  };

  const renderSessionRow = (
    sid: string,
    scope?: { caseId: string; branch: string },
    compactCaseChild = false,
  ) => {
    const metaKey = makeSessionMetaKey(sid, scope);
    const isPinned = Boolean(sessionMetaMap[metaKey]?.pinned);
    const label = resolveSessionLabel(sid, scope);
    const target: SessionActionTarget = { sessionId: sid, label, scope };
    const isActive = scope
      ? activeCaseId === scope.caseId && activeBranch === scope.branch && activeSessionId === sid
      : activeCaseId === null && activeSessionId === sid;
    const isChecked = metaKey in selectedSessionMap;
    const isRenaming = renamingKey === metaKey;

    if (isRenaming) {
      return (
        <form
          key={sid}
          onSubmit={(e) => {
            e.preventDefault();
            commitRename(target);
          }}
          className="px-1 py-0.5"
        >
          <input
            type="text"
            aria-label="重命名会话"
            value={renameDraft}
            autoFocus
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(target)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setRenamingKey(null);
              }
            }}
            className="w-full px-2 py-1 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-primary)',
            }}
          />
        </form>
      );
    }

    return (
      <div
        key={sid}
        onContextMenu={(e) => openSessionContextMenu(e, target)}
        className="group relative flex items-center gap-1"
        style={{
          backgroundColor: isChecked || isActive ? 'var(--bg-selection)' : 'transparent',
          borderRadius: 'var(--radius-sm)',
          boxShadow: isActive ? 'inset 2px 0 0 var(--accent)' : 'none',
        }}
      >
        {multiSelectMode && (
          <button
            type="button"
            role="checkbox"
            aria-checked={isChecked}
            aria-label={`选择会话 ${label}`}
            onClick={() => toggleSelectTarget(target)}
            className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: isChecked ? 'var(--ink-primary)' : 'var(--ink-muted)' }}
          >
            {isChecked ? (
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            if (multiSelectMode || e.ctrlKey || e.metaKey) {
              if (!multiSelectMode) {
                enterMultiSelectWith(target);
              } else {
                toggleSelectTarget(target);
              }
              return;
            }
            onSelectSession(sid, scope);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            borderRadius: 'var(--radius-sm)',
            color: isActive ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            paddingBlock: compactCaseChild ? '4px' : 'var(--space-sidebar-row-y)',
            fontSize: compactCaseChild ? '11px' : 'var(--font-size-sidebar)',
          }}
          title={sid}
        >
          {isPinned && (
            <Pin
              className="h-3 w-3 shrink-0"
              style={{ color: 'var(--ink-muted)' }}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{label}</span>
        </button>

        {!multiSelectMode && (
          <button
            type="button"
            aria-label={`会话 ${label} 更多操作`}
            title="更多操作（或右键点击）"
            onClick={(e) => openSessionContextMenu(e, target)}
            className="mr-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-[var(--bg-hover)] focus:opacity-100 group-hover:opacity-100"
            style={{ color: 'var(--ink-muted)' }}
          >
            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };

  useEffect(() => {
    if (!connPopoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setConnPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConnPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [connPopoverOpen]);

  if (collapsed) {
    return null;
  }

  const handleCreateCaseSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingCase) return;
    setSubmittingCase(true);
    setCreateError(null);
    const result = await onCreateCase(newCaseName);
    setSubmittingCase(false);
    if (result.ok) {
      setNewCaseName('');
      setCreatingCase(false);
    } else {
      setCreateError(result.error ?? '新建病例失败');
    }
  };

  const handleReconnectSubmit = (e: FormEvent) => {
    e.preventDefault();
    onReconnect(draftUrl || DEFAULT_BASE_URL);
    setConnPopoverOpen(false);
  };

  const insecureHttp = isInsecureRemoteHttp(draftUrl);
  const modelLabel = health?.model_display_name || health?.model || '未连接';
  const providerLabel = formatSidebarProviderLabel(health?.provider, connectionStatus);
  const capsuleTitle = health?.provider
    ? `${modelLabel} · ${providerLabel}（${health.provider}）`
    : `${modelLabel} · ${providerLabel}`;

  return (
    <aside
      aria-label="左侧工作区导航"
      className="flex h-full shrink-0 flex-col select-none"
      style={{
        width: 'var(--sidebar-width)',
        backgroundColor: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-subtle)',
      }}
    >
      {/* Top brand logo slot + collapse button */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-3"
        style={{
          height: 'var(--topbar-height)',
          ...(macDesktop ? { paddingLeft: '76px', paddingTop: '4px' } : null),
        }}
        data-tauri-drag-region={macDesktop ? '' : undefined}
      >
        <div
          data-slot="sidebar-logo"
          data-tauri-drag-region={macDesktop ? '' : undefined}
          aria-label={branding.appName}
          className="flex min-w-0 flex-1 items-center gap-2"
        >
          {branding.logoUrl && branding.logoDarkUrl ? (
            <>
              <img
                src={branding.logoUrl}
                alt={branding.appName}
                draggable={false}
                className="brand-logo-light h-7 max-w-[136px] select-none object-contain"
              />
              <img
                src={branding.logoDarkUrl}
                alt={branding.appName}
                draggable={false}
                className="brand-logo-dark h-7 max-w-[136px] select-none object-contain"
              />
            </>
          ) : branding.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.appName}
              draggable={false}
              className="h-7 max-w-[136px] select-none object-contain"
            />
          ) : (
            <div className="h-6 w-24 shrink-0" aria-hidden="true" />
          )}
        </div>

        <button
          type="button"
          onClick={onCollapse}
          aria-label="收起侧边栏"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary actions: new session + knowledge base + plugins */}
      <div className="flex shrink-0 flex-col gap-1 px-2.5 pb-2">
        <button
          type="button"
          onClick={onStartNewSession}
          className="flex w-full items-center gap-2 px-2.5 font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-primary)',
            paddingBlock: 'var(--space-sidebar-row-y)',
            fontSize: 'var(--font-size-sidebar)',
          }}
        >
          <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>+ 新会话</span>
        </button>

        {(onOpenSourcesMounts || onOpenPlugins) && (
          <nav aria-label="工作台快捷入口" className="flex flex-col gap-0.5 pt-0.5">
            {onOpenSourcesMounts && (
              <button
                type="button"
                onClick={onOpenSourcesMounts}
                aria-label="知识库"
                title="知识库挂载"
                className="flex w-full items-center gap-2 px-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-secondary)',
                  paddingBlock: 'var(--space-sidebar-row-y)',
                  fontSize: 'var(--font-size-sidebar)',
                }}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>知识库</span>
              </button>
            )}
            {onOpenPlugins && (
              <button
                type="button"
                onClick={onOpenPlugins}
                aria-label="插件"
                title="插件与技能（只读）"
                className="flex w-full items-center gap-2 px-2.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-secondary)',
                  paddingBlock: 'var(--space-sidebar-row-y)',
                  fontSize: 'var(--font-size-sidebar)',
                }}
              >
                <Puzzle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>插件</span>
              </button>
            )}
          </nav>
        )}
      </div>

      {/* Scrollable workspace sections */}
      <div
        className="flex flex-1 flex-col overflow-y-auto px-2.5"
        style={{ gap: 'var(--space-section-gap)', paddingBlock: 'var(--space-row-gap)' }}
      >
        {/* Cases section */}
        <section aria-label="病例工作区">
          <div className="mb-1 flex items-center justify-between px-1.5">
            <h2
              className="text-[11px] font-medium tracking-wide"
              style={{ color: 'var(--ink-muted)' }}
            >
              病例工作区
            </h2>
            <button
              type="button"
              onClick={() => {
                setCreatingCase((v) => !v);
                setCreateError(null);
              }}
              aria-label="新建病例"
              title="新建病例"
              className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--ink-muted)' }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {creatingCase && (
            <form
              onSubmit={(e) => void handleCreateCaseSubmit(e)}
              className="mb-2 space-y-1.5 p-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <input
                type="text"
                value={newCaseName}
                onChange={(e) => setNewCaseName(e.target.value)}
                placeholder="输入病例名称"
                aria-label="新病例名称"
                autoFocus
                className="w-full px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-primary)',
                }}
              />
              {createError && (
                <p className="text-[11px]" style={{ color: 'var(--color-fail)' }}>
                  {createError}
                </p>
              )}
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingCase(false);
                    setNewCaseName('');
                    setCreateError(null);
                  }}
                  className="px-2 py-1 text-[11px]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingCase}
                  className="px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--ink-primary)',
                    color: 'var(--bg-elevated)',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  {submittingCase ? '创建中…' : '创建'}
                </button>
              </div>
            </form>
          )}

          {cases.length === 0 ? (
            <p className="px-2 py-1.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
              暂无病例
            </p>
          ) : (
            <ul className="space-y-0.5">{cases.map(renderCaseRow)}</ul>
          )}
        </section>

        {/* Unassigned scratch sessions */}
        <section aria-label="未分组 (纯问答)">
          <div className="mb-1 flex items-center justify-between px-1.5">
            <h2
              className="text-[11px] font-medium tracking-wide"
              style={{ color: 'var(--ink-muted)' }}
            >
              未分组 (纯问答)
            </h2>
            {(sortedUnassignedSessions.length > 0 || sortedBranchSessions.length > 0) && (
              <button
                type="button"
                onClick={() => (multiSelectMode ? exitMultiSelect() : setMultiSelectMode(true))}
                aria-pressed={multiSelectMode}
                className="rounded px-1.5 py-0.5 text-[10px] transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  color: multiSelectMode ? 'var(--ink-primary)' : 'var(--ink-muted)',
                  backgroundColor: multiSelectMode ? 'var(--bg-selection)' : 'transparent',
                }}
              >
                {multiSelectMode ? '完成' : '多选'}
              </button>
            )}
          </div>

          {sortedUnassignedSessions.length === 0 ? (
            <p className="px-2 py-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
              暂无纯问答记录
            </p>
          ) : (
            <ul className="space-y-0.5">
              {sortedUnassignedSessions.map((sid) => (
                <li key={sid}>{renderSessionRow(sid, undefined, false)}</li>
              ))}
            </ul>
          )}
        </section>

      </div>

      {/* Transient non-blocking feedback hint */}
      {actionHint && (
        <div
          role="status"
          className="mx-2.5 mb-1.5 px-2.5 py-1.5 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-secondary)',
          }}
        >
          {actionHint}
        </div>
      )}

      {/* Confirm delete inline bar */}
      {confirmDeleteTargets && confirmDeleteTargets.length > 0 && (
        <div
          role="alertdialog"
          aria-label="确认删除会话"
          className="mx-2.5 mb-1.5 space-y-2 p-2.5 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-primary)',
          }}
        >
          <p className="leading-snug">
            确认删除{confirmDeleteTargets.length === 1 ? '这条会话' : `选中的 ${confirmDeleteTargets.length} 条会话`}？仅删除仓外对话记录，不影响正式病历。
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDeleteTargets(null)}
              className="px-2 py-1 text-[11px]"
              style={{ color: 'var(--ink-muted)' }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleExecuteDelete()}
              className="px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
              style={{
                backgroundColor: 'var(--color-fail)',
                color: 'var(--ink-on-accent)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              {deleting ? '删除中…' : '确认删除'}
            </button>
          </div>
        </div>
      )}

      {/* Batch multi-select toolbar */}
      {multiSelectMode && (
        <div
          role="toolbar"
          aria-label="会话批量操作"
          className="mx-2.5 mb-1.5 space-y-1.5 p-2 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <div className="flex items-center justify-between">
            <span style={{ color: 'var(--ink-secondary)' }}>已选 {selectedTargets.length} 项</span>
            <button
              type="button"
              onClick={exitMultiSelect}
              className="text-[11px]"
              style={{ color: 'var(--ink-muted)' }}
            >
              取消
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={selectedTargets.length === 0}
              onClick={handleBatchPin}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-secondary)',
              }}
            >
              <Pin className="h-3 w-3" aria-hidden="true" />
              <span>置顶</span>
            </button>
            {onExportSessions && (
              <button
                type="button"
                disabled={selectedTargets.length === 0}
                onClick={() => void handleExportTargets(selectedTargets)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>导出</span>
              </button>
            )}
            {onDeleteSessions && (
              <button
                type="button"
                disabled={selectedTargets.length === 0}
                onClick={() => setConfirmDeleteTargets(selectedTargets)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
                style={{
                  border: '1px solid var(--color-fail-border)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--color-fail)',
                }}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>删除</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Session right-click / overflow context menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="会话操作菜单"
          className="fixed z-50 w-44 p-1 text-xs"
          style={{
            left: `${contextMenu.x}px`,
            top: `${contextMenu.y}px`,
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-popover)',
            color: 'var(--ink-primary)',
            transformOrigin: 'top left',
            animation: 'paper-menu-in 120ms var(--ease-out)',
          }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => startRename(contextMenu.target)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>重命名</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleTogglePin(contextMenu.target)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            {sessionMetaMap[
              makeSessionMetaKey(contextMenu.target.sessionId, contextMenu.target.scope)
            ]?.pinned ? (
              <>
                <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>取消置顶</span>
              </>
            ) : (
              <>
                <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                <span>置顶当前会话</span>
              </>
            )}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => void handleCopySessionId(contextMenu.target.sessionId)}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>复制会话 ID</span>
          </button>

          {onExportSessions && (
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleExportTargets([contextMenu.target])}
              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>导出 Markdown</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const t = contextMenu.target;
              setContextMenu(null);
              enterMultiSelectWith(t);
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>多选会话</span>
          </button>

          {onDeleteSessions && (
            <>
              <div className="my-1 h-px" style={{ backgroundColor: 'var(--border-subtle)' }} />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const t = contextMenu.target;
                  setContextMenu(null);
                  setConfirmDeleteTargets([t]);
                }}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                style={{ borderRadius: 'var(--radius-sm)', color: 'var(--color-fail)' }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>删除</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Bottom hairline + neutral connection capsule & settings entry */}
      <div
        ref={popoverRef}
        className="relative flex shrink-0 items-stretch gap-1.5 px-2.5"
        style={{
          borderTop: '1px solid var(--border-hairline)',
          paddingBlock: 'var(--space-row-gap)',
        }}
      >
        <button
          type="button"
          onClick={() => setConnPopoverOpen((v) => !v)}
          aria-expanded={connPopoverOpen}
          aria-haspopup="dialog"
          aria-label="连接状态与服务地址"
          title={capsuleTitle}
          className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-border)]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <span
            data-testid="sidebar-connection-dot"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor:
                connectionStatus === 'online'
                  ? 'var(--ink-secondary)'
                  : 'var(--ink-muted)',
              border:
                connectionStatus === 'online'
                  ? 'none'
                  : '1px solid var(--ink-muted)',
            }}
            aria-hidden="true"
          />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className="truncate text-xs font-medium leading-tight"
              style={{ color: 'var(--ink-primary)' }}
            >
              {modelLabel}
            </span>
            <span
              className="truncate text-[10.5px] leading-tight"
              style={{ color: 'var(--ink-muted)' }}
            >
              {providerLabel}
            </span>
          </span>
        </button>

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="设置"
            title="设置"
            className="flex w-9 shrink-0 items-center justify-center transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-border)]"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-secondary)',
            }}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}

        {connPopoverOpen && (
          <div
            role="dialog"
            aria-label="服务地址设置"
            className="absolute bottom-full left-2.5 z-30 mb-2 w-72 p-3"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-md)',
              boxShadow: 'var(--shadow-popover)',
            }}
          >
            <form onSubmit={handleReconnectSubmit} className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="sidebar-base-url"
                  className="block text-xs font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  服务地址
                </label>
                <input
                  id="sidebar-base-url"
                  type="url"
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                    fontFamily: 'var(--font-mono)',
                  }}
                />
              </div>

              {insecureHttp && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-2.5 py-2 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--color-unverified-bg)',
                    border: '1px solid var(--color-unverified-border)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--color-unverified)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>非本机明文 http:// 地址存在传输暴露风险。</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                {draftUrl.trim() !== DEFAULT_BASE_URL ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftUrl(DEFAULT_BASE_URL);
                      onReconnect(DEFAULT_BASE_URL);
                      setConnPopoverOpen(false);
                    }}
                    className="text-[11px]"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    恢复本机默认
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--ink-primary)',
                    color: 'var(--bg-elevated)',
                    borderRadius: 'var(--radius-sm)',
                  }}
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  重新连接
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </aside>
  );
}
