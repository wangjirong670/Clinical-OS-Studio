import { buildQueryString, requestJson } from './client';
import { normalizeProviderConfig, normalizeSourceMountsOverview } from './sources';
import type {
  ApiKeySource,
  ClinicianInstructionsView,
  DeleteProviderProfileResponse,
  DoctorPluginDiagnostic,
  DoctorReport,
  LedgerSummary,
  McpSummary,
  PluginInfo,
  ProviderConfigView,
  ProviderKind,
  ProviderProbeInput,
  ProviderProbeResult,
  ProviderProfileView,
  ProviderProfilesListResponse,
  ReloadMcpResponse,
  UpdateClinicianInstructionsResult,
  UpdateProviderConfigInput,
  UpsertProviderProfileInput,
  UpsertProviderProfileResponse,
} from './types';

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
  const providerKind = (
    typeof providerCfg.provider === 'string'
      ? providerCfg.provider
      : typeof providerCfg.kind === 'string'
        ? providerCfg.kind
        : 'mock'
  ) as ProviderKind;

  const rawPlugins = (rec.plugins ?? {}) as Record<string, unknown>;
  const pluginList = Array.isArray(rawPlugins.plugins) ? (rawPlugins.plugins as PluginInfo[]) : [];
  const computedSkillCount = pluginList.reduce(
    (sum, p) => sum + (Array.isArray(p.skills) ? p.skills.length : 0),
    0,
  );
  const pluginCount =
    typeof rawPlugins.plugin_count === 'number' ? rawPlugins.plugin_count : pluginList.length;
  const skillCount =
    typeof rawPlugins.skill_count === 'number' ? rawPlugins.skill_count : computedSkillCount;
  const pluginDiags: DoctorPluginDiagnostic[] = Array.isArray(rawPlugins.diagnostics)
    ? rawPlugins.diagnostics.map((d) =>
        typeof d === 'string'
          ? { message: d }
          : (d as DoctorPluginDiagnostic),
      )
    : [];

  const clinician = normalizeOperatorView(rec.clinician);

  const rawLedgers = (rec.ledgers ?? {}) as Record<string, unknown>;
  const ledgersList = Array.isArray(rawLedgers.ledgers)
    ? (rawLedgers.ledgers as LedgerSummary[])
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
  const provider = (
    typeof rec.provider === 'string'
      ? rec.provider
      : typeof rec.kind === 'string'
        ? rec.kind
        : 'mock'
  ) as ProviderKind;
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
    name: typeof rec.name === 'string' && rec.name.trim().length > 0 ? rec.name : id,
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
  return requestJson<ProviderProbeResult>('/api/provider/probe', {
    method: 'POST',
    body: JSON.stringify(input),
    baseUrl,
  });
}

export async function updateProviderConfig(
  input: UpdateProviderConfigInput,
  baseUrl?: string,
): Promise<ProviderConfigView> {
  const reasoningEffort = input.reasoning_effort === 'off' ? null : input.reasoning_effort;
  const raw = await requestJson<unknown>('/api/provider/config', {
    method: 'POST',
    body: JSON.stringify({ ...input, kind: input.provider, reasoning_effort: reasoningEffort }),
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
    profiles?: unknown[];
  }>('/api/provider/profiles', {
    method: 'GET',
    baseUrl,
  });
  return {
    ok: true,
    active_profile_id: typeof raw.active_profile_id === 'string' ? raw.active_profile_id : null,
    profiles: Array.isArray(raw.profiles) ? raw.profiles.map(normalizeProviderProfile) : [],
  };
}

export async function upsertProviderProfile(
  profileId: string,
  input: UpsertProviderProfileInput,
  baseUrl?: string,
): Promise<UpsertProviderProfileResponse> {
  const reasoningEffort = input.reasoning_effort === 'off' ? null : input.reasoning_effort;
  const raw = await requestJson<{
    ok: true;
    profile: unknown;
    active_profile_id?: string | null;
    provider_config?: unknown;
  }>(
    `/api/provider/profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'PUT',
      body: JSON.stringify({ ...input, kind: input.provider, reasoning_effort: reasoningEffort }),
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

export async function reloadMcp(baseUrl?: string): Promise<ReloadMcpResponse> {
  const raw = await requestJson<{
    ok: true;
    mcp?: McpSummary;
    mcp_enabled?: boolean;
    mcp_tool_count?: number;
    warnings?: string[];
  }>('/api/mcp/reload', {
    method: 'POST',
    baseUrl,
  });

  const mcp: McpSummary = raw.mcp ?? {
    initialized: Boolean(raw.mcp_enabled ?? true),
    servers: [],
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
    mcp,
  };
}
