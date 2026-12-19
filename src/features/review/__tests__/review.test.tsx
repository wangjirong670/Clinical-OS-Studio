import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DiffViewer,
  contentFingerprint,
  countDiffLines,
  doesTwoWayMatchUnifiedDiff,
  parseUnifiedDiffLines,
  type DiffViewMode,
} from '../../../components/DiffViewer';
import { AppStateProvider, useAppDispatch } from '../../../state/store';
import { makeCaseThreadKey } from '../../../state/types';
import type {
  BranchFile,
  PreviewDiffItem,
  PreviewResponse,
  VerifyReport,
} from '../../../transport/types';
import { AssistantMessage } from '../../chat/AssistantMessage';
import { ReviewPanel } from '../ReviewPanel';
import { VerifyReportPanel } from '../VerifyReportPanel';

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

function makePreview(
  report: VerifyReport | null,
  diffs: PreviewDiffItem[] = [],
  branchHead = 'bh-1',
): PreviewResponse {
  return {
    ok: true,
    preview: {
      branch_name: 'work/draft-20261218-100000-abcd',
      main_head: 'mh-1',
      branch_head: branchHead,
      merge_base: 'mh-1',
      has_conflicts: false,
      conflict_paths: [],
      diffs,
      verify_report: report ?? makeReport({ branch_head: branchHead, report_sha256: '' }),
    },
    report,
    proposal_draft: null,
    main_history: [],
    default_confirmed_by: 'clinician-demo',
    default_occurred_at: '2026-12-18T10:00:00Z',
  };
}

describe('S6 VerifyReportPanel & ReviewPanel five-state gate', () => {
  it('renders LOCKED_UNKNOWN when report is null or contradictory and physically locks merge', async () => {
    const contradictoryReport = makeReport({
      pass_count: 0,
      unverified_count: 0,
      fail_count: 0,
      overall_status: 'PASS',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        return jsonResponse(makePreview(contradictoryReport));
      }
      if (url.includes('/branches/main/files')) {
        return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      }
      if (url.includes('/files')) {
        return jsonResponse({ ok: true, branch: 'work/draft-1', read_only: false, files: [], proposal_draft: null });
      }
      return jsonResponse({ ok: false, error: 'unexpected' }, 404);
    });

    const threadKey = makeCaseThreadKey('c1', 'work/draft-1', null);
    render(
      <AppStateProvider initialThreadKey={threadKey}>
        <ReviewPanel
          open={true}
          baseUrl="http://127.0.0.1:3000"
          caseId="c1"
          branchName="work/draft-1"
        />
      </AppStateProvider>,
    );

    expect(await screen.findByText('报告异常 · 已锁死')).toBeInTheDocument();
    expect(screen.getByText(/校验报告缺失或状态异常，已物理锁死合入/)).toBeInTheDocument();

    const mergeBtn = screen.getByRole('button', { name: /确认·留痕并合入/ });
    expect(mergeBtn).toBeDisabled();
    expect(mergeBtn).toHaveAttribute('data-locked', 'true');

    const { container } = render(
      <VerifyReportPanel preview={makePreview(null).preview} report={null} />,
    );
    expect(within(container).getByText(/Missing or malformed verification report/)).toBeInTheDocument();
  });

  it('renders FAIL with locked merge button and detailed failure info', async () => {
    const failReport = makeReport({
      pass_count: 0,
      fail_count: 1,
      overall_status: 'FAIL',
      results: [
        {
          spec_id: 'spec-fail-1',
          kind: 'verify_quote',
          status: 'FAIL',
          source_rel_path: 'guidelines/htn.md',
          source_sha256: 'src-sha',
          detail: 'Line 14 mismatch at offset 8: expected "140/90 mmHg", actual "130/80 mmHg"',
          context_excerpt: '  13: 血压控制参考\n> 14: 130/80 mmHg\n  15: 定期复测',
        },
      ],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview(failReport));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      return jsonResponse({ ok: false, error: 'unexpected' }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    expect(await screen.findByText('红灯阻断')).toBeInTheDocument();
    expect(screen.getByText(/存在确定性校验失败项，已物理锁死合入/)).toBeInTheDocument();
    expect(screen.getByText('guidelines/htn.md')).toBeInTheDocument();
    expect(screen.getByText(/mismatch at offset 8/)).toBeInTheDocument();
    // context_excerpt is displayed even for FAIL items
    expect(screen.getByTestId('check-context-excerpt')).toHaveTextContent('130/80 mmHg');
    const mergeBtn = screen.getByRole('button', { name: /确认·留痕并合入/ });
    expect(mergeBtn).toBeDisabled();
    expect(mergeBtn).toHaveAttribute('data-locked', 'true');
  });

  it('renders UNVERIFIED with human-friendly stale notice and missing source context excerpt', () => {
    const unverifiedReport = makeReport({
      pass_count: 0,
      unverified_count: 1,
      fail_count: 0,
      overall_status: 'UNVERIFIED',
      claims_stale: true,
      results: [
        {
          spec_id: 'spec-u-1',
          kind: 'verify_quote',
          status: 'UNVERIFIED',
          source_rel_path: 'guidelines/missing.md',
          detail: 'Source file not found in mounted read-only sources',
          context_excerpt: '> 1: 哈希变化前快照行',
        },
      ],
    });

    render(
      <VerifyReportPanel
        preview={makePreview(unverifiedReport).preview}
        report={unverifiedReport}
      />,
    );

    expect(screen.getByText(/草稿已有新改动，核验快照已过期/)).toBeInTheDocument();
    expect(screen.queryByText(/claims_stale/)).not.toBeInTheDocument();
    expect(screen.getByText('guidelines/missing.md')).toBeInTheDocument();
    expect(screen.getByText(/Source file not found/)).toBeInTheDocument();
    expect(screen.getByTestId('check-context-excerpt')).toHaveTextContent('哈希变化前快照行');
  });

  it('renders PURE_CLINICAL honestly without masquerading as PASS', () => {
    const pureReport = makeReport({
      pass_count: 0,
      unverified_count: 0,
      fail_count: 0,
      overall_status: 'UNVERIFIED',
      claims_stale: false,
      results: [],
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <VerifyReportPanel preview={makePreview(pureReport).preview} report={pureReport} />
      </AppStateProvider>,
    );

    expect(screen.getByText(/纯临床记录（无机器校验项）/)).toBeInTheDocument();
    expect(screen.queryByText(/校验通过/)).not.toBeInTheDocument();
  });

  it('renders PASS with verify_quote context_excerpt expanded by default and > anchor highlighted', () => {
    const passReport = makeReport({
      pass_count: 1,
      overall_status: 'PASS',
      results: [
        {
          spec_id: 'spec-p-1',
          kind: 'verify_quote',
          status: 'PASS',
          source_rel_path: 'guidelines/dm.md',
          source_sha256: 'abc',
          detail: 'Exact match at line 12',
          context_excerpt: '  11: 常规监测空腹血糖。\n> 12: 糖化血红蛋白控制目标 < 7.0%。\n  13: 定期评估肾功能。',
        },
      ],
    });

    render(
      <VerifyReportPanel preview={makePreview(passReport).preview} report={passReport} />,
    );

    const excerptBlock = screen.getByTestId('pass-context-excerpt');
    expect(excerptBlock).toBeVisible();
    expect(within(excerptBlock).getByText(/糖化血红蛋白控制目标 < 7\.0%/)).toBeVisible();
    const anchorLine = excerptBlock.querySelector('[data-anchor-line="true"]');
    expect(anchorLine).not.toBeNull();
    expect(anchorLine?.textContent).toContain('> 12:');
  });

  it('locks merge and auto-refetches preview when branchHead changes while review drawer is open', async () => {
    const head1Report = makeReport({ branch_head: 'bh-1', report_sha256: 'sha-1' });
    const head2Report = makeReport({ branch_head: 'bh-2', report_sha256: 'sha-2' });
    let previewCalls = 0;

    let failSecondPreview = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        previewCalls += 1;
        if (previewCalls === 1) {
          return jsonResponse(makePreview(head1Report, [], 'bh-1'));
        }
        if (failSecondPreview) {
          failSecondPreview = false;
          return jsonResponse({ ok: false, error: '网络波动' }, 500);
        }
        return jsonResponse(makePreview(head2Report, [], 'bh-2'));
      }
      if (url.includes('/files')) {
        return jsonResponse({ ok: true, branch: 'work/b1', read_only: false, files: [], proposal_draft: null });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const threadKey = makeCaseThreadKey('c1', 'work/b1', 's1');

    function HeadBumpTrigger() {
      const dispatch = useAppDispatch();
      return (
        <button
          type="button"
          onClick={() =>
            dispatch({ type: 'SET_THREAD_BRANCH_HEAD', threadKey, branchHead: 'bh-2' })
          }
        >
          bump-head
        </button>
      );
    }

    render(
      <AppStateProvider initialThreadKey={threadKey}>
        <HeadBumpTrigger />
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    const mergeBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(mergeBtn).toBeEnabled());

    // Simulate branch head advancing while drawer is open; second preview fails
    fireEvent.click(screen.getByRole('button', { name: 'bump-head' }));

    await waitFor(() => {
      expect(previewCalls).toBe(2);
      expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();
    });

    // Click re-verify button -> succeeds with bh-2 and unlocks
    const reverifyBtn = await screen.findByRole('button', { name: /重试|重新核验/ });
    fireEvent.click(reverifyBtn);

    await waitFor(() => {
      expect(previewCalls).toBe(3);
      expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeEnabled();
    });
  });

  it('detects active stream on another session sharing the same (caseId, branchName)', async () => {
    const passReport = makeReport({ branch_head: 'bh-1', report_sha256: 'sha-1' });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview(passReport));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'work/b1', read_only: false, files: [], proposal_draft: null });
      return jsonResponse({ ok: false }, 404);
    });

    const activeKey = makeCaseThreadKey('c1', 'work/b1', 'sess-a');
    const otherKey = makeCaseThreadKey('c1', 'work/b1', 'sess-b');

    function StartStreamOnSiblingSession() {
      const dispatch = useAppDispatch();
      return (
        <button
          type="button"
          onClick={() =>
            dispatch({
              type: 'START_TURN',
              threadKey: otherKey,
              turnId: 't-other',
              userMessageId: 'u-other',
              content: 'hello',
              baselineBranchHead: 'bh-1',
            })
          }
        >
          start-sibling-stream
        </button>
      );
    }

    render(
      <AppStateProvider initialThreadKey={activeKey}>
        <StartStreamOnSiblingSession />
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: 'start-sibling-stream' }));
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/本次合入后将保留当前草稿分支/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/delete_branch=false/)).not.toBeInTheDocument();
  });
});

describe('S6 DiffViewer & end-of-turn edit card', () => {
  it('produces distinct contentFingerprint for equal-length edits', () => {
    expect(contentFingerprint('体温 37.2')).not.toBe(contentFingerprint('体温 38.5'));
    expect(contentFingerprint('体温 37.2')).toBe(contentFingerprint('体温 37.2'));
  });

  it('parses deleted Markdown horizontal rule ---- faithfully in both raw and standard patch modes', () => {
    // Raw change-line mode (no @@ headers, as returned by Clinical-OS render_blob_diff)
    const rawDiff = '----- \n+新段落\n'.replace('----- ', '-----');
    const rawParsed = parseUnifiedDiffLines(rawDiff);
    expect(rawParsed).toHaveLength(2);
    expect(rawParsed[0]).toMatchObject({ type: 'del', text: '----' });
    expect(rawParsed[1]).toMatchObject({ type: 'add', text: '新段落' });

    const counts = countDiffLines(
      { path: 'note.md', kind: 'modified', is_binary: false, unified_diff: rawDiff },
      '----\n',
      '新段落\n',
    );
    expect(counts).toEqual({ additions: 1, deletions: 1 });

    // Standard unified patch mode: skips header --- a/ and +++ b/, preserves deleted ---- inside hunk
    const stdPatch = [
      '--- a/note.md',
      '+++ b/note.md',
      '@@ -1,2 +1,2 @@',
      '-----',
      '+新段落',
      ' 尾行',
    ].join('\n');
    const stdParsed = parseUnifiedDiffLines(stdPatch);
    expect(stdParsed.filter((l) => l.type === 'del')).toEqual([
      { type: 'del', oldLineNo: 1, newLineNo: null, text: '----' },
    ]);
    expect(stdParsed.filter((l) => l.type === 'add')).toEqual([
      { type: 'add', oldLineNo: null, newLineNo: 1, text: '新段落' },
    ]);
  });

  it('detects 3-way merge divergence from naive 2-way diff and shows backend unified_diff faithfully', () => {
    const diff: PreviewDiffItem = {
      path: 'visit.md',
      kind: 'modified',
      is_binary: false,
      unified_diff: '+分支新增行\n',
    };
    const mainFiles: BranchFile[] = [
      { path: 'visit.md', size: 30, content: '基础行\n主干并行新增行\n' },
    ];
    const branchFiles: BranchFile[] = [
      { path: 'visit.md', size: 30, content: '基础行\n分支新增行\n' },
    ];

    expect(doesTwoWayMatchUnifiedDiff(diff, mainFiles[0]!.content, branchFiles[0]!.content)).toBe(false);

    render(
      <DiffViewer
        diffs={[diff]}
        mainFiles={mainFiles}
        branchFiles={branchFiles}
        viewMode="unified"
        onViewModeChange={() => {}}
      />,
    );

    expect(screen.getByTestId('three-way-merge-diff-note')).toBeInTheDocument();
    expect(screen.getByText('分支新增行')).toBeInTheDocument();
    expect(screen.queryByText('主干并行新增行')).not.toBeInTheDocument();
  });

  it('renders added, modified, deleted, binary, and large file diffs cleanly and toggles unified/split', () => {
    const largeContent = 'A'.repeat(210_000);
    const diffs: PreviewDiffItem[] = [
      { path: 'added.md', kind: 'added', is_binary: false, unified_diff: '+新增第一行\n' },
      {
        path: 'modified.md',
        kind: 'modified',
        is_binary: false,
        unified_diff: ' 上下文行\n-旧诊断\n+新诊断\n',
      },
      { path: 'deleted.md', kind: 'deleted', is_binary: false, unified_diff: '-已移除记录\n' },
      { path: 'scan.png', kind: 'added', is_binary: true },
      { path: 'huge.txt', kind: 'modified', is_binary: false, unified_diff: '+big\n' },
    ];

    const mainFiles: BranchFile[] = [
      { path: 'modified.md', size: 12, content: '上下文行\n旧诊断\n' },
      { path: 'deleted.md', size: 10, content: '已移除记录\n' },
      { path: 'huge.txt', size: largeContent.length, content: largeContent },
    ];
    const branchFiles: BranchFile[] = [
      { path: 'added.md', size: 10, content: '新增第一行\n' },
      { path: 'modified.md', size: 12, content: '上下文行\n新诊断\n' },
      { path: 'huge.txt', size: largeContent.length, content: largeContent },
    ];

    let currentMode: DiffViewMode = 'unified';
    const { rerender } = render(
      <DiffViewer
        diffs={diffs}
        mainFiles={mainFiles}
        branchFiles={branchFiles}
        viewMode={currentMode}
        onViewModeChange={(m) => {
          currentMode = m;
        }}
      />,
    );

    expect(screen.getByText('逐文件变更（5）')).toBeInTheDocument();
    expect(screen.getByText('新增第一行')).toBeInTheDocument();
    expect(screen.getByText('旧诊断')).toBeInTheDocument();
    expect(screen.getByText('新诊断')).toBeInTheDocument();
    expect(screen.getByText('已移除记录')).toBeInTheDocument();
    expect(screen.getByText(/二进制文件/)).toBeInTheDocument();
    expect(screen.getByText(/文件体积较大/)).toBeInTheDocument();

    expect(document.querySelectorAll('[data-diff-layout="unified"]').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '分栏' }));
    expect(currentMode).toBe('split');

    rerender(
      <DiffViewer
        diffs={diffs}
        mainFiles={mainFiles}
        branchFiles={branchFiles}
        viewMode="split"
        onViewModeChange={() => {}}
      />,
    );
    expect(document.querySelectorAll('[data-diff-layout="split"]').length).toBeGreaterThan(0);
  });

  it('renders end-of-turn edit card ONLY when turnHasEdits is true and invokes onOpenReview', () => {
    const onOpenReview = vi.fn();

    const { rerender } = render(
      <AssistantMessage
        message={{
          id: 'a-1',
          kind: 'assistant',
          reasoning: '',
          reasoningStartedAt: null,
          reasoningDurationMs: null,
          steps: [],
          loopWarnings: [],
          content: '纯回答，无文件写入。',
          usage: null,
          turnHasEdits: false,
          editedPaths: [],
          status: 'done',
        }}
        onOpenReview={onOpenReview}
      />,
    );

    expect(screen.queryByTestId('turn-edit-card')).not.toBeInTheDocument();

    rerender(
      <AssistantMessage
        message={{
          id: 'a-2',
          kind: 'assistant',
          reasoning: '',
          reasoningStartedAt: null,
          reasoningDurationMs: null,
          steps: [],
          loopWarnings: [],
          content: '已更新草稿记录。',
          usage: null,
          turnHasEdits: true,
          editedPaths: ['visit.md', 'labs.md'],
          status: 'done',
        }}
        onOpenReview={onOpenReview}
      />,
    );

    const card = screen.getByTestId('turn-edit-card');
    expect(card).toBeInTheDocument();
    expect(within(card).getByText('已编辑 2 个文件')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: '审阅' }));
    expect(onOpenReview).toHaveBeenCalledTimes(1);
  });
});
