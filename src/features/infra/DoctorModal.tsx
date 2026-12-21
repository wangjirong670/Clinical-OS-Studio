import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getDoctorReport } from '../../transport/system';
import type { DoctorReport } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface DoctorPanelProps {
  active?: boolean;
  baseUrl: string;
  caseId?: string | null;
  branch?: string | null;
  sessionId?: string | null;
}

export interface DoctorModalProps {
  open: boolean;
  baseUrl: string;
  caseId?: string | null;
  branch?: string | null;
  sessionId?: string | null;
  onClose: () => void;
}

function formatProviderTypeLabel(raw: string): string {
  switch (raw) {
    case 'openai-chat':
      return 'OpenAI 兼容对话';
    case 'openai-responses':
      return 'OpenAI Responses';
    case 'anthropic-messages':
      return 'Anthropic Messages';
    case 'mock':
      return '离线演示 (mock)';
    default:
      return raw || '未知';
  }
}

export function DoctorPanel({
  active = true,
  baseUrl,
  caseId,
  branch,
  sessionId,
}: DoctorPanelProps) {
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getDoctorReport(
        {
          ledgerId: caseId ?? undefined,
          branch: branch ?? undefined,
          sessionId: sessionId ?? undefined,
        },
        baseUrl,
      );
      setReport(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '获取系统自检报告失败');
    } finally {
      setLoading(false);
    }
  }, [baseUrl, branch, caseId, sessionId]);

  useEffect(() => {
    if (active) {
      void runCheck();
    }
  }, [active, runCheck]);

  const savedMounts = report?.sources.saved_mounts ?? [];
  const pluginMounts = report?.sources.plugin_mounts ?? [];
  const totalMounts = (report?.sources.primary ? 1 : 0) + savedMounts.length + pluginMounts.length;

  return (
    <div className="infra-panel-stack">
      <div className="flex items-center justify-between gap-2">
        <p className="infra-section-desc">
          只读运行状态诊断，共 5 个检查区
          {report?.distro_version
            ? ` · ${report.distro ?? 'Clinical-OS'} v${report.distro_version}${report.kernel_abi_version ? `（ABI ${report.kernel_abi_version}）` : ''}`
            : '。'}
        </p>
        <button
          type="button"
          className="infra-btn infra-btn--secondary"
          disabled={loading}
          onClick={() => void runCheck()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {loading ? '检测中…' : '重新检测'}
        </button>
      </div>

      {error && (
        <div className="infra-banner infra-banner--error" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading && !report && (
        <p className="infra-section-desc">正在检测模型服务、真源挂载、插件与病例状态…</p>
      )}

      {report && (
        <>
          <section className="infra-section" aria-label="模型与连通性">
            <div className="infra-section-header">
              <h3 className="infra-section-title">1. 模型与连通性</h3>
              <span
                className={`infra-chip ${
                  report.provider.probe.reachable ? 'infra-chip--pass' : 'infra-chip--warn'
                }`}
              >
                {report.provider.probe.reachable ? '可达' : '不可达'}
              </span>
            </div>
            <div className="infra-kv-grid">
              <span className="infra-kv-key">接口类型</span>
              <span className="infra-kv-value">
                {formatProviderTypeLabel(report.provider.provider)}
              </span>
              <span className="infra-kv-key">当前模型</span>
              <span className="infra-kv-value infra-mono">{report.provider.model}</span>
              <span className="infra-kv-key">服务地址</span>
              <span className="infra-kv-value infra-mono">{report.provider.base_url}</span>
              <span className="infra-kv-key">密钥状态</span>
              <span className="infra-kv-value">
                {report.provider.has_api_key ? '已配置' : '未配置'}
                {report.provider.api_key_source ? `（${report.provider.api_key_source}）` : ''}
              </span>
              <span className="infra-kv-key">配置来源</span>
              <span className="infra-kv-value">{report.provider.config_source}</span>
            </div>
            {report.provider.probe.error && (
              <div className="infra-banner infra-banner--warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{report.provider.probe.error}</span>
              </div>
            )}
          </section>

          <section className="infra-section" aria-label="真源挂载">
            <div className="infra-section-header">
              <h3 className="infra-section-title">2. 真源挂载</h3>
              <span className="infra-chip">共 {totalMounts} 个挂载</span>
            </div>
            <div className="infra-kv-grid">
              <span className="infra-kv-key">主资料目录</span>
              <span className="infra-kv-value infra-mono">
                {report.sources.primary
                  ? report.sources.primary.file_count > 0
                    ? `${report.sources.primary.path}（${report.sources.primary.file_count} 文件）`
                    : report.sources.primary.path
                  : '未配置'}
              </span>
              <span className="infra-kv-key">已保存挂载</span>
              <span className="infra-kv-value">{savedMounts.length} 个</span>
              <span className="infra-kv-key">插件自带真源</span>
              <span className="infra-kv-value">{pluginMounts.length} 个</span>
            </div>
          </section>

          <section className="infra-section" aria-label="插件与诊断">
            <div className="infra-section-header">
              <h3 className="infra-section-title">3. 插件与诊断</h3>
              <span className="infra-chip">
                {report.plugins.plugin_count} 插件 · {report.plugins.skill_count} 技能
              </span>
            </div>
            {report.plugins.diagnostics.length === 0 ? (
              <p className="infra-section-desc">插件加载正常，无诊断告警。</p>
            ) : (
              <ul className="infra-list">
                {report.plugins.diagnostics.map((d, idx) => (
                  <li key={`${d.path ?? 'diag'}-${idx}`} className="infra-banner infra-banner--warn">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <div>
                      <div>{d.message}</div>
                      {d.path && <div className="infra-muted infra-mono">{d.path}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="infra-section" aria-label="个人偏好状态">
            <div className="infra-section-header">
              <h3 className="infra-section-title">4. 个人偏好状态</h3>
              <span className="infra-chip">
                {report.clinician.exists ? '文件已创建' : '尚未创建'}
              </span>
            </div>
            <div className="infra-kv-grid">
              <span className="infra-kv-key">偏好文件</span>
              <span className="infra-kv-value infra-mono">
                {report.clinician.path ?? '未定位'}
              </span>
              <span className="infra-kv-key">当前会话加载</span>
              <span className="infra-kv-value">
                {report.clinician.clinician_instructions_loaded ? '已加载' : '未加载'}
                {report.clinician.clinician_instructions_snapshot_taken
                  ? '（已固定快照）'
                  : '（未固定快照）'}
              </span>
            </div>
          </section>

          <section className="infra-section" aria-label="病例概览">
            <div className="infra-section-header">
              <h3 className="infra-section-title">5. 病例概览</h3>
              <span className="infra-chip">{report.ledgers.ledgers.length} 例</span>
            </div>
            {report.ledgers.error ? (
              <div className="infra-banner infra-banner--error">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{report.ledgers.error}</span>
              </div>
            ) : report.ledgers.ledgers.length === 0 ? (
              <p className="infra-section-desc">当前数据目录下暂无病例。</p>
            ) : (
              <ul className="infra-list">
                {report.ledgers.ledgers.map((c) => {
                  const isRewrite = c.main_monotonicity?.status === 'external_rewrite_detected';
                  const branchCount = c.branch_count ?? c.branches?.length ?? 0;
                  const staleLockCount = c.stale_lock_count ?? c.stale_locks?.length ?? 0;
                  return (
                    <li key={c.ledger_id} className="infra-list-item">
                      <div className="infra-list-row">
                        <span className="text-xs font-medium" style={{ color: 'var(--ink-primary)' }}>
                          {c.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="infra-chip">{branchCount} 分支</span>
                          {staleLockCount > 0 && (
                            <span className="infra-chip infra-chip--warn">
                              {staleLockCount} 残留锁
                            </span>
                          )}
                          {isRewrite && (
                            <span className="infra-chip infra-chip--warn">外部改写告警</span>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function DoctorModal({
  open,
  baseUrl,
  caseId,
  branch,
  sessionId,
  onClose,
}: DoctorModalProps) {
  return (
    <InfraModal
      open={open}
      title="系统自检"
      subtitle="只读运行状态诊断，共 5 个检查区"
      wide
      onClose={onClose}
      footer={
        <button type="button" className="infra-btn infra-btn--primary" onClick={onClose}>
          关闭
        </button>
      }
    >
      <DoctorPanel
        active={open}
        baseUrl={baseUrl}
        caseId={caseId}
        branch={branch}
        sessionId={sessionId}
      />
    </InfraModal>
  );
}
