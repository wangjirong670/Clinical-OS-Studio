import { AlertTriangle, FileCheck2, PanelLeftOpen, X } from 'lucide-react';
import { useState } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { useActiveThread } from '../../state/store';
import { ChatStream } from '../chat';
import { Composer } from '../composer';
import { ReviewPanel } from '../review';
import { BranchSwitcher } from './BranchSwitcher';
import { ConnectionCard } from './ConnectionCard';
import { LeftSidebar } from './LeftSidebar';
import { RightDrawer } from './RightDrawer';
import { useWorkspaceController } from './useWorkspaceController';

function formatLockAge(ageSecs: number): string {
  if (!Number.isFinite(ageSecs) || ageSecs < 60) {
    return `${Math.max(0, Math.round(ageSecs))} 秒`;
  }
  const mins = Math.floor(ageSecs / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  return `${hours} 小时`;
}

export function AppShell() {
  const ws = useWorkspaceController();
  const activeThread = useActiveThread();
  const branding = getBrandingConfig();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reviewRefreshNonce, setReviewRefreshNonce] = useState(0);

  if (ws.connectionStatus === 'connecting' && !ws.health) {
    return (
      <main
        className="flex min-h-full items-center justify-center px-6 py-12"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-muted)' }}
      >
        <p className="text-sm">正在连接 {branding.appName} 服务…</p>
      </main>
    );
  }

  if (ws.connectionStatus === 'offline') {
    return (
      <ConnectionCard
        baseUrl={ws.baseUrl}
        errorInfo={ws.connectionError}
        connecting={false}
        onReconnect={ws.reconnect}
      />
    );
  }

  const isCaseContext = ws.activeCaseId !== null && ws.activeCaseDetail !== null;
  const activeTitle = isCaseContext
    ? ws.activeCaseDetail!.name
    : activeThread.sessionId
      ? ws.getSessionSummary(activeThread.sessionId) ?? activeThread.sessionId
      : '未分组 · 纯问答';

  const monotonicity = isCaseContext ? ws.activeCaseDetail!.main_monotonicity : null;
  const hasExternalRewrite = monotonicity?.status === 'external_rewrite_detected';
  const staleLocks = isCaseContext && Array.isArray(ws.activeCaseDetail!.stale_locks)
    ? ws.activeCaseDetail!.stale_locks
    : [];

  const showLastMergeNotice = Boolean(
    isCaseContext &&
      ws.lastMergeNotice &&
      ws.lastMergeNotice.caseId === ws.activeCaseId &&
      ws.activeBranch !== 'main',
  );

  const hasNotices =
    ws.isReadOnlyNoKey ||
    Boolean(ws.workspaceError) ||
    hasExternalRewrite ||
    staleLocks.length > 0 ||
    showLastMergeNotice;

  return (
    <div
      className="flex h-full w-full overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      <LeftSidebar
        collapsed={sidebarCollapsed}
        onCollapse={() => setSidebarCollapsed(true)}
        cases={ws.cases}
        unassignedSessions={ws.unassignedSessions}
        activeCaseId={ws.activeCaseId}
        activeBranch={ws.activeBranch}
        branchSessions={ws.branchSessions}
        activeSessionId={activeThread.sessionId}
        loadingCase={ws.loadingCase}
        baseUrl={ws.baseUrl}
        connectionStatus={ws.connectionStatus}
        health={ws.health}
        getSessionSummary={ws.getSessionSummary}
        onStartNewSession={() => {
          ws.startNewUnassignedSession();
          setDrawerOpen(false);
        }}
        onStartNewDraftInCase={(caseId) => {
          void ws.startNewDraftInCase(caseId);
        }}
        onSelectCase={(caseId) => {
          void ws.selectCase(caseId);
        }}
        onCreateCase={ws.createNewCase}
        onSelectSession={(sid, scope) => {
          if (!scope) {
            setDrawerOpen(false);
          }
          void ws.selectSession(sid, scope);
        }}
        onReconnect={ws.reconnect}
      />

      {/* Centered focused main column */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Seamless frameless topbar */}
        <header className="flex h-12 shrink-0 items-center justify-between px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                aria-label="展开侧边栏"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <h1
              className="truncate text-sm font-medium"
              style={{ color: 'var(--ink-primary)' }}
            >
              {activeTitle}
            </h1>

            {isCaseContext && ws.activeBranch && (
              <BranchSwitcher
                activeBranch={ws.activeBranch}
                branches={ws.activeCaseDetail!.branches}
                hasMultipleWorkBranches={ws.hasMultipleWorkBranches}
                onSelectBranch={(br) => void ws.selectBranch(br)}
                onCreateWorkBranch={(name) => ws.createNewWorkBranch(name)}
                onDeleteWorkBranch={(name) => ws.deleteWorkBranch(name)}
              />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={!isCaseContext}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((v) => !v)}
              title={isCaseContext ? '打开或收起审阅抽屉' : '请先选择一个病例后再审阅'}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              style={{
                backgroundColor: drawerOpen ? 'var(--bg-selection)' : 'transparent',
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-primary)',
              }}
            >
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>审阅</span>
            </button>
          </div>
        </header>

        {/* Non-blocking status notices */}
        {hasNotices && (
          <div className="shrink-0 px-6 pt-2">
            <div className="mx-auto w-full max-w-[var(--reader-max-width)] space-y-2">
              {ws.isReadOnlyNoKey && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--color-unverified-bg)',
                    border: '1px solid var(--color-unverified-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-unverified)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    当前模型服务未配置 API Key，已进入只读浏览模式。可在本机设置对应环境变量（如
                    {' '}DEEPSEEK_API_KEY / OPENAI_API_KEY）或在服务配置文件中补充密钥后重启服务；当前仍可浏览病例工作区、切换草稿并打开「审阅」核对记录。
                  </span>
                </div>
              )}

              {hasExternalRewrite && monotonicity && (
                <div
                  role="alert"
                  data-testid="external-rewrite-warning"
                  className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--color-unverified-bg)',
                    border: '1px solid var(--color-unverified-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-unverified)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    检测到正式病历可能被外部程序改写，请先核对历史记录与当前内容后再继续确认·留痕。
                    {monotonicity.warning ? `（${monotonicity.warning}）` : ''}
                  </span>
                </div>
              )}

              {staleLocks.length > 0 && (
                <div
                  role="status"
                  data-testid="stale-locks-warning"
                  className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--color-unverified-bg)',
                    border: '1px solid var(--color-unverified-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-unverified)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <div className="space-y-1">
                    <p className="font-medium">
                      检测到 {staleLocks.length} 个残留锁文件（不阻止浏览或继续操作）
                    </p>
                    <ul className="space-y-0.5 text-[11px]">
                      {staleLocks.map((lock, idx) => (
                        <li key={lock.path ?? idx}>
                          <span style={{ fontFamily: 'var(--font-mono)' }}>{lock.path}</span>
                          {typeof lock.age_secs === 'number' && `（滞留 ${formatLockAge(lock.age_secs)}）`}
                          {lock.guidance ? `：${lock.guidance}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {showLastMergeNotice && ws.lastMergeNotice && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <span className="truncate">
                    上次留痕已写入正式病历：{ws.lastMergeNotice.subject}（{ws.lastMergeNotice.shortOid}）
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void ws.selectBranch('main')}
                      className="underline underline-offset-2 hover:text-[var(--ink-primary)]"
                    >
                      查看回执
                    </button>
                    <button
                      type="button"
                      aria-label="关闭上次留痕提示"
                      onClick={ws.dismissLastMergeNotice}
                      className="rounded p-0.5 hover:bg-[var(--bg-hover)]"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}

              {ws.workspaceError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--color-fail-bg)',
                    border: '1px solid var(--color-fail-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-fail)',
                  }}
                >
                  {ws.workspaceError}
                </div>
              )}
            </div>
          </div>
        )}

        <ChatStream
          threadKey={activeThread.key}
          messages={activeThread.messages}
          baseUrl={ws.baseUrl}
          provider={ws.health?.provider}
          modelName={ws.health?.model_display_name || ws.health?.model}
          caseName={isCaseContext ? ws.activeCaseDetail!.name : null}
          activeBranch={ws.activeBranch}
          sessionId={activeThread.sessionId}
          mainFilesCount={ws.activeCaseDetail?.main_files.length ?? 0}
          mainHistoryCount={ws.activeCaseDetail?.main_history.length ?? 0}
          onOpenReview={
            isCaseContext
              ? () => {
                  setDrawerOpen(true);
                  setReviewRefreshNonce((n) => n + 1);
                }
              : undefined
          }
        />

        <div data-slot="composer-anchor" className="shrink-0 px-6 pb-4 pt-1">
          <Composer
            baseUrl={ws.baseUrl}
            activeCaseId={ws.activeCaseId}
            activeBranch={ws.activeBranch}
            provider={ws.health?.provider}
            inputModalities={ws.health?.input_modalities}
            modelName={ws.health?.model_display_name || ws.health?.model}
            contextWindowTokens={
              ws.providerConfig?.context_window_tokens ?? ws.health?.context_window_tokens
            }
            autoCompactPercent={
              ws.providerConfig?.auto_compact_percent ?? ws.health?.auto_compact_percent ?? 80
            }
            disabledReadOnly={ws.isReadOnlyNoKey}
            onEnsureWorkBranch={ws.ensureWorkBranchForSend}
            onSessionRegistered={ws.registerSessionId}
          />
        </div>
      </main>

      <RightDrawer
        open={drawerOpen && isCaseContext}
        caseName={ws.activeCaseDetail?.name ?? null}
        branchName={ws.activeBranch}
        onClose={() => setDrawerOpen(false)}
      >
        <ReviewPanel
          open={drawerOpen && isCaseContext}
          baseUrl={ws.baseUrl}
          caseId={ws.activeCaseId}
          branchName={ws.activeBranch}
          refreshNonce={reviewRefreshNonce}
          onRequestClose={() => setDrawerOpen(false)}
          onMergeSucceeded={async (params) => {
            setDrawerOpen(false);
            await ws.handleMergeSucceeded(params);
          }}
        />
      </RightDrawer>
    </div>
  );
}
