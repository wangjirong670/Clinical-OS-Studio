import { buildQueryString, requestJson } from './client';
import type {
  AddSourceMountInput,
  AddSourceMountResponse,
  MountsResponse,
  ProviderConfig,
  RemoveSourceMountResponse,
  SourceContextResponse,
  SourcesResponse,
  WorkspaceStatus,
} from './types';

export async function getWorkspaceStatus(baseUrl?: string): Promise<WorkspaceStatus> {
  return requestJson<WorkspaceStatus>('/api/workspace/status', {
    method: 'GET',
    baseUrl,
  });
}

export async function getProviderConfig(baseUrl?: string): Promise<ProviderConfig> {
  return requestJson<ProviderConfig>('/api/provider/config', {
    method: 'GET',
    baseUrl,
  });
}

export async function listSources(baseUrl?: string): Promise<SourcesResponse> {
  return requestJson<SourcesResponse>('/api/sources', {
    method: 'GET',
    baseUrl,
  });
}

export async function listSourceMounts(baseUrl?: string): Promise<MountsResponse> {
  return requestJson<MountsResponse>('/api/sources/mounts', {
    method: 'GET',
    baseUrl,
  });
}

export async function addSourceMount(
  input: AddSourceMountInput,
  baseUrl?: string,
): Promise<AddSourceMountResponse> {
  return requestJson<AddSourceMountResponse>('/api/sources/mounts', {
    method: 'POST',
    body: JSON.stringify(input),
    baseUrl,
  });
}

export async function removeSourceMount(
  alias: string,
  baseUrl?: string,
): Promise<RemoveSourceMountResponse> {
  return requestJson<RemoveSourceMountResponse>(
    `/api/sources/mounts/${encodeURIComponent(alias)}`,
    {
      method: 'DELETE',
      baseUrl,
    },
  );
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
