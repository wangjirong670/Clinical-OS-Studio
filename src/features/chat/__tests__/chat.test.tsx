import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { appReducer, createInitialAppState } from '../../../state/reducer';
import { makeCaseThreadKey, type AppState } from '../../../state/types';
import type { StreamEvent } from '../../../transport/types';
import { ChatStream } from '../ChatStream';
import { SystemReceiptMessage } from '../SystemReceiptMessage';
import {
  formatToolStepLabel,
  getToolLabel,
  isMcpToolName,
  parseMcpToolName,
} from '../toolLabels';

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

describe('S4 ChatStream, AssistantMessage, TraceFold & SystemReceiptMessage', () => {
  afterEach(() => {
    cleanup();
  });

  it('maps real clinical-os built-in tools, cleans obsolete ones, parses MCP & subagent[model]', () => {
    expect(getToolLabel('case_workspace')).toBe('管理病例工作区');
    expect(getToolLabel('case_read')).toBe('查阅正式病历');
    expect(getToolLabel('verify_quote')).toBe('核验引文');
    expect(getToolLabel('read_skill')).toBe('读取专科技能');
    expect(getToolLabel('read_attachment')).toBe('读取观察附件');
    expect(getToolLabel('view_image')).toBe('查看观察图片');
    expect(getToolLabel('plugin_author')).toBe('维护专科插件');
    expect(getToolLabel('list_sources')).toBe('列出只读真源');
    expect(getToolLabel('current_time')).toBe('获取当前时间');
    expect(getToolLabel('subagent')).toBe('只读子代理');

    // Removed obsolete tools pass through verbatim
    expect(getToolLabel('write_file')).toBe('write_file');
    expect(getToolLabel('edit_file')).toBe('edit_file');
    expect(getToolLabel('my_custom_tool')).toBe('my_custom_tool');
    expect(getToolLabel('mcp__lab__cbc_lookup')).toBe('mcp__lab__cbc_lookup');

    expect(isMcpToolName('mcp__lab__cbc_lookup')).toBe(true);
    expect(isMcpToolName('case_read')).toBe(false);
    expect(parseMcpToolName('mcp__lab__cbc_lookup')).toEqual({
      server: 'lab',
      tool: 'cbc_lookup',
    });

    expect(formatToolStepLabel('subagent', { task: '汇总旧案' })).toBe('只读子代理');
    expect(formatToolStepLabel('case_read', { action: 'timeline' })).toBe('查看临床时间线');
    expect(formatToolStepLabel('case_read', '{"action":"timeline"}')).toBe('查看临床时间线');
    expect(formatToolStepLabel('case_read', { action: 'read_file' })).toBe('查阅正式病历');
    expect(formatToolStepLabel('case_read', { action: 'unknown_future' })).toBe('查阅正式病历');
    expect(
      formatToolStepLabel('subagent', { task: '汇总旧案', model: 'deepseek-reasoner' }),
    ).toBe('只读子代理[deepseek-reasoner]');
    expect(
      formatToolStepLabel('subagent', JSON.stringify({ task: '汇总', model: 'claude-sonnet' })),
    ).toBe('只读子代理[claude-sonnet]');
  });

  it('replays real backend SSE fixtures: renders trace above prose, subagent[model], MCP badge, and Anthropic cache % without overflow', () => {
    const threadKey = makeCaseThreadKey('case-zhang', 'work/draft-20261218-183000-a1b2', 's1');
    let state = createInitialAppState(threadKey);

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
          call_id: 'tc-1',
          name: 'case_read',
          arguments: JSON.stringify({ path: 'admission.md' }),
        },
        nowMs: 5_200,
      },
      {
        event: {
          type: 'tool_call_result',
          call_id: 'tc-1',
          name: 'case_read',
          is_error: false,
          output: JSON.stringify({ ok: true, lvef: '42%' }),
        },
        nowMs: 5_400,
      },
      {
        event: {
          type: 'tool_call_started',
          call_id: 'tc-2',
          name: 'mcp__lab__cbc_lookup',
          arguments: JSON.stringify({ query: 'echo_trend' }),
        },
        nowMs: 5_500,
      },
      {
        event: {
          type: 'tool_call_result',
          call_id: 'tc-2',
          name: 'mcp__lab__cbc_lookup',
          is_error: false,
          output: 'LVEF 50% (+8%)',
        },
        nowMs: 5_600,
      },
      {
        event: {
          type: 'tool_call_started',
          call_id: 'tc-3',
          name: 'subagent',
          arguments: JSON.stringify({ task: '复核指南', model: 'deepseek-reasoner' }),
        },
        nowMs: 5_700,
      },
      {
        event: {
          type: 'tool_call_result',
          call_id: 'tc-3',
          name: 'subagent',
          is_error: false,
          output: '指南核对完成',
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

    // Turn 2: Anthropic-style nested usage where input_tokens excludes cache_read/cache_write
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
          usage: {
            input_tokens: 100,
            output_tokens: 200,
            cache_read_tokens: 800,
            cache_write_tokens: 100,
          },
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
        modelName="Claude Clinical"
        provider="anthropic"
      />,
    );

    const traceToggle = screen.getByRole('button', {
      name: /思考了 3 秒.*外部工具（lab）.*只读子代理\[deepseek-reasoner\]/,
    });
    const proses = screen.getAllByTestId('assistant-prose');
    expect(proses).toHaveLength(2);
    const relation = traceToggle.compareDocumentPosition(proses[0]!);
    expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    expect(traceToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(traceToggle);
    expect(traceToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('先查阅正式病历与外院超声插件。再比对 LVEF 变化。')).toBeInTheDocument();
    expect(screen.getByText('查阅正式病历')).toBeInTheDocument();
    expect(screen.getByText('mcp__lab__cbc_lookup')).toBeInTheDocument();
    expect(screen.getByText('外部 MCP · lab')).toBeInTheDocument();
    expect(screen.getByText('只读子代理[deepseek-reasoner]')).toBeInTheDocument();
    expect(screen.getByText('LVEF 50% (+8%)')).toBeInTheDocument();
    expect(screen.getByText('重复检索同一指标超过阈值')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: '随访评估' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();

    // Missing usage stays honest
    expect(screen.getByText('tokens —')).toBeInTheDocument();
    expect(screen.getByText('缓存 —')).toBeInTheDocument();
    // Anthropic effective input = 100 + 800 + 100 = 1000, + output 200 = 1200; cache = 800/1000 = 80%
    expect(screen.getByText('1,200 tokens')).toBeInTheDocument();
    expect(screen.getByText('缓存 80%')).toBeInTheDocument();
  });

  it('renders compaction_divider with derived-view notice and expandable summary', () => {
    render(
      <ChatStream
        threadKey="unassigned:s-compact"
        messages={[
          {
            id: 'cmp-1',
            kind: 'compaction_divider',
            epoch: 2,
            foldedMessages: 6,
            keptMessages: 2,
            summary: '患者主诉反复胸闷 3 天，已核对基线肌钙蛋白。',
          },
        ]}
      />,
    );

    expect(
      screen.getByText(/上下文已压缩（第 2 轮 · 折叠 6 条，保留 2 条）/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('压缩摘要仅作派生视图，不替代正式病历或只读真源事实'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('compaction-summary-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看派生摘要' }));
    expect(screen.getByTestId('compaction-summary-panel')).toHaveTextContent(
      '患者主诉反复胸闷 3 天，已核对基线肌钙蛋白。',
    );
  });

  it('renders extended audit credentials in SystemReceiptMessage when present', () => {
    render(
      <SystemReceiptMessage
        message={{
          id: 'rcpt-1',
          kind: 'system_receipt',
          subject: '冲正既往体温记录',
          clinicalKind: 'correction',
          occurredAt: '2026-12-18T10:00:00Z',
          confirmedBy: '张医生',
          confirmedAt: '2026-12-18T10:05:00Z',
          verifiedSummary: 'PASS(1/1)',
          correctsCommit: 'abc1234567890',
          sessionRef: 'sess-xyz',
          mergeCommitOid: 'merge-oid-1',
          reportSha256: 'sha256-report-1',
          branchName: 'work/draft-1',
        }}
      />,
    );

    expect(screen.queryByTestId('audit-credentials-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '审计凭证' }));
    const panel = screen.getByTestId('audit-credentials-panel');
    expect(panel).toHaveTextContent('Confirmed-At:');
    expect(panel).toHaveTextContent('2026-12-18T10:05:00Z');
    expect(panel).toHaveTextContent('Verified-Summary:');
    expect(panel).toHaveTextContent('PASS(1/1)');
    expect(panel).toHaveTextContent('Corrects-Commit:');
    expect(panel).toHaveTextContent('abc1234567890');
    expect(panel).toHaveTextContent('Session-Ref:');
    expect(panel).toHaveTextContent('sess-xyz');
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

    viewport.scrollTop = 120;
    fireEvent.scroll(viewport);

    const jumpBtn = screen.getByRole('button', { name: '回到底部' });
    expect(jumpBtn).toBeInTheDocument();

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

    expect(viewport.scrollTop).toBe(120);

    fireEvent.click(jumpBtn);
    expect(viewport.scrollTop).toBe(1240);
    expect(screen.queryByRole('button', { name: '回到底部' })).not.toBeInTheDocument();
  });
});
