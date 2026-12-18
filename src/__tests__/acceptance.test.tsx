import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  MIN_TEXT_CONTRAST_RATIO,
  contrastRatio,
  validateSemanticPalette,
} from '../config/theme';
import { AppStateProvider, useActiveThread } from '../state/store';
import { makeCaseThreadKey } from '../state/types';
import type { PreviewResponse, VerifyReport } from '../transport/types';
import { ChatStream } from '../features/chat/ChatStream';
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
        return jsonResponse({ ok: true, branch: 'work/draft-20261218-100000-abcd', read_only: false, files: [], proposal_draft: null });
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
      main_monotonicity: { current_main: 'mh-1', last_known_main: 'mh-1', status: 'ok' },
    };

    const caseConverged = {
      case_id: 'case-1',
      name: '张某某',
      main_head: 'merge-oid-100',
      branches: [{ name: 'main', full_ref: 'refs/heads/main', head_oid: 'merge-oid-100', is_main: true }],
      stale_locks: [],
      main_monotonicity: { current_main: 'merge-oid-100', last_known_main: 'merge-oid-100', status: 'ok' },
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
    expect(await screen.findByText('尚未连接到 Clinical-OS 服务')).toBeInTheDocument();
  });

  it('audits real tokens.css hex values for WCAG AA contrast and prefers-reduced-motion support', () => {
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
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)');

    const extractTokenHex = (varName: string): string => {
      const re = new RegExp(`${varName}\\s*:\\s*(#[0-9a-fA-F]{3,6})`, 'm');
      const match = re.exec(tokensCss);
      if (!match?.[1]) {
        throw new Error(`Missing hex token ${varName} in tokens.css`);
      }
      return match[1];
    };

    const bgCanvas = extractTokenHex('--bg-canvas');
    const surfaceComposer = extractTokenHex('--surface-composer');
    const inkPrimary = extractTokenHex('--ink-primary');
    const inkSecondary = extractTokenHex('--ink-secondary');
    const inkMuted = extractTokenHex('--ink-muted');
    const colorPass = extractTokenHex('--color-pass');
    const colorUnverified = extractTokenHex('--color-unverified');
    const colorFail = extractTokenHex('--color-fail');
    const colorPure = extractTokenHex('--color-pure');

    // Audit text contrast on both paper canvas (#F6F6F5) and floating composer (#FFFFFF)
    for (const surface of [bgCanvas, surfaceComposer]) {
      expect(contrastRatio(inkPrimary, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(inkSecondary, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);
      expect(contrastRatio(inkMuted, surface)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST_RATIO);

      const validation = validateSemanticPalette({
        background: surface,
        pass: colorPass,
        unverified: colorUnverified,
        fail: colorFail,
        pureClinical: colorPure,
      });
      expect(validation.valid).toBe(true);
      expect(validation.errors).toEqual([]);
    }
  });
});
