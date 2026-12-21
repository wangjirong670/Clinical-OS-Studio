import '@testing-library/jest-dom/vitest';
import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../App';
import {
  BASE_URL_STORAGE_KEY,
  DRAWER_WIDTH_STORAGE_KEY,
  getStoredBaseUrlOverride,
} from '../../../config/connection';

const mockInvoke = vi.fn();
const mockDialogOpen = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockHealth(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    abi_version: '0.1.0',
    provider: 'mock',
    model: 'mock-clinical-v1',
    base_url: 'http://127.0.0.1:3000',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    auto_compact_percent: 80,
    input_modalities: ['text'],
    ...overrides,
  };
}

function makeMockProviderConfig(overrides: Record<string, unknown> = {}) {
  return {
    has_api_key: true,
    api_key_source: 'env',
    provider: 'mock',
    base_url: 'http://127.0.0.1:3000',
    model: 'mock-clinical-v1',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    max_tokens: 4096,
    auto_compact_percent: 80,
    input_modalities: ['text'],
    persisted: false,
    model_profiles: [],
    ...overrides,
  };
}

const SAMPLE_CASES = [
  {
    ledger_id: 'case-zhang',
    name: '张某某',
    main_head: 'oid-main-1',
    branches: [
      {
        name: 'main',
        full_ref: 'refs/heads/main',
        head_oid: 'oid-main-1',
        is_main: true,
      },
      {
        name: 'work/draft-20261218-183000-a1b2',
        full_ref: 'refs/heads/work/draft-20261218-183000-a1b2',
        head_oid: 'oid-work-1',
      },
    ],
    stale_locks: [],
    main_monotonicity: {
      current_main: 'oid-main-1',
      last_known_main: 'oid-main-1',
      status: 'monotonic' as const,
    },
  },
  {
    ledger_id: 'case-li',
    name: '李某某',
    main_head: 'oid-main-2',
    branches: [
      {
        name: 'main',
        full_ref: 'refs/heads/main',
        head_oid: 'oid-main-2',
        is_main: true,
      },
    ],
    stale_locks: [],
    main_monotonicity: {
      current_main: 'oid-main-2',
      last_known_main: 'oid-main-2',
      status: 'monotonic' as const,
    },
  },
];

describe('S3 AppShell & ConnectionCard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    mockInvoke.mockReset();
    mockDialogOpen.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('renders connection card with non-localhost http:// warning when backend is unreachable or incompatible', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          provider: 'mock',
        }),
      );

    render(<App />);

    expect(await screen.findByText('连接模型服务')).toBeInTheDocument();
    expect(screen.getByText('clinical-os serve --port 3000')).toBeInTheDocument();

    const urlInput = screen.getByLabelText('服务地址');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(urlInput, { target: { value: 'http://192.168.10.25:3000' } });
    expect(screen.getByRole('alert')).toHaveTextContent('非本机明文 http://');

    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));

    expect(await screen.findByText(/核心版本不兼容/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renders 3-column shell with neutral connection dot, hides raw branch names by default, and toggles right drawer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth());
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig());
      }
      if (url.endsWith('/api/ledgers')) {
        return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[0],
            main_files: [{ blob_oid: 'b1', path: 'admission.md' }],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: ['scratch-1'] });
      }
      if (url.includes('/api/sessions?ledger_id=case-zhang')) {
        return jsonResponse({ ok: true, sessions: ['case-sess-1'] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: /新会话/ })).toBeInTheDocument();

    // Neutral ink dot instead of clinical green --color-pass
    const connDot = screen.getByTestId('sidebar-connection-dot');
    expect(connDot).toHaveStyle({ backgroundColor: 'var(--ink-secondary)' });

    // Right drawer is collapsed by default
    expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();

    const reviewButton = screen.getByRole('button', { name: '审阅' });
    expect(reviewButton).toBeDisabled();

    // Select a case
    fireEvent.click(screen.getByRole('button', { name: '张某某' }));

    // Friendly draft capsule hides raw git prefix by default
    const capsule = await screen.findByRole('button', { name: /草稿 · 18:30/ });
    expect(capsule).toHaveAttribute('title', 'work/draft-20261218-183000-a1b2');
    expect(screen.queryByText('work/draft-20261218-183000-a1b2')).not.toBeInTheDocument();

    // Opening dropdown still hides raw branch names until secondary "高级" toggle is clicked
    fireEvent.click(capsule);
    expect(screen.queryByText('work/draft-20261218-183000-a1b2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '高级' }));
    expect(screen.getByText('work/draft-20261218-183000-a1b2')).toBeInTheDocument();

    // Close dropdown and test drawer toggle
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(reviewButton).toBeEnabled();
    fireEvent.click(reviewButton);

    const drawer = await screen.findByLabelText('审阅抽屉');
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByRole('heading', { name: '审阅' })).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '关闭审阅抽屉' }));
    expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();
  });

  it('surfaces external_rewrite_detected and stale_locks warnings non-blockingly', async () => {
    const alertedCase = {
      ...SAMPLE_CASES[0]!,
      stale_locks: [
        {
          path: '.git/refs/heads/main.lock',
          age_secs: 720,
          guidance: '若确认无其他进程运行，可手动检查并清理该锁文件',
        },
      ],
      main_monotonicity: {
        status: 'external_rewrite_detected' as const,
        last_known_main: 'oid-old',
        current_main: 'oid-new',
        warning: 'main 引用历史发生回退',
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [alertedCase] });
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({ ok: true, ledger: { ...alertedCase, main_files: [], main_history: [] } });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));

    const rewriteBanner = await screen.findByTestId('external-rewrite-warning');
    expect(rewriteBanner).toHaveTextContent('检测到正式病历可能被外部程序改写');
    expect(rewriteBanner).toHaveTextContent('main 引用历史发生回退');

    const lockBanner = screen.getByTestId('stale-locks-warning');
    expect(lockBanner).toHaveTextContent('.git/refs/heads/main.lock');
    expect(lockBanner).toHaveTextContent('若确认无其他进程运行');

    // Non-blocking: review button remains enabled
    expect(screen.getByRole('button', { name: '审阅' })).toBeEnabled();
  });

  it('supports starting a new draft from sidebar and deleting an abandoned draft branch with confirmation', async () => {
    let deleteCalled = false;
    let createCalled = false;
    let currentBranches = [...SAMPLE_CASES[0]!.branches];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.endsWith('/api/ledgers/case-zhang/branches') && method === 'POST') {
        createCalled = true;
        const body = JSON.parse(String(init?.body)) as { name: string };
        const created = { name: body.name, full_ref: `refs/heads/${body.name}`, head_oid: 'oid-new-draft' };
        currentBranches = [...currentBranches, created];
        return jsonResponse({ ok: true, branch: created }, 201);
      }
      if (url.includes('/api/ledgers/case-zhang/branches/') && method === 'DELETE') {
        deleteCalled = true;
        currentBranches = currentBranches.filter((b) => b.name !== 'work/draft-20261218-183000-a1b2');
        return jsonResponse({ ok: true, ledger_id: 'case-zhang', branch: 'work/draft-20261218-183000-a1b2', deleted: true });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...SAMPLE_CASES[0], branches: currentBranches, main_files: [], main_history: [] },
        });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));

    // Start new draft from sidebar
    const newDraftBtn = await screen.findByRole('button', { name: '开新草稿对话' });
    fireEvent.click(newDraftBtn);
    await waitFor(() => expect(createCalled).toBe(true));

    // Delete abandoned draft branch via BranchSwitcher with 2-step confirm
    const capsule = await screen.findByRole('button', { name: /草稿 · / });
    fireEvent.click(capsule);

    const dialog = await screen.findByRole('dialog', { name: '草稿分支切换' });
    // main branch has NO delete button
    expect(within(dialog).queryByRole('button', { name: '删除草稿 正式病历' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '删除草稿 草稿 · 18:30' }));
    expect(deleteCalled).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));

    await waitFor(() => expect(deleteCalled).toBe(true));
  });

  it('shows non-blocking read-only notice with local config guidance when non-mock provider has_api_key is false', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(
          makeMockHealth({
            provider: 'openai_chat',
            model: 'gpt-4o',
            model_display_name: 'GPT-4o',
          }),
        );
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(
          makeMockProviderConfig({
            provider: 'openai_chat',
            model: 'gpt-4o',
            has_api_key: false,
            api_key_source: 'missing',
          }),
        );
      }
      if (url.endsWith('/api/ledgers')) {
        return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[0],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.includes('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('未配置 API Key');
    expect(banner).toHaveTextContent('只读浏览模式');
    expect(banner).toHaveTextContent('环境变量');

    fireEvent.click(screen.getByRole('button', { name: '张某某' }));
    const reviewButton = await screen.findByRole('button', { name: '审阅' });
    await waitFor(() => expect(reviewButton).toBeEnabled());

    fireEvent.click(reviewButton);
    expect(await screen.findByLabelText('审阅抽屉')).toBeInTheDocument();
  });

  it('renders cases and unassigned sessions from API with Probe D scopes and zero clinical localStorage writes', async () => {
    const requestedUrls: string[] = [];
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth());
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig());
      }
      if (url.endsWith('/api/ledgers')) {
        return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: ['scratch-alpha'] });
      }
      if (url.endsWith('/api/sessions/scratch-alpha')) {
        return jsonResponse({
          ok: true,
          session_id: 'scratch-alpha',
          records: [
            { type: 'session_meta', session_id: 'scratch-alpha', model: 'mock', created_at: '2026-12-18T10:00:00Z' },
            { type: 'user_msg', content: '心衰指南利尿剂起始剂量', timestamp: '2026-12-18T10:00:01Z' },
          ],
          parse_errors: 0,
        });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[0],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2')) {
        return jsonResponse({ ok: true, sessions: ['zhang-draft-s1'] });
      }
      if (url.endsWith('/api/ledgers/case-li')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[1],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions?ledger_id=case-li')) {
        return jsonResponse({ ok: true, sessions: ['li-main-s1'] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: '张某某' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '李某某' })).toBeInTheDocument();
    // Auto-prefetches human-readable summary in memory without writing clinical text to localStorage
    const scratchBtn = await screen.findByRole('button', { name: '心衰指南利尿剂起始剂量' });
    fireEvent.click(scratchBtn);
    expect(screen.getByRole('button', { name: '心衰指南利尿剂起始剂量' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '张某某' }));
    expect(await screen.findByRole('button', { name: 'zhang-draft-s1' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '李某某' }));
    expect(await screen.findByRole('button', { name: 'li-main-s1' })).toBeInTheDocument();

    expect(
      requestedUrls.some((u) =>
        u.endsWith('/api/sessions?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2'),
      ),
    ).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('/api/sessions?ledger_id=case-li'))).toBe(true);

    for (const [key] of setItemSpy.mock.calls) {
      expect([BASE_URL_STORAGE_KEY, DRAWER_WIDTH_STORAGE_KEY]).toContain(key);
    }
    expect(window.localStorage.length).toBe(0);
  });

  it('wires 3-tab RightDrawer, jumps from ReviewPanel citation to source context, renders Layer 3 extraCards, and opens bottom utility modals', async () => {
    (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__ = {
      drawerSpecialtyCards: [
        {
          id: 'hf-card',
          title: '心衰随访提示',
          summary: '关注体重变化与利尿剂反应',
          badge: '心内科',
        },
      ],
    };

    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
        if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
        if (url.endsWith('/api/workspace/status')) {
          return jsonResponse({
            ok: true,
            data_dir: '/data',
            source_dir: '/sources',
            source_file_count: 1,
            os_user: 'doc',
            provider: 'mock',
            model: 'mock-clinical-v1',
            base_url: 'http://127.0.0.1:3000',
            auto_compact_percent: 80,
            input_modalities: ['text'],
            plugins: [],
            mcp_servers: [],
          });
        }
        if (url.endsWith('/api/sources')) {
          return jsonResponse({
            ok: true,
            configured: true,
            files: [{ rel_path: 'hf-guideline.md', size_bytes: 120, sha256: 'abc' }],
          });
        }
        if (url.includes('/api/sources/context')) {
          return jsonResponse({
            ok: true,
            rel_path: 'hf-guideline.md',
            sha256: 'abc123',
            encoding: 'utf-8',
            total_lines: 3,
            start_line: 1,
            end_line: 3,
            lines: [
              { line_number: 1, text: '# 心衰指南' },
              { line_number: 2, text: '起始利尿剂需监测肾功能' },
              { line_number: 3, text: '定期复查电解质' },
            ],
          });
        }
        if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
        if (url.endsWith('/api/ledgers/case-zhang')) {
          return jsonResponse({
            ok: true,
            ledger: { ...SAMPLE_CASES[0], main_files: [], main_history: [] },
          });
        }
        if (url.endsWith('/api/ledgers/case-zhang/timeline')) {
          return jsonResponse({
            ok: true,
            ledger_id: 'case-zhang',
            entries: [],
          });
        }
        if (url.includes('/branches/main/files')) {
          return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
        }
        if (url.includes('/branches/work%2Fdraft-20261218-183000-a1b2/files')) {
          return jsonResponse({
            ok: true,
            branch: 'work/draft-20261218-183000-a1b2',
            head_oid: 'oid-work-1',
            read_only: false,
            files: [{ path: 'note.md', size: 20, content: '草稿记录' }],
            proposal_draft: null,
          });
        }
        if (url.includes('/branches/work%2Fdraft-20261218-183000-a1b2/preview')) {
          return jsonResponse({
            ok: true,
            preview: {
              branch_name: 'work/draft-20261218-183000-a1b2',
              main_head: 'oid-main-1',
              branch_head: 'oid-work-1',
              merge_base: 'oid-main-1',
              has_conflicts: false,
              conflict_paths: [],
              diffs: [],
              verify_report: {
                branch_head: 'oid-work-1',
                generated_at: '2026-12-18T10:00:00Z',
                check_specs: [],
                results: [
                  {
                    spec_id: 'q1',
                    kind: 'verify_quote',
                    status: 'PASS',
                    source_rel_path: 'hf-guideline.md',
                    detail: '已匹配指南原文',
                    context_excerpt: '1| # 心衰指南\n> 2| 起始利尿剂需监测肾功能',
                  },
                ],
                pass_count: 1,
                unverified_count: 0,
                fail_count: 0,
                overall_status: 'PASS',
                claims_stale: false,
                report_sha256: 'rep-sha',
              },
            },
            main_history: [],
            default_confirmed_by: 'doc',
            default_occurred_at: '2026-12-18T10:00:00Z',
          });
        }
        if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
        return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
      });

      render(<App />);

      // Top primary area has knowledge base & plugins below new session; bottom has settings modal with multi-page tabs
      const quickNav = await screen.findByLabelText('工作台快捷入口');
      expect(within(quickNav).getByRole('button', { name: '知识库' })).toBeInTheDocument();
      expect(within(quickNav).getByRole('button', { name: '插件' })).toBeInTheDocument();

      fireEvent.click(within(quickNav).getByRole('button', { name: '插件' }));
      expect(await screen.findByRole('dialog', { name: '插件与技能' })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });

      // Settings opens multi-page dialog housing 模型服务 / 服务地址 / 外观 / 个人偏好 / MCP 工具 / 系统自检
      fireEvent.click(screen.getByRole('button', { name: '设置' }));
      const settingsDialog = await screen.findByRole('dialog', { name: '设置' });
      expect(within(settingsDialog).getByRole('tab', { name: '模型服务' })).toBeInTheDocument();
      expect(within(settingsDialog).getByRole('tab', { name: '服务地址' })).toBeInTheDocument();
      expect(within(settingsDialog).getByRole('tab', { name: '外观' })).toBeInTheDocument();
      expect(within(settingsDialog).getByRole('tab', { name: '个人偏好' })).toBeInTheDocument();
      expect(within(settingsDialog).getByRole('tab', { name: 'MCP 工具' })).toBeInTheDocument();
      expect(within(settingsDialog).getByRole('tab', { name: '系统自检' })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });

      // Open case & review drawer
      fireEvent.click(screen.getByRole('button', { name: '张某某' }));
      const reviewBtn = await screen.findByRole('button', { name: '审阅' });
      await waitFor(() => expect(reviewBtn).toBeEnabled());
      fireEvent.click(reviewBtn);

      const drawer = await screen.findByLabelText('审阅抽屉');
      expect(within(drawer).getByText('心衰随访提示')).toBeInTheDocument();

      // Switch to timeline tab
      fireEvent.click(within(drawer).getByRole('tab', { name: '时间线与账本' }));
      expect(await within(drawer).findByText(/导出正式病历|暂无正式记录/)).toBeInTheDocument();

      // Switch back to review tab and jump to source context from citation
      fireEvent.click(within(drawer).getByRole('tab', { name: '审阅' }));
      const inspectBtn = await within(drawer).findByRole('button', { name: /查看真源全文/ });
      fireEvent.click(inspectBtn);

      expect(await within(drawer).findByText('起始利尿剂需监测肾功能')).toBeInTheDocument();
    } finally {
      delete (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__;
    }
  });

  it('renders inline cold-start ProviderSetupCard when backend is online without API key', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth({ provider: 'openai-chat', model: 'gpt-4o' }));
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(
          makeMockProviderConfig({
            provider: 'openai-chat',
            model: 'gpt-4o',
            has_api_key: false,
            api_key_source: 'missing',
            api_key_env: '',
          }),
        );
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    expect(await screen.findByRole('region', { name: '配置模型服务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '探测可用模型' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /挂载只读资料目录/ })).toBeInTheDocument();
  });

  it('M3 desktop mode connects to dynamic managed port without writing localStorage and wires native directory picker', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const managedUrl = 'http://127.0.0.1:54321';
    const requestedUrls: string[] = [];

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_managed_backend_status') {
        return {
          managed: true,
          url: managedUrl,
          pid: 9876,
          bin_path: 'C:\\bin\\clinical-os.exe',
          error: null,
        };
      }
      return null;
    });
    mockDialogOpen.mockResolvedValueOnce('D:\\ClinicalRefs\\Heart');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth({ base_url: managedUrl }));
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig({ base_url: managedUrl }));
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.includes('/api/sources/mounts')) {
        return jsonResponse({
          ok: true,
          mounts: { primary: null, saved_mounts: [], plugin_mounts: [] },
        });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: '张某某' })).toBeInTheDocument();
    expect(requestedUrls.some((u) => u.startsWith(managedUrl))).toBe(true);
    expect(window.localStorage.getItem(BASE_URL_STORAGE_KEY)).toBeNull();
    expect(getStoredBaseUrlOverride()).toBeNull();

    // Open SourcesMountsModal and verify native directory picker button is wired
    const quickNav = screen.getByLabelText('工作台快捷入口');
    fireEvent.click(within(quickNav).getByRole('button', { name: '知识库' }));
    const pickBtn = await screen.findByRole('button', { name: '选择目录' });
    fireEvent.click(pickBtn);

    await waitFor(() =>
      expect(screen.getByLabelText('本地目录绝对路径')).toHaveValue('D:\\ClinicalRefs\\Heart'),
    );
    expect(mockDialogOpen).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: '选择只读临床资料目录',
    });
  });

  it('M3 desktop mode shows managed startup failure and retries local backend restart', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const restartedUrl = 'http://127.0.0.1:54399';

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_managed_backend_status') {
        return {
          managed: false,
          url: null,
          pid: null,
          bin_path: null,
          error: '未找到 clinical-os 可执行文件',
        };
      }
      if (cmd === 'restart_managed_backend') {
        return {
          managed: true,
          url: restartedUrl,
          pid: 1122,
          bin_path: 'C:\\bin\\clinical-os.exe',
          error: null,
        };
      }
      return null;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith(restartedUrl) && url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth({ base_url: restartedUrl }));
      }
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig({ base_url: restartedUrl }));
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    expect(await screen.findByText('本机托管服务启动失败')).toBeInTheDocument();
    expect(screen.getByText(/未找到 clinical-os 可执行文件/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试启动本机服务' }));
    expect(await screen.findByRole('button', { name: /新会话/ })).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith('restart_managed_backend');
    expect(getStoredBaseUrlOverride()).toBeNull();
  });

  it('M2/M3 timeline correction action carries targetCommitOid through ReviewPanel into ConfirmMergeModal', async () => {
    const targetOid = 'abcdef1234567890abcdef1234567890abcdef12';
    const historyEntry = {
      commit_oid: targetOid,
      parent_oids: [],
      raw_message: '首诊记录',
      subject: '首诊入院记录',
      effective: true,
      trailers: { occurred_at: '2026-12-01', clinical_kind: 'entry' },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[0],
            main_files: [{ blob_oid: 'b1', path: 'visit.md' }],
            main_history: [historyEntry],
          },
        });
      }
      if (url.endsWith('/api/ledgers/case-zhang/timeline')) {
        return jsonResponse({
          ok: true,
          ledger_id: 'case-zhang',
          entries: [
            {
              commit_oid: targetOid,
              occurred_at: '2026-12-01',
              kind: 'entry',
              subject: '首诊入院记录',
              effective: true,
              corrects_commit: null,
              corrected_by: [],
            },
          ],
        });
      }
      if (url.includes('/branches/work') && url.endsWith('/preview')) {
        return jsonResponse({
          ok: true,
          preview: {
            branch_name: 'work/draft-20261218-183000-a1b2',
            main_head: targetOid,
            branch_head: 'oid-work-1',
            merge_base: targetOid,
            has_conflicts: false,
            conflict_paths: [],
            diffs: [],
            verify_report: {
              branch_head: 'oid-work-1',
              generated_at: '2026-12-18T10:00:00Z',
              check_specs: [],
              results: [],
              pass_count: 0,
              unverified_count: 0,
              fail_count: 0,
              overall_status: 'UNVERIFIED',
              claims_stale: false,
              report_sha256: 'rep-sha-corr',
            },
          },
          report: {
            branch_head: 'oid-work-1',
            generated_at: '2026-12-18T10:00:00Z',
            check_specs: [],
            results: [],
            pass_count: 0,
            unverified_count: 0,
            fail_count: 0,
            overall_status: 'UNVERIFIED',
            claims_stale: false,
            report_sha256: 'rep-sha-corr',
          },
          proposal_draft: {
            kind: 'entry',
            occurred_at: '2026-12-18T10:15:00Z',
            summary: '冲正说明',
          },
          main_history: [historyEntry],
          default_confirmed_by: 'doc',
          default_occurred_at: '2026-12-18T10:15:00Z',
        });
      }
      if (url.includes('/files')) {
        return jsonResponse({ ok: true, branch: 'main', read_only: true, files: [], proposal_draft: null });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/status')) return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));
    const reviewBtn = await screen.findByRole('button', { name: '审阅' });
    await waitFor(() => expect(reviewBtn).toBeEnabled());
    fireEvent.click(reviewBtn);

    const drawer = await screen.findByLabelText('审阅抽屉');
    fireEvent.click(within(drawer).getByRole('tab', { name: '时间线与账本' }));

    const corrBtn = await within(drawer).findByRole('button', { name: /发起红字冲正/ });
    fireEvent.click(corrBtn);

    const banner = await within(drawer).findByTestId('pending-correction-banner');
    expect(banner).toHaveTextContent(targetOid.slice(0, 8));

    const confirmBtn = await within(drawer).findByRole('button', { name: '确认·留痕并合入' });
    await waitFor(() => expect(confirmBtn).toBeEnabled());
    fireEvent.click(confirmBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('临床记录类型')).toHaveTextContent('红字冲正');
    expect(within(dialog).getByLabelText('被冲正历史记录')).toHaveTextContent(targetOid.slice(0, 8));
  });

  it('supports session right-click menu (rename, pin, delete) and multi-select batch delete without faking on 404', async () => {
    const deletedUrls: string[] = [];
    let allowDelete = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/sessions') && method === 'GET') {
        return jsonResponse({ ok: true, sessions: ['sess-a', 'sess-b'] });
      }
      if (url.includes('/api/sessions/') && method === 'DELETE') {
        deletedUrls.push(url);
        if (!allowDelete) {
          return jsonResponse({ ok: false, error: 'not found' }, 404);
        }
        return jsonResponse({ ok: true, session_id: 'deleted', deleted: true }, 200);
      }
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    render(<App />);

    const sessABtn = await screen.findByRole('button', { name: 'sess-a' });
    const sessBBtn = await screen.findByRole('button', { name: 'sess-b' });

    // 1. Right-click sess-b -> pin -> moves ahead of sess-a
    fireEvent.contextMenu(sessBBtn);
    const menu = await screen.findByRole('menu', { name: '会话操作菜单' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: '置顶当前会话' }));

    const scratchSection = screen.getByLabelText('未分组 (纯问答)');
    const itemsAfterPin = within(scratchSection).getAllByRole('listitem');
    expect(within(itemsAfterPin[0]!).getByText('sess-b')).toBeInTheDocument();

    // 2. Right-click sess-a -> rename
    fireEvent.contextMenu(sessABtn);
    const menu2 = await screen.findByRole('menu', { name: '会话操作菜单' });
    fireEvent.click(within(menu2).getByRole('menuitem', { name: '重命名' }));
    const renameInput = screen.getByLabelText('重命名会话');
    fireEvent.change(renameInput, { target: { value: '高血压初诊沟通' } });
    fireEvent.submit(renameInput.closest('form')!);
    expect(screen.getByRole('button', { name: '高血压初诊沟通' })).toBeInTheDocument();

    // 3. Delete when backend returns 404 -> honest error, never fake-removes session
    fireEvent.contextMenu(screen.getByRole('button', { name: '高血压初诊沟通' }));
    const menu3 = await screen.findByRole('menu', { name: '会话操作菜单' });
    fireEvent.click(within(menu3).getByRole('menuitem', { name: '删除' }));
    const confirmBar = await screen.findByRole('alertdialog', { name: '确认删除会话' });
    fireEvent.click(within(confirmBar).getByRole('button', { name: '确认删除' }));
    expect(await screen.findByText(/后端版本暂不支持删除会话/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '高血压初诊沟通' })).toBeInTheDocument();

    // 4. Multi-select batch delete when backend supports DELETE
    allowDelete = true;
    fireEvent.click(screen.getByRole('button', { name: '多选' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择会话 sess-b' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择会话 高血压初诊沟通' }));

    const batchBar = screen.getByRole('toolbar', { name: '会话批量操作' });
    expect(within(batchBar).getByText('已选 2 项')).toBeInTheDocument();
    fireEvent.click(within(batchBar).getByRole('button', { name: '删除' }));
    const confirmBatch = await screen.findByRole('alertdialog', { name: '确认删除会话' });
    fireEvent.click(within(confirmBatch).getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'sess-b' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '高血压初诊沟通' })).not.toBeInTheDocument();
    });
    expect(deletedUrls.some((u) => u.endsWith('/api/sessions/sess-a'))).toBe(true);
    expect(deletedUrls.some((u) => u.endsWith('/api/sessions/sess-b'))).toBe(true);
  });

  it('auto-prefetches and caches human-readable session titles on initial load without clicking', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: ['sess-auto-1'] });
      }
      if (url.endsWith('/api/sessions/sess-auto-1')) {
        return jsonResponse({
          ok: true,
          session_id: 'sess-auto-1',
          records: [
            {
              type: 'user_message',
              content: '患者反复胸闷三天伴轻度气促',
              timestamp: '2026-12-19T02:00:00Z',
            },
          ],
          parse_errors: 0,
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    expect(
      await screen.findByRole('button', { name: '患者反复胸闷三天伴轻度气促' }),
    ).toBeInTheDocument();
  });

  it('toggles case workspace folder collapse and re-expand on repeated clicks', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...SAMPLE_CASES[0],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.includes('/api/sessions?ledger_id=case-zhang')) {
        return jsonResponse({ ok: true, sessions: ['zhang-draft-s1'] });
      }
      if (url.endsWith('/api/sessions/zhang-draft-s1?ledger_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2')) {
        return jsonResponse({ ok: true, session_id: 'zhang-draft-s1', records: [], parse_errors: 0 });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const caseBtn = await screen.findByRole('button', { name: '张某某' });
    expect(caseBtn).toHaveAttribute('aria-expanded', 'false');

    // First click selects and expands the case folder
    fireEvent.click(caseBtn);
    expect(await screen.findByRole('button', { name: 'zhang-draft-s1' })).toBeInTheDocument();
    expect(caseBtn).toHaveAttribute('aria-expanded', 'true');

    // Second click collapses the expanded folder while keeping the case selected
    fireEvent.click(caseBtn);
    expect(caseBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'zhang-draft-s1' })).not.toBeInTheDocument();

    // Third click expands it again
    fireEvent.click(caseBtn);
    expect(caseBtn).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'zhang-draft-s1' })).toBeInTheDocument();
  });

  it('desktop mode shows AGPL-3.0 consent modal when core is missing and installs on user consent', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const installedUrl = 'http://127.0.0.1:54410';

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_managed_backend_status') {
        return {
          managed: false,
          url: null,
          pid: null,
          bin_path: null,
          error: '未在本机找到 clinical-os 可执行文件，请先安装或切换到远程服务地址。',
        };
      }
      if (cmd === 'install_managed_backend') {
        return {
          managed: true,
          url: installedUrl,
          pid: 2233,
          bin_path: 'C:\\Users\\doc\\.clinical-os\\bin\\clinical-os.exe',
          error: null,
        };
      }
      return null;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith(installedUrl) && url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth({ base_url: installedUrl }));
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig({ base_url: installedUrl }));
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(<App />);

    const dialog = await screen.findByRole('dialog', {
      name: '首次运行：下载 Clinical-OS 核心引擎',
    });
    expect(within(dialog).getByText('核心运行时开源协议提示（AGPL-3.0-only）')).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole('button', { name: /同意 AGPL-3\.0 并自动下载核心/ }),
    );

    expect(await screen.findByRole('button', { name: /新会话/ })).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith('install_managed_backend');
  });

  it('desktop mode boots cleanly under React StrictMode double-mount without stalling on connecting', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const managedUrl = 'http://127.0.0.1:54488';

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_managed_backend_status') {
        return {
          managed: true,
          url: managedUrl,
          pid: 3344,
          bin_path: 'C:\\bin\\clinical-os.exe',
          error: null,
        };
      }
      return null;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith(managedUrl) && url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth({ base_url: managedUrl }));
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig({ base_url: managedUrl }));
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: SAMPLE_CASES });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );

    expect(await screen.findByRole('button', { name: '张某某' })).toBeInTheDocument();
  });

  it('renames case display_name via context menu without changing directory name, and clears alias when blank', async () => {
    let currentCases = [
      {
        ...SAMPLE_CASES[0],
        display_name: null as string | null,
        archived: false,
        archived_at: null,
        sealed_count: 0,
        can_delete: true,
      },
    ];
    const patchBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ ok: true, ledgers: currentCases });
      }
      if (url.endsWith('/api/ledgers/case-zhang') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchBodies.push(body);
        const nextDisplayName =
          typeof body.display_name === 'string' && body.display_name.trim().length > 0
            ? body.display_name.trim()
            : null;
        currentCases = currentCases.map((c) =>
          c.ledger_id === 'case-zhang' ? { ...c, display_name: nextDisplayName } : c,
        );
        return jsonResponse({ ok: true, ledger: currentCases[0] });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...currentCases[0], main_files: [], main_history: [] },
        });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const caseBtn = await screen.findByRole('button', { name: '张某某' });
    fireEvent.click(caseBtn);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('张某某');
    });

    // Right-click -> rename
    fireEvent.contextMenu(caseBtn);
    const menu = await screen.findByRole('menu', { name: '病例操作菜单' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: '重命名' }));

    const dialog = await screen.findByRole('dialog', { name: '重命名病例' });
    const aliasInput = within(dialog).getByLabelText('病例显示别名');
    fireEvent.change(aliasInput, { target: { value: '3床-胸痛待查' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('3床-胸痛待查');
    });
    expect(screen.getByRole('button', { name: '3床-胸痛待查' })).toBeInTheDocument();
    expect(patchBodies[0]).toEqual({ display_name: '3床-胸痛待查' });

    // Clear alias via overflow button -> restores directory name
    fireEvent.click(screen.getByRole('button', { name: '病例 3床-胸痛待查 更多操作' }));
    const menu2 = await screen.findByRole('menu', { name: '病例操作菜单' });
    fireEvent.click(within(menu2).getByRole('menuitem', { name: '重命名' }));
    const dialog2 = await screen.findByRole('dialog', { name: '重命名病例' });
    fireEvent.change(within(dialog2).getByLabelText('病例显示别名'), { target: { value: '   ' } });
    fireEvent.click(within(dialog2).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('张某某');
    });
    expect(patchBodies[1]).toEqual({ display_name: null });
  });

  it('shows archived group, enforces read-only controls when archived, and supports one-click unarchive', async () => {
    let currentCases = [
      {
        ...SAMPLE_CASES[0],
        display_name: '已结案病例甲' as string | null,
        archived: true,
        archived_at: '2026-12-20T09:00:00Z' as string | null,
        sealed_count: 2,
        can_delete: false,
      },
      {
        ...SAMPLE_CASES[1],
        display_name: null,
        archived: false,
        archived_at: null,
        sealed_count: 1,
        can_delete: false,
      },
    ];
    const patchBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ ok: true, ledgers: currentCases });
      }
      if (url.endsWith('/api/ledgers/case-zhang') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        patchBodies.push(body);
        currentCases = currentCases.map((c) =>
          c.ledger_id === 'case-zhang'
            ? {
                ...c,
                archived: Boolean(body.archived),
                archived_at: body.archived ? '2026-12-21T01:00:00Z' : null,
              }
            : c,
        );
        return jsonResponse({ ok: true, ledger: currentCases[0] });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...currentCases[0], main_files: [{ blob_oid: 'b1', path: 'note.md' }], main_history: [] },
        });
      }
      if (url.includes('/api/ledgers/case-zhang/branches/') && url.endsWith('/preview')) {
        return jsonResponse({
          ok: true,
          preview: {
            branch: 'work/draft-20261218-183000-a1b2',
            branch_head: 'oid-work-1',
            main_head: 'oid-main-1',
            diffs: [{ path: 'note.md', status: 'modified', is_binary: false }],
            has_conflicts: false,
            verify_report: {
              overall_status: 'UNVERIFIED',
              pass_count: 0,
              fail_count: 0,
              unverified_count: 0,
              items: [],
              report_sha256: 'sha-empty',
            },
          },
          report: {
            overall_status: 'UNVERIFIED',
            pass_count: 0,
            fail_count: 0,
            unverified_count: 0,
            items: [],
            report_sha256: 'sha-empty',
          },
        });
      }
      if (url.includes('/api/ledgers/case-zhang/branches/') && url.endsWith('/files')) {
        return jsonResponse({
          ok: true,
          files: [{ path: 'note.md', blob_oid: 'b1', content: '病程草稿' }],
        });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    // Active case stays in main list; archived case sits inside collapsible group
    expect(await screen.findByRole('button', { name: '李某某' })).toBeInTheDocument();
    const archivedToggle = await screen.findByRole('button', { name: '已归档（1）' });
    expect(archivedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '已结案病例甲' })).not.toBeInTheDocument();

    fireEvent.click(archivedToggle);
    expect(archivedToggle).toHaveAttribute('aria-expanded', 'true');
    const archivedCaseBtn = await screen.findByRole('button', { name: '已结案病例甲' });
    fireEvent.click(archivedCaseBtn);

    // Top read-only banner visible
    const banner = await screen.findByTestId('archived-case-banner');
    expect(banner).toHaveTextContent('该病例已归档（只读模式，可查阅时间线与导出）');

    // Composer disabled
    expect(screen.getByLabelText('消息输入框')).toBeDisabled();
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '添加观察附件' })).toBeDisabled();

    // BranchSwitcher read-only (no create/delete draft buttons)
    fireEvent.click(screen.getByRole('button', { name: /草稿 · 18:30/ }));
    const branchDialog = await screen.findByRole('dialog', { name: '草稿分支切换' });
    expect(within(branchDialog).queryByRole('button', { name: '新建草稿' })).not.toBeInTheDocument();
    expect(within(branchDialog).getByText(/已归档（只读模式）/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // ReviewPanel hides edit button and locks merge button
    fireEvent.click(screen.getByRole('button', { name: '审阅' }));
    expect(await screen.findByTestId('review-archived-readonly')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '编辑草稿' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认·留痕并合入' })).toBeDisabled();

    // One-click unarchive restores editable state
    fireEvent.click(within(banner).getByRole('button', { name: '取消归档以继续接诊' }));
    await waitFor(() => {
      expect(screen.queryByTestId('archived-case-banner')).not.toBeInTheDocument();
    });
    expect(patchBodies[0]).toEqual({ archived: false });
    expect(screen.getByLabelText('消息输入框')).toBeEnabled();
    expect(screen.getByRole('button', { name: '添加观察附件' })).toBeEnabled();
  });

  it('allows deleting unsealed case with confirmation and switches away, while blocking delete for sealed case', async () => {
    let currentCases = [
      {
        ...SAMPLE_CASES[0],
        name: '未落印草稿病例',
        display_name: null,
        archived: false,
        archived_at: null,
        sealed_count: 0,
        can_delete: true,
      },
      {
        ...SAMPLE_CASES[1],
        name: '已落印病例',
        display_name: null,
        archived: false,
        archived_at: null,
        sealed_count: 3,
        can_delete: false,
      },
    ];
    let deletedLedgerId: string | null = null;
    let scratchSessions = ['scratch-after-del'];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ ok: true, ledgers: currentCases });
      }
      if (url.endsWith('/api/ledgers/case-zhang') && init?.method === 'DELETE') {
        deletedLedgerId = 'case-zhang';
        currentCases = currentCases.filter((c) => c.ledger_id !== 'case-zhang');
        return jsonResponse({
          ok: true,
          deleted: true,
          ledger_id: 'case-zhang',
          deleted_sessions: 1,
        });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...currentCases[0], main_files: [], main_history: [] },
        });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: scratchSessions });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    // Sealed case: delete menuitem disabled with explicit reason
    const sealedBtn = await screen.findByRole('button', { name: '已落印病例' });
    fireEvent.contextMenu(sealedBtn);
    const sealedMenu = await screen.findByRole('menu', { name: '病例操作菜单' });
    expect(within(sealedMenu).getByRole('menuitem', { name: '删除未落印病例' })).toBeDisabled();
    expect(within(sealedMenu).getByText('已有确认·留痕记录，仅支持归档')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // Unsealed case: select -> delete -> confirm -> switches away & refreshes list
    const unsealedBtn = await screen.findByRole('button', { name: '未落印草稿病例' });
    fireEvent.click(unsealedBtn);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('未落印草稿病例');
    });

    fireEvent.contextMenu(unsealedBtn);
    const unsealedMenu = await screen.findByRole('menu', { name: '病例操作菜单' });
    fireEvent.click(within(unsealedMenu).getByRole('menuitem', { name: '删除未落印病例' }));

    const confirmDialog = await screen.findByRole('alertdialog', { name: '确认删除未落印病例' });
    expect(confirmDialog).toHaveTextContent('及其名下临时会话，此操作不可撤销');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(deletedLedgerId).toBe('case-zhang');
      expect(screen.queryByRole('button', { name: '未落印草稿病例' })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('未分组 · 纯问答');
    });
    expect(await screen.findByRole('button', { name: 'scratch-after-del' })).toBeInTheDocument();
  });

  it('wires PluginsModal AI authoring button to close modal, prefill Composer, and focus textarea', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({ ok: true, plugins: [], mcp_servers: [] });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const pluginsEntry = await screen.findByRole('button', { name: '插件' });
    fireEvent.click(pluginsEntry);

    const dialog = await screen.findByRole('dialog', { name: '插件与技能' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'AI 制作新插件' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '插件与技能' })).not.toBeInTheDocument();
    });

    const textarea = screen.getByLabelText('消息输入框') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(textarea.value.trim().length).toBeGreaterThan(0);
      expect(document.activeElement).toBe(textarea);
    });
    expect(textarea.value).toContain('plugin_author');
  });

  it('forwards plugin_diagnostics and mcp_warnings from workspaceStatus, and hides timeline correction action when case is archived', async () => {
    const archivedCase = {
      ...SAMPLE_CASES[0],
      display_name: '归档审计病例',
      archived: true,
      archived_at: '2026-12-20T10:00:00Z',
      sealed_count: 1,
      can_delete: false,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({
          ok: true,
          plugins: [],
          plugin_diagnostics: [{ path: 'plugins/bad-pack', message: '插件清单缺少 name 字段' }],
          mcp_servers: [],
          mcp_warnings: ['MCP 服务 demo 启动超时'],
        });
      }
      if (url.endsWith('/api/sources')) return jsonResponse({ ok: true, files: [] });
      if (url.endsWith('/api/ledgers')) {
        return jsonResponse({ ok: true, ledgers: [archivedCase] });
      }
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: {
            ...archivedCase,
            main_files: [{ blob_oid: 'b1', path: 'note.md' }],
            main_history: [
              {
                oid: 'commit-oid-archived-1',
                summary: '首次入院记录',
                committed_at: '2026-12-19T08:05:00Z',
                parent_oids: [],
                trailers: {
                  'Clinical-Kind': 'entry',
                  'Occurred-At': '2026-12-19T08:00:00Z',
                },
              },
            ],
          },
        });
      }
      if (url.endsWith('/api/ledgers/case-zhang/timeline')) {
        return jsonResponse({
          ok: true,
          ledger_id: 'case-zhang',
          entries: [
            {
              commit_oid: 'commit-oid-archived-1',
              occurred_at: '2026-12-19T08:00:00Z',
              kind: 'entry',
              subject: '首次入院记录',
              effective: true,
              corrects_commit: null,
              corrected_by: [],
            },
          ],
        });
      }
      if (url.includes('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    // 1. PluginsModal receives workspaceStatus.plugin_diagnostics
    fireEvent.click(await screen.findByRole('button', { name: '插件' }));
    const pluginsDialog = await screen.findByRole('dialog', { name: '插件与技能' });
    expect(within(pluginsDialog).getByText('插件清单缺少 name 字段')).toBeInTheDocument();
    expect(within(pluginsDialog).getByText('plugins/bad-pack')).toBeInTheDocument();
    fireEvent.click(within(pluginsDialog).getByRole('button', { name: '关闭' }));

    // 2. SettingsModal MCP tab receives mapped workspaceStatus.mcp_warnings
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    const settingsDialog = await screen.findByRole('dialog', { name: '设置' });
    fireEvent.click(within(settingsDialog).getByRole('tab', { name: /MCP/ }));
    expect(await within(settingsDialog).findByText('MCP 服务 demo 启动超时')).toBeInTheDocument();
    fireEvent.click(within(settingsDialog).getByRole('button', { name: '关闭设置' }));

    // 3. Archived case timeline hides correction trigger button
    fireEvent.click(await screen.findByRole('button', { name: '已归档（1）' }));
    fireEvent.click(await screen.findByRole('button', { name: '归档审计病例' }));
    await screen.findByTestId('archived-case-banner');

    fireEvent.click(screen.getByRole('button', { name: '审阅' }));
    const drawer = await screen.findByLabelText('审阅抽屉');
    fireEvent.click(within(drawer).getByRole('tab', { name: '时间线与账本' }));
    expect(await within(drawer).findByText('首次入院记录')).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '发起红字冲正' })).not.toBeInTheDocument();
  });
});
