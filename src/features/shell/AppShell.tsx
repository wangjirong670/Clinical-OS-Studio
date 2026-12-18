import { AlertTriangle, FileCheck2, PanelLeftOpen } from 'lucide-react';
import { useState } from 'react';
import { formatBranchHumanLabel } from '../../state/branching';
import { useActiveThread } from '../../state/store';
import { BranchSwitcher } from './BranchSwitcher';
import { ConnectionCard } from './ConnectionCard';
import { LeftSidebar } from './LeftSidebar';
import { RightDrawer } from './RightDrawer';
import { useWorkspaceController } from './useWorkspaceController';

export function AppShell() {
  const ws = useWorkspaceController();
  const activeThread = useActiveThread();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (ws.connectionStatus === 'connecting' && !ws.health) {
    return (
      <main
        className="flex min-h-full items-center justify-center px-6 py-12"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-muted)' }}
      >
        <p className="text-sm">正在连接 Clinical-OS 服务…</p>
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
                onCreateWorkBranch={ws.createNewWorkBranch}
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

        {/* Scrollable centered paper stage */}
        <div className="flex-1 overflow-y-auto px-6 pb-10 pt-2">
          <div className="mx-auto w-full max-w-[var(--reader-max-width)] space-y-6">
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
                  当前模型服务未配置 API Key，已进入只读浏览模式：您仍可浏览病例工作区、切换分支并打开「审阅」核对记录。
                </span>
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

            {/* Empty / ready paper welcome stage (S4/S5 will mount ChatStream & Composer here) */}
            <section
              aria-label="主工作台画布"
              className="py-12"
            >
              {isCaseContext ? (
                <div className="space-y-3">
                  <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
                    病例工作区 · {ws.activeBranch ? formatBranchHumanLabel(ws.activeBranch) : ''}
                  </p>
                  <h2 className="text-xl font-medium" style={{ color: 'var(--ink-primary)' }}>
                    {ws.activeCaseDetail!.name}
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {activeThread.sessionId
                      ? `已载入会话 ${activeThread.sessionId}（共 ${activeThread.messages.length} 条记录）。`
                      : '已准备就绪，可直接开始围绕当前草稿分支的临床对话。'}
                  </p>
                  <p className="tabular-nums text-xs" style={{ color: 'var(--ink-muted)' }}>
                    正式病历文件 {ws.activeCaseDetail!.main_files.length} 个 · 历史提交{' '}
                    {ws.activeCaseDetail!.main_history.length} 条
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
                    Clinical-OS Studio
                  </p>
                  <h2 className="text-xl font-medium" style={{ color: 'var(--ink-primary)' }}>
                    {activeThread.sessionId ? '纯问答会话已载入' : '开始一次临床问答或病例推演'}
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {activeThread.sessionId
                      ? `当前为未分组纯问答会话 ${activeThread.sessionId}（共 ${activeThread.messages.length} 条记录），不会写入任何正式病历账本。`
                      : '当前处于未分组纯问答模式；也可从左侧选择或新建病例，在隔离的草稿分支中推进诊疗记录与「确认·留痕」。'}
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      <RightDrawer
        open={drawerOpen && isCaseContext}
        caseName={ws.activeCaseDetail?.name ?? null}
        branchName={ws.activeBranch}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
