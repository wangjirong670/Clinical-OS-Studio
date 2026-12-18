import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../App';
import { BASE_URL_STORAGE_KEY, DRAWER_WIDTH_STORAGE_KEY } from '../../../config/connection';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockHealth(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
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
    case_id: 'case-zhang',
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
      status: 'ok',
    },
  },
  {
    case_id: 'case-li',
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
      status: 'ok',
    },
  },
];

describe('S3 AppShell & ConnectionCard', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders connection card with non-localhost http:// warning when backend is unreachable or incompatible', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          provider: 'mock',
          // missing model, base_url, auto_compact_percent, input_modalities
        }),
      );

    render(<App />);

    expect(await screen.findByText('尚未连接到 Clinical-OS 服务')).toBeInTheDocument();
    expect(screen.getByText('clinical-os serve --port 3000')).toBeInTheDocument();

    const urlInput = screen.getByLabelText('服务地址 (Base URL)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(urlInput, { target: { value: 'http://192.168.10.25:3000' } });
    expect(screen.getByRole('alert')).toHaveTextContent('非本机明文 http://');

    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));

    expect(await screen.findByText('后端接口版本不兼容')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('renders 3-column shell with right drawer collapsed by default and toggles via [审阅]', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(makeMockHealth());
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(makeMockProviderConfig());
      }
      if (url.endsWith('/api/cases')) {
        return jsonResponse({ ok: true, cases: SAMPLE_CASES });
      }
      if (url.endsWith('/api/cases/case-zhang')) {
        return jsonResponse({
          ok: true,
          case: {
            ...SAMPLE_CASES[0],
            main_files: [{ blob_oid: 'b1', path: 'admission.md' }],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: ['scratch-1'] });
      }
      if (url.includes('/api/sessions?case_id=case-zhang')) {
        return jsonResponse({ ok: true, sessions: ['case-sess-1'] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    expect(await screen.findByRole('button', { name: /新会话/ })).toBeInTheDocument();

    // Right drawer is collapsed by default
    expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();

    // In unassigned scratch chat, [审阅] is disabled
    const reviewButton = screen.getByRole('button', { name: '审阅' });
    expect(reviewButton).toBeDisabled();

    // Ensure no M2 infra links exist in S3 sidebar
    expect(screen.queryByText('只读真源')).not.toBeInTheDocument();
    expect(screen.queryByText('专科插件')).not.toBeInTheDocument();
    expect(screen.queryByText('MCP 工具')).not.toBeInTheDocument();

    // Select a case
    fireEvent.click(screen.getByRole('button', { name: '张某某' }));

    // Friendly draft capsule hides raw git prefix by default
    expect(await screen.findByRole('button', { name: /草稿 · 18:30/ })).toBeInTheDocument();
    expect(screen.queryByText('work/draft-20261218-183000-a1b2')).not.toBeInTheDocument();

    // Clicking branch capsule reveals raw branch name
    fireEvent.click(screen.getByRole('button', { name: /草稿 · 18:30/ }));
    expect(screen.getByText('work/draft-20261218-183000-a1b2')).toBeInTheDocument();

    // [审阅] opens and closes right drawer, with ONLY M1 审阅 header (no M2 tabs)
    expect(reviewButton).toBeEnabled();
    fireEvent.click(reviewButton);

    const drawer = await screen.findByLabelText('审阅抽屉');
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByRole('heading', { name: '审阅' })).toBeInTheDocument();
    expect(within(drawer).queryByText('时间线与账本')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('真源与观察')).not.toBeInTheDocument();

    // Close via drawer close button
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭审阅抽屉' }));
    expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();

    // Re-open and close via topbar [审阅] toggle
    fireEvent.click(reviewButton);
    expect(await screen.findByLabelText('审阅抽屉')).toBeInTheDocument();
    fireEvent.click(reviewButton);
    expect(screen.queryByLabelText('审阅抽屉')).not.toBeInTheDocument();
  });

  it('shows non-blocking read-only notice when non-mock provider has_api_key is false without blocking [审阅]', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse(
          makeMockHealth({
            provider: 'openai',
            model: 'gpt-4o',
            model_display_name: 'GPT-4o',
          }),
        );
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse(
          makeMockProviderConfig({
            provider: 'openai',
            model: 'gpt-4o',
            has_api_key: false,
            api_key_source: 'missing',
          }),
        );
      }
      if (url.endsWith('/api/cases')) {
        return jsonResponse({ ok: true, cases: SAMPLE_CASES });
      }
      if (url.endsWith('/api/cases/case-zhang')) {
        return jsonResponse({
          ok: true,
          case: {
            ...SAMPLE_CASES[0],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      if (url.includes('/api/sessions?case_id=case-zhang')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('未配置 API Key');
    expect(banner).toHaveTextContent('只读浏览模式');

    // User can still browse cases and open [审阅]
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
      if (url.endsWith('/api/cases')) {
        return jsonResponse({ ok: true, cases: SAMPLE_CASES });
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
      if (url.endsWith('/api/cases/case-zhang')) {
        return jsonResponse({
          ok: true,
          case: {
            ...SAMPLE_CASES[0],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2')) {
        return jsonResponse({ ok: true, sessions: ['zhang-draft-s1'] });
      }
      if (url.endsWith('/api/cases/case-li')) {
        return jsonResponse({
          ok: true,
          case: {
            ...SAMPLE_CASES[1],
            main_files: [],
            main_history: [],
          },
        });
      }
      if (url.endsWith('/api/sessions?case_id=case-li')) {
        return jsonResponse({ ok: true, sessions: ['li-main-s1'] });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    // Both cases and unassigned sessions appear from API
    expect(await screen.findByRole('button', { name: '张某某' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '李某某' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'scratch-alpha' })).toBeInTheDocument();

    // Clicking unassigned session loads lazy summary in memory
    fireEvent.click(screen.getByRole('button', { name: 'scratch-alpha' }));
    expect(await screen.findByRole('button', { name: '心衰指南利尿剂起始剂量' })).toBeInTheDocument();

    // Clicking case with work branch queries ?case_id=<id>&branch=<encoded>
    fireEvent.click(screen.getByRole('button', { name: '张某某' }));
    expect(await screen.findByRole('button', { name: 'zhang-draft-s1' })).toBeInTheDocument();

    // Clicking case with NO work branch falls back to ?case_id=<id> (_main)
    fireEvent.click(screen.getByRole('button', { name: '李某某' }));
    expect(await screen.findByRole('button', { name: 'li-main-s1' })).toBeInTheDocument();

    expect(
      requestedUrls.some((u) =>
        u.endsWith('/api/sessions?case_id=case-zhang&branch=work%2Fdraft-20261218-183000-a1b2'),
      ),
    ).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('/api/sessions?case_id=case-li'))).toBe(true);

    // Strictly ZERO localStorage writes for clinical/session data
    for (const [key] of setItemSpy.mock.calls) {
      expect([BASE_URL_STORAGE_KEY, DRAWER_WIDTH_STORAGE_KEY]).toContain(key);
    }
    expect(window.localStorage.length).toBe(0);
  });
});
