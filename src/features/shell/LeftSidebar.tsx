import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  MessageSquarePlus,
  PanelLeftClose,
  Plus,
  Puzzle,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { DEFAULT_BASE_URL, isInsecureRemoteHttp } from '../../config/connection';
import { isMacDesktop } from '../../desktop/bridge';
import type { CaseSummary, HealthResponse } from '../../transport/types';
import type { ConnectionStatus } from './useWorkspaceController';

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
  onReconnect: (nextUrl: string) => void;
  onOpenSourcesMounts?: () => void;
  onOpenPlugins?: () => void;
  onOpenSettings?: () => void;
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

  const [connPopoverOpen, setConnPopoverOpen] = useState(false);
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftUrl(baseUrl);
  }, [baseUrl]);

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
  const providerLabel = health?.provider || '未连接';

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
          {branding.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.appName}
              className="h-6 max-w-[132px] object-contain"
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
            <ul className="space-y-0.5">
              {cases.map((item) => {
                const isActive = item.case_id === activeCaseId;
                return (
                  <li key={item.case_id}>
                    <button
                      type="button"
                      onClick={() => onSelectCase(item.case_id)}
                      className="flex w-full items-center gap-1.5 px-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: isActive ? 'var(--bg-selection)' : 'transparent',
                        borderRadius: 'var(--radius-sm)',
                        color: 'var(--ink-primary)',
                        fontWeight: isActive ? 500 : 400,
                        paddingBlock: 'var(--space-sidebar-row-y)',
                        fontSize: 'var(--font-size-sidebar)',
                      }}
                    >
                      {isActive ? (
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
                      <span className="truncate">{item.name}</span>
                    </button>

                    {isActive && activeBranch && (
                      <div className="mt-0.5 space-y-0.5 pl-6 pr-1">
                        {onStartNewDraftInCase && (
                          <button
                            type="button"
                            onClick={() => onStartNewDraftInCase(item.case_id)}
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
                        ) : branchSessions.length === 0 ? (
                          <p
                            className="px-2 py-1 text-[11px]"
                            style={{ color: 'var(--ink-muted)' }}
                          >
                            当前草稿暂无会话
                          </p>
                        ) : (
                          branchSessions.map((sid) => {
                            const selected = activeSessionId === sid;
                            const label =
                              getSessionSummary(sid, item.case_id, activeBranch) ?? sid;
                            return (
                              <button
                                key={sid}
                                type="button"
                                onClick={() =>
                                  onSelectSession(sid, {
                                    caseId: item.case_id,
                                    branch: activeBranch,
                                  })
                                }
                                className="block w-full truncate px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                                style={{
                                  backgroundColor: selected
                                    ? 'var(--bg-selection)'
                                    : 'transparent',
                                  borderRadius: 'var(--radius-sm)',
                                  color: selected
                                    ? 'var(--ink-primary)'
                                    : 'var(--ink-secondary)',
                                }}
                                title={sid}
                              >
                                {label}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Unassigned scratch sessions */}
        <section aria-label="未分组 (纯问答)">
          <h2
            className="mb-1 px-1.5 text-[11px] font-medium tracking-wide"
            style={{ color: 'var(--ink-muted)' }}
          >
            未分组 (纯问答)
          </h2>

          {unassignedSessions.length === 0 ? (
            <p className="px-2 py-1 text-xs" style={{ color: 'var(--ink-muted)' }}>
              暂无纯问答记录
            </p>
          ) : (
            <ul className="space-y-0.5">
              {unassignedSessions.map((sid) => {
                const selected = activeCaseId === null && activeSessionId === sid;
                const label = getSessionSummary(sid) ?? sid;
                return (
                  <li key={sid}>
                    <button
                      type="button"
                      onClick={() => onSelectSession(sid)}
                      className="block w-full truncate px-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: selected ? 'var(--bg-selection)' : 'transparent',
                        borderRadius: 'var(--radius-sm)',
                        color: selected ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                        paddingBlock: 'var(--space-sidebar-row-y)',
                        fontSize: 'var(--font-size-sidebar)',
                      }}
                      title={sid}
                    >
                      {label}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Bottom hairline + neutral connection capsule & settings entry */}
      <div
        ref={popoverRef}
        className="relative flex shrink-0 items-center gap-1.5 px-2.5"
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
          className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <span className="flex min-w-0 items-center gap-2">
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
            <span className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
              {modelLabel}
            </span>
          </span>
          <span
            className="shrink-0 text-[11px]"
            style={{ color: 'var(--ink-muted)' }}
          >
            {providerLabel}
          </span>
        </button>

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="设置"
            title="设置"
            className="flex h-8 w-8 shrink-0 items-center justify-center transition-colors hover:bg-[var(--bg-hover)]"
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
