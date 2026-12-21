import { buildQueryString, requestJson } from './client';
import type {
  CompactRequest,
  CompactResponse,
  DeleteSessionResponse,
  SessionDetailResponse,
  SessionScope,
  SessionsListResponse,
} from './types';

function scopeQuery(scope?: SessionScope): string {
  if (!scope) return '';
  return buildQueryString({
    ledger_id: scope.ledger_id,
    branch: scope.branch,
  });
}

export async function listSessions(
  scope?: SessionScope,
  baseUrl?: string,
): Promise<string[]> {
  const res = await requestJson<SessionsListResponse>(`/api/sessions${scopeQuery(scope)}`, {
    method: 'GET',
    baseUrl,
  });
  return res.sessions;
}

export async function getSession(
  sessionId: string,
  scope?: SessionScope,
  baseUrl?: string,
): Promise<SessionDetailResponse> {
  return requestJson<SessionDetailResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}${scopeQuery(scope)}`,
    {
      method: 'GET',
      baseUrl,
    },
  );
}

export async function restoreSession(
  sessionId: string,
  scope?: SessionScope,
  baseUrl?: string,
): Promise<SessionDetailResponse> {
  return requestJson<SessionDetailResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}/restore${scopeQuery(scope)}`,
    {
      method: 'POST',
      baseUrl,
    },
  );
}

export async function compactSession(
  req: CompactRequest,
  baseUrl?: string,
): Promise<CompactResponse> {
  return requestJson<CompactResponse>('/api/sessions/compact', {
    method: 'POST',
    body: JSON.stringify(req),
    baseUrl,
  });
}

export async function deleteSession(
  sessionId: string,
  scope?: SessionScope,
  baseUrl?: string,
): Promise<DeleteSessionResponse> {
  return requestJson<DeleteSessionResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}${scopeQuery(scope)}`,
    {
      method: 'DELETE',
      baseUrl,
    },
  );
}
