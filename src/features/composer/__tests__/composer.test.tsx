import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../App';
import { ContextRing } from '../../../components/ContextRing';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sseResponse(
  events: unknown[],
  headers: Record<string, string> = {},
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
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

function makeMockHealth(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    provider: 'mock',
    model: 'mock-clinical-v1',
    base_url: 'http://127.0.0.1:3000',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    auto_compact_percent: 80,
    input_modalities: ['text'],
    ...overrides,
  };
}

function makeMockProviderConfig(overrides: Record<string, unknown> = {}) {
  return {
    has_api_key: true,
    api_key_source: 'env',
    provider: 'mock',
    base_url: 'http://127.0.0.1:3000',
    model: 'mock-clinical-v1',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    max_tokens: 4096,
    auto_compact_percent: 80,
    input_modalities: ['text'],
    persisted: false,
    model_profiles: [],
    ...overrides,
  };
}

const SAMPLE_CASES = [
  {
    case_id: 'case-zhang',
    name: '张某某',
    main_head: 'oid-main-1',
    branches: [
      { name: 'main', full_ref: 'refs/heads/main', head_oid: 'oid-main-1', is_main: true },
      {
        name: 'work/draft-20261218-183000-a1b2',
        full_ref: 'refs/heads/work/draft-20261218-183000-a1b2',
        head_oid: 'oid-work-1',
      },
    ],
    stale_locks: [],
    main_monotonicity: { current_main: 'oid-main-1', last_known_main: 'oid-main-1', status: 'ok' },
  },
  {
    case_id: 'case-li',
    name: '李某某',
    main_head: 'oid-main-2',
    branches: [
      { name: 'main', full_ref: 'refs/heads/main', head_oid: 'oid-main-2', is_main: true },
    ],
    stale_locks: [],
    main_monotonicity: { current_main: 'oid-main-2', last_known_main: 'oid-main-2', status: 'ok' },
  },
];

describe('S5 Composer, ContextRing & Session Lifecycle', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('sends unassigned chat, aborts active fetch stream, and immediately allows follow-up send', async () => {
    let firstSignal: AbortSignal | undefined;
    let chatCallCount = 0;
    const chatPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/chat')) {
        chatCallCount += 1;
        chatPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);

        if (chatCallCount === 1) {
          firstSignal = init?.signal ?? undefined;
          const encoder = new TextEncoder();
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ type: 'content_delta', text: '半截回答' })}\n\n`),
              );
              init?.signal?.addEventListener('abort', () => {
                controller.error(new DOMException('Aborted', 'AbortError'));
              });
            },
          });
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream',
              'x-clinical-session-id': 'sess-unassigned-1',
            },
          });
        }

        return sseResponse(
          [
            { type: 'content_delta', text: '完整后续回答' },
            { type: 'done' },
          ],
          { 'x-clinical-session-id': 'sess-unassigned-1' },
        );
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const textarea = await screen.findByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '评估胸痛' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('半截回答')).toBeInTheDocument();
    const abortBtn = screen.getByRole('button', { name: '中止' });
    fireEvent.click(abortBtn);

    expect(firstSignal?.aborted).toBe(true);
    expect(await screen.findByText('已中止')).toBeInTheDocument();

    // Immediately send follow-up reusing bound session_id
    fireEvent.change(textarea, { target: { value: '继续分析' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('完整后续回答')).toBeInTheDocument();
    expect(chatPayloads).toHaveLength(2);
    expect(chatPayloads[0]).toEqual({
      message: '评估胸痛',
      case_id: undefined,
      branch: undefined,
      session_id: undefined,
    });
    expect(chatPayloads[1]).toEqual({
      message: '继续分析',
      case_id: undefined,
      branch: undefined,
      session_id: 'sess-unassigned-1',
    });
  });

  it('seamlessly auto-creates work/draft-... branch on first send when case has only main', async () => {
    let createdBranchName = '';
    let sentChatBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: SAMPLE_CASES });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/cases/case-li')) {
        return jsonResponse({
          ok: true,
          case: { ...SAMPLE_CASES[1], main_files: [], main_history: [] },
        });
      }
      if (url.endsWith('/api/sessions?case_id=case-li')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      if (url.endsWith('/api/cases/case-li/branches') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string };
        createdBranchName = body.name;
        return jsonResponse(
          {
            ok: true,
            branch: {
              name: createdBranchName,
              full_ref: `refs/heads/${createdBranchName}`,
              head_oid: 'oid-new-draft',
            },
          },
          201,
        );
      }
      if (url.endsWith('/api/chat')) {
        sentChatBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return sseResponse(
          [
            { type: 'content_delta', text: '已起草初诊记录' },
            { type: 'done' },
          ],
          { 'x-clinical-session-id': 'sess-li-1' },
        );
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '李某某' }));
    expect(await screen.findByRole('button', { name: /正式病历/ })).toBeInTheDocument();

    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '记录首诊主诉' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('已起草初诊记录')).toBeInTheDocument();
    expect(createdBranchName).toMatch(/^work\/draft-\d{8}-\d{6}-[0-9a-f]{4}$/);
    expect(sentChatBody).toEqual({
      message: '记录首诊主诉',
      case_id: 'case-li',
      branch: createdBranchName,
      session_id: undefined,
    });
  });

  it('ContextRing displays unknown (—) when usage/window missing and triggers compactSession on click', async () => {
    const onCompact = vi.fn();

    const { rerender } = render(
      <ContextRing
        usage={null}
        contextWindowTokens={128000}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();

    rerender(
      <ContextRing
        usage={{ inputTokens: 60000, outputTokens: 4000, totalTokens: 64000, cachedTokens: null }}
        contextWindowTokens={null}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();

    rerender(
      <ContextRing
        usage={{ inputTokens: 60000, outputTokens: 4000, totalTokens: 64000, cachedTokens: null }}
        contextWindowTokens={128000}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('50%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /上下文水位 50%/ }));
    expect(onCompact).toHaveBeenCalledTimes(1);

    cleanup();

    // End-to-end inside App: clicking ContextRing calls POST /api/sessions/compact and inserts divider
    let compactBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth({ context_window_tokens: null }));
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig({ context_window_tokens: null }));
      }
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/sessions/compact')) {
        compactBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          compacted: true,
          epoch: 1,
          folded_messages: 4,
          kept_messages: 2,
          summary: '已摘要前 4 条对话',
          message: null,
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const ringBtn = await screen.findByRole('button', { name: /上下文水位未知/ });
    expect(ringBtn).toHaveTextContent('—');

    fireEvent.click(ringBtn);
    expect(await screen.findByText(/上下文已压缩（第 1 轮 · 折叠 4 条，保留 2 条）/)).toBeInTheDocument();
    expect(compactBody).toEqual({});
  });

  it('restores case-bound session with exact Probe D scope and isolates from another streaming thread', async () => {
    const requestedUrls: string[] = [];
    let streamAController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let streamASignal: AbortSignal | undefined;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: SAMPLE_CASES });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/cases/case-zhang')) {
        return jsonResponse({
          ok: true,
          case: { ...SAMPLE_CASES[0], main_files: [], main_history: [] },
        });
      }
      if (
        url.endsWith(
          '/api/sessions?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({ ok: true, sessions: ['sess-a', 'sess-b'] });
      }
      if (
        url.endsWith(
          '/api/sessions/sess-a?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ) ||
        url.endsWith(
          '/api/sessions/sess-a/restore?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({
          ok: true,
          session_id: 'sess-a',
          records: [
            { type: 'user_msg', content: '线程A历史问题', timestamp: '2026-12-18T10:00:00Z' },
          ],
          parse_errors: 0,
        });
      }
      if (
        url.endsWith(
          '/api/sessions/sess-b?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ) ||
        url.endsWith(
          '/api/sessions/sess-b/restore?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({
          ok: true,
          session_id: 'sess-b',
          records: [
            { type: 'user_msg', content: '历史B问题', timestamp: '2026-12-18T10:05:00Z' },
            { type: 'assistant_turn', content: '历史B回答', timestamp: '2026-12-18T10:05:05Z' },
          ],
          parse_errors: 0,
        });
      }
      if (url.endsWith('/api/chat')) {
        streamASignal = init?.signal ?? undefined;
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamAController = controller;
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: 'content_delta', text: '线程A流式前半段' })}\n\n`),
            );
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'x-clinical-session-id': 'sess-a',
          },
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));
    const sessABtn = await screen.findByRole('button', { name: 'sess-a' });
    fireEvent.click(sessABtn);
    const viewport = screen.getByTestId('chat-scroll-viewport');
    expect(await within(viewport).findByText('线程A历史问题')).toBeInTheDocument();

    // Start streaming on sess-a
    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '请继续评估线程A' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('线程A流式前半段')).toBeInTheDocument();

    // Switch to sess-b while sess-a is still streaming
    fireEvent.click(screen.getByRole('button', { name: 'sess-b' }));
    expect(await screen.findByText('历史B回答')).toBeInTheDocument();
    expect(streamASignal?.aborted).toBe(false);

    // Verify exact Probe D getSession + restoreSession URLs for sess-b
    expect(
      requestedUrls.some((u) =>
        u.endsWith(
          '/api/sessions/sess-b?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ),
      ),
    ).toBe(true);
    expect(
      requestedUrls.some((u) =>
        u.endsWith(
          '/api/sessions/sess-b/restore?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ),
      ),
    ).toBe(true);

    // Emit rest of stream A in background, then switch back to sess-a
    await act(async () => {
      const encoder = new TextEncoder();
      streamAController!.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: 'content_delta', text: ' + 线程A后台收尾' })}\n\n`),
      );
      streamAController!.enqueue(
        encoder.encode(`data: ${JSON.stringify({ type: 'done' })}\n\n`),
      );
      streamAController!.close();
    });

    fireEvent.click(screen.getByRole('button', { name: '线程A历史问题' }));
    await waitFor(() => {
      expect(screen.getByText(/线程A流式前半段 \+ 线程A后台收尾/)).toBeInTheDocument();
    });
  });

  it('does not submit on Enter during IME composition', async () => {
    let chatCalled = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/chat')) {
        chatCalled = true;
        return sseResponse([{ type: 'content_delta', text: 'ok' }, { type: 'done' }]);
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = await screen.findByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: 'xinshuai' } });

    fireEvent.compositionStart(textarea);
    fireEvent.keyDown(textarea, { key: 'Enter', keyCode: 229 });
    expect(chatCalled).toBe(false);
    expect(textarea).toHaveValue('xinshuai');

    fireEvent.compositionEnd(textarea);
    fireEvent.change(textarea, { target: { value: '心衰' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    await waitFor(() => expect(chatCalled).toBe(true));
  });
});
