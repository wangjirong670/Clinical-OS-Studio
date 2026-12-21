import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../App';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMockHealth() {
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
  };
}

function makeMockProviderConfig() {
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
  };
}

const SAMPLE_CASE = {
  ledger_id: 'case-zhang',
  name: '张某某',
  main_head: 'oid-main-1',
  branches: [
    { name: 'main', full_ref: 'refs/heads/main', head_oid: 'oid-main-1', is_main: true },
    {
      name: 'work/draft-20261218-183000-a1b2',
      full_ref: 'refs/heads/work/draft-20261218-183000-a1b2',
      head_oid: 'oid-work-1',
    },
  ],
  stale_locks: [],
  main_monotonicity: { current_main: 'oid-main-1', last_known_main: 'oid-main-1', status: 'ok' },
};

describe('S8 Composer @ and / completion', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads all 4 @ namespaces from API, shows honest verbatim hint, and inserts via ArrowDown + Enter without submitting', async () => {
    let chatCalled = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [SAMPLE_CASE] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/ledgers/case-zhang')) {
        return jsonResponse({
          ok: true,
          ledger: { ...SAMPLE_CASE, main_files: [], main_history: [] },
        });
      }
      if (url.includes('/api/sessions?ledger_id=case-zhang')) {
        return jsonResponse({ ok: true, sessions: [] });
      }
      if (url.endsWith('/api/sources')) {
        return jsonResponse({
          ok: true,
          configured: true,
          files: [
            { rel_path: 'guideline.md', size_bytes: 512, sha256: 'sha-g' },
            { rel_path: 'source:cardio_ref/esc-2023.md', size_bytes: 1024, sha256: 'sha-s' },
            { rel_path: 'plugin:cardiology/hf-guide.md', size_bytes: 768, sha256: 'sha-p' },
          ],
        });
      }
      if (url.endsWith('/api/sources/mounts')) {
        return jsonResponse({
          ok: true,
          mounts: {
            primary: null,
            saved_mounts: [{ alias: 'cardio_ref', available: true, file_count: 5, path: '/refs/cardio' }],
            plugin_mounts: [],
          },
        });
      }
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
          plugins: [
            {
              name: 'cardiology',
              description: '心内科插件',
              skills: [{ name: 'hf-checklist', description: '心衰核对' }],
            },
          ],
        });
      }
      if (
        url.endsWith(
          '/api/ledgers/case-zhang/branches/work%2Fdraft-20261218-183000-a1b2/files',
        )
      ) {
        return jsonResponse({
          ok: true,
          branch: 'work/draft-20261218-183000-a1b2',
          read_only: false,
          files: [{ path: 'admission.md', size: 120, content: '# 入院记录' }],
          proposal_draft: null,
        });
      }
      if (url.endsWith('/api/chat')) {
        chatCalled = true;
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '张某某' }));
    await screen.findByRole('button', { name: /草稿 · 18:30/ });

    const textarea = screen.getByLabelText('消息输入框') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '请核对 @', selectionStart: 5 } });

    const listbox = await screen.findByRole('listbox', { name: '路径引用补全' });
    expect(listbox).toHaveTextContent('插入路径引用文本（供模型按需调工具查阅）');

    await waitFor(() => {
      expect(within(listbox).getByRole('option', { name: /@case:admission\.md/ })).toBeInTheDocument();
    });
    expect(within(listbox).getByRole('option', { name: /@source:cardio_ref \/refs\/cardio/ })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: /@source:cardio_ref\/esc-2023\.md/ })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: /@plugin:cardiology\/hf-guide\.md/ })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: /@plugin:cardiology 心内科插件/ })).toBeInTheDocument();
    expect(within(listbox).getByRole('option', { name: /@primary:guideline\.md/ })).toBeInTheDocument();
    // Never prefix source: or plugin: with @primary:
    expect(within(listbox).queryByText(/@primary:source:/)).not.toBeInTheDocument();
    expect(within(listbox).queryByText(/@primary:plugin:/)).not.toBeInTheDocument();

    // First option (@case:admission.md) is active; ArrowDown moves to @source:cardio_ref
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(
      within(listbox).getByRole('option', { name: /@source:cardio_ref \/refs\/cardio/ }),
    ).toHaveAttribute('aria-selected', 'true');

    // Enter replaces @ with @source:cardio_ref + space and does NOT submit
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(textarea.value).toBe('请核对 @source:cardio_ref ');
    expect(screen.queryByRole('listbox', { name: '路径引用补全' })).not.toBeInTheDocument();
    expect(chatCalled).toBe(false);
  });

  it('filters 2,000 source files smoothly and caps rendered DOM rows at 60', async () => {
    const manyFiles = Array.from({ length: 2000 }, (_, i) => ({
      rel_path: `doc-${String(i + 1).padStart(4, '0')}.md`,
      size_bytes: 100,
      sha256: `sha-${i + 1}`,
    }));

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/sources')) {
        return jsonResponse({ ok: true, configured: true, files: manyFiles });
      }
      if (url.endsWith('/api/sources/mounts')) {
        return jsonResponse({
          ok: true,
          mounts: { primary: null, saved_mounts: [], plugin_mounts: [] },
        });
      }
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({
          ok: true,
          data_dir: '/data',
          source_dir: '/sources',
          source_file_count: 2000,
          os_user: 'doc',
          provider: 'mock',
          model: 'mock-clinical-v1',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: ['text'],
          plugins: [],
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = (await screen.findByLabelText('消息输入框')) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '@primary:', selectionStart: 9 } });

    const listbox = await screen.findByRole('listbox', { name: '路径引用补全' });
    await waitFor(() => {
      expect(within(listbox).getAllByRole('option')).toHaveLength(60);
    });
    expect(listbox).toHaveTextContent('显示前 60 / 共 2000 项，继续输入缩小范围');

    fireEvent.change(textarea, {
      target: { value: '@primary:doc-199', selectionStart: 16 },
    });
    await waitFor(() => {
      expect(within(listbox).getAllByRole('option')).toHaveLength(10);
    });
    expect(within(listbox).getByRole('option', { name: /@primary:doc-1999\.md/ })).toBeInTheDocument();
  });

  it('orders built-in /compact & /reset ahead of colliding plugin skill, supports keyboard selection and Escape', async () => {
    let compactCalled = false;
    let chatCalled = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/sources')) {
        return jsonResponse({ ok: true, configured: false, files: [] });
      }
      if (url.endsWith('/api/sources/mounts')) {
        return jsonResponse({
          ok: true,
          mounts: { primary: null, saved_mounts: [], plugin_mounts: [] },
        });
      }
      if (url.endsWith('/api/workspace/status')) {
        return jsonResponse({
          ok: true,
          data_dir: '/data',
          source_dir: null,
          source_file_count: 0,
          os_user: 'doc',
          provider: 'mock',
          model: 'mock-clinical-v1',
          base_url: 'http://127.0.0.1:3000',
          auto_compact_percent: 80,
          input_modalities: ['text'],
          plugins: [
            {
              name: 'helper',
              skills: [
                { name: 'compact', description: '插件自定义压缩' },
                'soap-note',
              ],
            },
          ],
        });
      }
      if (url.endsWith('/api/sessions/compact')) {
        compactCalled = true;
        return jsonResponse({
          ok: true,
          compacted: true,
          epoch: 1,
          folded_messages: 2,
          kept_messages: 1,
          summary: 'ok',
          message: null,
        });
      }
      if (url.endsWith('/api/chat')) {
        chatCalled = true;
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = (await screen.findByLabelText('消息输入框')) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '/', selectionStart: 1 } });

    const listbox = await screen.findByRole('listbox', { name: '命令与专科技能补全' });
    await waitFor(() => {
      expect(within(listbox).getAllByRole('option')).toHaveLength(4);
    });

    const options = within(listbox).getAllByRole('option');
    expect(options[0]).toHaveTextContent('/compact');
    expect(options[0]).toHaveTextContent('内置 · 整理压缩较早上下文');
    expect(options[1]).toHaveTextContent('/reset');
    expect(options[1]).toHaveTextContent('内置 · 重置当前内存会话');
    expect(options[2]).toHaveTextContent('/compact');
    expect(options[2]).toHaveTextContent('helper · 插件自定义压缩');
    expect(options[3]).toHaveTextContent('/soap-note');

    // Escape dismisses popover
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: '命令与专科技能补全' })).not.toBeInTheDocument();

    // Inline slashes (e.g. BP 120/80 or space + /soap) must NOT trigger slash popover
    fireEvent.change(textarea, { target: { value: '血压 120/80', selectionStart: 9 } });
    expect(screen.queryByRole('listbox', { name: '命令与专科技能补全' })).not.toBeInTheDocument();

    fireEvent.change(textarea, { target: { value: '请用 /soap', selectionStart: 8 } });
    expect(screen.queryByRole('listbox', { name: '命令与专科技能补全' })).not.toBeInTheDocument();

    // Line-start /soap triggers popover properly and supports string skill entries
    fireEvent.change(textarea, { target: { value: '/soap', selectionStart: 5 } });
    const listbox2 = await screen.findByRole('listbox', { name: '命令与专科技能补全' });
    expect(within(listbox2).getByRole('option', { name: /\/soap-note/ })).toBeInTheDocument();
    expect(within(listbox2).getByText('helper · 来自插件 helper')).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(textarea.value).toBe('/soap-note ');
    expect(chatCalled).toBe(false);

    // Selecting built-in /compact executes compactSession directly
    fireEvent.change(textarea, { target: { value: '/com', selectionStart: 4 } });
    const listbox3 = await screen.findByRole('listbox', { name: '命令与专科技能补全' });
    const compactOpts = within(listbox3).getAllByRole('option', { name: /\/compact/ });
    expect(compactOpts).toHaveLength(2);
    // Built-in /compact is index 0
    fireEvent.keyDown(textarea, { key: 'Enter' });

    await waitFor(() => expect(compactCalled).toBe(true));
    expect(chatCalled).toBe(false);
  });
});
