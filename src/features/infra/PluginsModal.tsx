import { AlertTriangle, BookOpen, Plug, RefreshCw, Sparkles } from 'lucide-react';
import type { PluginInfo, PluginSkillInfo } from '../../transport/types';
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

function getSkillLabel(skill: string | PluginSkillInfo): {
  key: string;
  name: string;
  description?: string;
} {
  if (typeof skill === 'string') {
    const clean = skill.replace(/^\//, '');
    return { key: clean, name: clean };
  }
  const name = (skill.name || skill.qualified_name || '').replace(/^\//, '');
  const key = skill.qualified_name || name;
  return { key, name, description: skill.description || skill.qualified_name };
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

const EMPTY_PLUGIN_DIAGNOSTICS: PluginDiagnosticLike[] = [];

export function PluginsModal({
  open,
  plugins,
  diagnostics = EMPTY_PLUGIN_DIAGNOSTICS,
  loading = false,
  onRefresh,
  onClose,
}: PluginsModalProps) {
  return (
    <InfraModal
      open={open}
      title="插件与技能"
      subtitle="只读展示当前工作区已挂载的标准 .claude-plugin 插件、技能与只读真源状态"
      onClose={onClose}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {onRefresh ? (
            <button
              type="button"
              className="infra-btn"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              刷新状态
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="infra-btn infra-btn--primary" onClick={onClose}>
            关闭
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="infra-banner infra-banner--neutral">
          <Plug className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            插件清单由后端只读发现并上报（来源：<code className="infra-mono">.claude-plugin/plugin.json</code>）。如需增删插件，请直接管理本地插件目录后刷新状态或重启核心服务。
          </span>
        </div>

        <section className="infra-section" aria-label="已挂载专科插件">
          <div className="infra-section-header">
            <h3 className="infra-section-title">已挂载插件（{plugins.length}）</h3>
          </div>

          {plugins.length === 0 ? (
            <p className="infra-muted">
              当前工作区暂未挂载专科插件。
            </p>
          ) : (
            <ul className="infra-list">
              {plugins.map((plugin) => {
                const skills = Array.isArray(plugin.skills) ? plugin.skills : [];
                const sourceCount =
                  typeof plugin.source_file_count === 'number'
                    ? plugin.source_file_count
                    : undefined;
                const hasSources = Boolean(plugin.has_sources || (sourceCount && sourceCount > 0));
                const hasMcp = Boolean(plugin.has_mcp ?? plugin.has_mcp_config);
                const pluginDiags = getPluginDiagnostics(plugin);

                return (
                  <li key={plugin.name} className="infra-list-item">
                    <div className="infra-list-row">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="infra-mono text-[13px] font-medium">{plugin.name}</span>
                        {plugin.version && (
                          <span className="infra-chip">v{plugin.version}</span>
                        )}
                        <span
                          className={`infra-chip${plugin.enabled === false ? '' : ' infra-chip--pass'}`}
                        >
                          {plugin.enabled === false ? '未启用' : '已挂载'}
                        </span>
                        {hasSources && (
                          <span className="infra-chip">
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            {sourceCount !== undefined ? `只读真源 ${sourceCount}` : '只读真源'}
                          </span>
                        )}
                        {hasMcp && (
                          <span className="infra-chip">
                            <Plug className="h-3 w-3" aria-hidden="true" />
                            MCP 配置
                          </span>
                        )}
                      </div>
                    </div>

                    {plugin.description && (
                      <p className="infra-muted">{plugin.description}</p>
                    )}

                    {skills.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Sparkles
                          className="h-3 w-3 shrink-0"
                          style={{ color: 'var(--ink-muted)' }}
                          aria-hidden="true"
                        />
                        {skills.map((skill) => {
                          const label = getSkillLabel(skill);
                          return (
                            <span
                              key={label.key}
                              className="infra-chip infra-mono"
                              title={label.description}
                            >
                              /{label.name}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {pluginDiags.length > 0 && (
                      <div className="space-y-1">
                        {pluginDiags.map((msg, idx) => (
                          <div
                            key={`${plugin.name}-diag-${idx}`}
                            className="infra-banner infra-banner--warn"
                          >
                            <AlertTriangle
                              className="mt-0.5 h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{msg}</span>
                          </div>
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
          <section className="infra-section" aria-label="插件加载诊断">
            <h3 className="infra-section-title">加载诊断告警（{diagnostics.length}）</h3>
            <ul className="infra-list">
              {diagnostics.map((diag, idx) => (
                <li key={`${diag.path ?? 'plugin'}-${idx}`} className="infra-banner infra-banner--warn">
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
      </div>
    </InfraModal>
  );
}
