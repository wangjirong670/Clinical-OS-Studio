import {
  buildQueryString,
  normalizeProviderKind,
  requestJson,
  toBackendProviderKind,
} from './client';
import type {
  AddSourceMountInput,
  AddSourceMountResponse,
  DoctorPluginDiagnostic,
  McpServerSummary,
  MountsResponse,
  PluginInfo,
  PluginSkillInfo,
  ProviderConfig,
  RemoveSourceMountResponse,
  SourceContextResponse,
  SourceFileInfo,
  SourceMountRecord,
  SourceMountsOverview,
  SourcesResponse,
  WorkspaceStatus,
} from './types';

export { normalizeProviderKind, toBackendProviderKind };

export function normalizePluginInfo(raw: unknown): PluginInfo {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const sourceFileCount =
    typeof rec.source_file_count === 'number' && Number.isFinite(rec.source_file_count)
      ? rec.source_file_count
      : undefined;
  const hasMcp = Boolean(rec.has_mcp ?? rec.has_mcp_config ?? false);
  const skills: Array<string | PluginSkillInfo> = Array.isArray(rec.skills)
    ? rec.skills
        .map((item): string | PluginSkillInfo | null => {
          if (typeof item === 'string') return item;
          if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string') {
            const s = item as Record<string, unknown>;
            const entry: PluginSkillInfo = { name: s.name as string };
            if (typeof s.qualified_name === 'string') entry.qualified_name = s.qualified_name;
            if (typeof s.description === 'string') entry.description = s.description;
            return entry;
          }
          return null;
        })
        .filter((x): x is string | PluginSkillInfo => x !== null)
    : [];

  return {
    ...rec,
    name: typeof rec.name === 'string' ? rec.name : '',
    version: typeof rec.version === 'string' ? rec.version : undefined,
    description: typeof rec.description === 'string' ? rec.description : undefined,
    enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
    skills,
    has_sources:
      typeof rec.has_sources === 'boolean'
        ? rec.has_sources
        : typeof sourceFileCount === 'number'
          ? sourceFileCount > 0
          : false,
    has_mcp: hasMcp,
    ...(typeof rec.has_mcp_config === 'boolean' ? { has_mcp_config: rec.has_mcp_config } : {}),
    ...(sourceFileCount !== undefined ? { source_file_count: sourceFileCount } : {}),
  };
}

export function normalizeMcpServerSummary(raw: unknown): McpServerSummary {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : true;
  return {
    name: typeof rec.name === 'string' ? rec.name : '',
    source: typeof rec.source === 'string' ? rec.source : 'user',
    transport: typeof rec.transport === 'string' ? rec.transport : 'stdio',
    enabled,
    read_only: typeof rec.read_only === 'boolean' ? rec.read_only : true,
    status: typeof rec.status === 'string' ? rec.status : enabled ? 'unknown' : 'disabled',
    tools: Array.isArray(rec.tools)
      ? rec.tools.filter((t): t is string => typeof t === 'string')
      : [],
    error: typeof rec.error === 'string' ? rec.error : null,
    ...(rec.command !== undefined
      ? { command: typeof rec.command === 'string' ? rec.command : null }
      : {}),
    ...(Array.isArray(rec.args)
      ? { args: rec.args.filter((a): a is string => typeof a === 'string') }
      : {}),
    ...(Array.isArray(rec.env_keys)
      ? { env_keys: rec.env_keys.filter((k): k is string => typeof k === 'string') }
      : {}),
    ...(rec.url !== undefined
      ? { url: typeof rec.url === 'string' ? rec.url : null }
      : {}),
    ...(Array.isArray(rec.header_keys)
      ? { header_keys: rec.header_keys.filter((k): k is string => typeof k === 'string') }
      : {}),
  };
}

export function normalizePluginDiagnostics(raw: unknown): DoctorPluginDiagnostic[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((d) =>
    typeof d === 'string' ? { message: d } : (d as DoctorPluginDiagnostic),
  );
}

export function normalizeWorkspaceStatus(raw: unknown): WorkspaceStatus {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const rawProvider =
    typeof rec.provider === 'string'
      ? rec.provider
      : typeof rec.kind === 'string'
        ? rec.kind
        : undefined;
  return {
    ...(rec as unknown as WorkspaceStatus),
    ok: Boolean(rec.ok),
    ...(rawProvider !== undefined ? { provider: normalizeProviderKind(rawProvider) } : {}),
    plugins: Array.isArray(rec.plugins) ? rec.plugins.map(normalizePluginInfo) : [],
    plugin_diagnostics: Array.isArray(rec.plugin_diagnostics)
      ? normalizePluginDiagnostics(rec.plugin_diagnostics)
      : undefined,
    mcp_servers: Array.isArray(rec.mcp_servers)
      ? rec.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}

export function normalizeProviderConfig(raw: unknown): ProviderConfig {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const inner = (
    typeof rec.config === 'object' && rec.config !== null ? rec.config : rec
  ) as Record<string, unknown>;
  const provider = normalizeProviderKind(
    typeof inner.provider === 'string'
      ? inner.provider
      : typeof inner.kind === 'string'
        ? inner.kind
        : undefined,
  );

  return {
    has_api_key: Boolean(inner.has_api_key),
    api_key_source: typeof inner.api_key_source === 'string' ? inner.api_key_source : inner.has_api_key ? 'override' : 'none',
    config_source: typeof inner.config_source === 'string' ? inner.config_source : inner.is_active ? 'active' : 'default',
    provider,
    base_url: typeof inner.base_url === 'string' ? inner.base_url : '',
    model: typeof inner.model === 'string' ? inner.model : '',
    model_display_name: typeof inner.model_display_name === 'string' ? inner.model_display_name : null,
    context_window_tokens: typeof inner.context_window_tokens === 'number' ? inner.context_window_tokens : null,
    max_tokens: typeof inner.max_tokens === 'number' ? inner.max_tokens : 4096,
    auto_compact_percent: typeof inner.auto_compact_percent === 'number' ? inner.auto_compact_percent : 80,
    input_modalities: Array.isArray(inner.input_modalities)
      ? inner.input_modalities.filter((m): m is string => typeof m === 'string')
      : ['text'],
    reasoning_effort: (inner.reasoning_effort as ProviderConfig['reasoning_effort']) ?? null,
    anthropic_version: typeof inner.anthropic_version === 'string' ? inner.anthropic_version : null,
    active_profile_id:
      typeof rec.active_profile_id === 'string'
        ? rec.active_profile_id
        : typeof inner.active_profile_id === 'string'
          ? inner.active_profile_id
          : inner.is_active && typeof inner.profile_id === 'string'
            ? inner.profile_id
            : null,
    persisted: Boolean(inner.persisted),
    model_profiles: Array.isArray(inner.model_profiles)
      ? (inner.model_profiles as ProviderConfig['model_profiles'])
      : [],
  };
}

export function normalizeSourceMountsOverview(raw: unknown): SourceMountsOverview {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const savedMounts = Array.isArray(rec.saved_mounts) ? (rec.saved_mounts as SourceMountRecord[]) : [];
  const pluginMounts = Array.isArray(rec.plugin_mounts) ? (rec.plugin_mounts as SourceMountRecord[]) : [];
  const primaryRoot = typeof rec.primary_root === 'string' && rec.primary_root.trim().length > 0
    ? rec.primary_root
    : null;
  const rawPrimary = rec.primary && typeof rec.primary === 'object'
    ? (rec.primary as SourceMountRecord)
    : primaryRoot
      ? { alias: 'primary', available: true, file_count: 0, path: primaryRoot }
      : null;

  return {
    primary: rawPrimary,
    primary_root: primaryRoot ?? rawPrimary?.path ?? null,
    saved_mounts: savedMounts,
    plugin_mounts: pluginMounts,
  };
}

export async function getWorkspaceStatus(baseUrl?: string): Promise<WorkspaceStatus> {
  const raw = await requestJson<unknown>('/api/workspace/status', {
    method: 'GET',
    baseUrl,
  });
  return normalizeWorkspaceStatus(raw);
}

export async function getProviderConfig(baseUrl?: string): Promise<ProviderConfig> {
  const raw = await requestJson<unknown>('/api/provider/config', {
    method: 'GET',
    baseUrl,
  });
  return normalizeProviderConfig(raw);
}

export async function listSources(baseUrl?: string): Promise<SourcesResponse> {
  const raw = await requestJson<{
    ok: boolean;
    configured: boolean;
    root?: string;
    files?: Array<string | SourceFileInfo>;
  }>('/api/sources', {
    method: 'GET',
    baseUrl,
  });
  const files: SourceFileInfo[] = Array.isArray(raw.files)
    ? raw.files.map((item) =>
        typeof item === 'string'
          ? { rel_path: item, size_bytes: 0, sha256: '' }
          : item,
      )
    : [];
  return {
    ok: raw.ok,
    configured: raw.configured,
    root: raw.root,
    files,
  };
}

export async function listSourceMounts(baseUrl?: string): Promise<MountsResponse> {
  const raw = await requestJson<{ ok: boolean; mounts: unknown }>('/api/sources/mounts', {
    method: 'GET',
    baseUrl,
  });
  return {
    ok: raw.ok,
    mounts: normalizeSourceMountsOverview(raw.mounts),
  };
}

export async function addSourceMount(
  input: AddSourceMountInput,
  baseUrl?: string,
): Promise<AddSourceMountResponse> {
  const raw = await requestJson<AddSourceMountResponse>('/api/sources/mounts', {
    method: 'POST',
    body: JSON.stringify(input),
    baseUrl,
  });
  return {
    ...raw,
    mounts: normalizeSourceMountsOverview(raw.mounts),
  };
}

export async function removeSourceMount(
  alias: string,
  baseUrl?: string,
): Promise<RemoveSourceMountResponse> {
  const raw = await requestJson<RemoveSourceMountResponse>(
    `/api/sources/mounts/${encodeURIComponent(alias)}`,
    {
      method: 'DELETE',
      baseUrl,
    },
  );
  return {
    ...raw,
    mounts: normalizeSourceMountsOverview(raw.mounts),
  };
}

export async function getSourceContext(
  params: { relPath: string; startLine?: number; endLine?: number },
  baseUrl?: string,
): Promise<SourceContextResponse> {
  const qs = buildQueryString({
    rel_path: params.relPath,
    start_line: params.startLine,
    end_line: params.endLine,
  });
  return requestJson<SourceContextResponse>(`/api/sources/context${qs}`, {
    method: 'GET',
    baseUrl,
  });
}
