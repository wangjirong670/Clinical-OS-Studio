import {
  buildQueryString,
  normalizeProviderKind,
  requestJson,
  toBackendProviderKind,
} from './client';
import {
  normalizeMcpServerSummary,
  normalizePluginDiagnostics,
  normalizePluginInfo,
  normalizeProviderConfig,
  normalizeSourceMountsOverview,
} from './sources';
import { normalizeLedgerSummary } from './ledgers';
import type {
  ApiKeySource,
  ClinicianInstructionsView,
  DeleteMcpServerResponse,
  DeletePluginResponse,
  DeleteProviderProfileResponse,
  DoctorPluginDiagnostic,
  DoctorReport,
  ImportMcpJsonResponse,
  ImportPluginResponse,
  LedgerSummary,
  ListMcpServersResponse,
  ListPluginsResponse,
  McpServerSummary,
  McpSummary,
  PluginInfo,
  ProviderConfigView,
  ProviderProbeInput,
  ProviderProbeResult,
  ProviderProfileView,
  ProviderProfilesListResponse,
  ReloadMcpResponse,
  ReloadPluginsResponse,
  SetCompactProfileResponse,
  SetPluginEnabledResponse,
  UpdateClinicianInstructionsResult,
  UpdateProviderConfigInput,
  UpsertMcpServerInput,
  UpsertMcpServerResponse,
  UpsertProviderProfileInput,
  UpsertProviderProfileResponse,
} from './types';

export { normalizeProviderKind, toBackendProviderKind };

export interface SessionScopeQueryParams {
  ledgerId?: string;
  branch?: string;
  sessionId?: string;
}

function normalizeOperatorView(raw: unknown): ClinicianInstructionsView {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const exists = Boolean(rec.exists);
  const content = typeof rec.content === 'string' ? rec.content : null;
  const snapshotTaken = Boolean(
    rec.clinician_instructions_snapshot_taken ?? rec.snapshot_taken ?? false,
  );
  const loaded = Boolean(
    rec.clinician_instructions_loaded ??
      (Boolean(rec.enabled ?? true) && exists && (content?.trim().length ?? 0) > 0),
  );
  return {
    ok: typeof rec.ok === 'boolean' ? rec.ok : undefined,
    enabled: typeof rec.enabled === 'boolean' ? rec.enabled : undefined,
    filename: typeof rec.filename === 'string' ? rec.filename : undefined,
    path: typeof rec.path === 'string' ? rec.path : null,
    exists,
    content,
    read_error: typeof rec.read_error === 'string' ? rec.read_error : undefined,
    snapshot_taken: snapshotTaken,
    clinician_instructions_loaded: loaded,
    clinician_instructions_snapshot_taken: snapshotTaken,
  };
}

function normalizeDoctorReport(raw: unknown): DoctorReport {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

  const rawProvider = (rec.provider ?? {}) as Record<string, unknown>;
  const providerCfg = (rawProvider.config ?? rawProvider) as Record<string, unknown>;
  const providerKind = normalizeProviderKind(
    typeof providerCfg.provider === 'string'
      ? providerCfg.provider
      : typeof providerCfg.kind === 'string'
        ? providerCfg.kind
        : undefined,
  );

  const rawPlugins = (rec.plugins ?? {}) as Record<string, unknown>;
  const pluginList: PluginInfo[] = Array.isArray(rawPlugins.plugins)
    ? rawPlugins.plugins.map(normalizePluginInfo)
    : [];
  const computedSkillCount = pluginList.reduce(
    (sum, p) => sum + (Array.isArray(p.skills) ? p.skills.length : 0),
    0,
  );
  const pluginCount =
    typeof rawPlugins.plugin_count === 'number' ? rawPlugins.plugin_count : pluginList.length;
  const skillCount =
    typeof rawPlugins.skill_count === 'number' ? rawPlugins.skill_count : computedSkillCount;
  const pluginDiags: DoctorPluginDiagnostic[] = normalizePluginDiagnostics(rawPlugins.diagnostics);

  const clinician = normalizeOperatorView(rec.clinician);

  const rawLedgers = (rec.ledgers ?? {}) as Record<string, unknown>;
  const ledgersList: LedgerSummary[] = Array.isArray(rawLedgers.ledgers)
    ? (rawLedgers.ledgers as LedgerSummary[]).map(normalizeLedgerSummary)
    : [];

  return {
    ok: typeof rec.ok === 'boolean' ? rec.ok : undefined,
    distro: typeof rec.distro === 'string' ? rec.distro : undefined,
    distro_version: typeof rec.distro_version === 'string' ? rec.distro_version : undefined,
    kernel_abi_version:
      typeof rec.kernel_abi_version === 'string' ? rec.kernel_abi_version : undefined,
    provider: {
      provider: providerKind,
      model: typeof providerCfg.model === 'string' ? providerCfg.model : '',
      base_url: typeof providerCfg.base_url === 'string' ? providerCfg.base_url : '',
      config_source:
        typeof providerCfg.config_source === 'string'
          ? providerCfg.config_source
          : providerCfg.is_active
            ? 'active'
            : 'default',
      has_api_key: Boolean(providerCfg.has_api_key),
      api_key_source:
        typeof providerCfg.api_key_source === 'string'
          ? providerCfg.api_key_source
          : providerCfg.has_api_key
            ? 'configured'
            : 'none',
      config: rawProvider.config as DoctorReport['provider']['config'],
      probe: (rawProvider.probe as ProviderProbeResult) ?? {
        reachable: false,
        models: [],
      },
    },
    sources: normalizeSourceMountsOverview(rec.sources),
    plugins: {
      plugin_count: pluginCount,
      skill_count: skillCount,
      plugins: pluginList,
      diagnostics: pluginDiags,
      mcp_enabled: typeof rawPlugins.mcp_enabled === 'boolean' ? rawPlugins.mcp_enabled : undefined,
      mcp_tool_count:
        typeof rawPlugins.mcp_tool_count === 'number' ? rawPlugins.mcp_tool_count : undefined,
      mcp_warnings: Array.isArray(rawPlugins.mcp_warnings)
        ? (rawPlugins.mcp_warnings as string[])
        : undefined,
    },
    clinician,
    ledgers: {
      data_dir_configured:
        typeof rawLedgers.data_dir_configured === 'boolean'
          ? rawLedgers.data_dir_configured
          : undefined,
      ledgers: ledgersList,
      error: typeof rawLedgers.error === 'string' ? rawLedgers.error : null,
    },
  };
}

function normalizeProviderProfile(raw: unknown): ProviderProfileView {
  const rec = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const id =
    typeof rec.id === 'string'
      ? rec.id
      : typeof rec.profile_id === 'string'
        ? rec.profile_id
        : '';
  const provider = normalizeProviderKind(
    typeof rec.provider === 'string'
      ? rec.provider
      : typeof rec.kind === 'string'
        ? rec.kind
        : undefined,
  );
  const displayName =
    typeof rec.label === 'string' && rec.label.trim().length > 0
      ? rec.label
      : typeof rec.name === 'string' && rec.name.trim().length > 0
        ? rec.name
        : id;
  const hasApiKey = Boolean(rec.has_api_key);
  const hasSavedApiKey = Boolean(rec.has_saved_api_key ?? hasApiKey);
  const apiKeySource = (
    typeof rec.api_key_source === 'string'
      ? rec.api_key_source
      : hasSavedApiKey
        ? 'override'
        : 'none'
  ) as ApiKeySource;

  return {
    id,
    name: displayName,
    label: displayName,
    provider,
    base_url: typeof rec.base_url === 'string' ? rec.base_url : '',
    model: typeof rec.model === 'string' ? rec.model : '',
    model_display_name: typeof rec.model_display_name === 'string' ? rec.model_display_name : null,
    api_key_env: typeof rec.api_key_env === 'string' ? rec.api_key_env : '',
    has_api_key: hasApiKey,
    has_saved_api_key: hasSavedApiKey,
    api_key_source: apiKeySource,
    context_window_tokens:
      typeof rec.context_window_tokens === 'number' ? rec.context_window_tokens : null,
    max_tokens: typeof rec.max_tokens === 'number' ? rec.max_tokens : 4096,
    auto_compact_percent:
      typeof rec.auto_compact_percent === 'number' ? rec.auto_compact_percent : 80,
    input_modalities: Array.isArray(rec.input_modalities)
      ? rec.input_modalities.filter((m): m is string => typeof m === 'string')
      : ['text'],
    reasoning_effort: (rec.reasoning_effort as ProviderProfileView['reasoning_effort']) ?? null,
  };
}

export async function probeProviderModels(
  input: ProviderProbeInput,
  baseUrl?: string,
): Promise<ProviderProbeResult> {
  const rawKind = input.kind ?? input.provider;
  const backendKind = rawKind ? toBackendProviderKind(rawKind) : undefined;
  const payload: Record<string, unknown> = {
    base_url: input.base_url,
  };
  if (backendKind !== undefined) {
    payload.kind = backendKind;
    payload.provider = backendKind;
  }
  if (typeof input.api_key_env === 'string' && input.api_key_env.trim().length > 0) {
    payload.api_key_env = input.api_key_env.trim();
  }
  if (input.api_key !== undefined) {
    payload.api_key = input.api_key;
  }
  if (input.model !== undefined) {
    payload.model = input.model;
  }
  if (input.profile_id !== undefined) {
    payload.profile_id = input.profile_id;
  }

  return requestJson<ProviderProbeResult>('/api/provider/probe', {
    method: 'POST',
    body: JSON.stringify(payload),
    baseUrl,
  });
}

export async function updateProviderConfig(
  input: UpdateProviderConfigInput,
  baseUrl?: string,
): Promise<ProviderConfigView> {
  const backendKind = toBackendProviderKind(input.provider);
  const clearReasoning =
    input.clear_reasoning_effort === true ||
    input.reasoning_effort === null ||
    input.reasoning_effort === 'off';
  const clearContextWindow =
    input.clear_context_window === true || input.context_window_tokens === null;
  const reasoningEffort = clearReasoning ? null : input.reasoning_effort;
  const payload: Record<string, unknown> = {
    ...input,
    provider: backendKind,
    kind: backendKind,
    reasoning_effort: reasoningEffort,
  };
  if (clearReasoning) {
    payload.reasoning_effort = null;
    payload.clear_reasoning_effort = true;
  }
  if (clearContextWindow) {
    payload.context_window_tokens = null;
    payload.clear_context_window = true;
  }

  const raw = await requestJson<unknown>('/api/provider/config', {
    method: 'POST',
    body: JSON.stringify(payload),
    baseUrl,
  });
  return normalizeProviderConfig(raw);
}

export async function listProviderProfiles(
  baseUrl?: string,
): Promise<ProviderProfilesListResponse> {
  const raw = await requestJson<{
    ok: true;
    active_profile_id?: string | null;
    compact_profile_id?: string | null;
    profiles?: unknown[];
  }>('/api/provider/profiles', {
    method: 'GET',
    baseUrl,
  });
  return {
    ok: true,
    active_profile_id: typeof raw.active_profile_id === 'string' ? raw.active_profile_id : null,
    compact_profile_id: typeof raw.compact_profile_id === 'string' ? raw.compact_profile_id : null,
    profiles: Array.isArray(raw.profiles) ? raw.profiles.map(normalizeProviderProfile) : [],
  };
}

export async function setCompactProfile(
  profileId: string | null,
  baseUrl?: string,
): Promise<SetCompactProfileResponse> {
  const raw = await requestJson<{
    ok: true;
    compact_profile_id?: string | null;
  }>('/api/provider/compact-profile', {
    method: 'PUT',
    body: JSON.stringify({ profile_id: profileId && profileId.trim() ? profileId.trim() : null }),
    baseUrl,
  });
  return {
    ok: true,
    compact_profile_id: typeof raw.compact_profile_id === 'string' ? raw.compact_profile_id : null,
  };
}

export async function upsertProviderProfile(
  profileId: string,
  input: UpsertProviderProfileInput,
  baseUrl?: string,
): Promise<UpsertProviderProfileResponse> {
  const resolvedLabel = (
    typeof input.label === 'string' && input.label.trim().length > 0
      ? input.label
      : input.name
  ).trim();
  const backendKind = toBackendProviderKind(input.provider);
  const clearReasoning =
    input.clear_reasoning_effort === true ||
    input.reasoning_effort === null ||
    input.reasoning_effort === 'off';
  const clearContextWindow =
    input.clear_context_window === true || input.context_window_tokens === null;
  const reasoningEffort = clearReasoning ? null : input.reasoning_effort;

  const payload: Record<string, unknown> = {
    ...input,
    name: resolvedLabel || input.name,
    label: resolvedLabel || input.name,
    provider: backendKind,
    kind: backendKind,
    reasoning_effort: reasoningEffort,
  };
  if (clearReasoning) {
    payload.reasoning_effort = null;
    payload.clear_reasoning_effort = true;
  } else if (input.clear_reasoning_effort === false) {
    payload.clear_reasoning_effort = false;
  }
  if (clearContextWindow) {
    payload.context_window_tokens = null;
    payload.clear_context_window = true;
  } else if (input.clear_context_window === false) {
    payload.clear_context_window = false;
  }
  if (input.api_key_env === null) {
    payload.api_key_env = null;
  }
  if (input.clear_api_key === true) {
    payload.clear_api_key = true;
  }

  const raw = await requestJson<{
    ok: true;
    profile: unknown;
    active_profile_id?: string | null;
    provider_config?: unknown;
  }>(
    `/api/provider/profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
  const profile = normalizeProviderProfile(raw.profile);
  return {
    ok: true,
    profile,
    active_profile_id: typeof raw.active_profile_id === 'string' ? raw.active_profile_id : null,
    provider_config: normalizeProviderConfig(raw.provider_config ?? raw.profile),
  };
}

export async function activateProviderProfile(
  profileId: string,
  baseUrl?: string,
): Promise<ProviderConfigView> {
  const raw = await requestJson<unknown>(
    `/api/provider/profiles/${encodeURIComponent(profileId)}/activate`,
    {
      method: 'POST',
      baseUrl,
    },
  );
  return normalizeProviderConfig(raw);
}

export async function deleteProviderProfile(
  profileId: string,
  baseUrl?: string,
): Promise<DeleteProviderProfileResponse> {
  const raw = await requestJson<{
    ok: true;
    profile_id: string;
    deleted: true;
    active_profile_id?: string | null;
  }>(
    `/api/provider/profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'DELETE',
      baseUrl,
    },
  );
  return {
    ok: true,
    profile_id: raw.profile_id,
    deleted: raw.deleted,
    active_profile_id: typeof raw.active_profile_id === 'string' ? raw.active_profile_id : null,
  };
}

export async function getOperatorInstructions(
  query?: SessionScopeQueryParams,
  baseUrl?: string,
): Promise<ClinicianInstructionsView> {
  const qs = query
    ? buildQueryString({
        ledger_id: query.ledgerId,
        branch: query.branch,
        session_id: query.sessionId,
      })
    : '';
  const raw = await requestJson<unknown>(`/api/operator${qs}`, {
    method: 'GET',
    baseUrl,
  });
  return normalizeOperatorView(raw);
}

export const getClinicianInstructions = getOperatorInstructions;

/**
 * Updates CLINICIAN.md via HTTP PUT /api/operator.
 * Changes take effect only in newly started sessions (current session snapshot stays frozen).
 */
export async function updateOperatorInstructions(
  content: string,
  baseUrl?: string,
): Promise<UpdateClinicianInstructionsResult> {
  return requestJson<UpdateClinicianInstructionsResult>('/api/operator', {
    method: 'PUT',
    body: JSON.stringify({ content }),
    baseUrl,
  });
}

export const updateClinicianInstructions = updateOperatorInstructions;

export async function getDoctorReport(
  query?: SessionScopeQueryParams,
  baseUrl?: string,
): Promise<DoctorReport> {
  const qs = query
    ? buildQueryString({
        ledger_id: query.ledgerId,
        branch: query.branch,
        session_id: query.sessionId,
      })
    : '';
  const raw = await requestJson<unknown>(`/api/doctor${qs}`, {
    method: 'GET',
    baseUrl,
  });
  return normalizeDoctorReport(raw);
}

export async function listMcpServers(baseUrl?: string): Promise<ListMcpServersResponse> {
  const raw = await requestJson<{
    ok: true;
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>('/api/mcp/servers', {
    method: 'GET',
    baseUrl,
  });
  const rawWarnings = raw.warnings ?? raw.mcp_warnings;
  return {
    ok: true,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    warnings: Array.isArray(rawWarnings) ? rawWarnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : [],
  };
}

export async function upsertMcpServer(
  name: string,
  input: UpsertMcpServerInput,
  baseUrl?: string,
): Promise<UpsertMcpServerResponse> {
  const bodyPayload: Record<string, unknown> = {
    ...input,
    type: input.transport,
  };
  const raw = await requestJson<{
    ok: true;
    server?: unknown;
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
    mcp_servers?: unknown[];
  }>(`/api/mcp/servers/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: JSON.stringify(bodyPayload),
    baseUrl,
  });
  return {
    ok: true,
    server: raw.server !== undefined ? normalizeMcpServerSummary(raw.server) : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    warnings: Array.isArray(raw.warnings) ? raw.warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : [],
  };
}

export async function importMcpJson(
  rawJson: string,
  overwrite = false,
  baseUrl?: string,
): Promise<ImportMcpJsonResponse> {
  const raw = await requestJson<{
    ok: true;
    imported?: string[];
    skipped?: string[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
    mcp_servers?: unknown[];
  }>('/api/mcp/servers/import-json', {
    method: 'POST',
    body: JSON.stringify({ raw_json: rawJson, overwrite }),
    baseUrl,
  });
  return {
    ok: true,
    imported: Array.isArray(raw.imported) ? raw.imported : undefined,
    skipped: Array.isArray(raw.skipped) ? raw.skipped : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    warnings: Array.isArray(raw.warnings) ? raw.warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : [],
  };
}

export async function deleteMcpServer(
  name: string,
  baseUrl?: string,
): Promise<DeleteMcpServerResponse> {
  const raw = await requestJson<{
    ok: true;
    name?: string;
    deleted?: boolean;
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
    mcp_servers?: unknown[];
  }>(`/api/mcp/servers/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    baseUrl,
  });
  return {
    ok: true,
    name: typeof raw.name === 'string' ? raw.name : name,
    deleted: raw.deleted !== false,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    warnings: Array.isArray(raw.warnings) ? raw.warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : [],
  };
}

export async function reloadMcp(baseUrl?: string): Promise<ReloadMcpResponse> {
  const raw = await requestJson<{
    ok: true;
    mcp?: McpSummary;
    mcp_servers?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
  }>('/api/mcp/reload', {
    method: 'POST',
    baseUrl,
  });

  const servers: McpServerSummary[] = Array.isArray(raw.mcp_servers)
    ? raw.mcp_servers.map(normalizeMcpServerSummary)
    : Array.isArray(raw.mcp?.servers)
      ? raw.mcp.servers.map(normalizeMcpServerSummary)
      : [];

  const mcp: McpSummary = raw.mcp
    ? {
        ...raw.mcp,
        servers,
        diagnostics: Array.isArray(raw.mcp.diagnostics) ? raw.mcp.diagnostics : [],
      }
    : {
        initialized: Boolean(raw.mcp_enabled ?? true),
        servers,
        diagnostics: Array.isArray(raw.warnings)
          ? raw.warnings.map((message) => ({
              path: 'mcp',
              source: 'runtime',
              server: null,
              message,
            }))
          : [],
      };

  return {
    ok: true,
    mcp_enabled: raw.mcp_enabled,
    mcp_tool_count: raw.mcp_tool_count,
    warnings: raw.warnings,
    mcp_servers: servers,
    mcp,
  };
}

export async function listPlugins(baseUrl?: string): Promise<ListPluginsResponse> {
  const raw = await requestJson<{
    ok: true;
    plugins?: unknown[];
    diagnostics?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>('/api/plugins', {
    method: 'GET',
    baseUrl,
  });
  return {
    ok: true,
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map(normalizePluginInfo) : [],
    diagnostics: Array.isArray(raw.diagnostics)
      ? normalizePluginDiagnostics(raw.diagnostics)
      : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    mcp_warnings: Array.isArray(raw.mcp_warnings) ? raw.mcp_warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}

export async function importPlugin(
  sourcePath: string,
  overwrite = false,
  baseUrl?: string,
): Promise<ImportPluginResponse> {
  const raw = await requestJson<{
    ok: true;
    plugin?: unknown;
    plugins?: unknown[];
    diagnostics?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>('/api/plugins/import', {
    method: 'POST',
    body: JSON.stringify({ source_path: sourcePath, overwrite }),
    baseUrl,
  });
  return {
    ok: true,
    plugin: raw.plugin !== undefined ? normalizePluginInfo(raw.plugin) : undefined,
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map(normalizePluginInfo) : [],
    diagnostics: Array.isArray(raw.diagnostics)
      ? normalizePluginDiagnostics(raw.diagnostics)
      : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    mcp_warnings: Array.isArray(raw.mcp_warnings) ? raw.mcp_warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}

export async function setPluginEnabled(
  name: string,
  enabled: boolean,
  baseUrl?: string,
): Promise<SetPluginEnabledResponse> {
  const raw = await requestJson<{
    ok: true;
    name?: string;
    enabled?: boolean;
    plugin?: unknown;
    plugins?: unknown[];
    diagnostics?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>(`/api/plugins/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
    baseUrl,
  });
  return {
    ok: true,
    name: typeof raw.name === 'string' ? raw.name : name,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : enabled,
    plugin: raw.plugin !== undefined ? normalizePluginInfo(raw.plugin) : undefined,
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map(normalizePluginInfo) : [],
    diagnostics: Array.isArray(raw.diagnostics)
      ? normalizePluginDiagnostics(raw.diagnostics)
      : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    mcp_warnings: Array.isArray(raw.mcp_warnings) ? raw.mcp_warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}

export async function deletePlugin(
  name: string,
  baseUrl?: string,
): Promise<DeletePluginResponse> {
  const raw = await requestJson<{
    ok: true;
    name?: string;
    deleted?: boolean;
    plugins?: unknown[];
    diagnostics?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>(`/api/plugins/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    baseUrl,
  });
  return {
    ok: true,
    name: typeof raw.name === 'string' ? raw.name : name,
    deleted: raw.deleted !== false,
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map(normalizePluginInfo) : [],
    diagnostics: Array.isArray(raw.diagnostics)
      ? normalizePluginDiagnostics(raw.diagnostics)
      : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    mcp_warnings: Array.isArray(raw.mcp_warnings) ? raw.mcp_warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}

export async function reloadPlugins(baseUrl?: string): Promise<ReloadPluginsResponse> {
  const raw = await requestJson<{
    ok: true;
    plugins?: unknown[];
    diagnostics?: unknown[];
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    mcp_warnings?: string[];
    mcp_servers?: unknown[];
  }>('/api/plugins/reload', {
    method: 'POST',
    baseUrl,
  });
  return {
    ok: true,
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map(normalizePluginInfo) : [],
    diagnostics: Array.isArray(raw.diagnostics)
      ? normalizePluginDiagnostics(raw.diagnostics)
      : undefined,
    mcp_enabled: typeof raw.mcp_enabled === 'boolean' ? raw.mcp_enabled : undefined,
    mcp_tool_count: typeof raw.mcp_tool_count === 'number' ? raw.mcp_tool_count : undefined,
    mcp_warnings: Array.isArray(raw.mcp_warnings) ? raw.mcp_warnings : undefined,
    mcp_servers: Array.isArray(raw.mcp_servers)
      ? raw.mcp_servers.map(normalizeMcpServerSummary)
      : undefined,
  };
}
