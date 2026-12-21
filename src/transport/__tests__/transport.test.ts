import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, checkHealth } from '../client';
import {
  deleteBranch,
  exportLedgerMain,
  getBranchDiff,
  getBranchFiles,
  getLedgerTimeline,
  getVerifyNote,
  mergeBranch,
  previewBranch,
  saveBranchProposal,
} from '../ledgers';
import {
  addSourceMount,
  getSourceContext,
  listSourceMounts,
  removeSourceMount,
} from '../sources';
import {
  activateProviderProfile,
  deleteProviderProfile,
  getDoctorReport,
  getOperatorInstructions,
  listProviderProfiles,
  probeProviderModels,
  reloadMcp,
  updateOperatorInstructions,
  updateProviderConfig,
  upsertProviderProfile,
} from '../system';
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
  it('accepts valid v1.0.0 /api/health payload and rejects legacy core missing abi_version', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          abi_version: '0.1.0',
          provider: 'mock',
          model: 'mock',
          mcp_enabled: true,
          data_dir_configured: true,
          source_dir_configured: false,
        }),
        { status: 200 },
      ),
    );

    const valid = await checkHealth(BASE);
    expect(valid.provider).toBe('mock');
    expect(valid.abi_version).toBe('0.1.0');

    // Legacy v0.6/v0.7 health without abi_version should reject with upgrade prompt
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          provider: 'mock',
          model: 'mock',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: [],
        }),
        { status: 200 },
      ),
    );

    await expect(checkHealth(BASE)).rejects.toMatchObject({
      name: 'ApiError',
      code: 'contract_mismatch',
    });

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
        'x-luoyin-session-id': 'sess-utf8-1',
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
    const resetRes = await resetSession({ ledger_id: 'c1', branch: 'work/b1' }, BASE);
    expect(resetRes.ok).toBe(true);
  });
});

describe('ledgers, branches encoding & 403/422/428 merge errors', () => {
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

    await getBranchFiles('ledger-1', 'work/draft-1', BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${BASE}/api/ledgers/ledger-1/branches/work%2Fdraft-1/files`,
    );

    await previewBranch('ledger-1', 'work/draft-1', true, BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `${BASE}/api/ledgers/ledger-1/branches/work%2Fdraft-1/preview`,
    );

    await getBranchDiff('ledger-1', 'work/draft-1', BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/ledgers/ledger-1/branches/work%2Fdraft-1/diff`,
    );

    await saveBranchProposal(
      'ledger-1',
      'work/draft-1',
      {
        kind: 'entry',
        occurred_at: '2026-12-21T10:00:00Z',
        summary: 'Draft proposal',
        claims: [],
      },
      BASE,
    );
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      `${BASE}/api/ledgers/ledger-1/branches/work%2Fdraft-1/proposal`,
    );
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('PUT');

    await deleteBranch('ledger-1', 'work/draft-1', BASE);
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      `${BASE}/api/ledgers/ledger-1/branches/work%2Fdraft-1`,
    );
  });

  it('preserves 403, 422, and 428 ApiError on mergeBranch', async () => {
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
        'ledger-1',
        'work/draft-1',
        {
          expected_branch_head: 'abc123',
          expected_main_head: 'main000',
          kind: 'entry',
          occurred_at: '2026-12-18T10:00:00Z',
          subject: 'Follow-up',
          extra_trailers: [['X-Clinical-Encounter', 'outpatient']],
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
        'ledger-1',
        'work/draft-1',
        {
          expected_branch_head: 'abc123',
          expected_main_head: 'main000',
          kind: 'entry',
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

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          code: 'policy_denied',
          error: '红字冲正必须填写客观冲正依据',
        }),
        { status: 403 },
      ),
    );

    await expect(
      mergeBranch(
        'ledger-1',
        'work/draft-1',
        {
          expected_branch_head: 'abc123',
          expected_main_head: 'main000',
          kind: 'correction',
          corrects_commit: 'main000',
          occurred_at: '2026-12-18T10:00:00Z',
          subject: 'Fix record',
        },
        BASE,
      ),
    ).rejects.toMatchObject({
      status: 403,
      code: 'policy_denied',
    });
  });
});

describe('sessions scope query params', () => {
  it('attaches ?ledger_id=&branch= on listSessions, getSession, and restoreSession', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ ok: true, sessions: [], session_id: 's1', records: [], skipped_corrupt_lines: 0 }),
          { status: 200 },
        ),
      ),
    );

    await listSessions(undefined, BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/sessions`);

    await listSessions({ ledger_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      `${BASE}/api/sessions?ledger_id=c1&branch=work%2Fb1`,
    );

    await getSession('sess-1', { ledger_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/sessions/sess-1?ledger_id=c1&branch=work%2Fb1`,
    );

    await restoreSession('sess-1', { ledger_id: 'c1', branch: 'work/b1' }, BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      `${BASE}/api/sessions/sess-1/restore?ledger_id=c1&branch=work%2Fb1`,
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

describe('M2 archive, source mount & system REST clients', () => {
  it('calls timeline, verify notes, and export endpoints accurately', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          ledger_id: 'ledger-1',
          event_timeline: [
            {
              commit_oid: 'aaa111',
              subject: '初诊记录',
              kind: 'entry',
              occurred_at: '2026-12-01T09:00:00Z',
              confirmed_at: '2026-12-01T09:05:00Z',
              effective: false,
              corrected_by: ['bbb222'],
              corrects_commit: null,
            },
            {
              commit_oid: 'bbb222',
              subject: '更正诊断',
              kind: 'correction',
              occurred_at: '2026-12-02T09:00:00Z',
              confirmed_at: '2026-12-02T09:05:00Z',
              effective: true,
              corrected_by: [],
              corrects_commit: 'aaa111',
            },
          ],
          posting_timeline: [
            {
              commit_oid: 'aaa111',
              subject: '初诊记录',
              kind: 'entry',
              occurred_at: '2026-12-01T09:00:00Z',
              confirmed_at: '2026-12-01T09:05:00Z',
              effective: false,
              corrected_by: ['bbb222'],
              corrects_commit: null,
            },
            {
              commit_oid: 'bbb222',
              subject: '更正诊断',
              kind: 'correction',
              occurred_at: '2026-12-02T09:00:00Z',
              confirmed_at: '2026-12-02T09:05:00Z',
              effective: true,
              corrected_by: [],
              corrects_commit: 'aaa111',
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const timeline = await getLedgerTimeline('ledger-1', BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/ledgers/ledger-1/timeline`);
    expect(timeline.event_timeline[0]?.corrected_by).toEqual(['bbb222']);
    expect(timeline.event_timeline[1]?.corrects_commit).toBe('aaa111');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          commit_oid: 'aaa111',
          report: {
            branch_head: 'bh1',
            generated_at: '2026-12-01T09:05:00Z',
            check_specs: [],
            results: [],
            pass_count: 0,
            unverified_count: 0,
            fail_count: 0,
            overall_status: 'UNVERIFIED',
            claims_stale: false,
            report_sha256: 'note-sha',
          },
        }),
        { status: 200 },
      ),
    );
    const note = await getVerifyNote('ledger-1', 'aaa111', BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/ledgers/ledger-1/notes/aaa111`);
    expect(note.report.report_sha256).toBe('note-sha');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          ledger_id: 'ledger-1',
          file_count: 2,
          filename: 'ledger-1-main.md',
          markdown: '# 正式病历\n',
        }),
        { status: 200 },
      ),
    );
    const exported = await exportLedgerMain('ledger-1', BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${BASE}/api/ledgers/ledger-1/export`);
    expect(exported.file_count).toBe(2);
    expect(exported.filename).toBe('ledger-1-main.md');
  });

  it('calls source context and mount management endpoints with real overview schema', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const overview = {
      primary: null,
      saved_mounts: [{ alias: 'guide', path: '/data/guide', available: true, file_count: 3 }],
      plugin_mounts: [],
    };

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          rel_path: 'guide/osteo.md',
          sha256: 'abc',
          encoding: 'utf-8',
          total_lines: 42,
          start_line: 10,
          end_line: 12,
          lines: [
            { line_number: 10, text: 'line ten' },
            { line_number: 11, text: 'line eleven' },
          ],
        }),
        { status: 200 },
      ),
    );
    const ctx = await getSourceContext(
      { relPath: 'guide/osteo.md', startLine: 10, endLine: 12 },
      BASE,
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${BASE}/api/sources/context?rel_path=guide%2Fosteo.md&start_line=10&end_line=12`,
    );
    expect(ctx.lines[0]).toEqual({ line_number: 10, text: 'line ten' });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, mounts: overview }), { status: 200 }),
    );
    await listSourceMounts(BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/sources/mounts`);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          mount: overview.saved_mounts[0],
          mounts: overview,
        }),
        { status: 201 },
      ),
    );
    const added = await addSourceMount({ path: '/data/guide', alias: 'guide' }, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${BASE}/api/sources/mounts`);
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('POST');
    expect(added.mounts.saved_mounts).toHaveLength(1);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          alias: 'guide',
          removed_path: '/data/guide',
          mounts: { primary: null, saved_mounts: [], plugin_mounts: [] },
        }),
        { status: 200 },
      ),
    );
    const removed = await removeSourceMount('guide/sub', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(`${BASE}/api/sources/mounts/guide%2Fsub`);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('DELETE');
    expect(removed.removed_path).toBe('/data/guide');
  });

  it('calls provider, clinician (PUT), doctor, and mcp reload endpoints accurately', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          reachable: true,
          models: [
            {
              id: 'claude-test',
              display_name: 'Claude Test',
              context_window: 200000,
              max_output_tokens: 8192,
              input_modalities: ['text', 'image'],
              output_modalities: ['text'],
            },
          ],
          matched_model: null,
          error: null,
        }),
        { status: 200 },
      ),
    );
    const probe = await probeProviderModels(
      {
        provider: 'anthropic-messages',
        base_url: 'https://api.anthropic.com',
        api_key: 'sk-test',
        profile_id: 'standby-claude',
      },
      BASE,
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/provider/probe`);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      profile_id: 'standby-claude',
    });
    expect(probe.reachable).toBe(true);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          has_api_key: true,
          api_key_source: 'override',
          api_key_env: 'ANTHROPIC_API_KEY',
          config_source: 'SavedConfig',
          provider: 'anthropic-messages',
          base_url: 'https://api.anthropic.com',
          model: 'claude-test',
          model_display_name: 'Claude Test',
          context_window_tokens: 200000,
          max_tokens: 8192,
          auto_compact_percent: 80,
          input_modalities: ['text', 'image'],
          persisted: true,
          model_profiles: [],
        }),
        { status: 200 },
      ),
    );
    const cfg = await updateProviderConfig(
      {
        provider: 'anthropic-messages',
        base_url: 'https://api.anthropic.com',
        model: 'claude-test',
        max_tokens: 8192,
        auto_compact_percent: 80,
        input_modalities: ['text', 'image'],
      },
      BASE,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/provider/config`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('POST');
    expect(cfg.provider).toBe('anthropic-messages');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          enabled: true,
          filename: 'CLINICIAN.md',
          path: '/data/CLINICIAN.md',
          exists: true,
          content: '# 偏好',
          snapshot_taken: false,
        }),
        { status: 200 },
      ),
    );
    const clinician = await getOperatorInstructions(
      { ledgerId: 'c1', branch: 'work/b1', sessionId: 's1' },
      BASE,
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/operator?ledger_id=c1&branch=work%2Fb1&session_id=s1`,
    );
    expect(clinician.content).toBe('# 偏好');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          path: '/data/CLINICIAN.md',
          exists: true,
          cleared: false,
          bytes: 12,
          requires_new_session: true,
        }),
        { status: 200 },
      ),
    );
    const saved = await updateOperatorInstructions('# 新偏好', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(`${BASE}/api/operator`);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body))).toEqual({
      content: '# 新偏好',
    });
    expect(saved.requires_new_session).toBe(true);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          distro: 'Clinical-OS',
          distro_version: '1.0.0',
          kernel_abi_version: '0.1.0',
          provider: {
            config: {
              kind: 'mock',
              model: 'mock',
              has_api_key: false,
              is_active: true,
            },
            probe: { reachable: true, models: [] },
          },
          sources: { primary_root: null, saved_mounts: [], plugin_mounts: [] },
          plugins: { plugins: [], diagnostics: [], mcp_enabled: true, mcp_tool_count: 0, mcp_warnings: [] },
          clinician: {
            ok: true,
            enabled: true,
            filename: 'CLINICIAN.md',
            path: null,
            exists: false,
            content: '',
            snapshot_taken: false,
          },
          ledgers: { data_dir_configured: true, ledgers: [] },
        }),
        { status: 200 },
      ),
    );
    const doctor = await getDoctorReport({ ledgerId: 'c1' }, BASE);
    expect(fetchMock.mock.calls[4]?.[0]).toBe(`${BASE}/api/doctor?ledger_id=c1`);
    expect(doctor.provider.provider).toBe('mock');
    expect(doctor.distro_version).toBe('1.0.0');
    expect(doctor.ledgers.ledgers).toEqual([]);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          mcp_enabled: true,
          mcp_tool_count: 0,
          warnings: [],
        }),
        { status: 200 },
      ),
    );
    const mcp = await reloadMcp(BASE);
    expect(fetchMock.mock.calls[5]?.[0]).toBe(`${BASE}/api/mcp/reload`);
    expect(fetchMock.mock.calls[5]?.[1]?.method).toBe('POST');
    expect(mcp.mcp.initialized).toBe(true);
  });

  it('calls provider profile CRUD and activate endpoints with exact paths and methods', async () => {
    const sampleProfile = {
      id: 'deepseek-daily',
      name: 'DeepSeek 日常',
      provider: 'openai-chat' as const,
      base_url: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      model_display_name: 'DeepSeek Chat',
      api_key_env: 'DEEPSEEK_API_KEY',
      has_api_key: true,
      has_saved_api_key: true,
      api_key_source: 'override' as const,
      context_window_tokens: 131072,
      max_tokens: 8192,
      auto_compact_percent: 80,
      input_modalities: ['text'],
      reasoning_effort: 'medium' as const,
    };

    const sampleConfig = {
      has_api_key: true,
      api_key_source: 'override',
      api_key_env: 'DEEPSEEK_API_KEY',
      config_source: 'SavedConfig',
      provider: 'openai-chat' as const,
      base_url: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      model_display_name: 'DeepSeek Chat',
      context_window_tokens: 131072,
      max_tokens: 8192,
      auto_compact_percent: 80,
      input_modalities: ['text'],
      reasoning_effort: 'medium' as const,
      active_profile_id: 'deepseek-daily',
      persisted: true,
      model_profiles: [],
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            active_profile_id: 'deepseek-daily',
            profiles: [sampleProfile],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            profile: sampleProfile,
            active_profile_id: 'deepseek-daily',
            provider_config: sampleConfig,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(sampleConfig), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            profile_id: 'deepseek-daily',
            deleted: true,
            active_profile_id: null,
          }),
          { status: 200 },
        ),
      );

    const listed = await listProviderProfiles(BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/provider/profiles`);
    expect(listed.active_profile_id).toBe('deepseek-daily');
    expect(listed.profiles).toHaveLength(1);

    const upserted = await upsertProviderProfile(
      'deepseek-daily',
      {
        name: 'DeepSeek 日常',
        provider: 'openai-chat',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        api_key: 'sk-test',
        reasoning_effort: 'medium',
        activate: true,
      },
      BASE,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/provider/profiles/deepseek-daily`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(upserted.provider_config.active_profile_id).toBe('deepseek-daily');

    const activated = await activateProviderProfile('deepseek-daily', BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      `${BASE}/api/provider/profiles/deepseek-daily/activate`,
    );
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('POST');
    expect(activated.active_profile_id).toBe('deepseek-daily');

    const deleted = await deleteProviderProfile('deepseek-daily', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(`${BASE}/api/provider/profiles/deepseek-daily`);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('DELETE');
    expect(deleted.deleted).toBe(true);
    expect(deleted.active_profile_id).toBeNull();
  });
});
