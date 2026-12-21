import {
  AlertTriangle,
  BookOpen,
  Check,
  FolderOpen,
  Lock,
  Plug,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { isTauriDesktop, pickDirectory } from '../../desktop/bridge';
import {
  deletePlugin,
  importPlugin,
  reloadPlugins,
  setPluginEnabled,
} from '../../transport/system';
import type { PluginInfo, PluginSkillInfo } from '../../transport/types';
import { InfraModal } from './InfraModal';

export const PLUGIN_AUTHORING_PREFILL =
  '请帮我制作一个新的临床专科插件（标准 .claude-plugin 目录包）。\n' +
  '我的专科领域与常用流程：\n' +
  '（可在此补充科室需求，或直接拖入指南/教材文件作为真源参考，由模型调用内置 plugin_author 工具生成；完成后回到「插件与技能」点击「重载插件」即可生效。）';

export interface PluginDiagnosticLike {
  path?: string | null;
  message: string;
}

export interface PluginsModalProps {
  open: boolean;
  baseUrl?: string;
  plugins: PluginInfo[];
  diagnostics?: PluginDiagnosticLike[];
  loading?: boolean;
  locked?: boolean;
  onPickDirectory?: () => Promise<string | null>;
  onRefresh?: () => void;
  onPluginsChanged?: () => void | Promise<void>;
  onStartPluginAuthoring?: (draftPrompt: string) => void;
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
  baseUrl,
  plugins: initialPlugins,
  diagnostics: initialDiagnostics = EMPTY_PLUGIN_DIAGNOSTICS,
  loading = false,
  locked = false,
  onPickDirectory,
  onRefresh,
  onPluginsChanged,
  onStartPluginAuthoring,
  onClose,
}: PluginsModalProps) {
  const [overridePlugins, setOverridePlugins] = useState<PluginInfo[] | null>(null);
  const [overrideDiagnostics, setOverrideDiagnostics] = useState<PluginDiagnosticLike[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [sourcePath, setSourcePath] = useState('');
  const [overwriteImport, setOverwriteImport] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [busyPlugin, setBusyPlugin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const initialPluginsKey = JSON.stringify(initialPlugins);
  const initialDiagnosticsKey = JSON.stringify(initialDiagnostics);

  useEffect(() => {
    setOverridePlugins(null);
  }, [initialPluginsKey, baseUrl, open]);

  useEffect(() => {
    setOverrideDiagnostics(null);
  }, [initialDiagnosticsKey, baseUrl, open]);

  useEffect(() => {
    setImportOpen(false);
    setConfirmUninstall(null);
    setError(null);
    setNotice(null);
  }, [baseUrl, open]);

  const plugins = overridePlugins ?? initialPlugins;
  const diagnostics = overrideDiagnostics ?? initialDiagnostics;
  const canPickNative = Boolean(onPickDirectory) || isTauriDesktop();
  const canManage = Boolean(baseUrl) && !locked;

  const notifyChanged = async () => {
    await onPluginsChanged?.();
  };

  const handlePickDirectory = async () => {
    if (!canManage || importing) return;
    setError(null);
    try {
      const selected = onPickDirectory
        ? await onPickDirectory()
        : await pickDirectory('选择包含 .claude-plugin/plugin.json 的插件目录');
      if (selected) {
        setSourcePath(selected);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '打开目录选择器失败');
    }
  };

  const handleImportPlugin = async () => {
    if (!baseUrl || !canManage || importing) return;
    const trimmed = sourcePath.trim();
    if (!trimmed) {
      setError('请选择或粘贴包含 .claude-plugin/plugin.json 的本地目录路径。');
      return;
    }
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await importPlugin(trimmed, overwriteImport, baseUrl);
      setOverridePlugins(res.plugins);
      if (res.diagnostics) setOverrideDiagnostics(res.diagnostics);
      setSourcePath('');
      setImportOpen(false);
      setNotice(
        res.plugin?.name
          ? `已导入本地插件「${res.plugin.name}」，真源与技能列表已刷新。`
          : '已导入本地插件，真源与技能列表已刷新。',
      );
      await notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入本地插件失败');
    } finally {
      setImporting(false);
    }
  };

  const handleReloadPlugins = async () => {
    if (locked || reloading) return;
    if (!baseUrl) {
      onRefresh?.();
      return;
    }
    setReloading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await reloadPlugins(baseUrl);
      setOverridePlugins(res.plugins);
      if (res.diagnostics) setOverrideDiagnostics(res.diagnostics);
      const warnCount = res.mcp_warnings?.length ?? 0;
      setNotice(
        warnCount > 0
          ? `已重载 ${res.plugins.length} 个本地插件（含 ${warnCount} 条 MCP 提示）。`
          : `已重载 ${res.plugins.length} 个本地插件。`,
      );
      await notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '重载插件失败');
    } finally {
      setReloading(false);
    }
  };

  const handleTogglePlugin = async (plugin: PluginInfo) => {
    if (!baseUrl || !canManage || busyPlugin) return;
    const nextEnabled = plugin.enabled === false;
    setBusyPlugin(plugin.name);
    setError(null);
    setNotice(null);
    try {
      const res = await setPluginEnabled(plugin.name, nextEnabled, baseUrl);
      setOverridePlugins(res.plugins);
      if (res.diagnostics) setOverrideDiagnostics(res.diagnostics);
      setNotice(`已${nextEnabled ? '启用' : '禁用'}插件「${plugin.name}」。`);
      await notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : `${nextEnabled ? '启用' : '禁用'}插件失败`);
    } finally {
      setBusyPlugin(null);
    }
  };

  const handleUninstallPlugin = async (name: string) => {
    if (!baseUrl || !canManage || busyPlugin) return;
    setBusyPlugin(name);
    setError(null);
    setNotice(null);
    try {
      const res = await deletePlugin(name, baseUrl);
      setOverridePlugins(res.plugins);
      if (res.diagnostics) setOverrideDiagnostics(res.diagnostics);
      setConfirmUninstall(null);
      setNotice(`已卸载插件「${name}」。已落印到 main 的历史引文留痕不受影响。`);
      await notifyChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : `卸载插件「${name}」失败`);
    } finally {
      setBusyPlugin(null);
    }
  };

  const handleStartAuthoring = () => {
    onStartPluginAuthoring?.(PLUGIN_AUTHORING_PREFILL);
    onClose();
  };

  return (
    <InfraModal
      open={open}
      title="插件与技能"
      subtitle="管理本机临床专科插件、技能与只读知识包（无在线市场）"
      onClose={onClose}
      footer={
        <>
          {onRefresh && (
            <button
              type="button"
              className="infra-btn infra-btn--secondary"
              disabled={loading || reloading}
              onClick={onRefresh}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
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
          此处仅管理本机目录中的临床插件、专科技能与只读真源包；不提供远程插件市场、在线商店或仓库拉取。
        </span>
      </div>

      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>插件变更已由机构策略锁定，仅供只读查看。</span>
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

      <div className="infra-toolbar" role="toolbar" aria-label="插件操作">
        <button
          type="button"
          className="infra-btn infra-btn--secondary"
          disabled={!baseUrl || locked || importing}
          onClick={() => {
            setError(null);
            setImportOpen((prev) => !prev);
          }}
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          导入本地插件
        </button>

        <button
          type="button"
          className="infra-btn infra-btn--secondary"
          disabled={locked || reloading || (!baseUrl && !onRefresh)}
          onClick={() => void handleReloadPlugins()}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {reloading ? '重载中…' : '重载插件'}
        </button>

        {onStartPluginAuthoring && (
          <button
            type="button"
            className="infra-btn infra-btn--secondary"
            disabled={locked}
            onClick={handleStartAuthoring}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            AI 制作新插件
          </button>
        )}
      </div>

      {importOpen && (
        <div className="infra-inline-form" aria-label="导入本地插件目录">
          <div className="infra-section-header">
            <h4 className="infra-section-title">导入本地插件目录</h4>
            <button
              type="button"
              className="infra-icon-btn"
              aria-label="取消导入插件"
              onClick={() => setImportOpen(false)}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="infra-field">
            <span className="infra-label">插件目录绝对路径</span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                className="infra-input infra-input--mono"
                aria-label="插件目录绝对路径"
                placeholder="粘贴包含 .claude-plugin/plugin.json 的本机目录路径"
                value={sourcePath}
                disabled={importing}
                onChange={(e) => setSourcePath(e.target.value)}
              />
              {canPickNative && (
                <button
                  type="button"
                  className="infra-btn infra-btn--secondary shrink-0"
                  disabled={!canManage || importing}
                  onClick={() => void handlePickDirectory()}
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  选择目录
                </button>
              )}
            </div>
          </div>

          <label className="infra-checkbox-row">
            <input
              type="checkbox"
              checked={overwriteImport}
              disabled={importing}
              onChange={(e) => setOverwriteImport(e.target.checked)}
            />
            <span>覆盖同名插件</span>
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="infra-btn infra-btn--secondary infra-btn--sm"
              disabled={importing}
              onClick={() => setImportOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="infra-btn infra-btn--primary infra-btn--sm"
              disabled={!canManage || importing}
              onClick={() => void handleImportPlugin()}
            >
              {importing ? '导入中…' : '确认导入'}
            </button>
          </div>
        </div>
      )}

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
              const skills = Array.isArray(plugin.skills)
                ? plugin.skills.map(getSkillLabel).filter((s) => s.name.length > 0)
                : [];
              const inlineDiagnostics = getPluginDiagnostics(plugin);
              const sourceCount =
                typeof plugin.source_file_count === 'number' ? plugin.source_file_count : null;
              const hasSources = Boolean(plugin.has_sources || (sourceCount !== null && sourceCount > 0));
              const hasMcp = Boolean(plugin.has_mcp ?? plugin.has_mcp_config);
              const isEnabled = plugin.enabled !== false;
              const isBusy = busyPlugin === plugin.name;
              const confirmingUninstall = confirmUninstall === plugin.name;

              return (
                <li
                  key={plugin.name}
                  className={`infra-list-item${!isEnabled ? ' infra-list-item--muted' : ''}`}
                >
                  <div className="infra-list-row">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
                        {plugin.name}
                      </span>
                      {plugin.version && <span className="infra-chip">v{plugin.version}</span>}
                      <span className="infra-chip">{isEnabled ? '已启用' : '已禁用'}</span>
                      {hasSources && (
                        <span className="infra-chip">
                          <BookOpen className="h-3 w-3" aria-hidden="true" />
                          {sourceCount !== null && sourceCount > 0
                            ? `含真源（${sourceCount} 份）`
                            : '含真源目录'}
                        </span>
                      )}
                      {hasMcp && (
                        <span className="infra-chip">
                          <Plug className="h-3 w-3" aria-hidden="true" />
                          含 MCP
                        </span>
                      )}
                    </div>

                    {baseUrl && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isEnabled}
                          aria-label={`${isEnabled ? '禁用' : '启用'}插件 ${plugin.name}`}
                          className="infra-switch"
                          disabled={locked || isBusy}
                          onClick={() => void handleTogglePlugin(plugin)}
                          title={isEnabled ? '禁用此插件' : '启用此插件'}
                        >
                          <span className="infra-switch-thumb" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="infra-icon-btn"
                          aria-label={`卸载插件 ${plugin.name}`}
                          title="卸载插件"
                          disabled={locked || isBusy}
                          onClick={() =>
                            setConfirmUninstall(confirmingUninstall ? null : plugin.name)
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {plugin.description && <p className="infra-section-desc">{plugin.description}</p>}

                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {skills.map((skill) => (
                        <span
                          key={skill.key}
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

                  {confirmingUninstall && (
                    <div className="infra-confirm-row" role="alert">
                      <span>
                        确认卸载插件「{plugin.name}」？已落印到 main 的历史引文留痕不受影响。
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="infra-btn infra-btn--secondary infra-btn--sm"
                          disabled={isBusy}
                          onClick={() => setConfirmUninstall(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="infra-btn infra-btn--danger infra-btn--sm"
                          disabled={!canManage || isBusy}
                          onClick={() => void handleUninstallPlugin(plugin.name)}
                        >
                          {isBusy ? '卸载中…' : '确认卸载'}
                        </button>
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
