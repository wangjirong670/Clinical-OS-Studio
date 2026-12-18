import { AlertTriangle, Check, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { reloadMcp } from '../../transport/system';
import type { McpDiagnosticItem, McpServerSummary, McpSummary } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface McpPanelProps {
  baseUrl: string;
  servers: McpServerSummary[];
  diagnostics?: McpDiagnosticItem[];
  locked?: boolean;
  onReloaded?: (summary: McpSummary) => void;
}

export interface McpModalProps extends McpPanelProps {
  open: boolean;
  onClose: () => void;
}

export function McpPanel({
  baseUrl,
  servers: initialServers,
  diagnostics: initialDiagnostics = [],
  locked = false,
  onReloaded,
}: McpPanelProps) {
  const [overrideSummary, setOverrideSummary] = useState<McpSummary | null>(null);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const servers = overrideSummary ? overrideSummary.servers : initialServers;
  const diagnostics = overrideSummary ? overrideSummary.diagnostics : initialDiagnostics;

  const handleReload = async () => {
    if (locked || reloading) return;
    setReloading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await reloadMcp(baseUrl);
      setOverrideSummary(res.mcp);
      setNotice('MCP 配置已重载。');
      onReloaded?.(res.mcp);
    } catch (err) {
      setError(err instanceof Error ? err.message : '重载 MCP 配置失败');
    } finally {
      setReloading(false);
    }
  };

  return (
    <div className="infra-panel-stack">
      <div className="infra-banner infra-banner--warn" role="status">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>外部工具返回仅作观察参考 · 非绿灯，不可替代真源引文核验或正式病历事实。</span>
      </div>

      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>重载配置已由机构策略锁定，仅供只读查看。</span>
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

      <section className="infra-section" aria-label="已配置 MCP 服务">
        <div className="infra-section-header">
          <h3 className="infra-section-title">已配置服务（{servers.length}）</h3>
          <button
            type="button"
            className="infra-btn infra-btn--secondary"
            disabled={locked || reloading}
            onClick={() => void handleReload()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} aria-hidden="true" />
            {reloading ? '重载中…' : '重载配置'}
          </button>
        </div>
        {servers.length === 0 ? (
          <p className="infra-section-desc">当前未配置外部只读 MCP 服务。</p>
        ) : (
          <ul className="infra-list">
            {servers.map((srv) => {
              const tools = Array.isArray(srv.tools) ? srv.tools : [];
              const hasErr = Boolean(srv.error);
              return (
                <li key={srv.name} className="infra-list-item">
                  <div className="infra-list-row">
                    <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
                      {srv.name}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {srv.transport && <span className="infra-chip infra-mono">{srv.transport}</span>}
                      <span
                        className={`infra-chip${
                          hasErr ? ' infra-chip--fail' : ''
                        }`}
                      >
                        {srv.status || '未知'}
                      </span>
                      <span className="infra-chip">
                        {srv.read_only !== false ? '只读' : '非只读告警'}
                      </span>
                    </div>
                  </div>

                  {srv.source && <p className="infra-muted">来源：{srv.source}</p>}

                  {srv.error && (
                    <div className="infra-banner infra-banner--error">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{srv.error}</span>
                    </div>
                  )}

                  {tools.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {tools.map((tool) => (
                        <span key={tool} className="infra-chip infra-mono">
                          {tool}
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {diagnostics.length > 0 && (
        <section className="infra-section" aria-label="MCP 诊断信息">
          <h3 className="infra-section-title">诊断信息（{diagnostics.length}）</h3>
          <ul className="infra-list">
            {diagnostics.map((diag, idx) => (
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
        servers={servers}
        diagnostics={diagnostics}
        locked={locked}
        onReloaded={onReloaded}
      />
    </InfraModal>
  );
}
