import { requestJson } from './client';
import type { MountsResponse, ProviderConfig, SourcesResponse, WorkspaceStatus } from './types';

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
