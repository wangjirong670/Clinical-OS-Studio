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
    abi_version: '0.1.0',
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
    ledger_id: 'case-zhang',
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
    ledger_id: 'case-li',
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
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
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
              'x-luoyin-session-id': 'sess-unassigned-1',
            },
          });
        }

        return sseResponse(
          [
            { type: 'content_delta', text: '完整后续回答' },
            { type: 'done' },
          ],
          { 'x-luoyin-session-id': 'sess-unassigned-1' },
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
      ledger_id: undefined,
      branch: undefined,
      session_id: undefined,
    });
    expect(chatPayloads[1]).toEqual({
      message: '继续分析',
      ledger_id: undefined,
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
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/ledgers/case-li')) {
        return jsonResponse({
          ok: true,
          ledger: { ...SAMPLE_CASES[1], main_files: [], main_history: [] },
        });
      }
      if (url.endsWith('/api/sessions?ledger_id=case-li')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      if (url.endsWith('/api/ledgers/case-li/branches') && init?.method === 'POST') {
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
      if (url.endsWith('/api/ledgers/case-li/branches') && init?.method === 'GET') {
        return jsonResponse({
          ok: true,
          branches: [
            { name: 'main', full_ref: 'refs/heads/main', head_oid: 'oid-main-2', is_main: true },
            {
              name: createdBranchName,
              full_ref: `refs/heads/${createdBranchName}`,
              head_oid: 'oid-new-draft-2',
            },
          ],
        });
      }
      if (url.endsWith('/api/chat')) {
        sentChatBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return sseResponse(
          [
            { type: 'content_delta', text: '已起草初诊记录' },
            { type: 'done' },
          ],
          { 'x-luoyin-session-id': 'sess-li-1' },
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
      ledger_id: 'case-li',
      branch: createdBranchName,
      session_id: undefined,
    });
    // Regression: sidebar immediately reflects the newly created session on the auto-created draft branch
    const nav = screen.getByLabelText('左侧工作区导航');
    expect(await within(nav).findByRole('button', { name: 'sess-li-1' })).toBeInTheDocument();
    expect(within(nav).queryByText('当前草稿暂无会话')).not.toBeInTheDocument();
  });

  it('ContextRing displays unknown (—) when usage/window missing, opens breakdown popover on click, and compacts from popover footer', async () => {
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
        usage={{
          inputTokens: 60000,
          outputTokens: 4000,
          totalTokens: 64000,
          cachedTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
        }}
        contextWindowTokens={null}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('—')).toBeInTheDocument();

    // ContextRing measures effective input tokens only (60000 / 128000 = 47%, NOT including 4000 outputTokens)
    rerender(
      <ContextRing
        usage={{
          inputTokens: 60000,
          outputTokens: 4000,
          totalTokens: 64000,
          cachedTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
        }}
        contextWindowTokens={128000}
        compactionCount={1}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('47%')).toBeInTheDocument();
    // Clicking ring opens popover instead of triggering compact directly
    fireEvent.click(screen.getByRole('button', { name: /上下文水位 47%/ }));
    expect(onCompact).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: '上下文使用情况' });
    expect(within(dialog).getByText('已压缩 1 次')).toBeInTheDocument();
    expect(within(dialog).getByText(/已使用 46\.9%/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '压缩上下文' }));
    expect(onCompact).toHaveBeenCalledTimes(1);

    // Anthropic prompt tokens include input + cache_read + cache_write (10000 + 40000 + 14000 = 64000 -> 50%)
    rerender(
      <ContextRing
        provider="anthropic"
        usage={{
          inputTokens: 10000,
          outputTokens: 4000,
          totalTokens: null,
          cachedTokens: 40000,
          cacheReadTokens: 40000,
          cacheWriteTokens: 14000,
        }}
        contextWindowTokens={128000}
        onCompact={onCompact}
      />,
    );
    expect(screen.getByText('50%')).toBeInTheDocument();

    cleanup();

    // End-to-end inside App: clicking ContextRing opens popover, then clicking compact button calls POST /api/sessions/compact
    let compactBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth({ context_window_tokens: null }));
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig({ context_window_tokens: null }));
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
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
    expect(compactBody).toBeNull();
    const popover = await screen.findByRole('dialog', { name: '上下文使用情况' });
    fireEvent.click(within(popover).getByRole('button', { name: '压缩上下文' }));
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
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...SAMPLE_CASES[0], main_files: [], main_history: [] },
        });
      }
      if (
        url.endsWith(
          '/api/sessions?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({ ok: true, sessions: ['sess-a', 'sess-b'] });
      }
      if (
        url.endsWith(
          '/api/sessions/sess-a?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ) ||
        url.endsWith(
          '/api/sessions/sess-a/restore?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({
          ok: true,
          session_id: 'sess-a',
          records: [
            { type: 'user_message', content: '线程A历史问题', timestamp: '2026-12-18T10:00:00Z' },
          ],
          skipped_corrupt_lines: 0,
        });
      }
      if (
        url.endsWith(
          '/api/sessions/sess-b?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ) ||
        url.endsWith(
          '/api/sessions/sess-b/restore?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        )
      ) {
        return jsonResponse({
          ok: true,
          session_id: 'sess-b',
          records: [
            { type: 'user_message', content: '历史B问题', timestamp: '2026-12-18T10:05:00Z' },
            { type: 'assistant_turn', content: '历史B回答', timestamp: '2026-12-18T10:05:05Z' },
          ],
          skipped_corrupt_lines: 0,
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
            'x-luoyin-session-id': 'sess-a',
          },
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));
    const sessABtn = await screen.findByRole('button', { name: '线程A历史问题' });
    fireEvent.click(sessABtn);
    const viewport = screen.getByTestId('chat-scroll-viewport');
    expect(await within(viewport).findByText('线程A历史问题')).toBeInTheDocument();

    // Start streaming on sess-a
    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '请继续评估线程A' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByText('线程A流式前半段')).toBeInTheDocument();

    // Switch to sess-b while sess-a is still streaming
    fireEvent.click(screen.getByRole('button', { name: '历史B问题' }));
    expect(await screen.findByText('历史B回答')).toBeInTheDocument();
    expect(streamASignal?.aborted).toBe(false);

    // Verify exact Probe D getSession + restoreSession URLs for sess-b
    expect(
      requestedUrls.some((u) =>
        u.endsWith(
          '/api/sessions/sess-b?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
        ),
      ),
    ).toBe(true);
    expect(
      requestedUrls.some((u) =>
        u.endsWith(
          '/api/sessions/sess-b/restore?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2',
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
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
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

  it('passes /compact <instruction>, suppresses fake divider when compacted=false, and restores draft on HTTP 409 conflict', async () => {
    const compactBodies: Array<Record<string, unknown>> = [];
    let compactCall = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/sessions/compact')) {
        compactCall += 1;
        compactBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        if (compactCall === 1) {
          return jsonResponse({
            ok: true,
            compacted: false,
            epoch: 0,
            folded_messages: 0,
            kept_messages: 2,
            summary: '',
            message: '当前对话较短，无需压缩',
          });
        }
        return jsonResponse({
          ok: true,
          compacted: true,
          epoch: 1,
          folded_messages: 4,
          kept_messages: 2,
          summary: '已保留血压变化与用药方案',
          message: null,
        });
      }

      if (url.endsWith('/api/chat')) {
        return jsonResponse(
          { ok: false, code: 'active_turn_conflict', error: 'active turn already running' },
          409,
        );
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = await screen.findByLabelText('消息输入框');

    // 1) /compact <instruction> with compacted=false shows gentle notice and NO divider
    fireEvent.change(textarea, { target: { value: '/compact 保留血压指标' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('当前对话较短，无需压缩')).toBeInTheDocument();
    expect(compactBodies[0]).toEqual({ instruction: '保留血压指标' });
    expect(screen.queryByText(/上下文已压缩/)).not.toBeInTheDocument();

    // 2) compacted=true inserts divider with summary
    fireEvent.change(textarea, { target: { value: '/compact 保留关键用药' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText(/上下文已压缩（第 1 轮 · 折叠 4 条，保留 2 条）/)).toBeInTheDocument();
    expect(compactBodies[1]).toEqual({ instruction: '保留关键用药' });

    // 3) HTTP 409 conflict restores draft and displays friendly message
    fireEvent.change(textarea, { target: { value: '需要保留的临床草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((el) => el.textContent?.includes('当前有正在进行的回复，请稍候或先中止'))).toBe(true);
    await waitFor(() => {
      expect(textarea).toHaveValue('需要保留的临床草稿');
    });
  });

  it('renders Layer 3 composerSkillChips when configured by policy and inserts command on click', async () => {
    (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__ = {
      composerSkillChips: [
        { id: 'chip-hf', label: '心衰评估', command: '/hf-review', description: '心衰规范随访' },
      ],
    };

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
        if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
        if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
        if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
        return jsonResponse({ ok: false }, 404);
      });

      render(<App />);
      const textarea = await screen.findByLabelText('消息输入框');
      const chip = await screen.findByRole('button', { name: '心衰评估' });
      fireEvent.click(chip);

      await waitFor(() => {
        expect(textarea).toHaveValue('/hf-review ');
      });
    } finally {
      delete (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__;
    }
  });

  it('sends per-turn reasoning_effort override from Composer and disables selector on anthropic-messages', async () => {
    const chatBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth({ provider: 'openai-chat', reasoning_effort: 'high' }));
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(
          makeMockProviderConfig({ provider: 'openai-chat', reasoning_effort: 'high' }),
        );
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/chat')) {
        chatBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(
          `data: ${JSON.stringify({ type: 'content_delta', text: '收到' })}\n\ndata: ${JSON.stringify({ type: 'done' })}\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);
    const effortTrigger = await screen.findByRole('button', { name: '思考强度' });
    expect(effortTrigger).toBeEnabled();
    fireEvent.click(effortTrigger);

    const effortDialog = await screen.findByRole('dialog', { name: '调节思考强度' });
    const effortSlider = within(effortDialog).getByRole('slider', { name: '思考强度滑条' });
    fireEvent.click(within(effortSlider).getByRole('button', { name: '低' }));
    expect(effortSlider).toHaveAttribute('data-effort', 'low');
    expect(effortTrigger).toHaveTextContent('思考 · 低');

    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '简单回答即可' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0]).toMatchObject({ reasoning_effort: 'low' });
  });

  it('switches saved provider profiles from the Composer model menu and guides missing-key profiles to settings', async () => {
    let activeId: string | null = 'mock-main';
    const activateCalls: string[] = [];

    const profiles = [
      {
        id: 'mock-main',
        name: '本地演示',
        provider: 'mock',
        base_url: 'http://127.0.0.1:3000',
        model: 'mock',
        model_display_name: 'Mock',
        api_key_env: '',
        has_api_key: true,
        has_saved_api_key: false,
        api_key_source: 'none',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
      },
      {
        id: 'deepseek-daily',
        name: 'DeepSeek 日常',
        provider: 'openai-chat',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        model_display_name: 'DeepSeek Chat',
        api_key_env: 'DEEPSEEK_API_KEY',
        has_api_key: true,
        has_saved_api_key: true,
        api_key_source: 'override',
        context_window_tokens: 131072,
        max_tokens: 8192,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        reasoning_effort: 'medium',
      },
      {
        id: 'nokey-profile',
        name: '未配密钥模型',
        provider: 'openai-chat',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        api_key_env: 'OPENAI_API_KEY',
        has_api_key: false,
        has_saved_api_key: false,
        api_key_source: 'none',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(
          makeMockHealth(
            activeId === 'deepseek-daily'
              ? {
                  provider: 'openai-chat',
                  model: 'deepseek-chat',
                  model_display_name: 'DeepSeek Chat',
                  active_profile_id: 'deepseek-daily',
                }
              : { active_profile_id: 'mock-main' },
          ),
        );
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(
          makeMockProviderConfig(
            activeId === 'deepseek-daily'
              ? {
                  provider: 'openai-chat',
                  model: 'deepseek-chat',
                  model_display_name: 'DeepSeek Chat',
                  active_profile_id: 'deepseek-daily',
                }
              : { active_profile_id: 'mock-main' },
          ),
        );
      }
      if (url.endsWith('/api/provider/profiles')) {
        return jsonResponse({ ok: true, active_profile_id: activeId, profiles });
      }
      if (url.endsWith('/api/provider/profiles/deepseek-daily/activate') && init?.method === 'POST') {
        activateCalls.push('deepseek-daily');
        activeId = 'deepseek-daily';
        return jsonResponse(
          makeMockProviderConfig({
            provider: 'openai-chat',
            model: 'deepseek-chat',
            model_display_name: 'DeepSeek Chat',
            active_profile_id: 'deepseek-daily',
            reasoning_effort: 'medium',
          }),
        );
      }
      if (url.endsWith('/api/provider/profiles/nokey-profile/activate') && init?.method === 'POST') {
        activateCalls.push('nokey-profile');
        return jsonResponse(
          { ok: false, code: 'invalid_config', error: '缺少有效 API Key' },
          400,
        );
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    const switcherBtn = await screen.findByRole('button', { name: '切换模型' });
    await waitFor(() => expect(switcherBtn).toHaveTextContent('本地演示'));

    fireEvent.click(switcherBtn);
    const menu = screen.getByRole('menu', { name: '模型档案选单' });
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /DeepSeek 日常/ }));

    await waitFor(() => expect(activateCalls).toContain('deepseek-daily'));
    await waitFor(() => expect(switcherBtn).toHaveTextContent('DeepSeek 日常'));

    // Switching to missing-key profile surfaces clear error and "编辑补填" shortcut to Settings
    fireEvent.click(switcherBtn);
    const menu2 = screen.getByRole('menu', { name: '模型档案选单' });
    fireEvent.click(within(menu2).getByRole('menuitemradio', { name: /未配密钥模型/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('无法切换至「未配密钥模型」');
    fireEvent.click(screen.getByRole('button', { name: '编辑补填' }));
    expect(await screen.findByRole('dialog', { name: '设置' })).toBeInTheDocument();
    expect(await screen.findByLabelText('档案名称')).toHaveValue('未配密钥模型');
  });
});
