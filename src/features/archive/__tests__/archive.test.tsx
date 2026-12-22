import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RightDrawer } from '../../shell/RightDrawer';
import { VerifyReportPanel } from '../../review/VerifyReportPanel';
import { SourceObservationPanel } from '../SourceObservationPanel';
import {
  formatTimelineEntryForHis,
  TimelineLedgerPanel,
} from '../TimelineLedgerPanel';
import type { MainHistoryEntry, PreviewDetail, VerifyReport } from '../../../transport/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('M2 archive & right drawer', () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('sorts timeline by occurred_at ascending, separates dual timestamps, preserves superseded records with strikethrough and bidirectional highlight jump', async () => {
    const commitOld = 'aaaa111122223333444455556666777788889999';
    const commitCorr = 'bbbb111122223333444455556666777788889999';
    const commitVisit = 'cccc111122223333444455556666777788889999';

    const mainHistory: MainHistoryEntry[] = [
      {
        commit_oid: commitOld,
        parent_oids: [],
        subject: '初诊记录：体温 37.2',
        raw_message: '初诊记录：体温 37.2\n\nConfirmed-By: dr-wang\nConfirmed-At: 2026-12-10T09:05:00Z',
        trailers: {
          confirmed_by: 'dr-wang',
          confirmed_at: '2026-12-10T09:05:00Z',
          verified_report_sha256: 'rep-sha-old',
          verified_summary: '1/0/0',
          session_ref: 'sess-1',
        },
      },
      {
        commit_oid: commitCorr,
        parent_oids: [commitOld],
        subject: '红字冲正：体温应为 38.5',
        raw_message: `红字冲正：体温应为 38.5\n\nCorrects-Commit: ${commitOld}`,
        trailers: {
          confirmed_by: 'dr-wang',
          confirmed_at: '2026-12-11T10:30:00Z',
          verified_report_sha256: 'rep-sha-corr',
        },
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/ledgers/c1/timeline')) {
        // Deliberately unsorted event_timeline response; posting_timeline ordered by confirmed_at
        const unsortedEvents = [
          {
            commit_oid: commitVisit,
            subject: '复诊随访记录',
            kind: 'entry',
            occurred_at: '2026-12-12T08:00:00Z',
            confirmed_at: '2026-12-12T08:10:00Z',
            extra_trailers: [['X-Clinical-Encounter', 'follow-up']],
            effective: true,
            corrected_by: [],
            corrects_commit: null,
          },
          {
            commit_oid: commitOld,
            subject: '初诊记录：体温 37.2',
            kind: 'entry',
            occurred_at: '2026-12-10T09:00:00Z',
            confirmed_at: '2026-12-10T09:05:00Z',
            extra_trailers: [['X-Clinical-Encounter', 'outpatient']],
            effective: false,
            corrected_by: [commitCorr],
            corrects_commit: null,
          },
          {
            commit_oid: commitCorr,
            subject: '红字冲正：体温应为 38.5',
            kind: 'correction',
            occurred_at: '2026-12-11T10:00:00Z',
            confirmed_at: '2026-12-11T10:30:00Z',
            effective: true,
            corrected_by: [],
            corrects_commit: commitOld,
          },
        ];
        return jsonResponse({
          ok: true,
          ledger_id: 'c1',
          event_timeline: unsortedEvents,
          posting_timeline: [unsortedEvents[1], unsortedEvents[0], unsortedEvents[2]],
        });
      }
      if (url.endsWith(`/api/ledgers/c1/notes/${commitVisit}`)) {
        return jsonResponse({
          ok: true,
          commit_oid: commitVisit,
          report: {
            branch_head: 'bh-visit',
            generated_at: '2026-12-12T08:10:00Z',
            check_specs: [],
            results: [
              {
                spec_id: 'dose-1',
                kind: 'custom',
                checker: 'clinical_dose_unit',
                status: 'PASS',
                detail: 'weight_dose 校验通过：10 mg/kg × 50 kg = 500 mg',
              },
            ],
            pass_count: 1,
            unverified_count: 0,
            fail_count: 0,
            overall_status: 'PASS',
            claims_stale: false,
            report_sha256: 'note-sha-visit-123456',
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const onOpenCorrection = vi.fn();
    render(
      <TimelineLedgerPanel
        caseId="c1"
        mainHistory={mainHistory}
        onOpenMergeCorrection={onOpenCorrection}
      />,
    );

    const list = await screen.findByRole('list', { name: '正式病历时间线' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveAttribute('data-commit-oid', commitOld);
    expect(items[1]).toHaveAttribute('data-commit-oid', commitCorr);
    expect(items[2]).toHaveAttribute('data-commit-oid', commitVisit);

    // Dual timestamps separated
    expect(within(items[0]!).getByText('发生时间（业务）')).toBeInTheDocument();
    expect(within(items[0]!).getByText('2026-12-10T09:00:00Z')).toBeInTheDocument();
    expect(within(items[0]!).getByText('确认入账时间')).toBeInTheDocument();
    expect(within(items[0]!).getByText('2026-12-10T09:05:00Z')).toBeInTheDocument();

    // Superseded record preserved with strikethrough and no delete action
    const oldHeading = within(items[0]!).getByText('初诊记录：体温 37.2');
    expect(oldHeading.className).toContain('line-through');
    expect(within(items[0]!).getByText('已被冲正')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /删除/ })).not.toBeInTheDocument();

    // Bidirectional jump & highlight
    fireEvent.click(within(items[0]!).getByRole('button', { name: /查看冲正记录/ }));
    expect(items[1]).toHaveAttribute('data-highlighted', 'true');
    expect(items[0]).toHaveAttribute('data-highlighted', 'false');

    // Toggle to effective only, then jump back to superseded record auto-restores full audit view
    fireEvent.click(screen.getByRole('button', { name: '仅当前有效' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /查看被冲正记录/ }));
    await waitFor(() => {
      expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    });
    expect(screen.getByTestId(`timeline-entry-${commitOld}`)).toHaveAttribute('data-highlighted', 'true');

    // Secondary correction trigger on effective entry
    fireEvent.click(within(screen.getByTestId(`timeline-entry-${commitVisit}`)).getByRole('button', { name: '发起红字冲正' }));
    expect(onOpenCorrection).toHaveBeenCalledWith(commitVisit);

    // Load refs/notes/verify on demand and render custom clinical_dose_unit result
    fireEvent.click(within(screen.getByTestId(`timeline-entry-${commitVisit}`)).getByRole('button', { name: '查看验真报告' }));
    const notePanel = await screen.findByTestId(`verify-note-${commitVisit}`);
    expect(await within(notePanel).findByText('临床剂量与单位核对')).toBeInTheDocument();
    expect(within(notePanel).getByText(/weight_dose 校验通过/)).toBeInTheDocument();

    // Switch dual-axis to posting_timeline
    fireEvent.click(screen.getByRole('button', { name: '按过账时间' }));
    const postingItems = within(list).getAllByRole('listitem');
    expect(postingItems[1]).toHaveAttribute('data-commit-oid', commitVisit);
    expect(postingItems[2]).toHaveAttribute('data-commit-oid', commitCorr);
  });

  it('browses read-only main files without any edit controls and exports markdown with policy header template', async () => {
    (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__ = {
      exportHeaderTemplate: '<!-- CASE: {{case_id}} AT {{exported_at}} -->',
    };

    let exportedBlob: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURL = vi.fn((blob: Blob) => {
      exportedBlob = blob;
      return 'blob:mock-export';
    });
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/api/ledgers/case-42/timeline')) {
          return jsonResponse({ ok: true, ledger_id: 'case-42', event_timeline: [], posting_timeline: [] });
        }
        if (url.endsWith('/api/ledgers/case-42/branches/main/files')) {
          return jsonResponse({
            ok: true,
            branch: 'main',
            read_only: true,
            files: [
              { path: 'admission.md', bytes: 24, content: '# 入院记录\n主诉：发热 3 天' },
            ],
            proposal_draft: null,
          });
        }
        if (url.endsWith('/api/ledgers/case-42/export')) {
          return jsonResponse({
            ok: true,
            ledger_id: 'case-42',
            file_count: 1,
            filename: 'case-42-main.md',
            markdown: '# 入院记录\n主诉：发热 3 天',
          });
        }
        return jsonResponse({ ok: false }, 404);
      });

      render(<TimelineLedgerPanel caseId="case-42" mainHistory={[]} />);

      // Open read-only main browser
      const toggleBtn = await screen.findByRole('button', { name: /只读正式病历浏览/ });
      fireEvent.click(toggleBtn);
      const preview = await screen.findByTestId('readonly-main-preview');
      expect(preview).toHaveTextContent('主诉：发热 3 天');
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /保存|编辑/ })).not.toBeInTheDocument();

      // Trigger export
      fireEvent.click(screen.getByRole('button', { name: '导出正式病历' }));
      await waitFor(() => {
        expect(createObjectURL).toHaveBeenCalledTimes(1);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-export');
      });
      expect(exportedBlob).not.toBeNull();
      const exportedBlobContent = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(exportedBlob!);
      });
      expect(exportedBlobContent).toContain('<!-- CASE: case-42 AT ');
      expect(exportedBlobContent).toContain('# 入院记录');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { value: originalCreateObjectURL, configurable: true });
      Object.defineProperty(URL, 'revokeObjectURL', { value: originalRevokeObjectURL, configurable: true });
    }
  });

  it('renders 1-based source context lines with jump highlight and permanent observation non-green badge', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/sources/context')) {
        return jsonResponse({
          ok: true,
          rel_path: 'guidelines/htn.md',
          sha256: 'abc123sha256',
          encoding: 'utf-8',
          total_lines: 200,
          start_line: 10,
          end_line: 12,
          lines: [
            { line_number: 10, text: '收缩压控制参考' },
            { line_number: 11, text: '目标 < 140/90 mmHg' },
            { line_number: 12, text: '定期随访复测' },
          ],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <SourceObservationPanel
        caseId="c1"
        sourceFiles={['guidelines/htn.md']}
        jumpTarget={{ relPath: 'guidelines/htn.md', line: 11, requestId: 1 }}
        attachments={[
          {
            id: 'att-img-1',
            filename: 'lab-photo.png',
            contentType: 'image/png',
            bytes: 2048,
            messageRole: 'user',
          },
        ]}
      />,
    );

    const linesContainer = await screen.findByTestId('source-context-lines');
    const line11 = linesContainer.querySelector('[data-line-number="11"]');
    expect(line11).not.toBeNull();
    expect(line11).toHaveAttribute('data-highlighted', 'true');
    expect(line11?.textContent).toContain('目标 < 140/90 mmHg');

    // Audit metadata visible when expanded
    fireEvent.click(screen.getByText('文件校验信息'));
    expect(screen.getByText('abc123sha256')).toBeInTheDocument();

    // Permanent observation badge on header and every attachment card
    const badges = screen.getAllByText('仅作观察参考 · 非绿灯');
    expect(badges.length).toBeGreaterThanOrEqual(2);

    // Lightbox open & close
    fireEvent.click(screen.getByRole('button', { name: '放大预览 lab-photo.png' }));
    const dialog = await screen.findByRole('dialog', { name: '预览图片 lab-photo.png' });
    expect(within(dialog).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('switches RightDrawer across 3 tabs and triggers onInspectSource from VerifyReportPanel', () => {
    const onTabChange = vi.fn();
    const onInspectSource = vi.fn();
    const report: VerifyReport = {
      branch_head: 'bh-1',
      generated_at: '2026-12-18T10:00:00Z',
      check_specs: [],
      results: [
        {
          spec_id: 'spec-1',
          kind: 'verify_quote',
          status: 'PASS',
          source_rel_path: 'guidelines/dm.md',
          detail: 'Exact match',
          context_excerpt: '  11: 空腹血糖\n> 12: HbA1c < 7.0%\n  13: 复查',
        },
      ],
      pass_count: 1,
      unverified_count: 0,
      fail_count: 0,
      overall_status: 'PASS',
      claims_stale: false,
      report_sha256: 'sha-1',
    };
    const preview: PreviewDetail = {
      branch_name: 'work/draft-1',
      main_head: 'mh-1',
      branch_head: 'bh-1',
      merge_base: 'mh-1',
      has_conflicts: false,
      conflict_paths: [],
      diffs: [],
      verify_report: report,
    };

    render(
      <RightDrawer
        open={true}
        onClose={vi.fn()}
        onTabChange={onTabChange}
        reviewContent={
          <VerifyReportPanel
            preview={preview}
            report={report}
            onInspectSource={onInspectSource}
          />
        }
        timelineContent={<div>时间线内容占位</div>}
        sourcesContent={<div>真源内容占位</div>}
        extraCards={<div>专科扩展卡片</div>}
      />,
    );

    expect(screen.getByText('专科扩展卡片')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看真源全文' }));
    expect(onInspectSource).toHaveBeenCalledWith('guidelines/dm.md', 12);

    fireEvent.click(screen.getByRole('tab', { name: '时间线与账本' }));
    expect(onTabChange).toHaveBeenCalledWith('timeline');
    expect(screen.getByText('时间线内容占位')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '真源与观察' }));
    expect(onTabChange).toHaveBeenCalledWith('sources');
    expect(screen.getByText('真源内容占位')).toBeInTheDocument();
  });

  it('guards end_line=0 out-of-range source context without rendering L10-L0 and shows hint', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        rel_path: 'guidelines/empty-tail.md',
        sha256: 'sha-oob',
        encoding: 'utf-8',
        total_lines: 5,
        start_line: 10,
        end_line: 0,
        lines: [],
        hint: '有效行号区间为 1..=5',
      }),
    );

    render(
      <SourceObservationPanel
        caseId="case-1"
        baseUrl="http://127.0.0.1:3000"
        sourceFiles={['guidelines/empty-tail.md']}
        attachments={[]}
      />,
    );

    expect(await screen.findByText('无匹配行 / 共 5 行')).toBeInTheDocument();
    expect(screen.queryByText(/第 10–0 行/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('有效行号区间为 1..=5');
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled();
  });

  it('formats HIS clinical summary deterministically and copies it to clipboard from timeline card', async () => {
    const commitOid = 'dddd111122223333444455556666777788889999';
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    try {
      const entry = {
        commit_oid: commitOid,
        subject: '骨科随访复诊：左股骨颈术后 6 周复查 X 线对位良好',
        kind: 'entry' as const,
        occurred_at: '2026-12-22T09:30:00+08:00',
        confirmed_at: '2026-12-22T09:45:00+08:00',
        confirmed_by: 'dr.wang',
        verified_summary: 'PASS (2 pass)',
        corrects_commit: null,
        corrected_by: [],
        effective: true,
        extra_trailers: [['X-Clinical-Encounter', 'follow-up']] as Array<[string, string]>,
      };

      const formatted = formatTimelineEntryForHis(entry, { caseId: 'case-ortho-01' });
      expect(formatted).toContain('【常规诊疗 · 随访复诊】骨科随访复诊：左股骨颈术后 6 周复查 X 线对位良好');
      expect(formatted).toContain('病例编号：case-ortho-01');
      expect(formatted).toContain('发生时间（业务）：2026-12-22T09:30:00+08:00');
      expect(formatted).toContain('确认入账时间：2026-12-22T09:45:00+08:00（确认人：dr.wang）');
      expect(formatted).toContain('确定性验真：PASS (2 pass)');
      expect(formatted).toContain('留痕锚点：dddd1111');

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        if (String(input).endsWith('/api/ledgers/case-ortho-01/timeline')) {
          return jsonResponse({
            ok: true,
            ledger_id: 'case-ortho-01',
            event_timeline: [entry],
            posting_timeline: [entry],
          });
        }
        return jsonResponse({ ok: false }, 404);
      });

      render(<TimelineLedgerPanel caseId="case-ortho-01" mainHistory={[]} />);
      const copyBtn = await screen.findByTestId(`copy-summary-${commitOid}`);
      fireEvent.click(copyBtn);

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      expect(writeText).toHaveBeenCalledWith(formatted);
      expect(await screen.findByText('已复制摘要')).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
    }
  });
});
