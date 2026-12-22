export type ProviderKind = 'openai-chat' | 'openai-responses' | 'anthropic-messages' | 'mock';
export type BackendProviderKind = 'openai_chat' | 'openai_responses' | 'anthropic_messages' | 'mock';
export type ProviderKindInput = ProviderKind | BackendProviderKind;
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';
export type ApiKeySource = 'override' | 'env' | 'none';
export type OverallVerificationStatus = 'PASS' | 'UNVERIFIED' | 'FAIL';
export type CheckStatus = 'PASS' | 'UNVERIFIED' | 'FAIL';
export type ClinicalKind = 'entry' | 'estimate-change' | 'correction';
export type ClinicalEncounterKind =
  | 'outpatient'
  | 'follow-up'
  | 'inpatient'
  | 'emergency'
  | 'consultation';

export interface HealthResponse {
  ok: boolean;
  abi_version: string;
  provider: ProviderKind;
  model: string;
  base_url?: string;
  mcp_enabled?: boolean;
  data_dir_configured?: boolean;
  source_dir_configured?: boolean;
  model_display_name?: string | null;
  context_window_tokens?: number | null;
  auto_compact_percent?: number;
  input_modalities?: string[];
  reasoning_effort?: ReasoningEffort | null;
  active_profile_id?: string | null;
}

export interface PluginSkillInfo {
  name: string;
  qualified_name?: string;
  description?: string;
}

export interface PluginInfo {
  name: string;
  version?: string;
  description?: string;
  enabled?: boolean;
  skills?: Array<string | PluginSkillInfo>;
  has_sources?: boolean;
  has_mcp?: boolean;
  has_mcp_config?: boolean;
  source_file_count?: number;
  [key: string]: unknown;
}

export interface McpServerSummary {
  name: string;
  source: string;
  transport: string;
  enabled?: boolean;
  read_only: boolean;
  status: string;
  tools: string[];
  error?: string | null;
  command?: string | null;
  args?: string[];
  env_keys?: string[];
  url?: string | null;
  header_keys?: string[];
}

export interface UpsertMcpServerInput {
  transport: 'stdio' | 'http' | string;
  enabled?: boolean;
  read_only?: boolean;
  command?: string | null;
  args?: string[];
  env?: Record<string, string | null>;
  clear_env_keys?: string[];
  url?: string | null;
  headers?: Record<string, string | null>;
  clear_header_keys?: string[];
  [key: string]: unknown;
}

export interface ListMcpServersResponse {
  ok: true;
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  warnings?: string[];
  mcp_servers: McpServerSummary[];
}

export interface UpsertMcpServerResponse {
  ok: true;
  server?: McpServerSummary;
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  warnings?: string[];
  mcp_servers: McpServerSummary[];
}

export interface ImportMcpJsonResponse {
  ok: true;
  imported?: string[];
  skipped?: string[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  warnings?: string[];
  mcp_servers: McpServerSummary[];
}

export interface DeleteMcpServerResponse {
  ok: true;
  name: string;
  deleted: boolean;
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  warnings?: string[];
  mcp_servers: McpServerSummary[];
}

export interface McpDiagnosticItem {
  path: string;
  source: string;
  server: string | null;
  message: string;
}

export interface McpSummary {
  initialized: boolean;
  servers: McpServerSummary[];
  diagnostics: McpDiagnosticItem[];
}

export interface ReloadMcpResponse {
  ok: true;
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  warnings?: string[];
  mcp_servers: McpServerSummary[];
  mcp: McpSummary;
}

export interface ListPluginsResponse {
  ok: true;
  plugins: PluginInfo[];
  diagnostics?: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
  mcp_servers?: McpServerSummary[];
}

export interface ImportPluginResponse {
  ok: true;
  plugin?: PluginInfo;
  plugins: PluginInfo[];
  diagnostics?: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
  mcp_servers?: McpServerSummary[];
}

export interface SetPluginEnabledResponse {
  ok: true;
  name?: string;
  enabled?: boolean;
  plugin?: PluginInfo;
  plugins: PluginInfo[];
  diagnostics?: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
  mcp_servers?: McpServerSummary[];
}

export interface DeletePluginResponse {
  ok: true;
  name: string;
  deleted: boolean;
  plugins: PluginInfo[];
  diagnostics?: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
  mcp_servers?: McpServerSummary[];
}

export interface ReloadPluginsResponse {
  ok: true;
  plugins: PluginInfo[];
  diagnostics?: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
  mcp_servers?: McpServerSummary[];
}

export interface WorkspaceStatus {
  ok: boolean;
  abi_version?: string;
  mcp_enabled?: boolean;
  data_dir_configured?: boolean;
  source_dir_configured?: boolean;
  ledger_count?: number;
  data_dir?: string;
  source_dir?: string | null;
  source_file_count?: number;
  os_user?: string;
  provider?: ProviderKind;
  model?: string;
  base_url?: string;
  context_window_tokens?: number | null;
  auto_compact_percent?: number;
  input_modalities?: string[];
  plugins: PluginInfo[];
  plugin_diagnostics?: DoctorPluginDiagnostic[];
  mcp_servers?: McpServerSummary[];
  mcp_tool_count?: number;
  mcp_warnings?: string[];
}

export interface ModelProfileStatus {
  name: string;
  provider: ProviderKind;
  model: string;
  api_key_env: string;
  key_ready: boolean;
}

export interface ProviderConfig {
  has_api_key: boolean;
  api_key_source: string;
  api_key_env: string;
  config_source: string;
  provider: ProviderKind;
  base_url: string;
  model: string;
  model_display_name: string | null;
  context_window_tokens: number | null;
  max_tokens: number;
  auto_compact_percent: number;
  input_modalities: string[];
  reasoning_effort?: ReasoningEffort | null;
  active_profile_id?: string | null;
  persisted: boolean;
  model_profiles: ModelProfileStatus[];
}

export type ProviderConfigView = ProviderConfig;

export interface ProviderProfileView {
  id: string;
  name: string;
  label?: string;
  provider: ProviderKind;
  base_url: string;
  model: string;
  model_display_name?: string | null;
  api_key_env: string;
  has_api_key: boolean;
  has_saved_api_key: boolean;
  api_key_source: ApiKeySource;
  context_window_tokens?: number | null;
  max_tokens: number;
  auto_compact_percent: number;
  input_modalities: string[];
  reasoning_effort?: ReasoningEffort | null;
}

export interface ProviderProfilesListResponse {
  ok: true;
  active_profile_id: string | null;
  compact_profile_id?: string | null;
  profiles: ProviderProfileView[];
}

export interface SetCompactProfileResponse {
  ok: true;
  compact_profile_id: string | null;
}

export interface UpsertProviderProfileInput {
  name: string;
  label?: string;
  provider: ProviderKindInput;
  base_url: string;
  model: string;
  model_display_name?: string | null;
  api_key_env?: string | null;
  api_key?: string | null;
  clear_api_key?: boolean;
  context_window_tokens?: number | null;
  clear_context_window?: boolean;
  max_tokens?: number;
  auto_compact_percent?: number;
  input_modalities?: string[];
  reasoning_effort?: ReasoningEffort | string | null;
  clear_reasoning_effort?: boolean;
  activate?: boolean;
}

export interface UpsertProviderProfileResponse {
  ok: true;
  profile: ProviderProfileView;
  active_profile_id: string | null;
  provider_config: ProviderConfigView;
}

export interface DeleteProviderProfileResponse {
  ok: true;
  profile_id: string;
  deleted: true;
  active_profile_id: string | null;
}

export interface ModelMetadata {
  id: string;
  display_name?: string | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
  input_modalities: string[];
  output_modalities: string[];
}

export interface ProviderProbeInput {
  provider?: ProviderKindInput;
  kind?: ProviderKindInput;
  base_url: string;
  api_key_env?: string;
  api_key?: string;
  model?: string;
  profile_id?: string;
}

export interface ProviderProbeResult {
  reachable: boolean;
  models: ModelMetadata[];
  matched_model?: ModelMetadata | null;
  error?: string | null;
}

export interface UpdateProviderConfigInput {
  provider: ProviderKindInput;
  base_url: string;
  model: string;
  model_display_name?: string;
  api_key_env?: string;
  api_key?: string;
  context_window_tokens?: number | null;
  clear_context_window?: boolean;
  max_tokens: number;
  auto_compact_percent: number;
  input_modalities: string[];
  reasoning_effort?: ReasoningEffort | string | null;
  clear_reasoning_effort?: boolean;
}

export interface OperatorInstructionsView {
  ok?: boolean;
  enabled?: boolean;
  filename?: string;
  path: string | null;
  exists: boolean;
  content: string | null;
  read_error?: string;
  snapshot_taken?: boolean;
  clinician_instructions_loaded: boolean;
  clinician_instructions_snapshot_taken: boolean;
}

export type ClinicianInstructionsView = OperatorInstructionsView;

export interface UpdateClinicianInstructionsResult {
  ok: true;
  path: string;
  exists: boolean;
  cleared: boolean;
  bytes: number;
  requires_new_session: boolean;
}

export interface DoctorProviderConfigSection {
  kind?: ProviderKind;
  provider?: ProviderKind;
  model: string;
  base_url?: string;
  config_source?: string;
  has_api_key: boolean;
  api_key_source?: string;
  is_active?: boolean;
}

export interface DoctorProviderSection {
  provider: ProviderKind;
  model: string;
  base_url: string;
  config_source: string;
  has_api_key: boolean;
  api_key_source: string;
  config?: DoctorProviderConfigSection;
  probe: ProviderProbeResult;
}

export interface DoctorPluginDiagnostic {
  path?: string | null;
  message: string;
}

export interface DoctorPluginsSection {
  plugin_count: number;
  skill_count: number;
  plugins?: PluginInfo[];
  diagnostics: DoctorPluginDiagnostic[];
  mcp_enabled?: boolean;
  mcp_tool_count?: number;
  mcp_warnings?: string[];
}

export interface DoctorClinicianSection {
  ok?: boolean;
  enabled?: boolean;
  filename?: string;
  path: string | null;
  exists: boolean;
  snapshot_taken?: boolean;
  clinician_instructions_loaded: boolean;
  clinician_instructions_snapshot_taken: boolean;
}

export interface DoctorLedgersSection {
  data_dir_configured?: boolean;
  ledgers: LedgerSummary[];
  error?: string | null;
}

export interface DoctorReport {
  ok?: boolean;
  distro?: string;
  distro_version?: string;
  kernel_abi_version?: string;
  provider: DoctorProviderSection;
  sources: SourceMountsOverview;
  plugins: DoctorPluginsSection;
  clinician: DoctorClinicianSection;
  ledgers: DoctorLedgersSection;
}

export interface BranchInfo {
  full_ref: string;
  head_oid: string;
  is_main?: boolean;
  name: string;
}

export interface StaleLockFile {
  path: string;
  age_secs: number | null;
  guidance: string;
}

export type MonotonicityInfo =
  | { status: 'unchecked' }
  | { status: 'monotonic'; last_known_main: string; current_main: string }
  | {
      status: 'external_rewrite_detected';
      last_known_main: string;
      current_main: string;
      warning?: string;
    };

export interface LedgerSummary {
  ledger_id: string;
  name: string;
  display_name?: string | null;
  archived?: boolean;
  archived_at?: string | null;
  sealed_count?: number;
  can_delete?: boolean;
  main_head: string;
  branch_count?: number;
  stale_lock_count?: number;
  branches?: BranchInfo[];
  stale_locks?: StaleLockFile[];
  main_monotonicity: MonotonicityInfo;
}

export type CaseSummary = LedgerSummary;

export interface UpdateLedgerMetaInput {
  display_name?: string | null;
  archived?: boolean;
}

export interface UpdateLedgerMetaResponse {
  ok: true;
  ledger: LedgerSummary;
}

export interface DeleteLedgerResponse {
  ok: true;
  deleted: true;
  ledger_id: string;
  deleted_sessions: number;
}

export interface MainFileRef {
  blob_oid: string;
  path: string;
}

export interface CommitTrailers {
  confirmed_at?: string;
  confirmed_by?: string;
  corrects_commit?: string | null;
  kind?: ClinicalKind | string;
  occurred_at?: string;
  session_ref?: string;
  verified_report_sha256?: string;
  verified_summary?: string;
  extra_trailers?: Array<[string, string]>;
}

export interface MainHistoryEntry {
  commit_oid: string;
  parent_oids: string[];
  raw_message: string;
  subject: string;
  trailers?: CommitTrailers;
}

export interface LedgerDetail extends LedgerSummary {
  branches: BranchInfo[];
  stale_locks: StaleLockFile[];
  main_files?: MainFileRef[];
  main_history: MainHistoryEntry[];
}

export type CaseDetail = LedgerDetail;

export type TimelineView = 'event' | 'posting';

export interface TimelineEntry {
  commit_oid: string;
  subject: string;
  kind: ClinicalKind;
  occurred_at: string;
  confirmed_at?: string;
  confirmed_by?: string;
  verified_summary?: string;
  extra_trailers?: Array<[string, string]>;
  effective: boolean;
  corrected_by: string[];
  corrects_commit?: string | null;
}

export interface LedgerTimelineResponse {
  ok: true;
  ledger_id: string;
  event_timeline: TimelineEntry[];
  posting_timeline: TimelineEntry[];
}

export interface LedgerTimelineViewResponse {
  ok: true;
  ledger_id: string;
  view: TimelineView;
  entries: TimelineEntry[];
}

export interface VerifyNoteResponse {
  ok: true;
  commit_oid: string;
  report: VerifyReport;
}

export interface ExportLedgerResponse {
  ok: true;
  ledger_id: string;
  file_count: number;
  filename: string;
  markdown: string;
}

export type ExportCaseResponse = ExportLedgerResponse;

export interface BranchFile {
  path: string;
  size?: number;
  bytes?: number;
  is_binary?: boolean;
  content: string;
}

export interface CheckSpec {
  id?: string;
  kind: string;
  [key: string]: unknown;
}

export interface CheckResult {
  spec_id: string;
  kind: 'verify_quote' | 'calc' | 'date_diff' | 'custom' | string;
  checker?: string;
  status: CheckStatus;
  source_rel_path?: string;
  source_sha256?: string;
  detail: string;
  context_excerpt?: string;
}

export interface VerifyReport {
  branch_head: string;
  generated_at: string;
  check_specs: CheckSpec[];
  results: CheckResult[];
  pass_count: number;
  unverified_count: number;
  fail_count: number;
  overall_status: OverallVerificationStatus;
  claims_stale: boolean;
  report_sha256: string;
}

export interface MergeProposalDraft {
  declared_at_head?: string;
  kind?: ClinicalKind | string;
  occurred_at?: string;
  subject?: string;
  summary?: string;
  confirmed_by?: string;
  corrects_commit?: string | null;
  claims?: CheckSpec[];
  updated_at?: string;
}

export interface BranchFilesResponse {
  ok: boolean;
  branch: string;
  head_oid?: string;
  read_only: boolean;
  files: BranchFile[];
  proposal_draft: MergeProposalDraft | null;
}

export interface PreviewDiffItem {
  path: string;
  kind: 'added' | 'modified' | 'deleted' | string;
  is_binary: boolean;
  unified_diff?: string;
}

export interface PreviewDetail {
  branch_name: string;
  main_head: string;
  branch_head: string;
  merge_base: string;
  has_conflicts: boolean;
  conflict_paths: string[];
  diffs: PreviewDiffItem[];
  verify_report: VerifyReport;
}

export interface BranchDiffDetail {
  branch: string;
  branch_head: string;
  main_head: string;
  diffs: PreviewDiffItem[];
  proposal: MergeProposalDraft | null;
  proposal_stale: boolean;
}

export interface BranchDiffResponse {
  ok: boolean;
  diff: BranchDiffDetail;
}

export interface SaveProposalRequest {
  kind: ClinicalKind;
  occurred_at: string;
  corrects_commit?: string | null;
  summary: string;
  claims: CheckSpec[];
}

export interface SaveProposalResponse {
  ok: boolean;
  branch: string;
  proposal_draft: MergeProposalDraft;
}

/**
 * Authoritative preview & verification payload from POST /api/ledgers/{ledger_id}/branches/{branch}/preview.
 * The backend-provided tuple (preview.branch_head, preview.main_head, report.report_sha256 —
 * also mirrored at preview.verify_report.report_sha256) is the exact ack-binding tuple for S2/S7.
 */
export interface PreviewResponse {
  ok: boolean;
  preview: PreviewDetail;
  report?: VerifyReport | null;
  proposal_draft?: MergeProposalDraft | null;
  main_history: MainHistoryEntry[];
  default_confirmed_by: string;
  default_occurred_at: string;
}

export interface MergeRequest {
  expected_branch_head: string;
  expected_main_head: string;
  kind: ClinicalKind;
  occurred_at: string;
  corrects_commit?: string | null;
  subject: string;
  body?: string;
  confirmed_by?: string;
  session_ref?: string;
  extra_trailers?: Array<[string, string]>;
  acknowledge_unverified?: boolean;
  delete_branch?: boolean;
}

export interface MergeOutcome {
  branch_deleted: boolean;
  merge_commit_oid: string;
  merged_branch_oid: string;
  previous_main_oid: string;
  report: VerifyReport;
}

export interface MergeResponse {
  ok: boolean;
  outcome: MergeOutcome;
}

export interface ChatAttachmentRef {
  id: string;
  filename?: string;
}

export interface ChatRequest {
  message: string;
  ledger_id?: string;
  branch?: string;
  session_id?: string;
  enable_tools?: boolean;
  attachments?: ChatAttachmentRef[];
  reasoning_effort?: ReasoningEffort | null;
}

export interface TokenUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_tokens?: number | null;
  cache_write_tokens?: number | null;
}

export interface StreamToolCall {
  id: string;
  type?: string;
  function?: {
    name: string;
    arguments: string;
  };
  name?: string;
  arguments?: unknown;
  input?: unknown;
}

export type StreamEvent =
  | { type: 'reasoning_delta'; text: string }
  | { type: 'content_delta'; text: string }
  | {
      type: 'tool_call_started';
      call_id?: string;
      id?: string;
      name: string;
      arguments?: unknown;
      input?: unknown;
    }
  | {
      type: 'tool_call_completed';
      calls?: StreamToolCall[];
      id?: string;
      call_id?: string;
      name?: string;
      arguments?: unknown;
      input?: unknown;
    }
  | {
      type: 'tool_call_result';
      call_id?: string;
      id?: string;
      name: string;
      is_error?: boolean;
      output?: unknown;
      result?: unknown;
    }
  | {
      type: 'loop_warning';
      tool_name?: string;
      repeat_count?: number;
      message?: string;
      text?: string;
      [key: string]: unknown;
    }
  | {
      type: 'usage';
      usage?: TokenUsage;
      input_tokens?: number | null;
      output_tokens?: number | null;
      total_tokens?: number | null;
      cached_tokens?: number | null;
      cache_read_tokens?: number | null;
      cache_write_tokens?: number | null;
      cache_read_input_tokens?: number | null;
      cache_creation_input_tokens?: number | null;
      [key: string]: unknown;
    }
  | {
      type: 'compacted';
      epoch?: number;
      folded_messages?: number;
      kept_messages?: number;
      auto?: boolean;
      summary?: string;
      [key: string]: unknown;
    }
  | { type: 'done'; finish_reason?: string }
  | { type: 'interrupted'; reason?: string }
  | { type: 'error'; message?: string; error?: string; code?: string };

export interface SessionScope {
  ledger_id?: string;
  branch?: string;
}

export interface SessionsListResponse {
  ok: boolean;
  sessions: string[];
}

export interface TranscriptAttachmentRef {
  id: string;
  filename: string;
  mime_type?: string;
  sha256?: string;
  bytes?: number;
  kind?: 'image' | 'file' | 'folder' | string;
  file_count?: number | null;
}

export type SessionRecord =
  | {
      type: 'session_meta';
      session_id: string;
      ledger_id?: string | null;
      created_at: string;
      model?: string | null;
    }
  | {
      type: 'user_message' | 'user_msg';
      content: string;
      timestamp: string;
      attachments?: TranscriptAttachmentRef[];
    }
  | {
      type: 'assistant_turn';
      reasoning?: string | null;
      content: string;
      tool_calls?: StreamToolCall[];
      timestamp: string;
    }
  | {
      type: 'tool_result';
      call_id: string;
      tool_name: string;
      content: string;
      is_error: boolean;
      timestamp: string;
    }
  | {
      type: 'merge_event';
      branch: string;
      outcome: MergeOutcome;
      timestamp: string;
      subject?: string;
      kind?: ClinicalKind | string;
      occurred_at?: string;
      confirmed_by?: string;
      confirmed_at?: string;
      verified_summary?: string;
      corrects_commit?: string | null;
      session_ref?: string;
    }
  | {
      type: 'compaction_event';
      epoch: number;
      folded_messages: number;
      kept_messages: number;
      auto: boolean;
      summary: string;
      timestamp: string;
    }
  | {
      type: string;
      [key: string]: unknown;
    };

export interface SessionUsageSummary {
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  effective_input_tokens: number;
  total_tokens: number;
  cache_hit_ratio?: number | null;
  cache_hit_percent?: number | null;
}

export interface SessionDetailResponse {
  ok: boolean;
  session_id: string;
  records: SessionRecord[];
  parse_errors?: number;
  skipped_corrupt_lines?: number;
  usage_summary?: SessionUsageSummary;
}

export interface DeleteSessionResponse {
  ok: true;
  session_id: string;
  deleted: boolean;
}

export interface CompactRequest {
  ledger_id?: string;
  branch?: string;
  session_id?: string;
  instruction?: string;
}

export interface CompactResponse {
  ok: boolean;
  compacted: boolean;
  epoch: number;
  folded_messages: number;
  kept_messages: number;
  summary: string;
  message?: string | null;
  used_profile_id?: string | null;
}

export interface ResetRequest {
  ledger_id?: string;
  branch?: string;
  session_id?: string;
}

export interface ResetResponse {
  ok: boolean;
}

export interface SourceFileInfo {
  rel_path: string;
  size_bytes: number;
  sha256: string;
}

export interface SourcesResponse {
  ok: boolean;
  configured: boolean;
  root?: string;
  files: SourceFileInfo[];
}

export interface SourceContextLine {
  line_number: number;
  text: string;
}

export interface SourceContextResponse {
  ok: true;
  rel_path: string;
  sha256: string;
  encoding: string;
  total_lines: number;
  start_line: number;
  end_line: number;
  lines: SourceContextLine[];
  hint?: string;
}

export interface MountEntry {
  alias: string;
  available: boolean;
  file_count: number;
  path: string;
  error?: string | null;
}

export type SourceMountRecord = MountEntry;

export interface SourceMountsOverview {
  primary: SourceMountRecord | null;
  primary_root?: string | null;
  saved_mounts: SourceMountRecord[];
  plugin_mounts: SourceMountRecord[];
}

export interface MountsResponse {
  ok: boolean;
  mounts: SourceMountsOverview;
}

export interface AddSourceMountInput {
  path: string;
  alias?: string;
}

export interface AddSourceMountResponse {
  ok: true;
  mount: SourceMountRecord;
  mounts: SourceMountsOverview;
}

export interface RemoveSourceMountResponse {
  ok: true;
  alias: string;
  removed_path: string;
  mounts: SourceMountsOverview;
}

export interface AttachmentPointer {
  id: string;
  filename: string;
  mime_type: string;
  sha256: string;
  bytes: number;
  kind: 'image' | 'file' | 'folder' | string;
  url: string;
}

export interface FolderCreateResponse {
  id: string;
  name: string;
}

export interface FolderFileResponse {
  folder_id: string;
  rel_path: string;
  sha256: string;
  bytes: number;
  is_image: boolean;
}

export interface FolderFinalizeResponse {
  id: string;
  filename: string;
  mime_type: string;
  sha256: string;
  bytes: number;
  kind: 'folder' | string;
  file_count: number;
}

export interface ApiErrorPayload {
  ok: false;
  code?: string;
  error: string;
  report?: VerifyReport;
}
