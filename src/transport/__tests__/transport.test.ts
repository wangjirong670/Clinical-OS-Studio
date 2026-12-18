import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, checkHealth } from '../client';
import {
  deleteBranch,
  getBranchFiles,
  mergeBranch,
  previewBranch,
} from '../cases';
import { resetSession, streamChat } from '../chat';
import { getSession, listSessions, restoreSession } from '../sessions';
import {
  createAttachmentFolder,
  finalizeAttachmentFolder,
  getAttachmentUrl,
  uploadAttachment,
  uploadFolderFile,
} from '../attachments';
import type { StreamEvent, VerifyReport } from '../types';

const BASE = 'http://127.0.0.1:4321';

function makeStreamResponse(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      ...headers,
    },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('transport client & checkHealth', () => {
  it('accepts valid /api/health payload and rejects missing required fields', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          provider: 'mock',
          model: 'mock',
          base_url: 'https://api.deepseek.com/v1',
          auto_compact_percent: 80,
          input_modalities: [],
        }),
        { status: 200 },
      ),
    );

    const valid = await checkHealth(BASE);
    expect(valid.provider).toBe('mock');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          provider: 'mock',
        }),
        { status: 200 },
      ),
    );

    await expect(checkHealth(BASE)).rejects.toMatchObject({
      name: 'ApiError',
      code: 'contract_mismatch',
    });
  });
});

describe('SSE streamChat', () => {
  it('decodes cross-chunk splits and multi-byte UTF-8 character boundaries', async () => {
    const encoder = new TextEncoder();
    const ssePayload =
      'data: {"type":"reasoning_delta","text":"临床核验"}\n\n' +
      'data: {"type":"content_delta","text":"患者术后恢复良好。"}\n\n' +
      'data: {"type":"done","finish_reason":"stop"}\n\n';
    const bytes = encoder.encode(ssePayload);

    // Split inside multi-byte UTF-8 sequence for "临" and mid-JSON line
    const part1 = bytes.slice(0, 38);
    const part2 = bytes.slice(38, 79);
    const part3 = bytes.slice(79);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([part1, part2, part3], {
        'x-clinical-session-id': 'sess-utf8-1',
      }),
    );

    const events: StreamEvent[] = [];
    let receivedSid: string | null = null;

    const result = await streamChat(
      { message: 'test' },
      {
        onSessionId: (sid) => {
          receivedSid = sid;
        },
        onEvent: (ev) => events.push(ev),
      },
      undefined,
      BASE,
    );

    expect(receivedSid).toBe('sess-utf8-1');
    expect(result.sessionId).toBe('sess-utf8-1');
    expect(events).toEqual([
      { type: 'reasoning_delta', text: '临床核验' },
      { type: 'content_delta', text: '患者术后恢复良好。' },
      { type: 'done', finish_reason: 'stop' },
    ]);
  });

  it('handles non-2xx responses before reading stream', async () => {
    const readSpy = vi.fn();
    const badStream = new ReadableStream({
      start() {
        readSpy();
      },
    });
    const response = new Response(badStream, {
      status: 503,
      statusText: 'Service Unavailable',
    });
    vi.spyOn(response, 'text').mockResolvedValue(
      JSON.stringify({ ok: false, code: 'upstream_down', error: 'Upstream unavailable' }),
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response);

    const onEvent = vi.fn();
    await expect(
      streamChat({ message: 'hi' }, { onEvent }, undefined, BASE),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      code: 'upstream_down',
      error: 'Upstream unavailable',
    });

    expect(onEvent).not.toHaveBeenCalled();
  });

  it('deduplicates terminal done/interrupted/error events', async () => {
    const encoder = new TextEncoder();
    const payload =
      'data: {"type":"content_delta","text":"ok"}\n\n' +
      'data: {"type":"done","finish_reason":"stop"}\n\n' +
      'data: {"type":"done","finish_reason":"stop"}\n\n' +
      'data: {"type":"error","error":"late error"}\n\n';

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([encoder.encode(payload)]),
    );

    const events: StreamEvent[] = [];
    await streamChat({ message: 'hi' }, { onEvent: (e) => events.push(e) }, undefined, BASE);

    expect(events).toEqual([
      { type: 'content_delta', text: 'ok' },
      { type: 'done', finish_reason: 'stop' },
    ]);

    const interruptedPayload =
      'data: {"type":"content_delta","text":"partial"}\n\n' +
      'data: {"type":"interrupted","reason":"client disconnected"}\n\n' +
      'data: {"type":"done","finish_reason":"stop"}\n\n' +
      'data: {"type":"error","message":"late error"}\n\n';

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([encoder.encode(interruptedPayload)]),
    );

    const interruptedEvents: StreamEvent[] = [];
    await streamChat(
      { message: 'hi' },
      { onEvent: (e) => interruptedEvents.push(e) },
      undefined,
      BASE,
    );

    expect(interruptedEvents).toEqual([
      { type: 'content_delta', text: 'partial' },
      { type: 'interrupted', reason: 'client disconnected' },
    ]);
  });

  it('parses exact backend Clinical-OS SSE fixtures verbatim', async () => {
    const encoder = new TextEncoder();
    const payload =
      'data: {"type":"tool_call_completed","calls":[{"id":"call_1","type":"function","function":{"name":"case_write","arguments":"{\\"path\\":\\"note.md\\"}"}}]}\n\n' +
      'data: {"type":"tool_call_started","call_id":"call_1","name":"case_write","arguments":"{\\"path\\":\\"note.md\\"}"}\n\n' +
      'data: {"type":"tool_call_result","call_id":"call_1","name":"case_write","is_error":false,"output":"{\\"head_oid\\":\\"abc\\",\\"files_written\\":[\\"note.md\\"]}"}\n\n' +
      'data: {"type":"loop_warning","tool_name":"case_read","repeat_count":3,"message":"检测到重复调用"}\n\n' +
      'data: {"type":"usage","usage":{"input_tokens":1200,"output_tokens":340,"cache_read_tokens":800,"cache_write_tokens":100}}\n\n' +
      'data: {"type":"done","finish_reason":"stop"}\n\n';

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeStreamResponse([encoder.encode(payload)]),
    );

    const events: StreamEvent[] = [];
    await streamChat({ message: 'hi' }, { onEvent: (e) => events.push(e) }, undefined, BASE);

    expect(events).toHaveLength(6);
    expect(events[0]).toEqual({
      type: 'tool_call_completed',
      calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'case_write', arguments: '{"path":"note.md"}' },
        },
      ],
    });
    expect(events[1]).toEqual({
      type: 'tool_call_started',
      call_id: 'call_1',
      name: 'case_write',
      arguments: '{"path":"note.md"}',
    });
    expect(events[2]).toEqual({
      type: 'tool_call_result',
      call_id: 'call_1',
      name: 'case_write',
      is_error: false,
      output: '{"head_oid":"abc","files_written":["note.md"]}',
    });
    expect(events[3]).toEqual({
      type: 'loop_warning',
      tool_name: 'case_read',
      repeat_count: 3,
      message: '检测到重复调用',
    });
    expect(events[4]).toEqual({
      type: 'usage',
      usage: {
        input_tokens: 1200,
        output_tokens: 340,
        cache_read_tokens: 800,
        cache_write_tokens: 100,
      },
    });
    expect(events[5]).toEqual({ type: 'done', finish_reason: 'stop' });
  });

  it('propagates AbortController cancellation cleanly and supports resetSession', async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    });

    const promise = streamChat(
      { message: 'cancel me' },
      { onEvent: vi.fn() },
      controller.signal,
      BASE,
    );
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const resetRes = await resetSession({ case_id: 'c1', branch: 'work/b1' }, BASE);
    expect(resetRes.ok).toBe(true);
  });
});

describe('cases, branches encoding & 422/428 merge errors', () => {
  const sampleReport: VerifyReport = {
    branch_head: 'abc123',
    generated_at: '2026-12-18T10:00:00Z',
    check_specs: [],
    results: [
      {
        spec_id: 'q1',
        kind: 'verify_quote',
        status: 'FAIL',
        source_rel_path: 'guide.md',
        source_sha256: 'deadbeef',
        detail: 'mismatch at char 12',
      },
    ],
    pass_count: 0,
    unverified_count: 0,
    fail_count: 1,
    overall_status: 'FAIL',
    claims_stale: false,
    report_sha256: 'rep-sha',
  };

  it('encodes branch names containing slashes on branch endpoints', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ ok: true, branch: 'work/draft-1', read_only: false, files: [], proposal_draft: null }),
          { status: 200 },
        ),
      ),
    );

    await getBranchFiles('case-1', 'work/draft-1', BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${BASE}/api/cases/case-1/branches/work%2Fdraft-1/files`,
    );

    await previewBranch('case-1', 'work/draft-1', true, BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `${BASE}/api/cases/case-1/branches/work%2Fdraft-1/preview`,
    );

    await deleteBranch('case-1', 'work/draft-1', BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/cases/case-1/branches/work%2Fdraft-1`,
    );
  });

  it('preserves 422 and 428 ApiError with VerifyReport on mergeBranch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          code: 'verification_failed_blocked',
          error: 'Verification failed',
          report: sampleReport,
        }),
        { status: 422 },
      ),
    );

    try {
      await mergeBranch(
        'case-1',
        'work/draft-1',
        {
          expected_branch_head: 'abc123',
          expected_main_head: 'main000',
          kind: 'visit',
          occurred_at: '2026-12-18T10:00:00Z',
          subject: 'Follow-up',
        },
        BASE,
      );
      expect.unreachable('Expected 422 ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(422);
      expect(apiErr.code).toBe('verification_failed_blocked');
      expect(apiErr.report?.report_sha256).toBe('rep-sha');
    }

    const unverifiedReport: VerifyReport = {
      ...sampleReport,
      fail_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
    };

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          code: 'unverified_requires_ack',
          error: 'Requires explicit ack',
          report: unverifiedReport,
        }),
        { status: 428 },
      ),
    );

    await expect(
      mergeBranch(
        'case-1',
        'work/draft-1',
        {
          expected_branch_head: 'abc123',
          expected_main_head: 'main000',
          kind: 'visit',
          occurred_at: '2026-12-18T10:00:00Z',
          subject: 'Follow-up',
        },
        BASE,
      ),
    ).rejects.toMatchObject({
      status: 428,
      code: 'unverified_requires_ack',
      report: unverifiedReport,
    });
  });
});

describe('sessions scope query params', () => {
  it('attaches ?case_id=&branch= on listSessions, getSession, and restoreSession', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ ok: true, sessions: [], session_id: 's1', records: [], parse_errors: 0 }),
          { status: 200 },
        ),
      ),
    );

    await listSessions(undefined, BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/sessions`);

    await listSessions({ case_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `${BASE}/api/sessions?case_id=c1&branch=work%2Fb1`,
    );

    await getSession('sess-1', { case_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/sessions/sess-1?case_id=c1&branch=work%2Fb1`,
    );

    await restoreSession('sess-1', { case_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      `${BASE}/api/sessions/sess-1/restore?case_id=c1&branch=work%2Fb1`,
    );
  });
});

describe('attachments query construction', () => {
  it('uses ?filename= for single attachments and ?rel_path= for folder files', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true, id: 'att-1' }), { status: 200 })),
    );

    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    await uploadAttachment(pngBytes, 'chest xray.png', 'image/png', BASE);
    const [singleUrl, singleInit] = fetchMock.mock.calls[0]!;
    expect(singleUrl).toBe(`${BASE}/api/attachments?filename=chest+xray.png`);
    expect(new Headers(singleInit?.headers).get('Content-Type')).toBe('image/png');

    expect(getAttachmentUrl('sha256.png', BASE)).toBe(`${BASE}/api/attachments/sha256.png`);

    await createAttachmentFolder('labs', BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/attachments/folders`);

    await uploadFolderFile('dir-123', 'sub/cbc.txt', new Blob(['WBC 6.1'], { type: 'text/plain' }), undefined, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/attachments/folders/dir-123/files?rel_path=sub%2Fcbc.txt`,
    );

    await finalizeAttachmentFolder('dir-123', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      `${BASE}/api/attachments/folders/dir-123/finalize`,
    );
  });
});
