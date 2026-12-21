import { resolveBaseUrl } from '../config/connection';
import type {
  ApiErrorPayload,
  BackendProviderKind,
  HealthResponse,
  ProviderKind,
  VerifyReport,
} from './types';

/**
 * Normalizes backend snake_case or frontend kebab-case provider protocol identifiers
 * into canonical frontend ProviderKind without silently rewriting valid kinds to openai-chat.
 */
export function normalizeProviderKind(raw?: string | null): ProviderKind {
  if (typeof raw !== 'string') return 'mock';
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  switch (normalized) {
    case 'openai-chat':
    case 'openai-responses':
    case 'anthropic-messages':
    case 'mock':
      return normalized;
    default:
      return 'mock';
  }
}

/**
 * Converts frontend kebab-case or backend snake_case provider protocol identifiers
 * into LuoYin backend canonical snake_case format.
 */
export function toBackendProviderKind(raw?: string | null): BackendProviderKind {
  switch (normalizeProviderKind(raw)) {
    case 'openai-chat':
      return 'openai_chat';
    case 'openai-responses':
      return 'openai_responses';
    case 'anthropic-messages':
      return 'anthropic_messages';
    case 'mock':
    default:
      return 'mock';
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly error: string;
  readonly report?: VerifyReport;

  constructor(params: {
    status: number;
    code?: string;
    error: string;
    report?: VerifyReport;
  }) {
    super(params.error);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.error = params.error;
    this.report = params.report;
  }
}

export function getTransportBaseUrl(baseUrlOverride?: string): string {
  if (typeof baseUrlOverride === 'string' && baseUrlOverride.trim().length > 0) {
    return baseUrlOverride.trim().replace(/\/+$/, '');
  }
  return resolveBaseUrl();
}

export function encodeBranchSegment(branch: string): string {
  return encodeURIComponent(branch);
}

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      sp.set(key, String(value));
    }
  }
  const encoded = sp.toString();
  return encoded ? `?${encoded}` : '';
}

export async function parseApiErrorResponse(response: Response): Promise<ApiError> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return new ApiError({
      status: response.status,
      error: `HTTP ${response.status} ${response.statusText || 'Request failed'}`,
    });
  }

  if (text) {
    try {
      const parsed = JSON.parse(text) as Partial<ApiErrorPayload>;
      if (typeof parsed === 'object' && parsed !== null && typeof parsed.error === 'string') {
        return new ApiError({
          status: response.status,
          code: typeof parsed.code === 'string' ? parsed.code : undefined,
          error: parsed.error,
          report: parsed.report,
        });
      }
    } catch {
      // Fall through to plain text error message
    }
  }

  return new ApiError({
    status: response.status,
    error: text || `HTTP ${response.status} ${response.statusText || 'Request failed'}`,
  });
}

export interface RequestOptions extends RequestInit {
  baseUrl?: string;
}

export async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { baseUrl, headers, ...init } = options;
  const resolvedBase = getTransportBaseUrl(baseUrl);
  const url = `${resolvedBase}${path}`;

  const mergedHeaders = new Headers(headers);
  if (init.body !== undefined && typeof init.body === 'string' && !mergedHeaders.has('Content-Type')) {
    mergedHeaders.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...init,
    headers: mergedHeaders,
  });

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  return (await response.json()) as T;
}

function hasValidCoreHealthBase(data: unknown): data is Record<string, unknown> {
  if (typeof data !== 'object' || data === null) return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.ok === true &&
    typeof obj.provider === 'string' &&
    obj.provider.length > 0 &&
    typeof obj.model === 'string' &&
    obj.model.length > 0
  );
}

function isValidHealthPayload(data: unknown): data is HealthResponse {
  if (!hasValidCoreHealthBase(data)) return false;
  return typeof data.abi_version === 'string' && data.abi_version.trim().length > 0;
}

/**
 * Validates /api/health contract shape strictly for Clinical-OS v1.0.0+ (LuoYin kernel ABI).
 * Throws ApiError(code="contract_mismatch") when abi_version is missing (legacy v0.6/v0.7 core)
 * or required fields are malformed.
 */
export async function checkHealth(baseUrlOverride?: string): Promise<HealthResponse> {
  const payload = await requestJson<unknown>('/api/health', {
    method: 'GET',
    baseUrl: baseUrlOverride,
  });

  if (hasValidCoreHealthBase(payload) && !isValidHealthPayload(payload)) {
    throw new ApiError({
      status: 200,
      code: 'contract_mismatch',
      error:
        '检测到旧版 Clinical-OS 核心（/api/health 缺少 LuoYin abi_version），当前 Studio 要求 Clinical-OS v1.0.0+，请升级核心后再连接。',
    });
  }

  if (!isValidHealthPayload(payload)) {
    throw new ApiError({
      status: 200,
      code: 'contract_mismatch',
      error: 'Incompatible clinical-os /api/health response schema (requires Clinical-OS v1.0.0+)',
    });
  }

  return {
    ...payload,
    provider: normalizeProviderKind(payload.provider),
  };
}
