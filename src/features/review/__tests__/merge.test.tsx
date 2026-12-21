import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppStateProvider, useActiveThread } from '../../../state/store';
import { makeCaseThreadKey } from '../../../state/types';
import type { MainHistoryEntry, PreviewResponse, VerifyReport } from '../../../transport/types';
import { ChatStream } from '../../chat/ChatStream';
import { ConfirmMergeModal, isValidOccurredAt } from '../ConfirmMergeModal';
import { ReviewPanel } from '../ReviewPanel';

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

function makePreview(overrides: {
  report?: VerifyReport | null;
  branchHead?: string;
  mainHead?: string;
  kind?: string;
  summary?: string;
  mainHistory?: MainHistoryEntry[];
} = {}): PreviewResponse {
  const branchHead = overrides.branchHead ?? 'bh-1';
  const mainHead = overrides.mainHead ?? 'mh-1';
  const report =
    overrides.report === undefined
      ? makeReport({ branch_head: branchHead })
      : overrides.report;

  return {
    ok: true,
    preview: {
      branch_name: 'work/draft-20261218-100000-abcd',
      main_head: mainHead,
      branch_head: branchHead,
      merge_base: mainHead,
      has_conflicts: false,
      conflict_paths: [],
      diffs: [
        {
          path: 'visit.md',
          kind: 'modified',
          is_binary: false,
          unified_diff: ' # 复诊\n-旧文本\n+新文本\n',
        },
      ],
      verify_report: report ?? makeReport({ branch_head: branchHead, report_sha256: '' }),
    },
    report,
    proposal_draft: {
      kind: overrides.kind ?? 'entry',
      occurred_at: '2026-12-18T10:15:00Z',
      summary: overrides.summary ?? '术后 6 个月门诊复查记录',
    },
    main_history:
      overrides.mainHistory ?? [
        {
          commit_oid: 'mh-1234567890',
          parent_oids: [],
          raw_message: '首诊记录',
          subject: '首诊入院记录',
          trailers: { occurred_at: '2026-12-01' },
        },
      ],
    default_confirmed_by: 'dr-zhang',
    default_occurred_at: '2026-12-18T10:15:00Z',
  };
}

function ReviewWithChat({
  caseId = 'c1',
  branchName = 'work/draft-1',
  refreshNonce = 0,
}: {
  caseId?: string;
  branchName?: string;
  refreshNonce?: number;
}) {
  const activeThread = useActiveThread();
  return (
    <div>
      <ReviewPanel
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId={caseId}
        branchName={branchName}
        refreshNonce={refreshNonce}
      />
      <ChatStream
        threadKey={activeThread.key}
        messages={activeThread.messages}
        caseName="张某某"
        activeBranch={branchName}
      />
    </div>
  );
}

describe('S7 inline draft editing + ConfirmMergeModal + system_receipt', () => {
  it('validates occurred_at strictly against YYYY-MM-DD and RFC3339', () => {
    expect(isValidOccurredAt('2026-12-18')).toBe(true);
    expect(isValidOccurredAt('2026-12-18T10:15:00Z')).toBe(true);
    expect(isValidOccurredAt('2026-12-18T10:15:00+08:00')).toBe(true);
    expect(isValidOccurredAt('2026-02-30')).toBe(false);
    expect(isValidOccurredAt('2026-12-18T10:15:00')).toBe(false);
    expect(isValidOccurredAt('yesterday')).toBe(false);
    expect(isValidOccurredAt('')).toBe(false);
  });

  it('physically prevents FAIL and LOCKED_UNKNOWN from opening merge modal', async () => {
    const failReport = makeReport({ pass_count: 0, fail_count: 1, overall_status: 'FAIL' });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview({ report: failReport }));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      return jsonResponse({ ok: false }, 404);
    });

    const { rerender } = render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" refreshNonce={0} />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeDisabled());
    expect(openBtn).toHaveAttribute('data-locked', 'true');
    fireEvent.click(openBtn);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview({ report: null }));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      return jsonResponse({ ok: false }, 404);
    });

    rerender(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" refreshNonce={1} />
      </AppStateProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toHaveAttribute('data-locked', 'true');
    });
  });

  it('enforces tuple-bound UNVERIFIED checkbox, shows inline reasons, resets on tuple change, and submits acknowledge_unverified=true', async () => {
    const yellowReport1 = makeReport({
      branch_head: 'bh-1',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-yellow-1',
      results: [
        {
          spec_id: 'u-1',
          kind: 'verify_quote',
          status: 'UNVERIFIED',
          source_rel_path: 'guidelines/old.md',
          detail: '源文档哈希已变动',
        },
      ],
    });
    const yellowReport2 = makeReport({
      branch_head: 'bh-2',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-yellow-2',
      claims_stale: true,
    });

    let currentPreview = makePreview({ branchHead: 'bh-1', report: yellowReport1 });
    let mergeBodySent: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(currentPreview);
      if (url.includes('/files')) {
        return jsonResponse({
          ok: true,
          branch: 'work/b1',
          read_only: false,
          files: [{ path: 'visit.md', size: 10, content: '# 复诊\n新文本\n' }],
          proposal_draft: null,
        });
      }
      if (url.endsWith('/merge')) {
        mergeBodySent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          outcome: {
            branch_deleted: true,
            merge_commit_oid: 'merge-oid-99',
            merged_branch_oid: 'bh-2',
            previous_main_oid: 'mh-1',
            report: yellowReport2,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', 'sess-1')}>
        <ReviewWithChat branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    // Inline reasons displayed inside modal
    expect(within(dialog).getByTestId('modal-unverified-reasons')).toHaveTextContent('源文档哈希已变动');

    const checkbox = within(dialog).getByRole('checkbox', {
      name: '我已知晓上述未核验项并承担临床复核责任',
    });
    const submitBtn = within(dialog).getByRole('button', { name: '确认·留痕并合入' });

    expect(checkbox).not.toBeChecked();
    expect(submitBtn).toBeDisabled();

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(submitBtn).toBeEnabled();

    currentPreview = makePreview({ branchHead: 'bh-2', report: yellowReport2 });
    fireEvent.click(screen.getByRole('button', { name: '刷新审阅预览' }));

    await waitFor(() => {
      expect(checkbox).not.toBeChecked();
      expect(submitBtn).toBeDisabled();
      expect(within(dialog).getByTestId('modal-unverified-reasons')).toHaveTextContent('核验快照已过期');
    });

    fireEvent.click(checkbox);
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => expect(mergeBodySent).not.toBeNull());
    expect(mergeBodySent).toMatchObject({
      expected_branch_head: 'bh-2',
      expected_main_head: 'mh-1',
      acknowledge_unverified: true,
    });
  });

  it('allows PURE_CLINICAL direct confirmation without checkbox ceremony', async () => {
    const pureReport = makeReport({
      pass_count: 0,
      unverified_count: 0,
      fail_count: 0,
      overall_status: 'UNVERIFIED',
      claims_stale: false,
    });
    const captured: { mergeBody: Record<string, unknown> | null } = { mergeBody: null };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview({ report: pureReport }));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      if (url.endsWith('/merge')) {
        captured.mergeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          outcome: {
            branch_deleted: false,
            merge_commit_oid: 'merge-pure-1',
            merged_branch_oid: 'bh-1',
            previous_main_oid: 'mh-1',
            report: pureReport,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewWithChat branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).queryByRole('checkbox', {
        name: '我已知晓上述未核验项并承担临床复核责任',
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '确认·留痕并合入' }));

    await waitFor(() => expect(captured.mergeBody).not.toBeNull());
    expect(captured.mergeBody?.acknowledge_unverified).toBeUndefined();
  });

  it('supports PASS compact one-click merge, optional body, de-jargoned labels, and full audit receipt fields', async () => {
    const passReport = makeReport({ pass_count: 1, overall_status: 'PASS' });
    let mergeBodySent: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview({ report: passReport }));
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      if (url.endsWith('/merge')) {
        mergeBodySent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          outcome: {
            branch_deleted: true,
            merge_commit_oid: 'merge-pass-oid-777',
            merged_branch_oid: 'bh-1',
            previous_main_oid: 'mh-1',
            report: passReport,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', 'sess-p')}>
        <ReviewWithChat branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(openBtn);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('术后 6 个月门诊复查记录')).toBeInTheDocument();
    expect(within(dialog).queryByText(/\(entry\)/)).not.toBeInTheDocument();

    // Expand to verify de-jargoned labels, optional encounter trailer, and optional body
    fireEvent.click(within(dialog).getByRole('button', { name: '微调信息' }));
    expect(within(dialog).queryByText(/Clinical-Kind/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Occurred-At/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Confirmed-By/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/\(Subject\)/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByLabelText('就诊类型'));
    const encounterListbox = await screen.findByRole('listbox');
    fireEvent.click(within(encounterListbox).getByRole('option', { name: '门诊（outpatient）' }));
    fireEvent.change(within(dialog).getByLabelText('补充说明'), {
      target: { value: '门诊复查无特殊不适' },
    });

    // Invalid occurred_at blocks submit
    const occurredInput = within(dialog).getByLabelText('发生时间');
    fireEvent.change(occurredInput, { target: { value: 'not-a-date' } });
    expect(within(dialog).getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();
    fireEvent.change(occurredInput, { target: { value: '2026-12-18T10:15:00+08:00' } });

    const form = dialog.querySelector('form')!;
    fireEvent.submit(form);

    await waitFor(() => expect(mergeBodySent).not.toBeNull());
    expect(mergeBodySent).toMatchObject({
      expected_branch_head: 'bh-1',
      expected_main_head: 'mh-1',
      kind: 'entry',
      subject: '术后 6 个月门诊复查记录',
      body: '门诊复查无特殊不适',
      occurred_at: '2026-12-18T10:15:00+08:00',
      session_ref: 'sess-p',
      extra_trailers: [['X-Clinical-Encounter', 'outpatient']],
      delete_branch: true,
    });

    const receipt = await screen.findByTestId('system-receipt-card');
    expect(within(receipt).getByText('已确认·留痕')).toBeInTheDocument();
    expect(within(receipt).getByText('术后 6 个月门诊复查记录')).toBeInTheDocument();
    expect(screen.queryByTestId('audit-credentials-panel')).not.toBeInTheDocument();

    fireEvent.click(within(receipt).getByRole('button', { name: '审计凭证' }));
    const auditPanel = screen.getByTestId('audit-credentials-panel');
    expect(within(auditPanel).getByText('merge-pass-oid-777')).toBeInTheDocument();
    expect(within(auditPanel).getByText('rep-sha-1')).toBeInTheDocument();
    expect(within(auditPanel).getByText('sess-p')).toBeInTheDocument();
    expect(within(auditPanel).getByText(/PASS \(pass=1, unverified=0, fail=0\)/)).toBeInTheDocument();
  });

  it('requires corrects_commit from main_history with human-friendly label and blocks empty history', async () => {
    const passReport = makeReport({ pass_count: 1, overall_status: 'PASS' });
    const captured: { mergeBody: Record<string, unknown> | null } = { mergeBody: null };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        return jsonResponse(makePreview({ report: passReport, kind: 'correction' }));
      }
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      if (url.endsWith('/merge')) {
        captured.mergeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          outcome: {
            branch_deleted: false,
            merge_commit_oid: 'merge-corr-1',
            merged_branch_oid: 'bh-1',
            previous_main_oid: 'mh-1',
            report: passReport,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { unmount } = render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    const submitBtn = within(dialog).getByRole('button', { name: '确认·留痕并合入' });
    expect(submitBtn).toBeDisabled();

    const select = within(dialog).getByLabelText('被冲正历史记录');
    fireEvent.click(select);
    const historyListbox = await screen.findByRole('listbox');
    const targetOption = within(historyListbox).getByRole('option', {
      name: /2026-12-01 · 首诊入院记录（mh-12345）/,
    });
    expect(targetOption).toBeInTheDocument();
    fireEvent.click(targetOption);
    // Slot 2 gate: correction requires non-empty objective body
    expect(submitBtn).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('冲正依据'), {
      target: { value: '检验科复核确认原体温录入笔误' },
    });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);
    await waitFor(() => expect(captured.mergeBody).not.toBeNull());
    expect(captured.mergeBody?.kind).toBe('correction');
    expect(captured.mergeBody?.corrects_commit).toBe('mh-1234567890');
    expect(captured.mergeBody?.body).toBe('检验科复核确认原体温录入笔误');
    unmount();

    // HTTP 403 policy_denied displays backend policy gate error clearly
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('/merge')) {
        return jsonResponse(
          { ok: false, code: 'policy_denied', error: '策略门禁阻断：就诊类型值非法' },
          403,
        );
      }
      return jsonResponse({ ok: false }, 404);
    });
    const policyModal = render(
      <ConfirmMergeModal
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/b1"
        sessionId={null}
        preview={makePreview({ report: passReport, kind: 'entry' })}
        ackBinding={null}
        isStreamingOnBranch={false}
        onAckChange={() => {}}
        onPatchReport={() => {}}
        onRefreshPreview={() => {}}
        onMergeSucceeded={() => {}}
        onClose={() => {}}
      />,
    );
    fireEvent.click(within(policyModal.container).getByRole('button', { name: '确认·留痕并合入' }));
    expect(await screen.findByText('策略门禁阻断：就诊类型值非法')).toBeInTheDocument();
    policyModal.unmount();

    // Empty main_history blocks correction submit with clear message
    render(
      <ConfirmMergeModal
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/b1"
        sessionId={null}
        preview={makePreview({ report: passReport, kind: 'correction', mainHistory: [] })}
        ackBinding={null}
        isStreamingOnBranch={false}
        onAckChange={() => {}}
        onPatchReport={() => {}}
        onRefreshPreview={() => {}}
        onMergeSucceeded={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('当前尚无正式记录可供冲正')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();
  });

  it('handles 422 immediate lock, 428 fallback with and without report refresh', async () => {
    const passReport = makeReport({ pass_count: 1, overall_status: 'PASS' });
    const failReport = makeReport({ pass_count: 0, fail_count: 1, overall_status: 'FAIL', report_sha256: 'sha-fail-422' });
    const yellowReport = makeReport({ pass_count: 0, unverified_count: 1, overall_status: 'UNVERIFIED', report_sha256: 'sha-428' });

    let mergeAttempts = 0;
    let previewCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        previewCalls += 1;
        return jsonResponse(makePreview({ report: passReport }));
      }
      if (url.includes('/files')) return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      if (url.endsWith('/merge')) {
        mergeAttempts += 1;
        if (mergeAttempts === 1) {
          // 428 WITHOUT report -> MUST trigger onRefreshPreview
          return jsonResponse(
            {
              ok: false,
              code: 'unverified_requires_ack',
              error: '源文档已变更，需知情确认',
            },
            428,
          );
        }
        if (mergeAttempts === 2) {
          return jsonResponse(
            {
              ok: false,
              code: 'unverified_requires_ack',
              error: '源文档已变更，需知情确认',
              report: yellowReport,
            },
            428,
          );
        }
        return jsonResponse(
          {
            ok: false,
            code: 'verification_failed_blocked',
            error: '引文校验失败，已硬阻断',
            report: failReport,
          },
          422,
        );
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    const submitBtn = within(dialog).getByRole('button', { name: '确认·留痕并合入' });

    // First submit: 428 without report triggers preview refresh
    fireEvent.click(submitBtn);
    await waitFor(() => expect(previewCalls).toBe(2));

    // Second submit: 428 with report falls back to yellow checkbox
    fireEvent.click(submitBtn);
    const checkbox = await within(dialog).findByRole('checkbox', {
      name: '我已知晓上述未核验项并承担临床复核责任',
    });
    expect(checkbox).not.toBeChecked();
    expect(submitBtn).toBeDisabled();

    // Check and submit -> hits 422 -> locks immediately with data-locked="true"
    fireEvent.click(checkbox);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(within(dialog).getByText(/引文校验失败，已硬阻断/)).toBeInTheDocument();
      expect(submitBtn).toBeDisabled();
      expect(submitBtn).toHaveAttribute('data-locked', 'true');
    });
  });

  it('syncs untouched prefilled fields when preview updates while modal stays open', () => {
    const { rerender } = render(
      <ConfirmMergeModal
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/b1"
        sessionId={null}
        preview={makePreview({ summary: '旧标题' })}
        ackBinding={null}
        isStreamingOnBranch={false}
        onAckChange={() => {}}
        onPatchReport={() => {}}
        onRefreshPreview={() => {}}
        onMergeSucceeded={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('旧标题')).toBeInTheDocument();

    rerender(
      <ConfirmMergeModal
        open={true}
        baseUrl="http://127.0.0.1:3000"
        caseId="c1"
        branchName="work/b1"
        sessionId={null}
        preview={makePreview({ branchHead: 'bh-new', summary: '更新后的标题' })}
        ackBinding={null}
        isStreamingOnBranch={false}
        onAckChange={() => {}}
        onPatchReport={() => {}}
        onRefreshPreview={() => {}}
        onMergeSucceeded={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('更新后的标题')).toBeInTheDocument();
  });

  it('saves inline free Markdown edit via writeBranchFile, invalidates old ack, and refreshes preview', async () => {
    const yellowReport = makeReport({
      branch_head: 'bh-1',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-y1',
    });
    const updatedReport = makeReport({
      branch_head: 'bh-2',
      pass_count: 0,
      unverified_count: 1,
      overall_status: 'UNVERIFIED',
      report_sha256: 'sha-y2',
    });

    let branchContent = '# 复诊\n新文本\n';
    let branchHead = 'bh-1';
    let previewCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/preview')) {
        previewCalls += 1;
        return jsonResponse(
          makePreview({
            branchHead,
            report: branchHead === 'bh-2' ? updatedReport : yellowReport,
          }),
        );
      }
      if (url.includes('/branches/main/files')) {
        return jsonResponse({
          ok: true,
          branch: 'main',
          read_only: true,
          files: [{ path: 'visit.md', size: 10, content: '# 复诊\n旧文本\n' }],
          proposal_draft: null,
        });
      }
      if (url.includes('/files') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { path: string; content: string };
        branchContent = body.content;
        branchHead = 'bh-2';
        return jsonResponse({ ok: true, branch: 'work/b1', new_head_oid: 'bh-2' });
      }
      if (url.includes('/files')) {
        return jsonResponse({
          ok: true,
          branch: 'work/b1',
          read_only: false,
          files: [{ path: 'visit.md', size: branchContent.length, content: branchContent }],
          proposal_draft: null,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel open={true} baseUrl="http://127.0.0.1:3000" caseId="c1" branchName="work/b1" />
      </AppStateProvider>,
    );

    const editBtn = await screen.findByRole('button', { name: '编辑草稿' });
    fireEvent.click(editBtn);

    const textarea = screen.getByLabelText('编辑草稿 visit.md');
    fireEvent.change(textarea, { target: { value: '# 复诊\n手工微调后的完整记录\n' } });
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));

    await waitFor(() => {
      expect(screen.queryByLabelText('编辑草稿 visit.md')).not.toBeInTheDocument();
      expect(previewCalls).toBeGreaterThanOrEqual(2);
    });
    expect(branchContent).toBe('# 复诊\n手工微调后的完整记录\n');
  });

  it('prefills correction kind and corrects_commit from pendingCorrectionOid and clears on cancel', async () => {
    const onClear = vi.fn();
    const targetOid = 'mh-1234567890';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/preview')) return jsonResponse(makePreview());
      if (url.includes('/files')) {
        return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <AppStateProvider initialThreadKey={makeCaseThreadKey('c1', 'work/b1', null)}>
        <ReviewPanel
          open={true}
          baseUrl="http://127.0.0.1:3000"
          caseId="c1"
          branchName="work/b1"
          pendingCorrectionOid={targetOid}
          onClearPendingCorrection={onClear}
        />
      </AppStateProvider>,
    );

    const banner = await screen.findByTestId('pending-correction-banner');
    expect(banner).toHaveTextContent('mh-12345');

    const openBtn = await screen.findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(openBtn).toBeEnabled());
    fireEvent.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('临床记录类型')).toHaveTextContent('红字冲正');
    expect(within(dialog).getByLabelText('被冲正历史记录')).toHaveTextContent(targetOid.slice(0, 8));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
