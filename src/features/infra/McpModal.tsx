import {
  AlertTriangle,
  Check,
  FileJson,
  Lock,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { CustomSelect, type CustomSelectOption } from '../../components/CustomSelect';
import {
  deleteMcpServer,
  importMcpJson,
  reloadMcp,
  upsertMcpServer,
} from '../../transport/system';
import type {
  McpDiagnosticItem,
  McpServerSummary,
  McpSummary,
  UpsertMcpServerInput,
} from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface McpPanelProps {
  open?: boolean;
  baseUrl: string;
  servers: McpServerSummary[];
  diagnostics?: McpDiagnosticItem[];
  locked?: boolean;
  onReloaded?: (summary: McpSummary) => void;
  onServersChanged?: (servers: McpServerSummary[]) => void | Promise<void>;
}

export interface McpModalProps extends McpPanelProps {
  open: boolean;
  onClose: () => void;
}

type EditorMode =
  | { kind: 'closed' }
  | { kind: 'add' }
  | { kind: 'edit'; target: McpServerSummary }
  | { kind: 'import' };

interface ServerFormState {
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  argsText: string;
  envText: string;
  existingEnvKeys: string[];
  clearEnvKeys: string[];
  url: string;
  headersText: string;
  existingHeaderKeys: string[];
  clearHeaderKeys: string[];
  readOnly: boolean;
  enabled: boolean;
}

const EMPTY_FORM: ServerFormState = {
  name: '',
  transport: 'stdio',
  command: '',
  argsText: '',
  envText: '',
  existingEnvKeys: [],
  clearEnvKeys: [],
  url: '',
  headersText: '',
  existingHeaderKeys: [],
  clearHeaderKeys: [],
  readOnly: true,
  enabled: true,
};

const MCP_TRANSPORT_OPTIONS: ReadonlyArray<CustomSelectOption<'stdio' | 'http'>> = [
  { value: 'stdio', label: 'stdio（本地子进程）' },
  { value: 'http', label: 'http（远程只读端点）' },
];

function isPluginServer(srv: McpServerSummary): boolean {
  return typeof srv.source === 'string' && srv.source.startsWith('plugin:');
}

function getPluginSourceName(srv: McpServerSummary): string {
  return srv.source.slice('plugin:'.length) || srv.source;
}

function getStatusMeta(srv: McpServerSummary): { label: string; tone: '' | 'pass' | 'warn' | 'fail' } {
  const raw = (srv.status || '').toLowerCase();
  if (srv.enabled === false || raw === 'disabled') {
    return { label: '已禁用', tone: '' };
  }
  if (srv.error || raw === 'error' || raw === 'failed' || raw === 'disconnected') {
    return { label: '错误', tone: 'fail' };
  }
  if (raw === 'connected' || raw === 'ready' || raw === 'ok' || raw === 'online') {
    return { label: '已连接', tone: 'pass' };
  }
  return { label: srv.status || '未知', tone: 'warn' };
}

function parseKeyValueLines(
  text: string,
  allowColonSeparator: boolean,
): { entries: Record<string, string>; error: string | null } {
  const entries: Record<string, string> = {};
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const eqIdx = line.indexOf('=');
    const colonIdx = allowColonSeparator ? line.indexOf(':') : -1;
    let splitIdx = -1;
    if (eqIdx > 0 && (colonIdx < 0 || eqIdx < colonIdx)) {
      splitIdx = eqIdx;
    } else if (colonIdx > 0) {
      splitIdx = colonIdx;
    }
    if (splitIdx <= 0) {
      return {
        entries: {},
        error: allowColonSeparator
          ? `无法解析请求头行「${line}」，请使用 Key: Value 或 KEY=VALUE 格式。`
          : `无法解析环境变量行「${line}」，请使用 KEY=VALUE 格式。`,
      };
    }
    const key = line.slice(0, splitIdx).trim();
    const val = line.slice(splitIdx + 1).trim();
    if (!key) {
      return { entries: {}, error: `键名不能为空：「${line}」。` };
    }
    entries[key] = val;
  }
  return { entries, error: null };
}

function buildFormFromServer(srv: McpServerSummary): ServerFormState {
  const transport = srv.transport === 'http' ? 'http' : 'stdio';
  return {
    name: srv.name,
    transport,
    command: srv.command ?? '',
    argsText: Array.isArray(srv.args) ? srv.args.join('\n') : '',
    envText: '',
    existingEnvKeys: Array.isArray(srv.env_keys) ? srv.env_keys : [],
    clearEnvKeys: [],
    url: srv.url ?? '',
    headersText: '',
    existingHeaderKeys: Array.isArray(srv.header_keys) ? srv.header_keys : [],
    clearHeaderKeys: [],
    readOnly: srv.read_only !== false,
    enabled: srv.enabled !== false,
  };
}

function warningsToDiagnostics(warnings?: string[]): McpDiagnosticItem[] {
  if (!Array.isArray(warnings)) return [];
  return warnings.map((message) => ({
    path: 'mcp',
    source: 'runtime',
    server: null,
    message,
  }));
}

const EMPTY_MCP_DIAGNOSTICS: McpDiagnosticItem[] = [];

export function McpPanel({
  open = true,
  baseUrl,
  servers: initialServers,
  diagnostics: initialDiagnostics = EMPTY_MCP_DIAGNOSTICS,
  locked = false,
  onReloaded,
  onServersChanged,
}: McpPanelProps) {
  const [overrideServers, setOverrideServers] = useState<McpServerSummary[] | null>(null);
  const [overrideDiagnostics, setOverrideDiagnostics] = useState<McpDiagnosticItem[] | null>(null);
  const [editorMode, setEditorMode] = useState<EditorMode>({ kind: 'closed' });
  const [form, setForm] = useState<ServerFormState>(EMPTY_FORM);
  const [rawJson, setRawJson] = useState('');
  const [overwriteJson, setOverwriteJson] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyServer, setBusyServer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const initialServersKey = JSON.stringify(initialServers);
  const initialDiagnosticsKey = JSON.stringify(initialDiagnostics);

  useEffect(() => {
    setOverrideServers(null);
  }, [initialServersKey, baseUrl, open]);

  useEffect(() => {
    setOverrideDiagnostics(null);
  }, [initialDiagnosticsKey, baseUrl, open]);

  useEffect(() => {
    setEditorMode({ kind: 'closed' });
    setConfirmDeleteName(null);
    setError(null);
    setNotice(null);
  }, [baseUrl, open]);

  const servers = overrideServers ?? initialServers;
  const diagnostics = overrideDiagnostics ?? initialDiagnostics;

  const userServers = servers.filter((srv) => !isPluginServer(srv));
  const pluginServers = servers.filter(isPluginServer);

  const applyServerUpdate = async (
    nextServers: McpServerSummary[],
    nextDiagnostics?: McpDiagnosticItem[],
    initialized = true,
  ) => {
    setOverrideServers(nextServers);
    const diags = nextDiagnostics ?? diagnostics;
    if (nextDiagnostics !== undefined) {
      setOverrideDiagnostics(nextDiagnostics);
    }
    const summary: McpSummary = {
      initialized,
      servers: nextServers,
      diagnostics: diags,
    };
    onReloaded?.(summary);
    await onServersChanged?.(nextServers);
  };

  const openAddForm = () => {
    if (locked) return;
    setError(null);
    setNotice(null);
    setConfirmDeleteName(null);
    setForm({ ...EMPTY_FORM });
    setEditorMode({ kind: 'add' });
  };

  const openEditForm = (srv: McpServerSummary) => {
    if (locked) return;
    setError(null);
    setNotice(null);
    setConfirmDeleteName(null);
    setForm(buildFormFromServer(srv));
    setEditorMode({ kind: 'edit', target: srv });
  };

  const openImportForm = () => {
    if (locked) return;
    setError(null);
    setNotice(null);
    setConfirmDeleteName(null);
    setEditorMode({ kind: 'import' });
  };

  const closeEditor = () => {
    setEditorMode({ kind: 'closed' });
    setError(null);
  };

  const handleReload = async () => {
    if (locked || reloading) return;
    setReloading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await reloadMcp(baseUrl);
      const nextServers = Array.isArray(res.mcp_servers) ? res.mcp_servers : res.mcp.servers;
      const nextDiagnostics =
        res.mcp.diagnostics.length > 0 ? res.mcp.diagnostics : warningsToDiagnostics(res.warnings);
      await applyServerUpdate(nextServers, nextDiagnostics, res.mcp.initialized);
      setNotice(`MCP 配置已重载（共 ${nextServers.length} 项服务）。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '重载 MCP 配置失败');
    } finally {
      setReloading(false);
    }
  };

  const handleSaveServer = async () => {
    if (locked || submitting) return;
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setError('请填写服务名称。');
      return;
    }

    let payload: UpsertMcpServerInput;
    if (form.transport === 'stdio') {
      const command = form.command.trim();
      if (!command) {
        setError('stdio 传输方式需要填写启动命令（command）。');
        return;
      }
      const args = form.argsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const parsedEnv = parseKeyValueLines(form.envText, false);
      if (parsedEnv.error) {
        setError(parsedEnv.error);
        return;
      }
      payload = {
        transport: 'stdio',
        enabled: form.enabled,
        read_only: form.readOnly,
        command,
        args,
      };
      if (Object.keys(parsedEnv.entries).length > 0) {
        payload.env = parsedEnv.entries;
      }
      if (form.clearEnvKeys.length > 0) {
        payload.clear_env_keys = form.clearEnvKeys;
      }
    } else {
      const url = form.url.trim();
      if (!url) {
        setError('http 传输方式需要填写服务地址（url）。');
        return;
      }
      const parsedHeaders = parseKeyValueLines(form.headersText, true);
      if (parsedHeaders.error) {
        setError(parsedHeaders.error);
        return;
      }
      payload = {
        transport: 'http',
        enabled: form.enabled,
        read_only: form.readOnly,
        url,
      };
      if (Object.keys(parsedHeaders.entries).length > 0) {
        payload.headers = parsedHeaders.entries;
      }
      if (form.clearHeaderKeys.length > 0) {
        payload.clear_header_keys = form.clearHeaderKeys;
      }
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await upsertMcpServer(trimmedName, payload, baseUrl);
      const nextDiagnostics = warningsToDiagnostics(res.warnings);
      await applyServerUpdate(res.mcp_servers, nextDiagnostics, res.mcp_enabled ?? true);
      setNotice(
        editorMode.kind === 'edit'
          ? `已更新 MCP 服务「${trimmedName}」。`
          : `已添加 MCP 服务「${trimmedName}」。`,
      );
      setEditorMode({ kind: 'closed' });
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存 MCP 服务失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleServer = async (srv: McpServerSummary) => {
    if (locked || busyServer) return;
    const nextEnabled = srv.enabled === false;
    setBusyServer(srv.name);
    setError(null);
    setNotice(null);
    try {
      const payload: UpsertMcpServerInput =
        srv.transport === 'http'
          ? {
              transport: 'http',
              enabled: nextEnabled,
              read_only: srv.read_only !== false,
              url: srv.url ?? '',
            }
          : {
              transport: srv.transport || 'stdio',
              enabled: nextEnabled,
              read_only: srv.read_only !== false,
              command: srv.command ?? '',
              args: Array.isArray(srv.args) ? srv.args : [],
            };
      const res = await upsertMcpServer(srv.name, payload, baseUrl);
      const nextDiagnostics = warningsToDiagnostics(res.warnings);
      await applyServerUpdate(res.mcp_servers, nextDiagnostics, res.mcp_enabled ?? true);
      setNotice(`已${nextEnabled ? '启用' : '禁用'} MCP 服务「${srv.name}」。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `切换「${srv.name}」状态失败`);
    } finally {
      setBusyServer(null);
    }
  };

  const handleDeleteServer = async (name: string) => {
    if (locked || busyServer) return;
    setBusyServer(name);
    setError(null);
    setNotice(null);
    try {
      const res = await deleteMcpServer(name, baseUrl);
      const nextDiagnostics = warningsToDiagnostics(res.warnings);
      await applyServerUpdate(res.mcp_servers, nextDiagnostics, res.mcp_enabled ?? true);
      setConfirmDeleteName(null);
      if (editorMode.kind === 'edit' && editorMode.target.name === name) {
        setEditorMode({ kind: 'closed' });
      }
      setNotice(`已删除 MCP 服务「${name}」。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `删除「${name}」失败`);
    } finally {
      setBusyServer(null);
    }
  };

  const handleImportJson = async () => {
    if (locked || submitting) return;
    const trimmed = rawJson.trim();
    if (!trimmed) {
      setError('请粘贴有效的 .mcp.json 内容。');
      return;
    }
    try {
      JSON.parse(trimmed);
    } catch {
      setError('JSON 格式有误，请检查括号、引号与逗号后重试。');
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await importMcpJson(trimmed, overwriteJson, baseUrl);
      const nextDiagnostics = warningsToDiagnostics(res.warnings);
      await applyServerUpdate(res.mcp_servers, nextDiagnostics, res.mcp_enabled ?? true);
      const importedCount = res.imported?.length ?? 0;
      const skippedCount = res.skipped?.length ?? 0;
      const parts = [`已导入 ${importedCount} 项`];
      if (skippedCount > 0) parts.push(`跳过 ${skippedCount} 项同名服务`);
      setNotice(`JSON 导入完成：${parts.join('，')}。`);
      setRawJson('');
      setEditorMode({ kind: 'closed' });
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入 MCP JSON 失败');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleClearExistingKey = (kind: 'env' | 'header', key: string) => {
    setForm((prev) => {
      if (kind === 'env') {
        const exists = prev.clearEnvKeys.includes(key);
        return {
          ...prev,
          clearEnvKeys: exists
            ? prev.clearEnvKeys.filter((k) => k !== key)
            : [...prev.clearEnvKeys, key],
        };
      }
      const exists = prev.clearHeaderKeys.includes(key);
      return {
        ...prev,
        clearHeaderKeys: exists
          ? prev.clearHeaderKeys.filter((k) => k !== key)
          : [...prev.clearHeaderKeys, key],
      };
    });
  };

  const renderServerCard = (srv: McpServerSummary, isPlugin: boolean) => {
    const tools = Array.isArray(srv.tools) ? srv.tools : [];
    const isEnabled = srv.enabled !== false;
    const statusMeta = getStatusMeta(srv);
    const isBusy = busyServer === srv.name;
    const confirmingDelete = confirmDeleteName === srv.name;
    const statusClass =
      statusMeta.tone === 'pass'
        ? ' infra-chip--pass'
        : statusMeta.tone === 'fail'
          ? ' infra-chip--fail'
          : statusMeta.tone === 'warn'
            ? ' infra-chip--warn'
            : '';

    return (
      <li
        key={`${srv.source}:${srv.name}`}
        className={`infra-list-item${!isEnabled ? ' infra-list-item--muted' : ''}`}
      >
        <div className="infra-list-row">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {srv.name}
            </span>
            {srv.transport && <span className="infra-chip infra-mono">{srv.transport}</span>}
            <span className={`infra-chip${statusClass}`}>{statusMeta.label}</span>
            <span className={`infra-chip${srv.read_only === false ? ' infra-chip--warn' : ''}`}>
              {srv.read_only !== false ? '只读' : '非只读告警'}
            </span>
            {isPlugin && (
              <span className="infra-chip">
                <Plug className="h-3 w-3" aria-hidden="true" />
                插件：{getPluginSourceName(srv)}
              </span>
            )}
          </div>

          {!isPlugin && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={isEnabled}
                aria-label={`${isEnabled ? '禁用' : '启用'}服务 ${srv.name}`}
                className="infra-switch"
                disabled={locked || isBusy}
                onClick={() => void handleToggleServer(srv)}
                title={isEnabled ? '禁用此服务' : '启用此服务'}
              >
                <span className="infra-switch-thumb" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="infra-icon-btn"
                aria-label={`编辑 ${srv.name}`}
                title="编辑服务"
                disabled={locked || isBusy}
                onClick={() => openEditForm(srv)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="infra-icon-btn"
                aria-label={`删除 ${srv.name}`}
                title="删除服务"
                disabled={locked || isBusy}
                onClick={() => setConfirmDeleteName(confirmingDelete ? null : srv.name)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {srv.transport === 'http' && srv.url && (
          <p className="infra-muted infra-mono m-0">{srv.url}</p>
        )}
        {srv.transport !== 'http' && srv.command && (
          <p className="infra-muted infra-mono m-0">
            {[srv.command, ...(Array.isArray(srv.args) ? srv.args : [])].join(' ')}
          </p>
        )}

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

        {isPlugin && (
          <p className="infra-plugin-hint m-0">
            此服务由插件提供，如需启停或卸载请前往「插件与技能」。
          </p>
        )}

        {!isPlugin && confirmingDelete && (
          <div className="infra-confirm-row" role="alert">
            <span>确认删除服务「{srv.name}」？此操作不会影响已落印的正式病历。</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="infra-btn infra-btn--secondary infra-btn--sm"
                disabled={isBusy}
                onClick={() => setConfirmDeleteName(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="infra-btn infra-btn--danger infra-btn--sm"
                disabled={locked || isBusy}
                onClick={() => void handleDeleteServer(srv.name)}
              >
                {isBusy ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        )}
      </li>
    );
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
        <div className="infra-section-header flex-wrap">
          <h3 className="infra-section-title">已配置服务（{servers.length}）</h3>
          <div className="infra-toolbar">
            <button
              type="button"
              className="infra-btn infra-btn--secondary infra-btn--sm"
              disabled={locked || submitting}
              onClick={openAddForm}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增服务
            </button>
            <button
              type="button"
              className="infra-btn infra-btn--secondary infra-btn--sm"
              disabled={locked || submitting}
              onClick={openImportForm}
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              粘贴 JSON 导入
            </button>
            <button
              type="button"
              className="infra-btn infra-btn--secondary infra-btn--sm"
              disabled={locked || reloading}
              onClick={() => void handleReload()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {reloading ? '重载中…' : '重载配置'}
            </button>
          </div>
        </div>

        {(editorMode.kind === 'add' || editorMode.kind === 'edit') && (
          <div className="infra-inline-form" aria-label={editorMode.kind === 'edit' ? '编辑 MCP 服务' : '新增 MCP 服务'}>
            <div className="infra-section-header">
              <h4 className="infra-section-title">
                {editorMode.kind === 'edit' ? `编辑服务：${editorMode.target.name}` : '新增 MCP 服务'}
              </h4>
              <button
                type="button"
                className="infra-icon-btn"
                aria-label="取消编辑"
                onClick={closeEditor}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="infra-grid-2">
              <label className="infra-field">
                <span className="infra-label">服务名称</span>
                <input
                  type="text"
                  className="infra-input infra-input--mono"
                  placeholder="例如 pubmed-ro"
                  value={form.name}
                  disabled={editorMode.kind === 'edit' || submitting}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                />
              </label>

              <div className="infra-field">
                <label htmlFor="mcp-transport-select" className="infra-label">
                  传输类型
                </label>
                <CustomSelect
                  id="mcp-transport-select"
                  value={form.transport}
                  options={MCP_TRANSPORT_OPTIONS}
                  disabled={submitting}
                  onChange={(next) =>
                    setForm((prev) => ({
                      ...prev,
                      transport: next === 'http' ? 'http' : 'stdio',
                    }))
                  }
                />
              </div>
            </div>

            {form.transport === 'stdio' ? (
              <>
                <label className="infra-field">
                  <span className="infra-label">启动命令（command）</span>
                  <input
                    type="text"
                    className="infra-input infra-input--mono"
                    placeholder="例如 npx 或 uvx"
                    value={form.command}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, command: e.target.value }))}
                  />
                </label>

                <label className="infra-field">
                  <span className="infra-label">启动参数（每行一个）</span>
                  <textarea
                    className="infra-textarea infra-textarea--mono infra-textarea--compact"
                    placeholder={'-y\n@modelcontextprotocol/server-pubmed'}
                    value={form.argsText}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, argsText: e.target.value }))}
                  />
                </label>

                <div className="infra-field">
                  <span className="infra-label">
                    环境变量（env，每行 KEY=VALUE）
                    {editorMode.kind === 'edit' && form.existingEnvKeys.length > 0 && ' · 留空保留原值'}
                  </span>
                  {editorMode.kind === 'edit' && form.existingEnvKeys.length > 0 && (
                    <div className="infra-key-chip-row">
                      {form.existingEnvKeys.map((key) => {
                        const marked = form.clearEnvKeys.includes(key);
                        return (
                          <span
                            key={key}
                            className={`infra-chip infra-mono${marked ? ' infra-chip--fail' : ''}`}
                          >
                            {key}
                            <button
                              type="button"
                              className="infra-chip-remove"
                              aria-label={marked ? `保留环境变量 ${key}` : `移除环境变量 ${key}`}
                              title={marked ? '取消移除' : '标记移除'}
                              onClick={() => toggleClearExistingKey('env', key)}
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </span>
                        );
                      })}
                      <span className="infra-muted">已保存键名，留空保留原值</span>
                    </div>
                  )}
                  <textarea
                    className="infra-textarea infra-textarea--mono infra-textarea--compact"
                    aria-label="环境变量"
                    placeholder={
                      editorMode.kind === 'edit' && form.existingEnvKeys.length > 0
                        ? '留空保留原值；如需新增或覆盖请填写 KEY=VALUE'
                        : 'API_KEY=your-token'
                    }
                    value={form.envText}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, envText: e.target.value }))}
                  />
                </div>
              </>
            ) : (
              <>
                <label className="infra-field">
                  <span className="infra-label">服务地址（url）</span>
                  <input
                    type="text"
                    className="infra-input infra-input--mono"
                    placeholder="https://mcp.example.org/readonly"
                    value={form.url}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
                  />
                </label>

                <div className="infra-field">
                  <span className="infra-label">
                    请求头（headers，每行 Key: Value 或 KEY=VALUE）
                    {editorMode.kind === 'edit' && form.existingHeaderKeys.length > 0 && ' · 留空保留原值'}
                  </span>
                  {editorMode.kind === 'edit' && form.existingHeaderKeys.length > 0 && (
                    <div className="infra-key-chip-row">
                      {form.existingHeaderKeys.map((key) => {
                        const marked = form.clearHeaderKeys.includes(key);
                        return (
                          <span
                            key={key}
                            className={`infra-chip infra-mono${marked ? ' infra-chip--fail' : ''}`}
                          >
                            {key}
                            <button
                              type="button"
                              className="infra-chip-remove"
                              aria-label={marked ? `保留请求头 ${key}` : `移除请求头 ${key}`}
                              title={marked ? '取消移除' : '标记移除'}
                              onClick={() => toggleClearExistingKey('header', key)}
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </span>
                        );
                      })}
                      <span className="infra-muted">已保存键名，留空保留原值</span>
                    </div>
                  )}
                  <textarea
                    className="infra-textarea infra-textarea--mono infra-textarea--compact"
                    aria-label="请求头"
                    placeholder={
                      editorMode.kind === 'edit' && form.existingHeaderKeys.length > 0
                        ? '留空保留原值；如需新增或覆盖请填写 Header: Value'
                        : 'Authorization: Bearer your-token'
                    }
                    value={form.headersText}
                    disabled={submitting}
                    onChange={(e) => setForm((prev) => ({ ...prev, headersText: e.target.value }))}
                  />
                </div>
              </>
            )}

            <label className="infra-checkbox-row">
              <input
                type="checkbox"
                checked={form.readOnly}
                disabled={submitting}
                onChange={(e) => setForm((prev) => ({ ...prev, readOnly: e.target.checked }))}
              />
              <span>标记为只读服务（推荐）</span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="infra-btn infra-btn--secondary infra-btn--sm"
                disabled={submitting}
                onClick={closeEditor}
              >
                取消
              </button>
              <button
                type="button"
                className="infra-btn infra-btn--primary infra-btn--sm"
                disabled={locked || submitting}
                onClick={() => void handleSaveServer()}
              >
                {submitting ? '保存中…' : '保存服务'}
              </button>
            </div>
          </div>
        )}

        {editorMode.kind === 'import' && (
          <div className="infra-inline-form" aria-label="粘贴 JSON 导入 MCP 服务">
            <div className="infra-section-header">
              <h4 className="infra-section-title">粘贴 .mcp.json 导入</h4>
              <button
                type="button"
                className="infra-icon-btn"
                aria-label="取消导入"
                onClick={closeEditor}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <label className="infra-field">
              <span className="infra-label">标准 .mcp.json 内容</span>
              <textarea
                className="infra-textarea infra-textarea--mono infra-textarea--compact"
                placeholder={'{\n  "mcpServers": {\n    "pubmed-ro": { "command": "npx", "args": ["-y", "server-pubmed"] }\n  }\n}'}
                value={rawJson}
                disabled={submitting}
                onChange={(e) => setRawJson(e.target.value)}
              />
            </label>

            <label className="infra-checkbox-row">
              <input
                type="checkbox"
                checked={overwriteJson}
                disabled={submitting}
                onChange={(e) => setOverwriteJson(e.target.checked)}
              />
              <span>覆盖同名服务</span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="infra-btn infra-btn--secondary infra-btn--sm"
                disabled={submitting}
                onClick={closeEditor}
              >
                取消
              </button>
              <button
                type="button"
                className="infra-btn infra-btn--primary infra-btn--sm"
                disabled={locked || submitting}
                onClick={() => void handleImportJson()}
              >
                {submitting ? '导入中…' : '校验并导入'}
              </button>
            </div>
          </div>
        )}

        {servers.length === 0 ? (
          <p className="infra-section-desc">当前未配置外部只读 MCP 服务。</p>
        ) : (
          <div className="flex flex-col gap-3">
            {userServers.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="infra-group-header">
                  <h4 className="infra-group-title">用户自配服务（{userServers.length}）</h4>
                </div>
                <ul className="infra-list">{userServers.map((srv) => renderServerCard(srv, false))}</ul>
              </div>
            )}

            {pluginServers.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="infra-group-header">
                  <h4 className="infra-group-title">插件自带服务（{pluginServers.length}）</h4>
                </div>
                <ul className="infra-list">{pluginServers.map((srv) => renderServerCard(srv, true))}</ul>
              </div>
            )}
          </div>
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
  onServersChanged,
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
        open={open}
        baseUrl={baseUrl}
        servers={servers}
        diagnostics={diagnostics}
        locked={locked}
        onReloaded={onReloaded}
        onServersChanged={onServersChanged}
      />
    </InfraModal>
  );
}
