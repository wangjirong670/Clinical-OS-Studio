import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, checkHealth, normalizeProviderKind, toBackendProviderKind } from '../client';
import {
  createLedger,
  deleteBranch,
  deleteLedger,
  exportLedgerMain,
  getBranchDiff,
  getBranchFiles,
  getLedger,
  getLedgerDisplayName,
  getLedgerTimeline,
  getVerifyNote,
  listLedgers,
  mergeBranch,
  previewBranch,
  saveBranchProposal,
  updateLedgerMeta,
} from '../ledgers';
import {
  addSourceMount,
  getSourceContext,
  getWorkspaceStatus,
  listSourceMounts,
  removeSourceMount,
} from '../sources';
import {
  activateProviderProfile,
  deleteMcpServer,
  deletePlugin,
  deleteProviderProfile,
  getDoctorReport,
  getOperatorInstructions,
  importMcpJson,
  importPlugin,
  listMcpServers,
  listPlugins,
  listProviderProfiles,
  probeProviderModels,
  reloadMcp,
  reloadPlugins,
  setCompactProfile,
  setPluginEnabled,
  updateOperatorInstructions,
  updateProviderConfig,
  upsertMcpServer,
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

describe('LuoYin v0.1.2 ABI: ledgers metadata & delete', () => {
  it('normalizes legacy ledger defaults and computes display name and can_delete', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            ledgers: [
              {
                ledger_id: 'legacy-empty',
                name: '2026-case-a',
                main_head: '0000',
                main_monotonicity: { status: 'unchecked' },
              },
              {
                ledger_id: 'sealed-case',
                name: '2026-case-b',
                display_name: '  张某 · 右桡骨远端  ',
                archived: true,
                archived_at: '2026-12-20T12:00:00Z',
                sealed_count: 3,
                main_head: 'aaaa',
                main_monotonicity: { status: 'unchecked' },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            ledger: {
              ledger_id: 'new-case',
              name: 'new-case-dir',
              main_head: '0000',
              main_monotonicity: { status: 'unchecked' },
            },
          }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            ledger: {
              ledger_id: 'sealed-case',
              name: '2026-case-b',
              sealed_count: 2,
              main_head: 'bbbb',
              branches: [],
              stale_locks: [],
              main_history: [],
              main_monotonicity: { status: 'unchecked' },
            },
          }),
          { status: 200 },
        ),
      );

    const ledgers = await listLedgers(BASE);
    expect(ledgers[0]).toMatchObject({
      display_name: null,
      archived: false,
      archived_at: null,
      sealed_count: 0,
      can_delete: true,
    });
    expect(getLedgerDisplayName(ledgers[0]!)).toBe('2026-case-a');
    expect(ledgers[1]).toMatchObject({
      display_name: '  张某 · 右桡骨远端  ',
      archived: true,
      archived_at: '2026-12-20T12:00:00Z',
      sealed_count: 3,
      can_delete: false,
    });
    expect(getLedgerDisplayName(ledgers[1]!)).toBe('张某 · 右桡骨远端');

    const created = await createLedger('new-case-dir', BASE);
    expect(created.can_delete).toBe(true);
    expect(created.archived).toBe(false);

    const detail = await getLedger('sealed-case', BASE);
    expect(detail.sealed_count).toBe(2);
    expect(detail.can_delete).toBe(false);
  });

  it('calls PATCH /api/ledgers/{id} and DELETE /api/ledgers/{id}', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            ledger: {
              ledger_id: 'case/1',
              name: 'raw-dir',
              display_name: '李某复诊',
              archived: true,
              archived_at: '2026-12-21T10:00:00Z',
              sealed_count: 0,
              can_delete: true,
              main_head: '0000',
              main_monotonicity: { status: 'unchecked' },
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            deleted: true,
            ledger_id: 'case/1',
            deleted_sessions: 4,
          }),
          { status: 200 },
        ),
      );

    const updated = await updateLedgerMeta(
      'case/1',
      { display_name: '李某复诊', archived: true },
      BASE,
    );
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/ledgers/case%2F1`);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      display_name: '李某复诊',
      archived: true,
    });
    expect(updated.ok).toBe(true);
    expect(updated.ledger.display_name).toBe('李某复诊');
    expect(updated.ledger.archived).toBe(true);

    const deleted = await deleteLedger('case/1', BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/ledgers/case%2F1`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('DELETE');
    expect(deleted).toEqual({
      ok: true,
      deleted: true,
      ledger_id: 'case/1',
      deleted_sessions: 4,
    });
  });
});

describe('LuoYin v0.1.2 ABI: provider protocol alignment', () => {
  it('normalizes snake_case and kebab-case ProviderKind bidirectionally without resetting valid kinds', () => {
    expect(normalizeProviderKind('openai_chat')).toBe('openai-chat');
    expect(normalizeProviderKind('openai-chat')).toBe('openai-chat');
    expect(normalizeProviderKind('openai_responses')).toBe('openai-responses');
    expect(normalizeProviderKind('openai-responses')).toBe('openai-responses');
    expect(normalizeProviderKind('anthropic_messages')).toBe('anthropic-messages');
    expect(normalizeProviderKind('anthropic-messages')).toBe('anthropic-messages');
    expect(normalizeProviderKind('mock')).toBe('mock');
    expect(normalizeProviderKind('unknown-proto')).toBe('mock');

    expect(toBackendProviderKind('openai-chat')).toBe('openai_chat');
    expect(toBackendProviderKind('openai-responses')).toBe('openai_responses');
    expect(toBackendProviderKind('anthropic-messages')).toBe('anthropic_messages');
    expect(toBackendProviderKind('mock')).toBe('mock');
  });

  it('normalizes snake_case provider in health, sends kind + api_key_env on probe, aligns label <-> name, and clears nullable fields', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            abi_version: '0.1.2',
            provider: 'anthropic_messages',
            model: 'claude-sonnet-4',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reachable: true, models: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            active_profile_id: 'p1',
            profiles: [
              {
                id: 'p1',
                label: '门诊主力 Claude',
                name: 'fallback-name',
                kind: 'anthropic_messages',
                base_url: 'https://api.anthropic.com',
                model: 'claude-sonnet-4',
                api_key_env: 'ANTHROPIC_API_KEY',
                has_api_key: true,
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            profile: {
              id: 'p1',
              label: '响应主力',
              kind: 'openai_responses',
              base_url: 'https://api.openai.com/v1',
              model: 'gpt-5',
              reasoning_effort: null,
              context_window_tokens: null,
            },
            active_profile_id: 'p1',
            provider_config: {
              kind: 'openai_responses',
              model: 'gpt-5',
              base_url: 'https://api.openai.com/v1',
              active_profile_id: 'p1',
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            kind: 'openai_responses',
            model: 'gpt-5',
            base_url: 'https://api.openai.com/v1',
            active_profile_id: 'p1',
          }),
          { status: 200 },
        ),
      );

    const health = await checkHealth(BASE);
    expect(health.provider).toBe('anthropic-messages');

    await probeProviderModels(
      {
        provider: 'openai-responses',
        base_url: 'https://api.openai.com/v1',
        api_key_env: 'OPENAI_API_KEY',
      },
      BASE,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      base_url: 'https://api.openai.com/v1',
      kind: 'openai_responses',
      provider: 'openai_responses',
      api_key_env: 'OPENAI_API_KEY',
    });

    const listRes = await listProviderProfiles(BASE);
    expect(listRes.profiles[0]?.name).toBe('门诊主力 Claude');
    expect(listRes.profiles[0]?.label).toBe('门诊主力 Claude');
    expect(listRes.profiles[0]?.provider).toBe('anthropic-messages');

    const upsertRes = await upsertProviderProfile(
      'p1',
      {
        name: '响应主力',
        provider: 'openai-responses',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-5',
        reasoning_effort: null,
        clear_reasoning_effort: true,
        context_window_tokens: null,
        clear_context_window: true,
      },
      BASE,
    );
    const sentBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body));
    expect(sentBody).toMatchObject({
      name: '响应主力',
      label: '响应主力',
      provider: 'openai_responses',
      kind: 'openai_responses',
      reasoning_effort: null,
      clear_reasoning_effort: true,
      context_window_tokens: null,
      clear_context_window: true,
    });
    expect(upsertRes.profile.provider).toBe('openai-responses');
    expect(upsertRes.profile.name).toBe('响应主力');
    expect(upsertRes.provider_config.provider).toBe('openai-responses');

    const activated = await activateProviderProfile('p1', BASE);
    expect(activated.provider).toBe('openai-responses');
    expect(activated.active_profile_id).toBe('p1');
  });

  it('does not inject clear flags when nullable fields are omitted on upsert', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          profile: {
            id: 'p2',
            label: '保留参数',
            kind: 'openai_chat',
            base_url: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
          },
          provider_config: {
            kind: 'openai_chat',
            model: 'deepseek-chat',
          },
        }),
        { status: 200 },
      ),
    );

    await upsertProviderProfile(
      'p2',
      {
        name: '保留参数',
        provider: 'openai_chat',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
      BASE,
    );
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.clear_reasoning_effort).toBeUndefined();
    expect(body.clear_context_window).toBeUndefined();
    expect(body.kind).toBe('openai_chat');
    expect(body.label).toBe('保留参数');
  });

  it('preserves explicit api_key_env: null and clear_api_key: true on upsert, and omits absent credentials on probe', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            profile: {
              id: 'local-no-auth',
              label: '本地模型',
              kind: 'openai_chat',
              base_url: 'http://127.0.0.1:11434/v1',
              model: 'qwen2.5',
            },
            provider_config: {
              kind: 'openai_chat',
              model: 'qwen2.5',
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reachable: true, models: [] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reachable: true, models: [] }), { status: 200 }),
      );

    await upsertProviderProfile(
      'local-no-auth',
      {
        name: '本地模型',
        provider: 'openai-chat',
        base_url: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5',
        api_key_env: null,
        clear_api_key: true,
      },
      BASE,
    );
    const upsertBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(Object.prototype.hasOwnProperty.call(upsertBody, 'api_key_env')).toBe(true);
    expect(upsertBody.api_key_env).toBeNull();
    expect(upsertBody.clear_api_key).toBe(true);

    // Probe without api_key_env must not send api_key_env
    await probeProviderModels(
      {
        provider: 'openai-chat',
        base_url: 'http://127.0.0.1:11434/v1',
        api_key: 'sk-direct',
      },
      BASE,
    );
    const probeKeyOnlyBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(Object.prototype.hasOwnProperty.call(probeKeyOnlyBody, 'api_key_env')).toBe(false);
    expect(probeKeyOnlyBody.api_key).toBe('sk-direct');

    // Probe without api_key must not send api_key
    await probeProviderModels(
      {
        provider: 'openai-chat',
        base_url: 'https://api.deepseek.com/v1',
        api_key_env: 'DEEPSEEK_API_KEY',
      },
      BASE,
    );
    const probeEnvOnlyBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body));
    expect(Object.prototype.hasOwnProperty.call(probeEnvOnlyBody, 'api_key')).toBe(false);
    expect(probeEnvOnlyBody.api_key_env).toBe('DEEPSEEK_API_KEY');
  });
});

describe('LuoYin v0.1.2 ABI: MCP & Plugins management', () => {
  const sampleMcpServer = {
    name: 'lis-reader',
    source: 'user',
    transport: 'stdio',
    enabled: true,
    read_only: true,
    status: 'connected',
    tools: ['query_lab'],
    error: null,
    command: 'npx',
    args: ['-y', 'lis-mcp'],
    env_keys: ['LIS_TOKEN'],
    url: null,
    header_keys: [],
  };

  const samplePlugin = {
    name: 'ortho-kit',
    version: '1.2.0',
    description: '骨伤专科包',
    enabled: true,
    has_mcp_config: true,
    source_file_count: 5,
    skills: [{ name: 'ao-ota', qualified_name: 'ortho-kit:ao-ota', description: '骨折分型' }],
  };

  it('normalizes workspace status and reloadMcp with real mcp_servers and plugin fields', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            provider: 'openai_responses',
            plugins: [samplePlugin],
            mcp_servers: [sampleMcpServer],
            mcp_enabled: true,
            mcp_tool_count: 1,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            mcp_enabled: true,
            mcp_tool_count: 1,
            warnings: [],
            mcp_servers: [sampleMcpServer],
          }),
          { status: 200 },
        ),
      );

    const status = await getWorkspaceStatus(BASE);
    expect(status.provider).toBe('openai-responses');
    expect(status.mcp_servers).toEqual([sampleMcpServer]);
    expect(status.plugins[0]).toMatchObject({
      name: 'ortho-kit',
      enabled: true,
      has_mcp: true,
      has_sources: true,
      source_file_count: 5,
      skills: [{ name: 'ao-ota', qualified_name: 'ortho-kit:ao-ota', description: '骨折分型' }],
    });

    const reloaded = await reloadMcp(BASE);
    expect(reloaded.mcp_servers).toEqual([sampleMcpServer]);
    expect(reloaded.mcp.servers).toEqual([sampleMcpServer]);
    expect(reloaded.mcp.initialized).toBe(true);
  });

  it('calls MCP CRUD and import-json endpoints accurately', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            mcp_servers: [sampleMcpServer],
            mcp_warnings: ['server timeout fallback'],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, server: sampleMcpServer, mcp_servers: [sampleMcpServer] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            imported: ['lis-reader'],
            skipped: [],
            mcp_servers: [sampleMcpServer],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, name: 'lis-reader', deleted: true, mcp_servers: [] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            mcp_servers: [sampleMcpServer],
            warnings: ['primary warn'],
            mcp_warnings: ['fallback warn'],
          }),
          { status: 200 },
        ),
      );

    const listed = await listMcpServers(BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/mcp/servers`);
    expect(listed.mcp_servers).toHaveLength(1);
    expect(listed.warnings).toEqual(['server timeout fallback']);

    const upserted = await upsertMcpServer(
      'lis/reader',
      { transport: 'stdio', command: 'npx', args: ['-y', 'lis-mcp'], read_only: true },
      BASE,
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/mcp/servers/lis%2Freader`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      type: 'stdio',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'lis-mcp'],
      read_only: true,
    });
    expect(upserted.server?.name).toBe('lis-reader');

    const rawJson = JSON.stringify({ mcpServers: { 'lis-reader': { command: 'npx' } } });
    const imported = await importMcpJson(rawJson, true, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${BASE}/api/mcp/servers/import-json`);
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
      raw_json: rawJson,
      overwrite: true,
    });
    expect(imported.imported).toEqual(['lis-reader']);

    const deleted = await deleteMcpServer('lis-reader', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(`${BASE}/api/mcp/servers/lis-reader`);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('DELETE');
    expect(deleted.deleted).toBe(true);
    expect(deleted.mcp_servers).toEqual([]);

    const listedPreferWarnings = await listMcpServers(BASE);
    expect(listedPreferWarnings.warnings).toEqual(['primary warn']);
  });

  it('calls Plugins list, import, enable/disable, delete, and reload endpoints accurately', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, plugins: [samplePlugin] }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, plugin: samplePlugin, plugins: [samplePlugin] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            name: 'ortho-kit',
            enabled: false,
            plugin: { ...samplePlugin, enabled: false },
            plugins: [{ ...samplePlugin, enabled: false }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, name: 'ortho-kit', deleted: true, plugins: [] }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, plugins: [samplePlugin], mcp_servers: [sampleMcpServer] }),
          { status: 200 },
        ),
      );

    const listed = await listPlugins(BASE);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE}/api/plugins`);
    expect(listed.plugins[0]?.has_mcp).toBe(true);

    const imported = await importPlugin('C:/plugins/ortho-kit', true, BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/plugins/import`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      source_path: 'C:/plugins/ortho-kit',
      overwrite: true,
    });
    expect(imported.plugin?.name).toBe('ortho-kit');

    const toggled = await setPluginEnabled('ortho-kit', false, BASE);
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`${BASE}/api/plugins/ortho-kit`);
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe('PATCH');
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({ enabled: false });
    expect(toggled.enabled).toBe(false);
    expect(toggled.plugins[0]?.enabled).toBe(false);

    const deleted = await deletePlugin('ortho-kit', BASE);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(`${BASE}/api/plugins/ortho-kit`);
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe('DELETE');
    expect(deleted.deleted).toBe(true);

    const reloaded = await reloadPlugins(BASE);
    expect(fetchMock.mock.calls[4]?.[0]).toBe(`${BASE}/api/plugins/reload`);
    expect(fetchMock.mock.calls[4]?.[1]?.method).toBe('POST');
    expect(reloaded.plugins).toHaveLength(1);
    expect(reloaded.mcp_servers).toEqual([sampleMcpServer]);
  });

  it('reads compact_profile_id from listProviderProfiles and updates it via setCompactProfile', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            active_profile_id: 'main-pro',
            compact_profile_id: 'cheap-flash',
            profiles: [],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            compact_profile_id: 'cheap-flash',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            compact_profile_id: null,
          }),
          { status: 200 },
        ),
      );

    const listRes = await listProviderProfiles(BASE);
    expect(listRes.compact_profile_id).toBe('cheap-flash');

    const setRes = await setCompactProfile('cheap-flash', BASE);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${BASE}/api/provider/compact-profile`);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      profile_id: 'cheap-flash',
    });
    expect(setRes.compact_profile_id).toBe('cheap-flash');

    const cleared = await setCompactProfile(null, BASE);
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
      profile_id: null,
    });
    expect(cleared.compact_profile_id).toBeNull();
  });
});
