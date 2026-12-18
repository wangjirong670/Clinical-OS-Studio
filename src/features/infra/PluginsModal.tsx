import { AlertTriangle, BookOpen, Plug, RefreshCw } from 'lucide-react';
import type { PluginInfo } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface PluginDiagnosticLike {
  path?: string | null;
  message: string;
}

export interface PluginsModalProps {
  open: boolean;
  plugins: PluginInfo[];
  diagnostics?: PluginDiagnosticLike[];
  loading?: boolean;
  onRefresh?: () => void;
  onClose: () => void;
}

function getSkillLabel(skill: string | { name: string; description?: string }): {
  name: string;
  description?: string;
} {
  if (typeof skill === 'string') {
    return { name: skill };
  }
  return { name: skill.name, description: skill.description };
}

function getPluginDiagnostics(plugin: PluginInfo): string[] {
  const raw = plugin.diagnostics;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object' && 'message' in item && typeof item.message === 'string') {
        return item.message;
      }
      return null;
    })
    .filter((x): x is string => Boolean(x));
}

export function PluginsModal({
  open,
  plugins,
  diagnostics = [],
  loading = false,
  onRefresh,
  onClose,
}: PluginsModalProps) {
  return (
    <InfraModal
      open={open}
      title="插件与技能"
      subtitle="纯只读本地插件清单，不提供插件市场或在线安装"
      onClose={onClose}
      footer={
        <>
          {onRefresh && (
            <button
              type="button"
              className="infra-btn infra-btn--secondary"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              刷新
            </button>
          )}
          <button type="button" className="infra-btn infra-btn--primary" onClick={onClose}>
            关闭
          </button>
        </>
      }
    >
      <div className="infra-banner infra-banner--neutral">
        <span>
          此处仅展示后端服务当前已加载的本地插件、专科技能与诊断信息；所有插件均由本机目录配置维护，无在线商店。
        </span>
      </div>

      {diagnostics.length > 0 && (
        <section className="infra-section" aria-label="插件加载诊断">
          <h3 className="infra-section-title">加载诊断（{diagnostics.length}）</h3>
          <ul className="infra-list">
            {diagnostics.map((diag, idx) => (
              <li key={`${diag.path ?? 'diag'}-${idx}`} className="infra-banner infra-banner--warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div>
                  <div>{diag.message}</div>
                  {diag.path && <div className="infra-muted infra-mono">{diag.path}</div>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="infra-section" aria-label="已加载插件清单">
        <div className="infra-section-header">
          <h3 className="infra-section-title">已加载插件（{plugins.length}）</h3>
        </div>

        {plugins.length === 0 ? (
          <p className="infra-section-desc">当前未加载任何本地插件。</p>
        ) : (
          <ul className="infra-list">
            {plugins.map((plugin) => {
              const skills = Array.isArray(plugin.skills) ? plugin.skills.map(getSkillLabel) : [];
              const inlineDiagnostics = getPluginDiagnostics(plugin);
              const hasSources = Boolean(plugin.has_sources);
              const hasMcp = Boolean(plugin.has_mcp);

              return (
                <li key={plugin.name} className="infra-list-item">
                  <div className="infra-list-row">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
                        {plugin.name}
                      </span>
                      {plugin.version && <span className="infra-chip">v{plugin.version}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hasSources && (
                        <span className="infra-chip">
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          含真源目录
                        </span>
                      )}
                      {hasMcp && (
                        <span className="infra-chip">
                          <Plug className="h-3 w-3" aria-hidden="true" />
                          含 MCP
                        </span>
                      )}
                    </div>
                  </div>

                  {plugin.description && <p className="infra-section-desc">{plugin.description}</p>}

                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {skills.map((skill) => (
                        <span
                          key={skill.name}
                          className="infra-chip infra-mono"
                          title={skill.description}
                        >
                          /{skill.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {inlineDiagnostics.length > 0 && (
                    <div className="infra-banner infra-banner--warn">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <div className="space-y-0.5">
                        {inlineDiagnostics.map((msg, idx) => (
                          <div key={idx}>{msg}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </InfraModal>
  );
}
