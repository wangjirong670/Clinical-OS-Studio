import { AlertTriangle, Check, Lock, Plug, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { reloadMcp } from '../../transport/system';
import type { McpDiagnosticItem, McpServerSummary, McpSummary } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface McpPanelProps {
  baseUrl: string;
  mcpEnabled?: boolean;
  mcpToolCount?: number;
  mcpWarnings?: string[];
  servers?: McpServerSummary[];
  diagnostics?: McpDiagnosticItem[];
  locked?: boolean;
  onReloaded?: (summary: McpSummary) => void;
}

export interface McpModalProps extends McpPanelProps {
  open: boolean;
  onClose: () => void;
}

const EMPTY_WARNINGS: string[] = [];
const EMPTY_SERVERS: McpServerSummary[] = [];
const EMPTY_DIAGNOSTICS: McpDiagnosticItem[] = [];

function getStatusMeta(srv: McpServerSummary): { label: string; tone: '' | 'pass' | 'warn' | 'fail' } {
  const raw = (srv.status || '').toLowerCase();
  if (srv.enabled === false || raw === 'disabled') {
    return { label: '已禁用', tone: '' };
  }
  if (raw === 'connected' || raw === 'ok' || raw === 'ready') {
    return { label: '已连接', tone: 'pass' };
  }
  if (raw === 'error' || raw === 'failed') {
    return { label: '异常', tone: 'fail' };
  }
  return { label: srv.status || '未知', tone: 'warn' };
}

export function McpPanel({
  baseUrl,
  mcpEnabled,
  mcpToolCount,
  mcpWarnings = EMPTY_WARNINGS,
  servers = EMPTY_SERVERS,
  diagnostics = EMPTY_DIAGNOSTICS,
  locked = false,
  onReloaded,
}: McpPanelProps) {
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [overrideEnabled, setOverrideEnabled] = useState<boolean | undefined>(undefined);
  const [overrideToolCount, setOverrideToolCount] = useState<number | undefined>(undefined);
  const [overrideWarnings, setOverrideWarnings] = useState<string[] | null>(null);
  const [overrideServers, setOverrideServers] = useState<McpServerSummary[] | null>(null);
  const [overrideDiagnostics, setOverrideDiagnostics] = useState<McpDiagnosticItem[] | null>(null);

  const effectiveEnabled = overrideEnabled ?? mcpEnabled;
  const effectiveToolCount = overrideToolCount ?? mcpToolCount;
  const effectiveWarnings = overrideWarnings ?? mcpWarnings;
  const effectiveServers = overrideServers ?? servers;
  const effectiveDiagnostics = overrideDiagnostics ?? diagnostics;

  const warningItems: McpDiagnosticItem[] = [
    ...effectiveDiagnostics,
    ...effectiveWarnings
      .filter((msg) => !effectiveDiagnostics.some((d) => d.message === msg))
      .map((message) => ({
        path: '.mcp.json',
        source: 'runtime',
        server: null,
        message,
      })),
  ];

  const handleReload = async () => {
    if (locked || reloading) return;
    setReloading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await reloadMcp(baseUrl);
      if (typeof res.mcp_enabled === 'boolean') setOverrideEnabled(res.mcp_enabled);
      if (typeof res.mcp_tool_count === 'number') setOverrideToolCount(res.mcp_tool_count);
      if (Array.isArray(res.warnings)) setOverrideWarnings(res.warnings);
      setOverrideServers(res.mcp_servers ?? res.mcp.servers ?? []);
      setOverrideDiagnostics(res.mcp.diagnostics ?? []);
      const count =
        typeof res.mcp_tool_count === 'number'
          ? res.mcp_tool_count
          : (res.mcp_servers ?? res.mcp.servers ?? []).reduce(
              (sum, s) => sum + (s.tools?.length ?? 0),
              0,
            );
      setNotice(`已重载 MCP 运行时（当前共 ${count} 项只读工具）。`);
      onReloaded?.(res.mcp);
    } catch (err) {
      setError(err instanceof Error ? err.message : '重载 MCP 失败');
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="infra-banner infra-banner--neutral">
        <Plug className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          外部工具返回仅作观察参考 · 非绿灯。请在工作区或专科插件的 <code className="infra-mono">.mcp.json</code> 中编辑 MCP 配置，完成后点击右侧「重载 MCP」使其生效。系统仅放行显式声明只读的外部工具，无法写入病历或绕过核验门禁。
        </span>
      </div>

      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前部署策略已锁定 MCP 重载，仅供只读查看。</span>
        </div>
      )}

      {error && (
        <div className="infra-banner infra-banner--error" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <section className="infra-section" aria-label="MCP 运行时状态">
        <div className="infra-section-header">
          <h3 className="infra-section-title">运行时状态</h3>
          {!locked && (
            <button
              type="button"
              className="infra-btn infra-btn--primary"
              disabled={reloading}
              onClick={() => void handleReload()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {reloading ? '重载中…' : '重载 MCP'}
            </button>
          )}
        </div>

        <div className="infra-kv-grid">
          <span className="infra-kv-key">MCP 状态</span>
          <span className="infra-kv-value">
            {effectiveEnabled === undefined
              ? '未知'
              : effectiveEnabled
                ? '已启用'
                : '未启用'}
          </span>
          <span className="infra-kv-key">只读工具数</span>
          <span className="infra-kv-value tabular-nums">
            {typeof effectiveToolCount === 'number' ? `${effectiveToolCount} 项` : '—'}
          </span>
          <span className="infra-kv-key">告警数量</span>
          <span className="infra-kv-value tabular-nums">{warningItems.length} 条</span>
        </div>
      </section>

      {effectiveServers.length > 0 && (
        <section className="infra-section" aria-label="已发现的只读 MCP 服务">
          <h3 className="infra-section-title">已挂载服务（{effectiveServers.length}）</h3>
          <ul className="infra-list">
            {effectiveServers.map((srv) => {
              const status = getStatusMeta(srv);
              return (
                <li key={`${srv.source}:${srv.name}`} className="infra-list-item">
                  <div className="infra-list-row">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="infra-mono text-[13px] font-medium">{srv.name}</span>
                      <span
                        className={`infra-chip${status.tone ? ` infra-chip--${status.tone}` : ''}`}
                      >
                        {status.label}
                      </span>
                      <span className="infra-chip">{srv.transport}</span>
                      <span className="infra-chip">{srv.source}</span>
                      <span className="infra-chip">
                        {srv.read_only ? '只读' : '受限'}
                      </span>
                    </div>
                  </div>
                  {srv.tools.length > 0 && (
                    <div className="infra-muted">
                      工具：{srv.tools.join('、')}
                    </div>
                  )}
                  {srv.error && (
                    <div className="infra-banner infra-banner--warn">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{srv.error}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {warningItems.length > 0 && (
        <section className="infra-section" aria-label="MCP 诊断信息">
          <h3 className="infra-section-title">诊断告警（{warningItems.length}）</h3>
          <ul className="infra-list">
            {warningItems.map((diag, idx) => (
              <li key={`${diag.path}-${idx}`} className="infra-banner infra-banner--warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div>
                  <div>
                    {diag.server ? `[${diag.server}] ` : ''}
                    {diag.message}
                  </div>
                  <div className="infra-muted infra-mono">{diag.path}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function McpModal({
  open,
  baseUrl,
  mcpEnabled,
  mcpToolCount,
  mcpWarnings,
  servers,
  diagnostics,
  locked = false,
  onReloaded,
  onClose,
}: McpModalProps) {
  return (
    <InfraModal
      open={open}
      title="外部只读工具（MCP）"
      subtitle="仅接入只读外部工具，无法直接写入病历或绕过核验门禁"
      onClose={onClose}
      footer={
        <button type="button" className="infra-btn infra-btn--primary" onClick={onClose}>
          关闭
        </button>
      }
    >
      <McpPanel
        baseUrl={baseUrl}
        mcpEnabled={mcpEnabled}
        mcpToolCount={mcpToolCount}
        mcpWarnings={mcpWarnings}
        servers={servers}
        diagnostics={diagnostics}
        locked={locked}
        onReloaded={onReloaded}
      />
    </InfraModal>
  );
}
