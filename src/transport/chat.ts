import { getTransportBaseUrl, parseApiErrorResponse, requestJson } from './client';
import type { ChatRequest, ResetRequest, ResetResponse, StreamEvent } from './types';

export interface StreamChatHandlers {
  onSessionId?: (sessionId: string) => void;
  onEvent: (event: StreamEvent) => void;
  onParseError?: (rawData: string, error: unknown) => void;
}

const TERMINAL_EVENT_TYPES = new Set(['done', 'interrupted', 'error']);

export async function streamChat(
  req: ChatRequest,
  handlers: StreamChatHandlers,
  signal?: AbortSignal,
  baseUrlOverride?: string,
): Promise<{ sessionId: string | null }> {
  const baseUrl = getTransportBaseUrl(baseUrlOverride);
  const payload: ChatRequest =
    req.reasoning_effort === 'off'
      ? { ...req, reasoning_effort: undefined }
      : req;
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  const sessionId = response.headers.get('x-luoyin-session-id');
  if (sessionId) {
    handlers.onSessionId?.(sessionId);
  }

  if (!response.body) {
    return { sessionId };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let dataLines: string[] = [];
  let terminalEmitted = false;

  const dispatchDataBuffer = () => {
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n').trim();
    dataLines = [];
    if (!rawData || rawData === '[DONE]') return;

    let parsed: StreamEvent;
    try {
      parsed = JSON.parse(rawData) as StreamEvent;
    } catch (err) {
      handlers.onParseError?.(rawData, err);
      return;
    }

    if (typeof parsed !== 'object' || parsed === null || typeof parsed.type !== 'string') {
      handlers.onParseError?.(rawData, new Error('SSE event missing string type'));
      return;
    }

    if (TERMINAL_EVENT_TYPES.has(parsed.type)) {
      if (terminalEmitted) {
        return;
      }
      terminalEmitted = true;
    }

    handlers.onEvent(parsed);
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      dispatchDataBuffer();
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
        newlineIndex = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      processLine(buffer);
      buffer = '';
    }
    dispatchDataBuffer();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors on already-closed or aborted streams
    }
  }

  return { sessionId };
}

export async function resetSession(
  req: ResetRequest = {},
  baseUrl?: string,
): Promise<ResetResponse> {
  return requestJson<ResetResponse>('/api/reset', {
    method: 'POST',
    body: JSON.stringify(req),
    baseUrl,
  });
}
