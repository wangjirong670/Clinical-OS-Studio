import { buildQueryString, encodeBranchSegment, requestJson } from './client';
import type {
  BranchDiffResponse,
  BranchFilesResponse,
  BranchInfo,
  DeleteLedgerResponse,
  ExportLedgerResponse,
  LedgerDetail,
  LedgerSummary,
  LedgerTimelineResponse,
  LedgerTimelineViewResponse,
  MergeRequest,
  MergeResponse,
  PreviewResponse,
  SaveProposalRequest,
  SaveProposalResponse,
  TimelineView,
  UpdateLedgerMetaInput,
  UpdateLedgerMetaResponse,
  VerifyNoteResponse,
} from './types';

export function normalizeLedgerSummary(raw: LedgerSummary): LedgerSummary {
  const sealedCount =
    typeof raw.sealed_count === 'number' && Number.isFinite(raw.sealed_count)
      ? raw.sealed_count
      : 0;
  return {
    ...raw,
    display_name: typeof raw.display_name === 'string' ? raw.display_name : null,
    archived: Boolean(raw.archived),
    archived_at: typeof raw.archived_at === 'string' ? raw.archived_at : null,
    sealed_count: sealedCount,
    can_delete: typeof raw.can_delete === 'boolean' ? raw.can_delete : sealedCount === 0,
  };
}

export function normalizeLedgerDetail(raw: LedgerDetail): LedgerDetail {
  return {
    ...normalizeLedgerSummary(raw),
    branches: Array.isArray(raw.branches) ? raw.branches : [],
    stale_locks: Array.isArray(raw.stale_locks) ? raw.stale_locks : [],
    main_files: raw.main_files,
    main_history: Array.isArray(raw.main_history) ? raw.main_history : [],
  };
}

export function getLedgerDisplayName(
  ledger: Pick<LedgerSummary, 'name' | 'display_name'>,
): string {
  const custom = ledger.display_name?.trim();
  return custom ? custom : ledger.name;
}

export async function listLedgers(baseUrl?: string): Promise<LedgerSummary[]> {
  const res = await requestJson<{ ok: boolean; ledgers: LedgerSummary[] }>('/api/ledgers', {
    method: 'GET',
    baseUrl,
  });
  return Array.isArray(res.ledgers) ? res.ledgers.map(normalizeLedgerSummary) : [];
}

export async function createLedger(name: string, baseUrl?: string): Promise<LedgerSummary> {
  const res = await requestJson<{ ok: boolean; ledger: LedgerSummary }>('/api/ledgers', {
    method: 'POST',
    body: JSON.stringify({ name }),
    baseUrl,
  });
  return normalizeLedgerSummary(res.ledger);
}

export async function getLedger(ledgerId: string, baseUrl?: string): Promise<LedgerDetail> {
  const res = await requestJson<{ ok: boolean; ledger: LedgerDetail }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}`,
    { method: 'GET', baseUrl },
  );
  return normalizeLedgerDetail(res.ledger);
}

export async function updateLedgerMeta(
  ledgerId: string,
  input: UpdateLedgerMetaInput,
  baseUrl?: string,
): Promise<UpdateLedgerMetaResponse> {
  const res = await requestJson<{ ok: true; ledger: LedgerSummary }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
      baseUrl,
    },
  );
  return {
    ok: true,
    ledger: normalizeLedgerSummary(res.ledger),
  };
}

export async function deleteLedger(
  ledgerId: string,
  baseUrl?: string,
): Promise<DeleteLedgerResponse> {
  const res = await requestJson<DeleteLedgerResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}`,
    { method: 'DELETE', baseUrl },
  );
  return {
    ok: true,
    deleted: true,
    ledger_id: typeof res.ledger_id === 'string' ? res.ledger_id : ledgerId,
    deleted_sessions:
      typeof res.deleted_sessions === 'number' && Number.isFinite(res.deleted_sessions)
        ? res.deleted_sessions
        : 0,
  };
}

export async function listBranches(ledgerId: string, baseUrl?: string): Promise<BranchInfo[]> {
  const res = await requestJson<{ ok: boolean; branches: BranchInfo[] }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches`,
    { method: 'GET', baseUrl },
  );
  return res.branches;
}

export async function createBranch(
  ledgerId: string,
  name: string,
  baseUrl?: string,
): Promise<BranchInfo> {
  const res = await requestJson<{ ok: boolean; branch: BranchInfo }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches`,
    {
      method: 'POST',
      body: JSON.stringify({ name }),
      baseUrl,
    },
  );
  return res.branch;
}

export async function deleteBranch(
  ledgerId: string,
  branch: string,
  baseUrl?: string,
): Promise<{ ok: boolean; ledger_id: string; branch: string; deleted: boolean }> {
  return requestJson<{ ok: boolean; ledger_id: string; branch: string; deleted: boolean }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}`,
    { method: 'DELETE', baseUrl },
  );
}

/**
 * Fetches branch files (supports both read-only "main" and working branches).
 */
export async function getBranchFiles(
  ledgerId: string,
  branch: string,
  baseUrl?: string,
): Promise<BranchFilesResponse> {
  return requestJson<BranchFilesResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/files`,
    { method: 'GET', baseUrl },
  );
}

export async function writeBranchFile(
  ledgerId: string,
  branch: string,
  payload: { path: string; content: string; message?: string },
  baseUrl?: string,
): Promise<{ ok: boolean; branch: string; new_head_oid: string }> {
  return requestJson<{ ok: boolean; branch: string; new_head_oid: string }>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/files`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
}

export async function getBranchDiff(
  ledgerId: string,
  branch: string,
  baseUrl?: string,
): Promise<BranchDiffResponse> {
  return requestJson<BranchDiffResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/diff`,
    { method: 'GET', baseUrl },
  );
}

export async function saveBranchProposal(
  ledgerId: string,
  branch: string,
  payload: SaveProposalRequest,
  baseUrl?: string,
): Promise<SaveProposalResponse> {
  return requestJson<SaveProposalResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/proposal`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
}

export async function previewBranch(
  ledgerId: string,
  branch: string,
  runVerification = true,
  baseUrl?: string,
): Promise<PreviewResponse> {
  return requestJson<PreviewResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/preview`,
    {
      method: 'POST',
      body: JSON.stringify({ run_verification: runVerification }),
      baseUrl,
    },
  );
}

export async function mergeBranch(
  ledgerId: string,
  branch: string,
  payload: MergeRequest,
  baseUrl?: string,
): Promise<MergeResponse> {
  return requestJson<MergeResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/branches/${encodeBranchSegment(branch)}/merge`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
}

/**
 * Fetches dual-axis timelines (event_timeline + posting_timeline) when view is omitted,
 * or a single timeline view when view="event" | "posting" is specified.
 */
export async function getLedgerTimeline(
  ledgerId: string,
  baseUrl?: string,
): Promise<LedgerTimelineResponse>;
export async function getLedgerTimeline(
  ledgerId: string,
  options: { view: TimelineView },
  baseUrl?: string,
): Promise<LedgerTimelineViewResponse>;
export async function getLedgerTimeline(
  ledgerId: string,
  viewOrBaseUrl?: string | { view?: TimelineView },
  maybeBaseUrl?: string,
): Promise<LedgerTimelineResponse | LedgerTimelineViewResponse> {
  const view = typeof viewOrBaseUrl === 'object' ? viewOrBaseUrl?.view : undefined;
  const baseUrl = typeof viewOrBaseUrl === 'string' ? viewOrBaseUrl : maybeBaseUrl;
  const qs = view ? buildQueryString({ view }) : '';
  return requestJson<LedgerTimelineResponse | LedgerTimelineViewResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/timeline${qs}`,
    { method: 'GET', baseUrl },
  );
}

/**
 * Reads the deterministic verification report attached to a sealed commit under refs/notes/verify.
 */
export async function getVerifyNote(
  ledgerId: string,
  commitOid: string,
  baseUrl?: string,
): Promise<VerifyNoteResponse> {
  return requestJson<VerifyNoteResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/notes/${encodeURIComponent(commitOid)}`,
    { method: 'GET', baseUrl },
  );
}

/**
 * Exports a ledger's read-only main branch as a single deterministic Markdown file payload.
 */
export async function exportLedgerMain(
  ledgerId: string,
  baseUrl?: string,
): Promise<ExportLedgerResponse> {
  return requestJson<ExportLedgerResponse>(
    `/api/ledgers/${encodeURIComponent(ledgerId)}/export`,
    { method: 'GET', baseUrl },
  );
}
