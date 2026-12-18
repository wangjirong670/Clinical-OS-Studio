import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiffViewer, type DiffViewMode } from '../../../components/DiffViewer';
import { AppStateProvider } from '../../../state/store';
import { makeCaseThreadKey } from '../../../state/types';
import type { BranchFile, PreviewDiffItem, PreviewResponse, VerifyReport } from '../../../transport/types';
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

function makePreview(report: VerifyReport | null, diffs: PreviewDiffItem[] = []): PreviewResponse {
  return {
    ok: true,
    preview: {
      branch_name: 'work/draft-20261218-100000-abcd',
      main_head: 'mh-1',
      branch_head: 'bh-1',
      merge_base: 'mh-1',
      has_conflicts: false,
      conflict_paths: [],
      diffs,
      verify_report: report ?? makeReport({ report_sha256: '' }),
    },
    report,
    proposal_draft: null,
    main_history: [],
    default_confirmed_by: '24402',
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

    // Also verify null report directly on VerifyReportPanel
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
    const mergeBtn = screen.getByRole('button', { name: /确认·留痕并合入/ });
    expect(mergeBtn).toBeDisabled();
    expect(mergeBtn).toHaveAttribute('data-locked', 'true');
  });

  it('renders UNVERIFIED with claims_stale notice and missing source details', () => {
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
        },
      ],
    });

    render(
      <VerifyReportPanel
        preview={makePreview(unverifiedReport).preview}
        report={unverifiedReport}
      />,
    );

    expect(screen.getByText(/既有校验主张已过期（claims_stale）/)).toBeInTheDocument();
    expect(screen.getByText('guidelines/missing.md')).toBeInTheDocument();
    expect(screen.getByText(/Source file not found/)).toBeInTheDocument();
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

    // Immediately visible WITHOUT clicking any expand toggle
    const excerptBlock = screen.getByTestId('pass-context-excerpt');
    expect(excerptBlock).toBeVisible();
    expect(within(excerptBlock).getByText(/糖化血红蛋白控制目标 < 7\.0%/)).toBeVisible();
    const anchorLine = excerptBlock.querySelector('[data-anchor-line="true"]');
    expect(anchorLine).not.toBeNull();
    expect(anchorLine?.textContent).toContain('> 12:');
  });
});

describe('S6 DiffViewer & end-of-turn edit card', () => {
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
