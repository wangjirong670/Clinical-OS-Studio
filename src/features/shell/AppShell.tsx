import { AlertTriangle, Archive, ArchiveRestore, FileCheck2, PanelLeftOpen, Settings2, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { getPolicyConfig } from '../../config/policy';
import { isMacDesktop, pickDirectory } from '../../desktop/bridge';
import { useActiveThread } from '../../state/store';
import { getLedgerDisplayName } from '../../transport/ledgers';
import type { McpDiagnosticItem } from '../../transport/types';
import {
  SourceObservationPanel,
  TimelineLedgerPanel,
  type ObservationAttachmentItem,
  type SourceJumpTarget,
} from '../archive';
import { ChatStream } from '../chat';
import { Composer } from '../composer';
import {
  PluginsModal,
  ProviderSetupCard,
  SettingsModal,
  SourcesMountsModal,
} from '../infra';
import { ReviewPanel } from '../review';
import { BranchSwitcher } from './BranchSwitcher';
import { ConnectionCard } from './ConnectionCard';
import { LeftSidebar } from './LeftSidebar';
import { RightDrawer, type RightDrawerTab } from './RightDrawer';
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

function inferContentType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.md')) return 'text/markdown';
  if (lower.endsWith('.txt')) return 'text/plain';
  return 'application/octet-stream';
}

export function AppShell() {
  const ws = useWorkspaceController();
  const activeThread = useActiveThread();
  const branding = getBrandingConfig();
  const policy = getPolicyConfig();
  const macDesktop = isMacDesktop();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<RightDrawerTab>('review');
  const [reviewRefreshNonce, setReviewRefreshNonce] = useState(0);
  const [pendingCorrectionOid, setPendingCorrectionOid] = useState<string | null>(null);
  const [sourceJumpTarget, setSourceJumpTarget] = useState<SourceJumpTarget | null>(null);
  const jumpSeqRef = useRef(0);

  const [sourcesMountsOpen, setSourcesMountsOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsEditProfileId, setSettingsEditProfileId] = useState<string | null>(null);
  const [catalogRefreshNonce, setCatalogRefreshNonce] = useState(0);
  const [composerPrefill, setComposerPrefill] = useState<{
    text: string;
    requestId: number;
  } | null>(null);
  const prefillSeqRef = useRef(0);

  const openProviderSettings = (editProfileId?: string) => {
    setSettingsEditProfileId(editProfileId ?? null);
    setSettingsOpen(true);
  };

  const handleRefreshPluginsAndCatalog = async () => {
    await Promise.allSettled([ws.refreshWorkspaceStatus(), ws.refreshSourceFiles()]);
    setCatalogRefreshNonce((n) => n + 1);
  };

  const handleStartPluginAuthoring = (draftPrompt: string) => {
    setPluginsOpen(false);
    prefillSeqRef.current += 1;
    setComposerPrefill({
      text: draftPrompt,
      requestId: prefillSeqRef.current,
    });
  };

  const observationAttachments = useMemo<ObservationAttachmentItem[]>(() => {
    const seen = new Set<string>();
    const items: ObservationAttachmentItem[] = [];
    for (const msg of activeThread.messages) {
      if (msg.kind !== 'user' || !Array.isArray(msg.attachments)) continue;
      for (const att of msg.attachments) {
        if (!att.id || seen.has(att.id)) continue;
        seen.add(att.id);
        const filename = att.filename || att.id;
        items.push({
          id: att.id,
          filename,
          contentType: inferContentType(filename),
          createdAt: msg.timestamp,
          messageRole: 'user',
        });
      }
    }
    return items;
  }, [activeThread.messages]);

  const mcpDiagnostics = useMemo<McpDiagnosticItem[]>(() => {
    const warnings = ws.workspaceStatus?.mcp_warnings;
    if (!Array.isArray(warnings)) return [];
    return warnings
      .filter((message): message is string => typeof message === 'string' && message.trim().length > 0)
      .map((message) => ({
        path: 'mcp',
        source: 'runtime',
        server: null,
        message,
      }));
  }, [ws.workspaceStatus?.mcp_warnings]);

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
        isDesktop={ws.isDesktop}
        managedBackend={ws.managedBackend}
        onRestartLocalBackend={ws.isDesktop ? ws.restartLocalBackend : undefined}
        onInstallLocalBackend={ws.isDesktop ? ws.installLocalBackend : undefined}
        onSelectLocalBackendBinary={ws.isDesktop ? ws.selectLocalBackendBinary : undefined}
        onUseManagedBackend={ws.isDesktop ? ws.useManagedBackend : undefined}
      />
    );
  }

  const isCaseContext = ws.activeCaseId !== null && ws.activeCaseDetail !== null;
  const activeCaseDisplayName = isCaseContext
    ? getLedgerDisplayName(ws.activeCaseDetail!)
    : null;
  const isActiveCaseArchived = Boolean(isCaseContext && ws.activeCaseDetail!.archived);
  const activeTitle = isCaseContext
    ? activeCaseDisplayName!
    : activeThread.sessionId
      ? ws.getSessionSummary(activeThread.sessionId) ?? activeThread.sessionId
      : '未分组 · 纯问答';

  const monotonicity = isCaseContext ? ws.activeCaseDetail!.main_monotonicity : null;
  const hasExternalRewrite = monotonicity?.status === 'external_rewrite_detected';
  const staleLocks =
    isCaseContext && Array.isArray(ws.activeCaseDetail!.stale_locks)
      ? ws.activeCaseDetail!.stale_locks
      : [];

  const showLastMergeNotice = Boolean(
    isCaseContext &&
      ws.lastMergeNotice &&
      ws.lastMergeNotice.caseId === ws.activeCaseId &&
      ws.activeBranch !== 'main',
  );

  const showInlineColdStartSetup = Boolean(
    ws.isReadOnlyNoKey && !isCaseContext && activeThread.messages.length === 0,
  );

  const hasNotices =
    isActiveCaseArchived ||
    ws.isReadOnlyNoKey ||
    Boolean(ws.workspaceError) ||
    hasExternalRewrite ||
    staleLocks.length > 0 ||
    showLastMergeNotice;

  const extraDrawerCards =
    policy.drawerSpecialtyCards.length > 0 ? (
      <div className="space-y-2" aria-label="专科扩展卡片">
        {policy.drawerSpecialtyCards.map((card) => (
          <div
            key={card.id}
            className="rounded-md px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                {card.title}
              </span>
              {card.badge && (
                <span
                  className="rounded-full px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: 'var(--bg-selection)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  {card.badge}
                </span>
              )}
            </div>
            <p className="mt-1 leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {card.summary}
            </p>
          </div>
        ))}
      </div>
    ) : undefined;

  const handleInspectSource = (relPath: string, line?: number) => {
    jumpSeqRef.current += 1;
    setSourceJumpTarget({
      relPath,
      line,
      requestId: jumpSeqRef.current,
    });
    setDrawerTab('sources');
    setDrawerOpen(true);
  };

  const handleOpenMergeCorrection = (targetCommitOid: string) => {
    setPendingCorrectionOid(targetCommitOid);
    setDrawerTab('review');
    setDrawerOpen(true);
    setReviewRefreshNonce((n) => n + 1);
  };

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
          setPendingCorrectionOid(null);
          ws.startNewUnassignedSession();
          setDrawerOpen(false);
        }}
        onStartNewDraftInCase={(caseId) => {
          void ws.startNewDraftInCase(caseId);
        }}
        onSelectCase={(caseId) => {
          if (caseId !== ws.activeCaseId) {
            setPendingCorrectionOid(null);
          }
          void ws.selectCase(caseId);
        }}
        onCreateCase={ws.createNewCase}
        onRenameCase={ws.renameCase}
        onArchiveCase={ws.setCaseArchived}
        onDeleteCase={ws.removeUnsealedCase}
        onSelectSession={(sid, scope) => {
          if (!scope) {
            setDrawerOpen(false);
          }
          void ws.selectSession(sid, scope);
        }}
        onDeleteSessions={ws.deleteSessions}
        onExportSessions={ws.exportSessionsMarkdown}
        onReconnect={ws.reconnect}
        onOpenSourcesMounts={() => setSourcesMountsOpen(true)}
        onOpenPlugins={() => setPluginsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Centered focused main column */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Seamless frameless topbar */}
        <header
          data-tauri-drag-region={macDesktop ? '' : undefined}
          className="flex shrink-0 items-center justify-between px-4 sm:px-6"
          style={{
            height: 'var(--topbar-height)',
            ...(macDesktop && sidebarCollapsed ? { paddingLeft: '76px', paddingTop: '4px' } : null),
          }}
        >
          <div
            data-tauri-drag-region={macDesktop ? '' : undefined}
            className="flex min-w-0 flex-1 items-center gap-2.5"
          >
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
              data-tauri-drag-region={macDesktop ? '' : undefined}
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
                readOnly={isActiveCaseArchived}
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
              onClick={() => {
                if (!drawerOpen) {
                  setDrawerTab('review');
                }
                setDrawerOpen((v) => !v);
              }}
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
              {isActiveCaseArchived && ws.activeCaseId && (
                <div
                  role="status"
                  data-testid="archived-case-banner"
                  className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Archive
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--ink-muted)' }}
                      aria-hidden="true"
                    />
                    <span>该病例已归档（只读模式，可查阅时间线与导出）</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void ws.setCaseArchived(ws.activeCaseId!, false)}
                    className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-border)]"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                    取消归档以继续接诊
                  </button>
                </div>
              )}

              {ws.isReadOnlyNoKey && (
                <div
                  role="status"
                  className="flex items-start justify-between gap-2.5 px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--color-unverified-bg)',
                    border: '1px solid var(--color-unverified-border)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--color-unverified)',
                  }}
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      当前模型服务未配置 API Key，已进入只读浏览模式。可在本机设置对应环境变量（如
                      {' '}DEEPSEEK_API_KEY / OPENAI_API_KEY）或在服务配置中补充密钥；当前仍可浏览病例工作区、切换草稿并打开「审阅」核对记录。
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium underline underline-offset-2"
                    style={{ color: 'var(--color-unverified)' }}
                  >
                    <Settings2 className="h-3 w-3" aria-hidden="true" />
                    配置模型
                  </button>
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
                          {typeof lock.age_secs === 'number' &&
                            `（滞留 ${formatLockAge(lock.age_secs)}）`}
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
                    上次留痕已写入正式病历：{ws.lastMergeNotice.subject}（
                    {ws.lastMergeNotice.shortOid}）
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

        {showInlineColdStartSetup ? (
          <div className="flex flex-1 items-start justify-center overflow-y-auto px-6 py-6">
            <ProviderSetupCard
              baseUrl={ws.baseUrl}
              providerConfig={ws.providerConfig}
              locked={policy.lockProviderConfig}
              onSaved={() => ws.refreshProviderAndHealth()}
              onOpenSourcesMounts={() => setSourcesMountsOpen(true)}
            />
          </div>
        ) : (
          <ChatStream
            threadKey={activeThread.key}
            messages={activeThread.messages}
            baseUrl={ws.baseUrl}
            provider={ws.health?.provider}
            modelName={ws.health?.model_display_name || ws.health?.model}
            caseName={activeCaseDisplayName}
            activeBranch={ws.activeBranch}
            sessionId={activeThread.sessionId}
            mainFilesCount={ws.activeCaseDetail?.main_files?.length ?? 0}
            mainHistoryCount={ws.activeCaseDetail?.main_history.length ?? 0}
            onOpenReview={
              isCaseContext
                ? () => {
                    setDrawerTab('review');
                    setDrawerOpen(true);
                    setReviewRefreshNonce((n) => n + 1);
                  }
                : undefined
            }
          />
        )}

        <div data-slot="composer-anchor" className="shrink-0 px-6 pb-4 pt-1">
          <Composer
            baseUrl={ws.baseUrl}
            activeCaseId={ws.activeCaseId}
            activeBranch={ws.activeBranch}
            provider={ws.health?.provider}
            modelName={ws.health?.model_display_name || ws.health?.model}
            contextWindowTokens={
              ws.providerConfig?.context_window_tokens ?? ws.health?.context_window_tokens
            }
            autoCompactPercent={
              ws.providerConfig?.auto_compact_percent ?? ws.health?.auto_compact_percent ?? 80
            }
            defaultReasoningEffort={
              ws.providerConfig?.reasoning_effort ?? ws.health?.reasoning_effort ?? null
            }
            providerProfiles={ws.providerProfiles}
            activeProfileId={ws.activeProfileId}
            onSwitchProfile={ws.switchProviderProfile}
            onOpenModelSettings={openProviderSettings}
            disabledReadOnly={ws.isReadOnlyNoKey}
            disabledArchived={isActiveCaseArchived}
            prefillRequest={composerPrefill}
            catalogRefreshNonce={catalogRefreshNonce}
            onEnsureWorkBranch={ws.ensureWorkBranchForSend}
            onSessionRegistered={ws.registerSessionId}
          />
        </div>
      </main>

      <RightDrawer
        open={drawerOpen && isCaseContext}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
        caseName={activeCaseDisplayName}
        branchName={ws.activeBranch}
        onClose={() => setDrawerOpen(false)}
        extraCards={extraDrawerCards}
        reviewContent={
          <ReviewPanel
            open={drawerOpen && isCaseContext && drawerTab === 'review'}
            baseUrl={ws.baseUrl}
            caseId={ws.activeCaseId}
            branchName={ws.activeBranch}
            refreshNonce={reviewRefreshNonce}
            readOnly={isActiveCaseArchived}
            pendingCorrectionOid={pendingCorrectionOid}
            onClearPendingCorrection={() => setPendingCorrectionOid(null)}
            onInspectSource={handleInspectSource}
            onRequestClose={() => setDrawerOpen(false)}
            onMergeSucceeded={async (params) => {
              setPendingCorrectionOid(null);
              setDrawerOpen(false);
              await ws.handleMergeSucceeded(params);
            }}
          />
        }
        timelineContent={
          <TimelineLedgerPanel
            caseId={ws.activeCaseId}
            baseUrl={ws.baseUrl}
            mainHistory={ws.activeCaseDetail?.main_history ?? []}
            onOpenMergeCorrection={isActiveCaseArchived ? undefined : handleOpenMergeCorrection}
          />
        }
        sourcesContent={
          <SourceObservationPanel
            caseId={ws.activeCaseId}
            baseUrl={ws.baseUrl}
            sourceFiles={ws.sourceFiles}
            attachments={observationAttachments}
            jumpTarget={sourceJumpTarget}
            onOpenMountsModal={() => setSourcesMountsOpen(true)}
          />
        }
      />

      {/* Lightweight workspace infrastructure modals */}
      <SourcesMountsModal
        open={sourcesMountsOpen}
        baseUrl={ws.baseUrl}
        locked={policy.lockSourceMounts}
        onPickDirectory={ws.isDesktop ? () => pickDirectory('选择只读临床资料目录') : undefined}
        onMountsChanged={async () => {
          await handleRefreshPluginsAndCatalog();
        }}
        onClose={() => setSourcesMountsOpen(false)}
      />

      <PluginsModal
        open={pluginsOpen}
        baseUrl={ws.baseUrl}
        plugins={ws.workspaceStatus?.plugins ?? []}
        diagnostics={ws.workspaceStatus?.plugin_diagnostics ?? []}
        onRefresh={() => void handleRefreshPluginsAndCatalog()}
        onPluginsChanged={handleRefreshPluginsAndCatalog}
        onStartPluginAuthoring={handleStartPluginAuthoring}
        onClose={() => setPluginsOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        baseUrl={ws.baseUrl}
        providerConfig={ws.providerConfig}
        providerProfiles={ws.providerProfiles}
        activeProfileId={ws.activeProfileId}
        compactProfileId={ws.compactProfileId}
        initialEditProfileId={settingsEditProfileId}
        onClearInitialEditProfile={() => setSettingsEditProfileId(null)}
        onSwitchProfile={ws.switchProviderProfile}
        caseId={ws.activeCaseId}
        branch={ws.activeBranch}
        sessionId={activeThread.sessionId}
        mcpServers={ws.workspaceStatus?.mcp_servers ?? []}
        mcpDiagnostics={mcpDiagnostics}
        isDesktop={ws.isDesktop}
        managedBackend={ws.managedBackend}
        usingManagedBackend={ws.usingManagedBackend}
        onUseManagedBackend={ws.isDesktop ? ws.useManagedBackend : undefined}
        onRestartLocalBackend={ws.isDesktop ? ws.restartLocalBackend : undefined}
        onReconnect={ws.reconnect}
        onProviderSaved={() => ws.refreshProviderAndHealth()}
        onMcpReloaded={() => void ws.refreshWorkspaceStatus()}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsEditProfileId(null);
        }}
      />
    </div>
  );
}
