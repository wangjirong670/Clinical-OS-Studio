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

    // Re-ack then save draft -> clears ackBinding
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    expect(state.threads[threadKey]?.ackBinding).not.toBeNull();
    state = appReducer(state, { type: 'MARK_DRAFT_SAVED', threadKey, newHeadOid: 'bh-2' });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();

    // Re-ack after preview refresh on bh-2, then write tool in stream -> clears ackBinding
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
      event: { type: 'tool_call_started', id: 'tc-1', name: 'case_write', arguments: { path: 'note.md' } },
    });
    expect(state.threads[threadKey]?.ackBinding).toBeNull();

    // Re-ack then merge success -> clears ackBinding + appends system_receipt
    state = appReducer(state, { type: 'SET_ACK_BINDING', threadKey, acknowledged: true });
    state = appReducer(state, {
      type: 'RECORD_MERGE_SUCCESS',
      threadKey,
      receiptId: 'rec-1',
      subject: 'Follow-up note',
      clinicalKind: 'visit',
      occurredAt: '2026-12-18T10:15:00Z',
      mergeCommitOid: 'merge-oid-1',
      reportSha256: 'rs-3',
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
      event: { type: 'tool_call_completed', id: 'tool-1', name: 'case_write', arguments: { path: 'visit.md' } },
      nowMs: 2600,
    });
    state = appReducer(state, {
      type: 'STREAM_EVENT',
      threadKey: tB,
      turnId: 'turn-B',
      event: { type: 'tool_call_result', id: 'tool-1', name: 'case_write', result: { ok: true } },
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
