import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { appReducer, createInitialAppState } from '../../../state/reducer';
import { makeCaseThreadKey, type AppState } from '../../../state/types';
import type { StreamEvent } from '../../../transport/types';
import { ChatStream } from '../ChatStream';
import { getToolLabel } from '../toolLabels';

function replayEvents(
  initialState: AppState,
  threadKey: string,
  turnId: string,
  events: Array<{ event: StreamEvent; nowMs?: number }>,
): AppState {
  let state = initialState;
  for (const item of events) {
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId,
      event: item.event,
      nowMs: item.nowMs,
    });
  }
  return state;
}

describe('S4 ChatStream, AssistantMessage & TraceFold', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps unknown tool names verbatim without inspecting arguments', () => {
    expect(getToolLabel('case_read')).toBe('查阅正式病历');
    expect(getToolLabel('verify_quote')).toBe('核验引文');
    expect(getToolLabel('my_custom_tool')).toBe('my_custom_tool');
    expect(getToolLabel('mcp__lab__cbc_lookup')).toBe('mcp__lab__cbc_lookup');
  });

  it('replays SSE fixture through S2 reducer: renders trace above prose, unknown tool verbatim, and honest missing/present usage', () => {
    const threadKey = makeCaseThreadKey('case-zhang', 'work/draft-20261218-183000-a1b2', 's1');
    let state = createInitialAppState(threadKey);

    // Turn 1: reasoning + known tool + unknown tool + loop_warning + markdown + NO usage event
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 'turn-1',
      userMessageId: 'u-1',
      content: '请帮我核对患者术后 6 个月心超指标。',
      baselineBranchHead: 'head-1',
      startedAt: 1_000,
    });

    state = replayEvents(state, threadKey, 'turn-1', [
      { event: { type: 'reasoning_delta', text: '先查阅正式病历与外院超声插件。' }, nowMs: 2_000 },
      { event: { type: 'reasoning_delta', text: '再比对 LVEF 变化。' }, nowMs: 5_000 },
      {
        event: {
          type: 'tool_call_started',
          id: 'tc-1',
          name: 'case_read',
          arguments: { path: 'admission.md' },
        },
        nowMs: 5_200,
      },
      {
        event: {
          type: 'tool_call_result',
          id: 'tc-1',
          name: 'case_read',
          result: { ok: true, lvef: '42%' },
        },
        nowMs: 5_400,
      },
      {
        event: {
          type: 'tool_call_started',
          id: 'tc-2',
          name: 'my_custom_tool',
          arguments: { query: 'echo_trend' },
        },
        nowMs: 5_600,
      },
      {
        event: {
          type: 'tool_call_result',
          id: 'tc-2',
          name: 'my_custom_tool',
          result: 'LVEF 50% (+8%)',
        },
        nowMs: 5_800,
      },
      {
        event: {
          type: 'loop_warning',
          message: '重复检索同一指标超过阈值',
        },
        nowMs: 5_900,
      },
      {
        event: {
          type: 'content_delta',
          text: '## 随访评估\n\n- 术后 LVEF 由 **42%** 提升至 **50%**。\n\n| 指标 | 基线 | 随访 |\n| --- | --- | --- |\n| LVEF | 42% | 50% |',
        },
        nowMs: 6_000,
      },
      { event: { type: 'done' }, nowMs: 6_200 },
    ]);

    // Turn 2: present usage snapshot
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 'turn-2',
      userMessageId: 'u-2',
      content: '请补充用药建议。',
      baselineBranchHead: 'head-1',
      startedAt: 10_000,
    });

    state = replayEvents(state, threadKey, 'turn-2', [
      { event: { type: 'content_delta', text: '建议维持规范心衰四联方案随访。' }, nowMs: 11_000 },
      {
        event: {
          type: 'usage',
          input_tokens: 1000,
          output_tokens: 200,
          total_tokens: 1200,
          cached_tokens: 800,
        },
        nowMs: 11_100,
      },
      { event: { type: 'done' }, nowMs: 11_200 },
    ]);

    const thread = state.threads[threadKey]!;
    render(
      <ChatStream
        threadKey={threadKey}
        messages={thread.messages}
        modelName="Mock Clinical"
      />,
    );

    // 1) TraceFold renders strictly ABOVE assistant prose
    const traceToggle = screen.getByRole('button', { name: /思考了 3 秒.*my_custom_tool/ });
    const proses = screen.getAllByTestId('assistant-prose');
    expect(proses).toHaveLength(2);
    const relation = traceToggle.compareDocumentPosition(proses[0]!);
    expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    // 2) Collapsed initially; clicking expands full reasoning, known + verbatim unknown tool, and loop warning
    expect(traceToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('先查阅正式病历与外院超声插件。再比对 LVEF 变化。')).not.toBeInTheDocument();

    fireEvent.click(traceToggle);
    expect(traceToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('先查阅正式病历与外院超声插件。再比对 LVEF 变化。')).toBeInTheDocument();
    expect(screen.getByText('查阅正式病历')).toBeInTheDocument();
    expect(screen.getByText('my_custom_tool')).toBeInTheDocument();
    expect(screen.getByText(/echo_trend/)).toBeInTheDocument();
    expect(screen.getByText('LVEF 50% (+8%)')).toBeInTheDocument();
    expect(screen.getByText('重复检索同一指标超过阈值')).toBeInTheDocument();

    fireEvent.click(traceToggle);
    expect(traceToggle).toHaveAttribute('aria-expanded', 'false');

    // 3) Markdown GFM table & prose rendered directly without heavy bubble
    expect(screen.getByRole('heading', { name: '随访评估' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();

    // 4) Missing usage displays "tokens —" and "缓存 —" (no fabricated estimate); present usage displays exact numbers
    expect(screen.getByText('tokens —')).toBeInTheDocument();
    expect(screen.getByText('缓存 —')).toBeInTheDocument();
    expect(screen.getByText('1,200 tokens')).toBeInTheDocument();
    expect(screen.getByText('缓存 80%')).toBeInTheDocument();
  });

  it('prevents auto-scroll hijack when user scrolls up and restores on jump-to-bottom click', () => {
    const threadKey = makeCaseThreadKey('case-zhang', 'work/draft-20261218-183000-a1b2', 's2');
    let state = createInitialAppState(threadKey);

    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 'turn-stream',
      userMessageId: 'u-stream',
      content: '生成长段病程记录',
      baselineBranchHead: 'head-1',
      startedAt: 1_000,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-stream',
      event: { type: 'content_delta', text: '第一段内容。' },
      nowMs: 1_200,
    });

    const { rerender } = render(
      <ChatStream
        threadKey={threadKey}
        messages={state.threads[threadKey]!.messages}
        modelName="Mock Clinical"
      />,
    );

    const viewport = screen.getByTestId('chat-scroll-viewport');
    let currentScrollHeight = 1000;
    Object.defineProperty(viewport, 'scrollHeight', {
      configurable: true,
      get: () => currentScrollHeight,
    });
    Object.defineProperty(viewport, 'clientHeight', {
      configurable: true,
      get: () => 400,
    });

    // User scrolls up to read history (distance from bottom = 1000 - 120 - 400 = 480 > 64)
    viewport.scrollTop = 120;
    fireEvent.scroll(viewport);

    const jumpBtn = screen.getByRole('button', { name: '回到底部' });
    expect(jumpBtn).toBeInTheDocument();

    // Streaming delta arrives while user is scrolled up
    currentScrollHeight = 1240;
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-stream',
      event: { type: 'content_delta', text: '\n\n第二段追加内容。' },
      nowMs: 1_500,
    });

    rerender(
      <ChatStream
        threadKey={threadKey}
        messages={state.threads[threadKey]!.messages}
        modelName="Mock Clinical"
      />,
    );

    // Must NOT hijack scrollTop!
    expect(viewport.scrollTop).toBe(120);

    // Clicking "回到底部" jumps to latest bottom and hides button
    fireEvent.click(jumpBtn);
    expect(viewport.scrollTop).toBe(1240);
    expect(screen.queryByRole('button', { name: '回到底部' })).not.toBeInTheDocument();
  });
});
