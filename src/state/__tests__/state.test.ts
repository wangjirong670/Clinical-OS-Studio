import { describe, expect, it } from 'vitest';
import type { BranchInfo, PreviewResponse, VerifyReport } from '../../transport/types';
import {
  formatBranchHumanLabel,
  makeDraftBranchName,
  pickDefaultWorkBranch,
} from '../branching';
import { deriveGateState, extractAckBinding, isAckValid } from '../gate';
import { appReducer, createInitialAppState } from '../reducer';
import { makeCaseThreadKey, makeUnassignedThreadKey, parseThreadKey } from '../types';
import {
  aggregateSessionUsage,
  computeCacheHitPercent,
  computeEffectiveContextTokens,
} from '../usage';

function makeReport(overrides: Partial<VerifyReport> = {}): VerifyReport {
  return {
    branch_head: 'branch-head-1',
    generated_at: '2026-12-18T10:00:00Z',
    check_specs: [],
    results: [],
    pass_count: 1,
    unverified_count: 0,
    fail_count: 0,
    overall_status: 'PASS',
    claims_stale: false,
    report_sha256: 'sha256-report-1',
    ...overrides,
  };
}

function makePreviewResponse(overrides: {
  branchHead?: string;
  mainHead?: string;
  reportSha256?: string;
  report?: VerifyReport | null;
} = {}): PreviewResponse {
  const report =
    overrides.report === undefined
      ? makeReport({
          branch_head: overrides.branchHead ?? 'branch-head-1',
          report_sha256: overrides.reportSha256 ?? 'sha256-report-1',
          pass_count: 0,
          unverified_count: 1,
          fail_count: 0,
          overall_status: 'UNVERIFIED',
        })
      : overrides.report;

  return {
    ok: true,
    preview: {
      branch_name: 'work/draft-20261218-100000-abcd',
      main_head: overrides.mainHead ?? 'main-head-1',
      branch_head: overrides.branchHead ?? 'branch-head-1',
      merge_base: 'main-head-1',
      has_conflicts: false,
      conflict_paths: [],
      diffs: [],
      verify_report: report ?? makeReport({ report_sha256: '' }),
    },
    report,
    proposal_draft: null,
    main_history: [],
    default_confirmed_by: 'clinician',
    default_occurred_at: '2026-12-18T10:00:00Z',
  };
}

describe('deriveGateState five-state derivation & strict consistency', () => {
  it('derives PASS, UNVERIFIED, PURE_CLINICAL, FAIL, and 0/0/0 + claims_stale=true -> UNVERIFIED', () => {
    expect(deriveGateState(makeReport())).toEqual({
      state: 'PASS',
      canMerge: true,
      requiresAck: false,
    });

    expect(
      deriveGateState(
        makeReport({ pass_count: 1, unverified_count: 1, overall_status: 'UNVERIFIED' }),
      ),
    ).toEqual({
      state: 'UNVERIFIED',
      canMerge: false,
      requiresAck: true,
    });

    expect(
      deriveGateState(
        makeReport({ pass_count: 0, unverified_count: 0, fail_count: 0, overall_status: 'UNVERIFIED' }),
      ),
    ).toEqual({
      state: 'PURE_CLINICAL',
      canMerge: true,
      requiresAck: false,
    });

    expect(
      deriveGateState(
        makeReport({
          pass_count: 0,
          unverified_count: 0,
          fail_count: 0,
          claims_stale: true,
          overall_status: 'UNVERIFIED',
        }),
      ),
    ).toEqual({
      state: 'UNVERIFIED',
      canMerge: false,
      requiresAck: true,
    });

    expect(
      deriveGateState(makeReport({ pass_count: 1, fail_count: 1, overall_status: 'FAIL' })),
    ).toEqual({
      state: 'FAIL',
      canMerge: false,
      requiresAck: false,
    });
  });

  it('rejects null, malformed, missing, negative, float, and contradictory reports to LOCKED_UNKNOWN', () => {
    const invalidCases: unknown[] = [
      null,
      undefined,
      [],
      'PASS',
      {},
      { ...makeReport(), pass_count: undefined },
      { ...makeReport(), pass_count: -1 },
      { ...makeReport(), unverified_count: 1.5 },
      { ...makeReport(), fail_count: NaN },
      { ...makeReport(), claims_stale: undefined },
      { ...makeReport(), claims_stale: 'false' },
      { ...makeReport(), overall_status: undefined },
      { ...makeReport(), overall_status: 'UNKNOWN' },
      { ...makeReport(), report_sha256: '' },
      { ...makeReport(), branch_head: '   ' },
      // Contradictory combinations
      makeReport({ pass_count: 0, unverified_count: 0, fail_count: 0, overall_status: 'PASS' }),
      makeReport({ pass_count: 2, unverified_count: 0, fail_count: 0, overall_status: 'UNVERIFIED' }),
      makeReport({ pass_count: 1, fail_count: 1, overall_status: 'UNVERIFIED' }),
      makeReport({ pass_count: 1, fail_count: 1, overall_status: 'PASS' }),
      makeReport({ unverified_count: 1, overall_status: 'PASS' }),
      makeReport({ pass_count: 1, claims_stale: true, overall_status: 'PASS' }),
    ];

    for (const candidate of invalidCases) {
      const derived = deriveGateState(candidate);
      expect(derived.state).toBe('LOCKED_UNKNOWN');
      expect(derived.canMerge).toBe(false);
      expect(derived.requiresAck).toBe(false);
    }
  });
});

describe('yellow-light ack tuple binding & automatic invalidation', () => {
  it('extracts and validates strict 3-field backend tuple without synthesizing', () => {
    const preview = makePreviewResponse({
      branchHead: 'bh-1',
      mainHead: 'mh-1',
      reportSha256: 'rs-1',
    });
    const tuple = extractAckBinding(preview);
    expect(tuple).toEqual({
      branchHead: 'bh-1',
      mainHead: 'mh-1',
      reportSha256: 'rs-1',
    });
    expect(isAckValid(tuple, { branchHead: 'bh-1', mainHead: 'mh-1', reportSha256: 'rs-1' })).toBe(true);
    expect(isAckValid(tuple, { branchHead: 'bh-2', mainHead: 'mh-1', reportSha256: 'rs-1' })).toBe(false);
    expect(isAckValid(tuple, { branchHead: 'bh-1', mainHead: 'mh-2', reportSha256: 'rs-1' })).toBe(false);
    expect(isAckValid(tuple, { branchHead: 'bh-1', mainHead: 'mh-1', reportSha256: 'rs-2' })).toBe(false);
    expect(isAckValid(tuple, null)).toBe(false);

    expect(extractAckBinding(makePreviewResponse({ branchHead: '' }))).toBeNull();
    expect(extractAckBinding(makePreviewResponse({ mainHead: '' }))).toBeNull();
    expect(extractAckBinding(makePreviewResponse({ reportSha256: '' }))).toBeNull();
  });

  it('invalidates ackBinding on preview tuple changes, draft save, write tool, and merge', () => {
    const threadKey = makeCaseThreadKey('case-1', 'work/draft-20261218-100000-abcd', 'sess-1');
    let state = createInitialAppState(threadKey);

    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-1', mainHead: 'mh-1', reportSha256: 'rs-1' }),
    });
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    expect(state.threads[threadKey]?.ackBinding).toEqual({
      branchHead: 'bh-1',
      mainHead: 'mh-1',
      reportSha256: 'rs-1',
    });

    // Re-running preview with identical tuple preserves ackBinding
    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-1', mainHead: 'mh-1', reportSha256: 'rs-1' }),
    });
    expect(state.threads[threadKey]?.ackBinding).not.toBeNull();

    // Changing reportSha256 clears ackBinding
    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-1', mainHead: 'mh-1', reportSha256: 'rs-2' }),
    });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();

    // Re-ack then save draft -> clears ackBinding AND stale preview
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    expect(state.threads[threadKey]?.ackBinding).not.toBeNull();
    state = appReducer(state, { type: 'MARK_DRAFT_SAVED', threadKey, newHeadOid: 'bh-2' });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();
    expect(state.threads[threadKey]?.preview).toBeNull();

    // Re-ack after preview refresh on bh-2; tool_call_started alone does NOT clear ackBinding
    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-2', mainHead: 'mh-1', reportSha256: 'rs-3' }),
    });
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 'turn-1',
      userMessageId: 'u-1',
      content: 'update note',
      baselineBranchHead: 'bh-2',
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-1',
      event: {
        type: 'tool_call_started',
        call_id: 'tc-1',
        name: 'case_write',
        arguments: JSON.stringify({ path: 'note.md', content: '# Note' }),
      },
    });
    expect(state.threads[threadKey]?.ackBinding).not.toBeNull();
    const msgBeforeResult = state.threads[threadKey]?.messages[1];
    expect(msgBeforeResult?.kind === 'assistant' && msgBeforeResult.turnHasEdits).toBe(false);

    // Failed write tool result keeps ackBinding and turnHasEdits untouched
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-1',
      event: {
        type: 'tool_call_result',
        call_id: 'tc-1',
        name: 'case_write',
        is_error: true,
        output: 'permission denied',
      },
    });
    expect(state.threads[threadKey]?.ackBinding).not.toBeNull();
    const msgAfterErr = state.threads[threadKey]?.messages[1];
    expect(msgAfterErr?.kind === 'assistant' && msgAfterErr.turnHasEdits).toBe(false);
    expect(msgAfterErr?.kind === 'assistant' && msgAfterErr.editedPaths).toEqual([]);

    // Successful batch ops case_write clears ackBinding and records all paths
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-1',
      event: {
        type: 'tool_call_started',
        call_id: 'tc-2',
        name: 'case_write',
        arguments: JSON.stringify({
          ops: [
            { action: 'upsert', path: 'a.md', content: 'a' },
            { action: 'upsert', path: 'b.md', content: 'b' },
          ],
        }),
      },
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 'turn-1',
      event: {
        type: 'tool_call_result',
        call_id: 'tc-2',
        name: 'case_write',
        is_error: false,
        output: JSON.stringify({ head_oid: 'bh-3', files_written: ['a.md', 'b.md'] }),
      },
    });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();
    const msgAfterOk = state.threads[threadKey]?.messages[1];
    expect(msgAfterOk?.kind === 'assistant' && msgAfterOk.turnHasEdits).toBe(true);
    expect(msgAfterOk?.kind === 'assistant' && msgAfterOk.editedPaths).toEqual(['a.md', 'b.md']);

    // SET_THREAD_BRANCH_HEAD with diverged OID invalidates stale preview and ackBinding
    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-3', mainHead: 'mh-1', reportSha256: 'rs-4' }),
    });
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    state = appReducer(state, { type: 'SET_THREAD_BRANCH_HEAD', threadKey, branchHead: 'bh-4' });
    expect(state.threads[threadKey]?.preview).toBeNull();
    expect(state.threads[threadKey]?.ackBinding).toBeNull();

    // Re-ack then merge success -> clears ackBinding + appends system_receipt
    state = appReducer(state, {
      type: 'SET_PREVIEW',
      threadKey,
      preview: makePreviewResponse({ branchHead: 'bh-4', mainHead: 'mh-1', reportSha256: 'rs-5' }),
    });
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    state = appReducer(state, {
      type: 'RECORD_MERGE_SUCCESS',
      threadKey,
      receiptId: 'rec-1',
      subject: 'Follow-up note',
      clinicalKind: 'entry',
      occurredAt: '2026-12-18T10:15:00Z',
      mergeCommitOid: 'merge-oid-1',
      reportSha256: 'rs-5',
      branchName: 'work/draft-20261218-100000-abcd',
    });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();
    expect(state.threads[threadKey]?.messages.at(-1)?.kind).toBe('system_receipt');
  });
});

describe('thread isolation, concurrent streaming & abort', () => {
  it('isolates concurrent SSE streams and drafts across threads without leakage', () => {
    const tA = makeUnassignedThreadKey(null);
    const tB = makeCaseThreadKey('case-9', 'work/draft-20261218-110000-beef', 'sess-b');
    expect(parseThreadKey(tB)).toEqual({
      kind: 'case',
      caseId: 'case-9',
      branch: 'work/draft-20261218-110000-beef',
      sessionId: 'sess-b',
    });

    let state = createInitialAppState(tA);
    state = appReducer(state, { type: 'SET_COMPOSER_DRAFT', threadKey: tA, draft: 'draft in A' });
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey: tA,
      turnId: 'turn-A',
      userMessageId: 'user-A',
      content: 'question A',
      baselineBranchHead: null,
      startedAt: 1000,
    });

    // Switch to thread B while A is still streaming
    state = appReducer(state, { type: 'SET_ACTIVE_THREAD', threadKey: tB, sessionId: 'sess-b' });
    state = appReducer(state, { type: 'SET_COMPOSER_DRAFT', threadKey: tB, draft: 'draft in B' });
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey: tB,
      turnId: 'turn-B',
      userMessageId: 'user-B',
      content: 'question B',
      baselineBranchHead: 'bh-b-0',
      startedAt: 2000,
    });

    // Events for A route strictly to A; events for B route strictly to B
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tA,
      turnId: 'turn-A',
      event: { type: 'content_delta', text: 'answer A' },
      nowMs: 1200,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tB,
      turnId: 'turn-B',
      event: { type: 'reasoning_delta', text: 'thinking B' },
      nowMs: 2500,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tB,
      turnId: 'turn-B',
      event: {
        type: 'tool_call_completed',
        calls: [
          {
            id: 'tool-1',
            type: 'function',
            function: { name: 'case_write', arguments: JSON.stringify({ path: 'visit.md' }) },
          },
        ],
      },
      nowMs: 2600,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tB,
      turnId: 'turn-B',
      event: {
        type: 'tool_call_result',
        call_id: 'tool-1',
        name: 'case_write',
        is_error: false,
        output: JSON.stringify({ head_oid: 'bh-b-1', files_written: ['visit.md'] }),
      },
      nowMs: 2700,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tB,
      turnId: 'turn-B',
      event: { type: 'done' },
      nowMs: 2800,
    });

    // Abort A cleanly
    state = appReducer(state, { type: 'ABORT_TURN', threadKey: tA, turnId: 'turn-A' });

    const threadA = state.threads[tA]!;
    const threadB = state.threads[tB]!;

    expect(state.activeThreadKey).toBe(tB);
    expect(threadA.composerDraft).toBe('draft in A');
    expect(threadB.composerDraft).toBe('draft in B');
    expect(threadA.activeStream).toBeNull();
    expect(threadB.activeStream).toBeNull();

    const assistantA = threadA.messages[1]!;
    const assistantB = threadB.messages[1]!;
    expect(assistantA.kind === 'assistant' && assistantA.content).toBe('answer A');
    expect(assistantA.kind === 'assistant' && assistantA.status).toBe('interrupted');
    expect(assistantA.kind === 'assistant' && assistantA.turnHasEdits).toBe(false);
    expect(assistantA.kind === 'assistant' && assistantA.usage).toBeNull();

    expect(assistantB.kind === 'assistant' && assistantB.reasoning).toBe('thinking B');
    expect(assistantB.kind === 'assistant' && assistantB.reasoningDurationMs).toBe(0);
    expect(assistantB.kind === 'assistant' && assistantB.turnHasEdits).toBe(true);
    expect(assistantB.kind === 'assistant' && assistantB.editedPaths).toEqual(['visit.md']);
    expect(assistantB.kind === 'assistant' && assistantB.status).toBe('done');
  });
});

describe('branching helpers', () => {
  it('generates collision-safe draft branch names and human labels', () => {
    const dt = new Date(2026, 11, 18, 18, 30, 45);
    const branchName = makeDraftBranchName(dt, 'a1b2');
    expect(branchName).toBe('work/draft-20261218-183045-a1b2');
    expect(formatBranchHumanLabel(branchName)).toBe('草稿 · 18:30');
    expect(formatBranchHumanLabel('main')).toBe('正式病历');
    expect(formatBranchHumanLabel('work/followup')).toBe('草稿 · followup');
  });

  it('picks default work branch cleanly for 0, 1, and multiple branches', () => {
    const mainOnly: BranchInfo[] = [
      { name: 'main', full_ref: 'refs/heads/main', head_oid: 'm1', is_main: true },
    ];
    expect(pickDefaultWorkBranch(mainOnly)).toEqual({
      branch: null,
      hasMultipleWorkBranches: false,
    });

    const singleWork: BranchInfo[] = [
      ...mainOnly,
      { name: 'work/draft-20261218-090000-1111', full_ref: 'refs/heads/work/draft-20261218-090000-1111', head_oid: 'w1', is_main: false },
    ];
    expect(pickDefaultWorkBranch(singleWork)).toEqual({
      branch: singleWork[1],
      hasMultipleWorkBranches: false,
    });

    const multiWork: BranchInfo[] = [
      ...mainOnly,
      { name: 'work/draft-20261218-090000-1111', full_ref: 'refs/heads/work/draft-20261218-090000-1111', head_oid: 'w1', is_main: false },
      { name: 'work/draft-20261218-142510-2222', full_ref: 'refs/heads/work/draft-20261218-142510-2222', head_oid: 'w2', is_main: false },
      { name: 'work/manual-note', full_ref: 'refs/heads/work/manual-note', head_oid: 'w3', is_main: false },
    ];
    expect(pickDefaultWorkBranch(multiWork)).toEqual({
      branch: multiWork[2],
      hasMultipleWorkBranches: true,
    });
  });
});

describe('protocol alignment: usage, compaction, migration, pure proposal & transcript hydration', () => {
  it('extracts nested SSE usage and computes effective context & cache hit percent matching backend', () => {
    const threadKey = makeUnassignedThreadKey(null);
    let state = createInitialAppState(threadKey);
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 't-usage',
      userMessageId: 'u-usage',
      content: 'hi',
      baselineBranchHead: null,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 't-usage',
      event: {
        type: 'usage',
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          cache_read_tokens: 400,
          cache_write_tokens: 200,
        },
      },
    });
    const usage = state.threads[threadKey]?.usage;
    expect(usage).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cachedTokens: 400,
      cacheReadTokens: 400,
      cacheWriteTokens: 200,
    });
    // cache_write present -> Anthropic additive: 100 + 400 + 200 = 700
    expect(computeEffectiveContextTokens(usage)).toBe(700);
    expect(computeCacheHitPercent(usage)).toBe(Math.floor((400 * 100) / 700));

    // OpenAI style (cached included in input_tokens)
    const openAiUsage = {
      inputTokens: 1000,
      outputTokens: 80,
      totalTokens: 1080,
      cachedTokens: 750,
      cacheReadTokens: 750,
      cacheWriteTokens: null,
    };
    expect(computeEffectiveContextTokens(openAiUsage)).toBe(1000);
    expect(computeCacheHitPercent(openAiUsage)).toBe(75);

    // Heuristic: cache_read > input -> additive
    const heuristicUsage = {
      inputTokens: 200,
      outputTokens: 50,
      totalTokens: 250,
      cachedTokens: 600,
      cacheReadTokens: 600,
      cacheWriteTokens: null,
    };
    expect(computeEffectiveContextTokens(heuristicUsage)).toBe(800);
    expect(computeCacheHitPercent(heuristicUsage)).toBe(75);

    expect(computeEffectiveContextTokens(null)).toBeNull();
    expect(computeCacheHitPercent(null)).toBeNull();
  });

  it('ignores pure proposal case_write and prevents ghost toolName:undefined steps', () => {
    const threadKey = makeCaseThreadKey('c-1', 'work/b1', 's-1');
    let state = createInitialAppState(threadKey);
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 't-prop',
      userMessageId: 'u-prop',
      content: 'draft proposal',
      baselineBranchHead: 'bh-0',
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 't-prop',
      event: {
        type: 'tool_call_completed',
        calls: [
          {
            id: 'p-1',
            name: 'case_write',
            arguments: JSON.stringify({
              proposal: { kind: 'entry', occurred_at: '2026-12-18T10:00:00Z', summary: 'pure' },
            }),
          },
          { id: 'bad-1', name: '', arguments: '{}' },
        ],
      },
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 't-prop',
      event: {
        type: 'tool_call_result',
        call_id: 'p-1',
        name: 'case_write',
        is_error: false,
        output: JSON.stringify({ head_oid: 'bh-0', files_written: [], proposal: { kind: 'entry' } }),
      },
    });
    const assistant = state.threads[threadKey]?.messages[1];
    expect(assistant?.kind).toBe('assistant');
    if (assistant?.kind === 'assistant') {
      expect(assistant.steps).toHaveLength(1);
      expect(assistant.steps[0]?.toolName).toBe('case_write');
      expect(assistant.steps[0]?.status).toBe('completed');
      expect(assistant.turnHasEdits).toBe(false);
      expect(assistant.editedPaths).toEqual([]);
    }
  });

  it('inserts SSE compacted divider BEFORE the streaming assistant message', () => {
    const threadKey = makeUnassignedThreadKey('s-compact');
    let state = createInitialAppState(threadKey);
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey,
      turnId: 't-comp',
      userMessageId: 'u-comp',
      content: 'long turn',
      baselineBranchHead: null,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey,
      turnId: 't-comp',
      event: {
        type: 'compacted',
        epoch: 2,
        folded_messages: 8,
        kept_messages: 2,
        auto: true,
        summary: 'folded summary',
      },
    });
    const kinds = state.threads[threadKey]?.messages.map((m) => m.kind);
    expect(kinds).toEqual(['user', 'compaction_divider', 'assistant']);
  });

  it('migrates thread key from :new to :<sid> cleanly without losing state', () => {
    const fromKey = makeCaseThreadKey('case-1', 'work/b1', null);
    const toKey = makeCaseThreadKey('case-1', 'work/b1', 'sess-99');
    let state = createInitialAppState(fromKey);
    state = appReducer(state, { type: 'SET_COMPOSER_DRAFT', threadKey: fromKey, draft: 'hello' });
    state = appReducer(state, {
      type: 'START_TURN',
      threadKey: fromKey,
      turnId: 't-mig',
      userMessageId: 'u-mig',
      content: 'first message',
      baselineBranchHead: 'bh-0',
    });

    state = appReducer(state, {
      type: 'MIGRATE_THREAD_SESSION',
      fromThreadKey: fromKey,
      toThreadKey: toKey,
      sessionId: 'sess-99',
    });

    expect(state.activeThreadKey).toBe(toKey);
    expect(state.threads[fromKey]).toBeUndefined();
    expect(state.threads[toKey]?.sessionId).toBe('sess-99');
    expect(state.threads[toKey]?.composerDraft).toBe('hello');
    expect(state.threads[toKey]?.messages).toHaveLength(2);
    expect(state.threads[toKey]?.activeStream?.turnId).toBe('t-mig');
  });

  it('hydrates all 6 backend TranscriptRecord types accurately', () => {
    const threadKey = makeCaseThreadKey('case-1', 'work/b1', 'sess-r1');
    let state = createInitialAppState(threadKey);
    state = appReducer(state, {
      type: 'HYDRATE_RESTORED_SESSION',
      threadKey,
      sessionId: 'sess-r1',
      records: [
        {
          type: 'session_meta',
          session_id: 'sess-r1',
          ledger_id: 'case-1',
          created_at: '2026-12-18T09:00:00Z',
          model: 'mock',
        },
        {
          type: 'user_message',
          content: '看看这张化验单',
          timestamp: '2026-12-18T09:01:00Z',
          attachments: [
            { id: 'att-1', filename: 'lab.png', mime_type: 'image/png', sha256: 'abc', bytes: 123, kind: 'image' },
          ],
        },
        {
          type: 'assistant_turn',
          reasoning: '先读病例并写草稿',
          content: '已起草随访记录',
          tool_calls: [
            {
              id: 'tc-h1',
              type: 'function',
              function: { name: 'case_edit', arguments: JSON.stringify({ path: 'visit.md' }) },
            },
          ],
          timestamp: '2026-12-18T09:01:10Z',
        },
        {
          type: 'tool_result',
          call_id: 'tc-h1',
          tool_name: 'case_edit',
          content: JSON.stringify({ commit_oid: 'c1', path: 'visit.md' }),
          is_error: false,
          timestamp: '2026-12-18T09:01:11Z',
        },
        {
          type: 'compaction_event',
          epoch: 1,
          folded_messages: 5,
          kept_messages: 2,
          auto: true,
          summary: '历史摘要',
          timestamp: '2026-12-18T09:02:00Z',
        },
        {
          type: 'merge_event',
          branch: 'work/b1',
          subject: '6月随访',
          kind: 'entry',
          occurred_at: '2026-12-18T09:00:00Z',
          confirmed_by: 'dr.wang',
          confirmed_at: '2026-12-18T09:05:00Z',
          verified_summary: '1 PASS',
          corrects_commit: null,
          session_ref: 'sess-r1',
          outcome: {
            merge_commit_oid: 'mc-1',
            previous_main_oid: 'm-0',
            merged_branch_oid: 'b-1',
            branch_deleted: true,
            report: makeReport({ report_sha256: 'rep-h1' }),
          },
          timestamp: '2026-12-18T09:05:00Z',
        },
      ],
    });

    const msgs = state.threads[threadKey]!.messages;
    expect(msgs.map((m) => m.kind)).toEqual([
      'user',
      'assistant',
      'compaction_divider',
      'system_receipt',
    ]);
    expect(msgs[0]?.kind === 'user' && msgs[0].attachments).toEqual([
      { id: 'att-1', filename: 'lab.png' },
    ]);
    expect(msgs[1]?.kind === 'assistant' && msgs[1].reasoning).toBe('先读病例并写草稿');
    expect(msgs[1]?.kind === 'assistant' && msgs[1].steps[0]).toMatchObject({
      id: 'tc-h1',
      toolName: 'case_edit',
      status: 'completed',
    });
    expect(msgs[1]?.kind === 'assistant' && msgs[1].turnHasEdits).toBe(true);
    expect(msgs[1]?.kind === 'assistant' && msgs[1].editedPaths).toEqual(['visit.md']);
    expect(msgs[2]?.kind === 'compaction_divider' && msgs[2].epoch).toBe(1);
    expect(msgs[3]?.kind === 'system_receipt' && msgs[3]).toMatchObject({
      subject: '6月随访',
      mergeCommitOid: 'mc-1',
      reportSha256: 'rep-h1',
      confirmedAt: '2026-12-18T09:05:00Z',
      verifiedSummary: '1 PASS',
      correctsCommit: null,
      sessionRef: 'sess-r1',
      branchName: 'work/b1',
    });
  });

  it('aggregates session-wide token usage and average Prompt Cache hit rate across OpenAI and Anthropic turns', () => {
    expect(aggregateSessionUsage([])).toBeNull();

    const summary = aggregateSessionUsage(
      [
        {
          id: 'u-1',
          kind: 'user',
          content: 'hi',
          timestamp: '2026-12-22T10:00:00Z',
        },
        // OpenAI inclusive: input=1000 includes cacheRead=800 -> effective=1000
        {
          id: 'a-1',
          kind: 'assistant',
          content: 'r1',
          reasoning: '',
          reasoningStartedAt: null,
          reasoningDurationMs: null,
          steps: [],
          loopWarnings: [],
          turnHasEdits: false,
          editedPaths: [],
          status: 'done',
          timestamp: '2026-12-22T10:00:01Z',
          usage: {
            inputTokens: 1000,
            outputTokens: 200,
            totalTokens: 1200,
            cacheReadTokens: 800,
            cachedTokens: 800,
            cacheWriteTokens: null,
          },
        },
        // Anthropic additive: input=200 + cacheRead=600 + cacheWrite=200 -> effective=1000
        {
          id: 'a-2',
          kind: 'assistant',
          content: 'r2',
          reasoning: '',
          reasoningStartedAt: null,
          reasoningDurationMs: null,
          steps: [],
          loopWarnings: [],
          turnHasEdits: false,
          editedPaths: [],
          status: 'done',
          timestamp: '2026-12-22T10:00:02Z',
          usage: {
            inputTokens: 200,
            outputTokens: 150,
            totalTokens: 1150,
            cacheReadTokens: 600,
            cachedTokens: null,
            cacheWriteTokens: 200,
          },
        },
      ],
      'openai-chat',
    );

    expect(summary).toEqual({
      turns: 2,
      effectiveInputTokens: 2000,
      outputTokens: 350,
      cacheReadTokens: 1400,
      cacheWriteTokens: 200,
      totalTokens: 2350,
      cacheHitPercent: 70,
    });
  });
});
