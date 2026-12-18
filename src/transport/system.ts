import { buildQueryString, requestJson } from './client';
import type {
  ClinicianInstructionsView,
  DoctorReport,
  ProviderConfigView,
  ProviderProbeInput,
  ProviderProbeResult,
  ReloadMcpResponse,
  UpdateClinicianInstructionsResult,
  UpdateProviderConfigInput,
} from './types';

export interface SessionScopeQueryParams {
  caseId?: string;
  branch?: string;
  sessionId?: string;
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
  return requestJson<ProviderConfigView>('/api/provider/config', {
    method: 'POST',
    body: JSON.stringify(input),
    baseUrl,
  });
}

export async function getClinicianInstructions(
  query?: SessionScopeQueryParams,
  baseUrl?: string,
): Promise<ClinicianInstructionsView> {
  const qs = query
    ? buildQueryString({
        case_id: query.caseId,
        branch: query.branch,
        session_id: query.sessionId,
      })
    : '';
  return requestJson<ClinicianInstructionsView>(`/api/clinician${qs}`, {
    method: 'GET',
    baseUrl,
  });
}

/**
 * Updates CLINICIAN.md via HTTP PUT /api/clinician.
 * Changes take effect only in newly started sessions (current session snapshot stays frozen).
 */
export async function updateClinicianInstructions(
  content: string,
  baseUrl?: string,
): Promise<UpdateClinicianInstructionsResult> {
  return requestJson<UpdateClinicianInstructionsResult>('/api/clinician', {
    method: 'PUT',
    body: JSON.stringify({ content }),
    baseUrl,
  });
}

export async function getDoctorReport(
  query?: SessionScopeQueryParams,
  baseUrl?: string,
): Promise<DoctorReport> {
  const qs = query
    ? buildQueryString({
        case_id: query.caseId,
        branch: query.branch,
        session_id: query.sessionId,
      })
    : '';
  return requestJson<DoctorReport>(`/api/doctor${qs}`, {
    method: 'GET',
    baseUrl,
  });
}

export async function reloadMcp(baseUrl?: string): Promise<ReloadMcpResponse> {
  return requestJson<ReloadMcpResponse>('/api/mcp/reload', {
    method: 'POST',
    baseUrl,
  });
}
