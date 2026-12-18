export type OverallVerificationStatus = 'PASS' | 'UNVERIFIED' | 'FAIL';
export type CheckStatus = 'PASS' | 'UNVERIFIED' | 'FAIL';
export type ClinicalKind = 'visit' | 'estimate-change' | 'correction';

export interface HealthResponse {
  ok: boolean;
  provider: string;
  model: string;
  base_url: string;
  model_display_name?: string | null;
  context_window_tokens?: number | null;
  auto_compact_percent: number;
  input_modalities: string[];
}

export interface PluginInfo {
  name: string;
  description?: string;
  skills?: Array<{ name: string; description?: string }>;
  [key: string]: unknown;
}

export interface McpServerSummary {
  name: string;
  status?: string;
  [key: string]: unknown;
}

export interface WorkspaceStatus {
  ok: boolean;
  data_dir: string;
  source_dir: string | null;
  source_file_count: number;
  os_user: string;
  provider: string;
  model: string;
  base_url: string;
  context_window_tokens?: number | null;
  auto_compact_percent: number;
  input_modalities: string[];
  plugins: PluginInfo[];
  mcp_servers?: McpServerSummary[];
}

export interface ProviderConfig {
  has_api_key: boolean;
  api_key_source: string;
  api_key_env?: string;
  config_source?: string;
  provider: string;
  base_url: string;
  model: string;
  model_display_name: string | null;
  context_window_tokens: number | null;
  max_tokens: number | null;
  auto_compact_percent: number;
  input_modalities: string[];
  persisted: boolean;
  model_profiles: Array<Record<string, unknown>>;
}

export interface BranchInfo {
  full_ref: string;
  head_oid: string;
  is_main?: boolean;
  name: string;
}

export interface MonotonicityInfo {
  current_main: string;
  last_known_main: string;
  status: string;
}

export interface CaseSummary {
  case_id: string;
  name: string;
  main_head: string;
  branches: BranchInfo[];
  stale_locks: unknown[];
  main_monotonicity: MonotonicityInfo;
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
}

export interface MainHistoryEntry {
  commit_oid: string;
  parent_oids: string[];
  raw_message: string;
  subject: string;
  trailers?: CommitTrailers;
}

export interface CaseDetail extends CaseSummary {
  main_files: MainFileRef[];
  main_history: MainHistoryEntry[];
}

export interface BranchFile {
  path: string;
  size: number;
  content: string;
}

export interface CheckSpec {
  id?: string;
  kind: string;
  [key: string]: unknown;
}

export interface CheckResult {
  spec_id: string;
  kind: 'verify_quote' | 'calc' | 'date_diff' | string;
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

/**
 * Authoritative preview & verification payload from POST /api/cases/{id}/branches/{branch}/preview.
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
  case_id?: string;
  branch?: string;
  session_id?: string;
  enable_tools?: boolean;
  attachments?: ChatAttachmentRef[];
}

export type StreamEvent =
  | { type: 'reasoning_delta'; text: string }
  | { type: 'content_delta'; text: string }
  | {
      type: 'tool_call_started';
      id?: string;
      name: string;
      arguments?: unknown;
      input?: unknown;
    }
  | {
      type: 'tool_call_completed';
      id?: string;
      name: string;
      arguments?: unknown;
      input?: unknown;
    }
  | {
      type: 'tool_call_result';
      id?: string;
      name: string;
      result?: unknown;
      output?: unknown;
      is_error?: boolean;
    }
  | { type: 'loop_warning'; message?: string; text?: string; [key: string]: unknown }
  | {
      type: 'usage';
      input_tokens?: number;
      output_tokens?: number;
      total_tokens?: number;
      cached_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
      [key: string]: unknown;
    }
  | {
      type: 'compacted';
      epoch?: number;
      folded_messages?: number;
      kept_messages?: number;
      summary?: string;
      [key: string]: unknown;
    }
  | { type: 'done'; finish_reason?: string }
  | { type: 'interrupted'; reason?: string }
  | { type: 'error'; message?: string; error?: string; code?: string };

export interface SessionScope {
  case_id?: string;
  branch?: string;
}

export interface SessionsListResponse {
  ok: boolean;
  sessions: string[];
}

export type SessionRecord =
  | {
      type: 'session_meta';
      session_id: string;
      model: string;
      created_at: string;
      case_id?: string;
    }
  | {
      type: 'user_msg';
      content: string;
      timestamp: string;
    }
  | {
      type: 'assistant_turn';
      content: string;
      reasoning?: string;
      timestamp: string;
    }
  | {
      type: string;
      [key: string]: unknown;
    };

export interface SessionDetailResponse {
  ok: boolean;
  session_id: string;
  records: SessionRecord[];
  parse_errors: number;
}

export interface CompactRequest {
  case_id?: string;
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
}

export interface ResetRequest {
  case_id?: string;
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

export interface MountEntry {
  alias: string;
  available: boolean;
  file_count: number;
  path: string;
}

export interface MountsResponse {
  ok: boolean;
  mounts: {
    primary: MountEntry | null;
    saved_mounts: MountEntry[];
    plugin_mounts: MountEntry[];
  };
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
