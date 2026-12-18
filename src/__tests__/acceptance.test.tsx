import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { getBrandingConfig } from '../config/branding';
import {
  MIN_TEXT_CONTRAST_RATIO,
  compositeOver,
  contrastRatio,
  validateSemanticPalette,
} from '../config/theme';
import { appReducer, createInitialAppState } from '../state/reducer';
import { AppStateProvider, useActiveThread, useAppDispatch } from '../state/store';
import { makeCaseThreadKey } from '../state/types';
import { computeCacheHitPercent, computeEffectiveContextTokens } from '../state/usage';
import type { PreviewResponse, SessionRecord, VerifyReport } from '../transport/types';
import { ChatStream } from '../features/chat/ChatStream';
import { Composer } from '../features/composer/Composer';
import { useCompletionCatalog } from '../features/composer/useCompletionCatalog';
import { ReviewPanel } from '../features/review/ReviewPanel';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeReport(overrides: Partial<VerifyReport> = {}): VerifyReport {
  return {
    branch_head: 'bh-1',
    generated_at: '2026-12-18T10:00:00Z',
    check_specs: [],
    results: [],
    pass_count: 1,
    unverified_count: 0,
    fail_count: 0,
    overall_status: 'PASS',
    claims_stale: false,
    report_sha256: 'rep-sha-1',
    ...overrides,
  };
}

function makePreview(report: VerifyReport, branchHead = 'bh-1'): PreviewResponse {
  return {
    ok: true,
    preview: {
      branch_name: 'work/draft-20261218-100000-abcd',
      main_head: 'mh-1',
      branch_head: branchHead,
      merge_base: 'mh-1',
      has_conflicts: false,
      conflict_paths: [],
      diffs: [
        {
          path: 'note.md',
          kind: 'modified',
          is_binary: false,
          unified_diff: ' # 病历\n-旧\n+新\n',
        },
      ],
      verify_report: report,
    },
    report,
    proposal_draft: {
      kind: 'visit',
      occurred_at: '2026-12-18T10:30:00Z',
      summary: '门诊复查记录',
    },
    main_history: [
      {
        commit_oid: 'mh-1',
        parent_oids: [],
        raw_message: 'init',
        subject: '初始化病历',
      },
    ],
    default_confirmed_by: 'dr-wang',
    default_occurred_at: '2026-12-18T10:30:00Z',
  };
}

function ReviewProbeWrapper() {
  const activeThread = useActiveThread();
  return (
    <div>
      <ReviewPanel
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/draft-20261218-100000-abcd"
      />
      <ChatStream
        threadKey={activeThread.key}
        messages={activeThread.messages}
        caseName="张某某"
        activeBranch="work/draft-20261218-100000-abcd"
      />
    </div>
  );
}

function StalePreviewProbe() {
  const activeThread = useActiveThread();
  const dispatch = useAppDispatch();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          dispatch({
            type: 'SET_THREAD_BRANCH_HEAD',
            threadKey: activeThread.key,
            branchHead: 'bh-newer-outside',
          })
        }
      >
        模拟外部新提交
      </button>
      <ReviewPanel
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/draft-20261218-100000-abcd"
      />
    </div>
  );
}

function CompactProbeWrapper() {
  const activeThread = useActiveThread();
  return (
    <div>
      <ChatStream
        threadKey={activeThread.key}
        messages={activeThread.messages}
        caseName="张某某"
        activeBranch="work/draft-20261218-100000-abcd"
      />
      <Composer
        baseUrl="http://127.0.0.1:3000"
        activeCaseId="c1"
        activeBranch="work/draft-20261218-100000-abcd"
        onEnsureWorkBranch={async () => ({
          branch: {
            name: 'work/draft-20261218-100000-abcd',
            full_ref: 'refs/heads/work/draft-20261218-100000-abcd',
            head_oid: 'bh-1',
          },
          threadKey: activeThread.key,
        })}
      />
    </div>
  );
}

function makeBaseHealthAndProviderFetch(overrides?: {
  caseDetail?: Record<string, unknown>;
  caseSummary?: Record<string, unknown>;
}) {
  const defaultCase = {
    case_id: 'case-1',
    name: '张某某',
    main_head: 'mh-1',
    branches: [{ name: 'main', full_ref: 'refs/heads/main', head_oid: 'mh-1', is_main: true }],
    stale_locks: [],
    main_monotonicity: {
      status: 'monotonic',
      current_main: 'mh-1',
      last_known_main: 'mh-1',
    },
    ...(overrides?.caseSummary ?? {}),
  };

  return async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/health')) {
      return jsonResponse({
        ok: true,
        provider: 'mock',
        model: 'mock',
        base_url: 'http://127.0.0.1:3000',
        auto_compact_percent: 80,
        input_modalities: [],
      });
    }
    if (url.endsWith('/api/provider/config')) {
      return jsonResponse({
        has_api_key: true,
        api_key_source: 'env',
        provider: 'mock',
        base_url: 'http://127.0.0.1:3000',
        model: 'mock',
        model_display_name: null,
        context_window_tokens: 128000,
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: [],
        persisted: false,
        model_profiles: [],
      });
    }
    if (url.endsWith('/api/cases')) {
      return jsonResponse({ ok: true, cases: [defaultCase] });
    }
    if (url.endsWith('/api/cases/case-1')) {
      return jsonResponse({
        ok: true,
        case: {
          ...defaultCase,
          main_files: [{ blob_oid: 'b1', path: 'note.md' }],
          main_history: [],
          ...(overrides?.caseDetail ?? {}),
        },
      });
    }
    if (url.includes('/api/sessions')) {
      return jsonResponse({ ok: true, sessions: [] });
    }
    return jsonResponse({ ok: false }, 404);
  };
}

describe('S10 M1 acceptance hardening & redline audit', () => {
  it('Race 1: resets yellow UNVERIFIED ack checkbox and re-locks submit when branch_head changes on re-preview', async () => {
    const r1 = makeReport({
      branch_head: 'bh-race-1',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-r1',
    });
    const r2 = makeReport({
      branch_head: 'bh-race-2',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-r2',
    });
    let current = makePreview(r1, 'bh-race-1');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(current);
      if (url.includes('/files')) {
        return jsonResponse({
          ok: true,
          branch: 'work/draft-20261218-100000-abcd',
          read_only: false,
          files: [],
          proposal_draft: null,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider
        initialThreadKey={makeCaseThreadKey('c1', 'work/draft-20261218-100000-abcd', null)}
      >
        <ReviewProbeWrapper />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    const checkbox = within(dialog).getByRole('checkbox', {
      name: '我已知晓上述未核验项并承担临床复核责任',
    });
    const submitBtn = within(dialog).getByRole('button', { name: '确认·留痕并合入' });

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(submitBtn).toBeEnabled();

    // Simulate AI writing a new commit on the branch while drawer/modal is open
    current = makePreview(r2, 'bh-race-2');
    fireEvent.click(screen.getByRole('button', { name: '刷新审阅预览' }));

    await waitFor(() => {
      expect(checkbox).not.toBeChecked();
      expect(submitBtn).toBeDisabled();
    });
  });

  it('Race 2 + Keyboard/A11y: merges via keyboard with branch_deleted=true, converges to main, and preserves system_receipt + 审计凭证', async () => {
    const passReport = makeReport({ branch_head: 'bh-1', pass_count: 1, overall_status: 'PASS' });
    let merged = false;

    const caseWithDraft = {
      case_id: 'case-1',
      name: '张某某',
      main_head: 'mh-1',
      branches: [
        { name: 'main', full_ref: 'refs/heads/main', head_oid: 'mh-1', is_main: true },
        {
          name: 'work/draft-20261218-100000-abcd',
          full_ref: 'refs/heads/work/draft-20261218-100000-abcd',
          head_oid: 'bh-1',
        },
      ],
      stale_locks: [],
      main_monotonicity: { status: 'monotonic', current_main: 'mh-1', last_known_main: 'mh-1' },
    };

    const caseConverged = {
      case_id: 'case-1',
      name: '张某某',
      main_head: 'merge-oid-100',
      branches: [{ name: 'main', full_ref: 'refs/heads/main', head_oid: 'merge-oid-100', is_main: true }],
      stale_locks: [],
      main_monotonicity: {
        status: 'monotonic',
        current_main: 'merge-oid-100',
        last_known_main: 'merge-oid-100',
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse({
          ok: true,
          provider: 'mock',
          model: 'mock',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: [],
        });
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse({
          has_api_key: true,
          api_key_source: 'env',
          provider: 'mock',
          base_url: 'http://127.0.0.1:3000',
          model: 'mock',
          model_display_name: null,
          context_window_tokens: 128000,
          max_tokens: 4096,
          auto_compact_percent: 80,
          input_modalities: [],
          persisted: false,
          model_profiles: [],
        });
      }
      if (url.endsWith('/api/cases')) {
        return jsonResponse({ ok: true, cases: [merged ? caseConverged : caseWithDraft] });
      }
      if (url.endsWith('/api/cases/case-1')) {
        return jsonResponse({
          ok: true,
          case: {
            ...(merged ? caseConverged : caseWithDraft),
            main_files: [{ blob_oid: 'b1', path: 'note.md' }],
            main_history: [],
          },
        });
      }
      if (url.includes('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      if (url.endsWith('/preview')) {
        return jsonResponse(makePreview(passReport, 'bh-1'));
      }
      if (url.includes('/files')) {
        return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      }
      if (url.endsWith('/merge')) {
        merged = true;
        return jsonResponse({
          ok: true,
          outcome: {
            branch_deleted: true,
            merge_commit_oid: 'merge-oid-100',
            merged_branch_oid: 'bh-1',
            previous_main_oid: 'mh-1',
            report: passReport,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    // Select case -> opens draft branch -> open review drawer
    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));
    expect(await screen.findByRole('button', { name: /草稿 · 10:00/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '审阅' }));
    const drawer = await screen.findByLabelText('审阅抽屉');
    const triggerMergeBtn = await within(drawer).findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(triggerMergeBtn).toBeEnabled());

    // Open modal -> test Escape close -> re-open -> keyboard form submit
    fireEvent.click(triggerMergeBtn);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(triggerMergeBtn);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => {
      const submitBtn = within(dialog).getByRole('button', { name: '确认·留痕并合入' });
      expect(submitBtn).toBeEnabled();
    });
    fireEvent.submit(dialog.querySelector('form')!);

    // Drawer closes, active branch converges to 正式病历, and receipt stays visible in ChatStream!
    await waitFor(() => {
      expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /正式病历/ })).toBeInTheDocument();
    });

    const receipt = await screen.findByTestId('system-receipt-card');
    expect(within(receipt).getByText('已确认·留痕')).toBeInTheDocument();
    expect(within(receipt).getByText('门诊复查记录')).toBeInTheDocument();
    fireEvent.click(within(receipt).getByRole('button', { name: '审计凭证' }));
    expect(within(receipt).getByText('merge-oid-100')).toBeInTheDocument();
  });

  it('Race 3: transitions cleanly to ConnectionCard when /api/health drops offline or returns malformed payload', async () => {
    let phase: 'online' | 'malformed' | 'offline' = 'online';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        if (phase === 'malformed') {
          return jsonResponse({ ok: true, provider: 'mock' }); // missing model, base_url, etc.
        }
        if (phase === 'offline') {
          throw new TypeError('NetworkError');
        }
        return jsonResponse({
          ok: true,
          provider: 'mock',
          model: 'mock',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: [],
        });
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse({
          has_api_key: true,
          api_key_source: 'env',
          provider: 'mock',
          base_url: 'http://127.0.0.1:3000',
          model: 'mock',
          model_display_name: null,
          context_window_tokens: 128000,
          max_tokens: 4096,
          auto_compact_percent: 80,
          input_modalities: [],
          persisted: false,
          model_profiles: [],
        });
      }
      if (url.endsWith('/api/cases')) return jsonResponse({ ok: true, cases: [] });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    // Initially online
    const connBtn = await screen.findByRole('button', { name: '连接状态与服务地址' });
    expect(connBtn).toBeInTheDocument();

    // Trigger reconnect when /api/health returns malformed schema
    phase = 'malformed';
    fireEvent.click(connBtn);
    const reconnectSubmit = await screen.findByRole('button', { name: '重新连接' });
    fireEvent.click(reconnectSubmit);

    expect(await screen.findByText('后端接口版本不兼容')).toBeInTheDocument();

    // Retry when backend is completely offline -> ConnectionCard offline view
    phase = 'offline';
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
    const branding = getBrandingConfig();
    const card = await screen.findByRole('region', { name: '后端服务连接' });
    expect(within(card).getByRole('heading', { name: branding.connectionTitle })).toBeInTheDocument();
    expect(within(card).getByText('NetworkError')).toBeInTheDocument();
  });

  it('handles real nested usage, tool_call_completed.calls, call_id pairing, and auto-compaction placement', () => {
    const key = makeCaseThreadKey('c1', 'work/s1', 'sess-1');
    let state = createInitialAppState(key);

    state = appReducer(state, {
      type: 'START_TURN',
      threadKey: key,
      turnId: 't1',
      userMessageId: 'u1',
      content: '请核查指南并更新草稿',
      baselineBranchHead: 'bh-0',
      startedAt: 1000,
    });

    // Nested usage from backend StreamEvent::Usage
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: {
        type: 'usage',
        usage: {
          input_tokens: 1000,
          output_tokens: 200,
          cache_read_tokens: 800,
          cache_write_tokens: 100,
        },
      },
    });

    // tool_call_completed with OpenAI-style function calls array
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: {
        type: 'tool_call_completed',
        calls: [
          {
            id: 'call-read-1',
            type: 'function',
            function: { name: 'read_source', arguments: '{"rel_path":"guide.md"}' },
          },
          {
            id: 'call-write-2',
            name: 'case_write',
            arguments: '{"path":"visit.md","content":"hello"}',
          },
        ],
      },
    });

    // tool_call_started + result paired by call_id (write succeeds only on result !is_error)
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: {
        type: 'tool_call_started',
        call_id: 'call-write-2',
        name: 'case_write',
        arguments: '{"path":"visit.md","content":"hello"}',
      },
    });
    const beforeResult = state.threads[key]!.messages.find((m) => m.kind === 'assistant');
    expect(beforeResult?.kind === 'assistant' && beforeResult.turnHasEdits).toBe(false);

    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: {
        type: 'tool_call_result',
        call_id: 'call-write-2',
        name: 'case_write',
        is_error: false,
        output: '{"ok":true,"path":"visit.md"}',
      },
    });

    // Auto-compaction arrives mid-turn -> must be inserted BEFORE active assistant message
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: {
        type: 'compacted',
        epoch: 1,
        folded_messages: 4,
        kept_messages: 2,
        auto: true,
        summary: '早期随访摘要',
      },
    });

    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: key,
      turnId: 't1',
      event: { type: 'done' },
    });

    const thread = state.threads[key]!;
    expect(thread.messages.map((m) => m.kind)).toEqual(['user', 'compaction_divider', 'assistant']);

    const assistant = thread.messages[2]!;
    expect(assistant.kind).toBe('assistant');
    if (assistant.kind === 'assistant') {
      expect(assistant.steps.every((s) => typeof s.toolName === 'string' && s.toolName.length > 0)).toBe(true);
      expect(assistant.steps.find((s) => s.id === 'call-write-2')?.status).toBe('completed');
      expect(assistant.turnHasEdits).toBe(true);
      expect(assistant.editedPaths).toContain('visit.md');
    }

    // Usage calculations: Anthropic excludes cache_read/write from input_tokens
    expect(computeEffectiveContextTokens(thread.usage, 'anthropic')).toBe(1900);
    expect(computeCacheHitPercent(thread.usage, 'anthropic')).toBe(Math.floor((800 * 100) / 1900));
    expect(
      computeEffectiveContextTokens(
        {
          inputTokens: 1000,
          outputTokens: 200,
          totalTokens: 1200,
          cachedTokens: 750,
          cacheReadTokens: 750,
          cacheWriteTokens: null,
        },
        'openai',
      ),
    ).toBe(1000);
    expect(
      computeCacheHitPercent(
        {
          inputTokens: 1000,
          outputTokens: 200,
          totalTokens: 1200,
          cachedTokens: 750,
          cacheReadTokens: 750,
          cacheWriteTokens: null,
        },
        'openai',
      ),
    ).toBe(75);
  });

  it('protects against false compaction divider when compacted=false and declares derived view on divider', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/sessions/compact')) {
        return jsonResponse({
          ok: true,
          compacted: false,
          epoch: 0,
          folded_messages: 0,
          kept_messages: 1,
          summary: '',
          message: '当前消息较少，无需压缩',
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const key = makeCaseThreadKey('c1', 'work/draft-20261218-100000-abcd', 's-compact');
    render(
      <AppStateProvider initialThreadKey={key}>
        <CompactProbeWrapper />
      </AppStateProvider>,
    );

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: '/compact 保留关键指标' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('当前消息较少，无需压缩')).toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();

    // Render a real compaction_divider and assert derived view disclaimer + expandable summary
    render(
      <ChatStream
        threadKey={key}
        messages={[
          {
            id: 'cmp-1',
            kind: 'compaction_divider',
            epoch: 2,
            foldedMessages: 6,
            keptMessages: 2,
            summary: '摘要内容：血压控制达标',
          },
        ]}
      />,
    );
    expect(screen.getByText('压缩摘要仅作派生视图，不替代正式病历或只读真源事实')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看派生摘要' }));
    expect(screen.getByTestId('compaction-summary-panel')).toHaveTextContent('摘要内容：血压控制达标');
  });

  it('hydrates all 6 backend TranscriptRecord variants on session restore', () => {
    const key = makeCaseThreadKey('c1', 'work/draft-1', 'sess-6');
    const records: SessionRecord[] = [
      {
        type: 'session_meta',
        session_id: 'sess-6',
        case_id: 'c1',
        created_at: '2026-12-18T09:00:00Z',
        model: 'mock',
      },
      {
        type: 'user_msg',
        content: '请查看这张化验单',
        timestamp: '2026-12-18T09:01:00Z',
        attachments: [{ id: 'att-1', filename: 'lab.png', kind: 'image' }],
      },
      {
        type: 'compaction_event',
        epoch: 1,
        folded_messages: 2,
        kept_messages: 1,
        auto: false,
        summary: '既往史摘要',
        timestamp: '2026-12-18T09:02:00Z',
      },
      {
        type: 'assistant_turn',
        reasoning: '先查阅指南再写草稿',
        content: '已完成整理',
        tool_calls: [{ id: 'c-1', function: { name: 'read_source', arguments: '{}' } }],
        timestamp: '2026-12-18T09:03:00Z',
      },
      {
        type: 'tool_result',
        call_id: 'c-1',
        tool_name: 'read_source',
        content: '指南第 2 条',
        is_error: false,
        timestamp: '2026-12-18T09:03:01Z',
      },
      {
        type: 'merge_event',
        branch: 'work/draft-1',
        subject: '门诊复查',
        kind: 'visit',
        occurred_at: '2026-12-18T09:04:00Z',
        confirmed_by: 'dr-wang',
        confirmed_at: '2026-12-18T09:05:00Z',
        verified_summary: '1/0/0 PASS',
        corrects_commit: null,
        session_ref: 'sess-6',
        timestamp: '2026-12-18T09:05:00Z',
        outcome: {
          branch_deleted: true,
          merge_commit_oid: 'merge-6',
          merged_branch_oid: 'bh-6',
          previous_main_oid: 'mh-6',
          report: makeReport({ branch_head: 'bh-6', report_sha256: 'sha-6' }),
        },
      },
    ];

    const state = appReducer(createInitialAppState(key), {
      type: 'HYDRATE_RESTORED_SESSION',
      threadKey: key,
      sessionId: 'sess-6',
      records,
    });

    const msgs = state.threads[key]!.messages;
    expect(msgs.map((m) => m.kind)).toEqual([
      'user',
      'compaction_divider',
      'assistant',
      'system_receipt',
    ]);
    if (msgs[0]?.kind === 'user') {
      expect(msgs[0].attachments?.[0]?.id).toBe('att-1');
    }
    if (msgs[2]?.kind === 'assistant') {
      expect(msgs[2].reasoning).toBe('先查阅指南再写草稿');
      expect(msgs[2].steps[0]?.status).toBe('completed');
      expect(msgs[2].steps[0]?.result).toBe('指南第 2 条');
    }
    if (msgs[3]?.kind === 'system_receipt') {
      expect(msgs[3].mergeCommitOid).toBe('merge-6');
      expect(msgs[3].confirmedAt).toBe('2026-12-18T09:05:00Z');
      expect(msgs[3].verifiedSummary).toBe('1/0/0 PASS');
      expect(msgs[3].sessionRef).toBe('sess-6');
    }
  });

  it('routes @ four namespaces accurately and supports string[] plugin skills for / completion', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/sources')) {
        return jsonResponse({
          ok: true,
          configured: true,
          files: [
            { rel_path: 'guide.md', size_bytes: 100, sha256: 'a' },
            { rel_path: 'source:hospital/sop.md', size_bytes: 120, sha256: 'b' },
            { rel_path: 'plugin:cardio/echo.md', size_bytes: 140, sha256: 'c' },
          ],
        });
      }
      if (url.endsWith('/api/sources/mounts')) {
        return jsonResponse({
          ok: true,
          mounts: {
            primary: { alias: 'primary', available: true, file_count: 1, path: '/src' },
            saved_mounts: [],
            plugin_mounts: [],
          },
        });
      }
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({
          ok: true,
          data_dir: '/data',
          source_dir: '/src',
          source_file_count: 3,
          os_user: 'dr',
          provider: 'mock',
          model: 'mock',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: [],
          plugins: [
            {
              name: 'cardio',
              description: '心内科插件',
              skills: ['ecg-note', { name: 'bp-follow', description: '高血压随访' }],
            },
          ],
        });
      }
      if (url.includes('/branches/main/files')) {
        return jsonResponse({
          ok: true,
          branch: 'main',
          read_only: true,
          files: [{ path: 'history.md', size: 10, content: 'ok' }],
          proposal_draft: null,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { result } = renderHook(() =>
      useCompletionCatalog({
        baseUrl: 'http://127.0.0.1:3000',
        activeCaseId: 'c1',
        activeBranch: 'main',
        branchHead: 'mh-1',
      }),
    );

    await act(async () => {
      await result.current.ensureLoaded('mention');
    });

    const mentionLabels = result.current.mentionItems.map((i) => i.insertText);
    expect(mentionLabels).toContain('@primary:guide.md');
    expect(mentionLabels).toContain('@source:hospital/sop.md');
    expect(mentionLabels).toContain('@plugin:cardio/echo.md');
    expect(mentionLabels).toContain('@case:history.md');
    expect(mentionLabels.some((t) => t.startsWith('@primary:source:'))).toBe(false);
    expect(mentionLabels.some((t) => t.startsWith('@primary:plugin:'))).toBe(false);

    const commandNames = result.current.commandItems.map((i) => i.name);
    expect(commandNames).toContain('compact');
    expect(commandNames).toContain('ecg-note');
    expect(commandNames).toContain('bp-follow');
  });

  it('surfaces external_rewrite_detected warning when case main_monotonicity detects external rewrite', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      makeBaseHealthAndProviderFetch({
        caseSummary: {
          main_monotonicity: {
            status: 'external_rewrite_detected',
            current_main: 'mh-new',
            last_known_main: 'mh-old',
            warning: '检测到外部工具改写了正式病历历史',
          },
        },
      }),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));

    expect(await screen.findByText(/外部.*改写/)).toBeInTheDocument();
  });

  it('locks merge button immediately when preview becomes stale after branch HEAD moves', async () => {
    const passReport = makeReport({ branch_head: 'bh-stale-old', pass_count: 1, overall_status: 'PASS' });
    let previewCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        previewCalls += 1;
        if (previewCalls === 1) {
          return jsonResponse(makePreview(passReport, 'bh-stale-old'));
        }
        // Simulate re-preview failure leaving stale preview vs new branchHead
        return jsonResponse({ ok: false, error: 'network glitch' }, 503);
      }
      if (url.includes('/files')) {
        return jsonResponse({
          ok: true,
          branch: 'work/draft-20261218-100000-abcd',
          read_only: false,
          files: [],
          proposal_draft: null,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const key = makeCaseThreadKey('c1', 'work/draft-20261218-100000-abcd', null);
    render(
      <AppStateProvider initialThreadKey={key}>
        <StalePreviewProbe />
      </AppStateProvider>,
    );

    const mergeBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(mergeBtn).toBeEnabled());

    // Reducer check: MARK_DRAFT_SAVED with new HEAD wipes stale preview
    const seeded = appReducer(createInitialAppState(key), {
      type: 'SET_PREVIEW',
      threadKey: key,
      preview: makePreview(passReport, 'bh-stale-old'),
    });
    const wiped = appReducer(seeded, {
      type: 'MARK_DRAFT_SAVED',
      threadKey: key,
      newHeadOid: 'bh-stale-new',
    });
    expect(wiped.threads[key]?.preview).toBeNull();
    expect(wiped.threads[key]?.ackBinding).toBeNull();

    // UI check: advancing branchHead while re-preview fails keeps button physically disabled
    fireEvent.click(screen.getByRole('button', { name: '模拟外部新提交' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();
    });
  });

  it('audits real tokens.css & base.css for WCAG AA contrast on both solid & tinted surfaces and single prefers-reduced-motion rule', () => {
    const proc = (
      globalThis as unknown as {
        process: {
          cwd: () => string;
          getBuiltinModule: (id: string) => {
            readFileSync: (p: string, enc: string) => string;
          };
        };
      }
    ).process;
    const nodeFs = proc.getBuiltinModule('node:fs');
    const tokensCss = nodeFs.readFileSync(`${proc.cwd()}/src/styles/tokens.css`, 'utf8');
    const baseCss = nodeFs.readFileSync(`${proc.cwd()}/src/styles/base.css`, 'utf8');

    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(tokensCss).not.toContain('@media (prefers-reduced-motion: reduce)');

    const extractTokenValue = (varName: string): string => {
      const re = new RegExp(`${varName}\\s*:\\s*([^;]+);`, 'm');
      const match = re.exec(tokensCss);
      if (!match?.[1]) {
        throw new Error(`Missing token ${varName} in tokens.css`);
      }
      return match[1].trim();
    };

    const bgCanvas = extractTokenValue('--bg-canvas');
    const surfaceComposer = extractTokenValue('--surface-composer');
    const inkPrimary = extractTokenValue('--ink-primary');
    const inkSecondary = extractTokenValue('--ink-secondary');
    const inkMuted = extractTokenValue('--ink-muted');
    const colorPass = extractTokenValue('--color-pass');
    const colorPassBg = extractTokenValue('--color-pass-bg');
    const colorUnverified = extractTokenValue('--color-unverified');
    const colorUnverifiedBg = extractTokenValue('--color-unverified-bg');
    const colorFail = extractTokenValue('--color-fail');
    const colorFailBg = extractTokenValue('--color-fail-bg');
    const colorPure = extractTokenValue('--color-pure');
    const colorPureBg = extractTokenValue('--color-pure-bg');

    for (const surface of [bgCanvas, surfaceComposer]) {
      expect(contrastRatio(inkPrimary, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(inkSecondary, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(inkMuted, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);

      // Direct check on tinted translucent badges composited over surface
      const passTint = compositeOver(colorPassBg, surface);
      const unverifiedTint = compositeOver(colorUnverifiedBg, surface);
      const failTint = compositeOver(colorFailBg, surface);
      const pureTint = compositeOver(colorPureBg, surface);
      expect(passTint).not.toBeNull();
      expect(unverifiedTint).not.toBeNull();
      expect(failTint).not.toBeNull();
      expect(pureTint).not.toBeNull();

      expect(contrastRatio(colorPass, passTint!)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(colorUnverified, unverifiedTint!)).toBeGreaterThanOrEqual(
        MIN_TEXT_CONTRAST_RATIO,
      );
      expect(contrastRatio(colorFail, failTint!)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(colorPure, pureTint!)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);

      const validation = validateSemanticPalette({
        background: surface,
        pass: colorPass,
        unverified: colorUnverified,
        fail: colorFail,
        pureClinical: colorPure,
        passBg: colorPassBg,
        unverifiedBg: colorUnverifiedBg,
        failBg: colorFailBg,
        pureClinicalBg: colorPureBg,
      });
      expect(validation.valid).toBe(true);
      expect(validation.errors).toEqual([]);
    }
  });
});
