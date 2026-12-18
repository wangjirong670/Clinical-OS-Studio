import { encodeBranchSegment, requestJson } from './client';
import type {
  BranchFilesResponse,
  BranchInfo,
  CaseDetail,
  CaseSummary,
  CaseTimelineResponse,
  ExportCaseResponse,
  MergeRequest,
  MergeResponse,
  PreviewResponse,
} from './types';

export async function listCases(baseUrl?: string): Promise<CaseSummary[]> {
  const res = await requestJson<{ ok: boolean; cases: CaseSummary[] }>('/api/cases', {
    method: 'GET',
    baseUrl,
  });
  return res.cases;
}

export async function createCase(name: string, baseUrl?: string): Promise<CaseSummary> {
  const res = await requestJson<{ ok: boolean; case: CaseSummary }>('/api/cases', {
    method: 'POST',
    body: JSON.stringify({ name }),
    baseUrl,
  });
  return res.case;
}

export async function getCase(caseId: string, baseUrl?: string): Promise<CaseDetail> {
  const res = await requestJson<{ ok: boolean; case: CaseDetail }>(
    `/api/cases/${encodeURIComponent(caseId)}`,
    { method: 'GET', baseUrl },
  );
  return res.case;
}

export async function listBranches(caseId: string, baseUrl?: string): Promise<BranchInfo[]> {
  const res = await requestJson<{ ok: boolean; branches: BranchInfo[] }>(
    `/api/cases/${encodeURIComponent(caseId)}/branches`,
    { method: 'GET', baseUrl },
  );
  return res.branches;
}

export async function createBranch(
  caseId: string,
  name: string,
  baseUrl?: string,
): Promise<BranchInfo> {
  const res = await requestJson<{ ok: boolean; branch: BranchInfo }>(
    `/api/cases/${encodeURIComponent(caseId)}/branches`,
    {
      method: 'POST',
      body: JSON.stringify({ name }),
      baseUrl,
    },
  );
  return res.branch;
}

export async function deleteBranch(
  caseId: string,
  branch: string,
  baseUrl?: string,
): Promise<{ ok: boolean; case_id: string; branch: string; deleted: boolean }> {
  return requestJson<{ ok: boolean; case_id: string; branch: string; deleted: boolean }>(
    `/api/cases/${encodeURIComponent(caseId)}/branches/${encodeBranchSegment(branch)}`,
    { method: 'DELETE', baseUrl },
  );
}

/**
 * Fetches branch files (supports both read-only "main" and working branches).
 */
export async function getBranchFiles(
  caseId: string,
  branch: string,
  baseUrl?: string,
): Promise<BranchFilesResponse> {
  return requestJson<BranchFilesResponse>(
    `/api/cases/${encodeURIComponent(caseId)}/branches/${encodeBranchSegment(branch)}/files`,
    { method: 'GET', baseUrl },
  );
}

export async function writeBranchFile(
  caseId: string,
  branch: string,
  payload: { path: string; content: string; message?: string },
  baseUrl?: string,
): Promise<{ ok: boolean; branch: string; new_head_oid: string }> {
  return requestJson<{ ok: boolean; branch: string; new_head_oid: string }>(
    `/api/cases/${encodeURIComponent(caseId)}/branches/${encodeBranchSegment(branch)}/files`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
}

export async function previewBranch(
  caseId: string,
  branch: string,
  runVerification = true,
  baseUrl?: string,
): Promise<PreviewResponse> {
  return requestJson<PreviewResponse>(
    `/api/cases/${encodeURIComponent(caseId)}/branches/${encodeBranchSegment(branch)}/preview`,
    {
      method: 'POST',
      body: JSON.stringify({ run_verification: runVerification }),
      baseUrl,
    },
  );
}

export async function mergeBranch(
  caseId: string,
  branch: string,
  payload: MergeRequest,
  baseUrl?: string,
): Promise<MergeResponse> {
  return requestJson<MergeResponse>(
    `/api/cases/${encodeURIComponent(caseId)}/branches/${encodeBranchSegment(branch)}/merge`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
      baseUrl,
    },
  );
}

/**
 * Fetches the read-only clinical timeline projected from main in ascending occurred_at order.
 */
export async function getCaseTimeline(
  caseId: string,
  baseUrl?: string,
): Promise<CaseTimelineResponse> {
  return requestJson<CaseTimelineResponse>(
    `/api/cases/${encodeURIComponent(caseId)}/timeline`,
    { method: 'GET', baseUrl },
  );
}

/**
 * Exports a case's read-only main ledger as a single deterministic Markdown file payload.
 */
export async function exportCaseMain(
  caseId: string,
  baseUrl?: string,
): Promise<ExportCaseResponse> {
  return requestJson<ExportCaseResponse>(
    `/api/cases/${encodeURIComponent(caseId)}/export`,
    { method: 'GET', baseUrl },
  );
}
