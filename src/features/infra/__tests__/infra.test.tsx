import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '../../../transport/types';
import { ClinicianPrefsModal } from '../ClinicianPrefsModal';
import { DoctorModal } from '../DoctorModal';
import { McpModal } from '../McpModal';
import { PluginsModal } from '../PluginsModal';
import { ProviderSetupCard } from '../ProviderSetupCard';
import { SettingsModal } from '../SettingsModal';
import { SourcesMountsModal } from '../SourcesMountsModal';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE_PROVIDER_CONFIG: ProviderConfig = {
  has_api_key: false,
  api_key_source: 'missing',
  api_key_env: 'OPENAI_API_KEY',
  config_source: 'default',
  provider: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  model: '',
  model_display_name: null,
  context_window_tokens: null,
  max_tokens: 4096,
  auto_compact_percent: 80,
  input_modalities: ['text'],
  persisted: false,
  model_profiles: [],
};

describe('M2 infra modals and ProviderSetupCard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__;
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__;
  });

  it('ProviderSetupCard probes models, auto-fills metadata, and saves config', async () => {
    let probeBody: Record<string, unknown> | null = null;
    let savedBody: Record<string, unknown> | null = null;
    const onSaved = vi.fn();
    const onOpenMounts = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/provider/probe')) {
        probeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          reachable: true,
          models: [
            {
              id: 'gpt-4o-mini',
              display_name: 'GPT-4o Mini',
              context_window: 128000,
              max_output_tokens: 8192,
              input_modalities: ['text', 'image'],
              output_modalities: ['text'],
            },
          ],
          matched_model: null,
          error: null,
        });
      }
      if (url.endsWith('/api/provider/config') && init?.method === 'POST') {
        savedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(
      <ProviderSetupCard
        baseUrl="http://127.0.0.1:3000"
        providerConfig={BASE_PROVIDER_CONFIG}
        onSaved={onSaved}
        onOpenSourcesMounts={onOpenMounts}
      />,
    );

    fireEvent.change(screen.getByLabelText('接口类型'), { target: { value: 'anthropic-messages' } });
    fireEvent.click(screen.getByRole('button', { name: '直接填写 API Key' }));
    fireEvent.change(screen.getByPlaceholderText(/粘贴 API Key/), { target: { value: 'sk-test-123' } });
    fireEvent.click(screen.getByRole('button', { name: '探测可用模型' }));

    expect(await screen.findByText('gpt-4o-mini')).toBeInTheDocument();
    expect(probeBody).toMatchObject({
      provider: 'anthropic-messages',
      api_key: 'sk-test-123',
    });

    // Auto-filled single matched model metadata
    expect(screen.getByLabelText('上下文窗口（tokens）')).toHaveValue(128000);
    expect(screen.getByLabelText('最大输出长度（tokens）')).toHaveValue(8192);
    expect(screen.getByLabelText('支持图片视觉输入')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(savedBody).toMatchObject({
      provider: 'anthropic-messages',
      model: 'gpt-4o-mini',
      context_window_tokens: 128000,
      max_tokens: 8192,
      input_modalities: ['text', 'image'],
    });

    fireEvent.click(screen.getByRole('button', { name: /挂载只读资料目录/ }));
    expect(onOpenMounts).toHaveBeenCalledTimes(1);
  });

  it('ProviderSetupCard shows honest read-only managed state when locked', () => {
    render(
      <ProviderSetupCard
        baseUrl="http://127.0.0.1:3000"
        providerConfig={BASE_PROVIDER_CONFIG}
        locked
      />,
    );

    expect(screen.getByText(/机构策略统一托管/)).toBeInTheDocument();
    expect(screen.getByLabelText('接口类型')).toBeDisabled();
    expect(screen.getByRole('button', { name: '探测可用模型' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '保存配置' })).not.toBeInTheDocument();
  });

  it('SourcesMountsModal lists, adds (with native picker hook), removes mounts, and respects lockSourceMounts', async () => {
    let addedBody: Record<string, unknown> | null = null;
    let deletedAlias = '';
    const onMountsChanged = vi.fn();
    const onPickDirectory = vi.fn(async () => 'D:\\Guidelines\\Heart');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/sources/mounts') && method === 'GET') {
        return jsonResponse({
          ok: true,
          mounts: {
            primary: { alias: 'primary', path: 'D:\\Sources', file_count: 5, available: true },
            saved_mounts: [
              { alias: 'cardio', path: 'D:\\Cardio', file_count: 12, available: true },
            ],
            plugin_mounts: [],
          },
        });
      }
      if (url.endsWith('/api/sources/mounts') && method === 'POST') {
        addedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          mount: { alias: 'heart', path: 'D:\\Guidelines\\Heart', file_count: 3, available: true },
          mounts: {
            primary: { alias: 'primary', path: 'D:\\Sources', file_count: 5, available: true },
            saved_mounts: [
              { alias: 'cardio', path: 'D:\\Cardio', file_count: 12, available: true },
              { alias: 'heart', path: 'D:\\Guidelines\\Heart', file_count: 3, available: true },
            ],
            plugin_mounts: [],
          },
        });
      }
      if (url.endsWith('/api/sources/mounts/cardio') && method === 'DELETE') {
        deletedAlias = 'cardio';
        return jsonResponse({
          ok: true,
          alias: 'cardio',
          removed_path: 'D:\\Cardio',
          mounts: {
            primary: { alias: 'primary', path: 'D:\\Sources', file_count: 5, available: true },
            saved_mounts: [
              { alias: 'heart', path: 'D:\\Guidelines\\Heart', file_count: 3, available: true },
            ],
            plugin_mounts: [],
          },
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    const { rerender } = render(
      <SourcesMountsModal
        open
        baseUrl="http://127.0.0.1:3000"
        onPickDirectory={onPickDirectory}
        onMountsChanged={onMountsChanged}
        onClose={() => {}}
      />,
    );

    expect(await screen.findByText('D:\\Cardio')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择目录' }));
    await waitFor(() =>
      expect(screen.getByLabelText('本地目录绝对路径')).toHaveValue('D:\\Guidelines\\Heart'),
    );

    fireEvent.change(screen.getByLabelText('别名（可选）'), { target: { value: 'heart' } });
    fireEvent.click(screen.getByRole('button', { name: '挂载目录' }));

    await waitFor(() => expect(addedBody).toEqual({ path: 'D:\\Guidelines\\Heart', alias: 'heart' }));
    expect(onMountsChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '卸载 cardio' }));
    await waitFor(() => expect(deletedAlias).toBe('cardio'));

    rerender(
      <SourcesMountsModal
        open
        baseUrl="http://127.0.0.1:3000"
        locked
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/资料目录挂载已由机构策略锁定/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '挂载目录' })).toBeDisabled();
  });

  it('PluginsModal renders read-only plugins, badges, skills, and diagnostics', () => {
    render(
      <PluginsModal
        open
        plugins={[
          {
            name: 'cardiology-pack',
            version: '1.2.0',
            description: '心内科只读指南包',
            skills: ['hf-review', { name: 'ecg-checklist', description: '心电图检查清单' }],
            has_sources: true,
            has_mcp: true,
          },
        ]}
        diagnostics={[{ path: 'plugins/broken/plugin.toml', message: '清单字段缺失' }]}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/纯只读本地插件清单/)).toBeInTheDocument();
    expect(screen.getByText('cardiology-pack')).toBeInTheDocument();
    expect(screen.getByText('v1.2.0')).toBeInTheDocument();
    expect(screen.getByText('含真源目录')).toBeInTheDocument();
    expect(screen.getByText('含 MCP')).toBeInTheDocument();
    expect(screen.getByText('/hf-review')).toBeInTheDocument();
    expect(screen.getByText('/ecg-checklist')).toBeInTheDocument();
    expect(screen.getByText('清单字段缺失')).toBeInTheDocument();
  });

  it('McpModal shows non-green observation badge, reloads via POST /api/mcp/reload, and respects lock', async () => {
    let reloadCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/api/mcp/reload') && init?.method === 'POST') {
        reloadCount += 1;
        return jsonResponse({
          ok: true,
          mcp: {
            initialized: true,
            servers: [
              {
                name: 'pubmed-ro',
                source: 'config',
                transport: 'stdio',
                status: 'ready',
                tools: ['search_articles'],
                read_only: true,
              },
            ],
            diagnostics: [],
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { rerender } = render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[]}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/外部工具返回仅作观察参考 · 非绿灯/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重载配置' }));

    expect(await screen.findByText('pubmed-ro')).toBeInTheDocument();
    expect(screen.getByText('search_articles')).toBeInTheDocument();
    expect(screen.getByText('只读')).toBeInTheDocument();
    expect(reloadCount).toBe(1);

    rerender(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[]}
        locked
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: '重载配置' })).toBeDisabled();
  });

  it('ClinicianPrefsModal displays no-patient-facts redline, saves with PUT, and shows requires_new_session notice', async () => {
    let putMethod = '';
    let putBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/clinician') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({
          path: '/home/doc/.clinical-os/CLINICIAN.md',
          exists: true,
          content: '- 简洁分点',
          clinician_instructions_loaded: true,
          clinician_instructions_snapshot_taken: true,
        });
      }
      if (url.endsWith('/api/clinician') && init?.method === 'PUT') {
        putMethod = 'PUT';
        putBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          path: '/home/doc/.clinical-os/CLINICIAN.md',
          exists: true,
          cleared: false,
          bytes: 24,
          requires_new_session: true,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <ClinicianPrefsModal
        open
        baseUrl="http://127.0.0.1:3000"
        caseId="case-1"
        sessionId="sess-1"
        onClose={() => {}}
      />,
    );

    const privacyText = screen.getByText(/严禁写入任何具体患者事实/);
    const privacyBanner = privacyText.closest('.infra-banner');
    expect(privacyBanner).toHaveClass('infra-banner--neutral');
    expect(privacyBanner).not.toHaveClass('infra-banner--error');
    expect(screen.queryByText(/自由 Markdown（CLINICIAN\.md）/)).not.toBeInTheDocument();
    expect(await screen.findByDisplayValue('- 简洁分点')).toBeInTheDocument();
    expect(screen.getByText('已加载')).toBeInTheDocument();
    expect(screen.getByText('已固定快照')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('偏好内容（Markdown）'), {
      target: { value: '- 先给结论再列依据' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存偏好' }));

    expect(
      await screen.findByText('已保存，将在新开对话中生效（当前会话保持原快照不变）'),
    ).toBeInTheDocument();
    expect(putMethod).toBe('PUT');
    expect(putBody).toEqual({ content: '- 先给结论再列依据' });
  });

  it('DoctorModal renders all 5 diagnostic sections and re-runs check', async () => {
    let calls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/api/doctor')) {
        calls += 1;
        return jsonResponse({
          provider: {
            provider: 'mock',
            model: 'mock-v1',
            base_url: 'http://127.0.0.1:3000',
            config_source: 'cli',
            has_api_key: true,
            api_key_source: 'mock',
            probe: { reachable: true, models: [], error: null },
          },
          sources: {
            primary: { alias: 'primary', path: '/sources', file_count: 4, available: true },
            saved_mounts: [],
            plugin_mounts: [],
          },
          plugins: {
            plugin_count: 1,
            skill_count: 2,
            diagnostics: [],
          },
          clinician: {
            path: '/CLINICIAN.md',
            exists: false,
            clinician_instructions_loaded: false,
            clinician_instructions_snapshot_taken: false,
          },
          cases: {
            cases: [
              {
                case_id: 'c1',
                name: '演示病例',
                main_head: 'oid1',
                branches: [{ name: 'main', full_ref: 'refs/heads/main', head_oid: 'oid1', is_main: true }],
                stale_locks: [],
                main_monotonicity: { status: 'monotonic', last_known_main: 'oid1', current_main: 'oid1' },
              },
            ],
            error: null,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(<DoctorModal open baseUrl="http://127.0.0.1:3000" onClose={() => {}} />);

    expect(await screen.findByText('1. 模型与连通性')).toBeInTheDocument();
    expect(screen.getByText('2. 真源挂载')).toBeInTheDocument();
    expect(screen.getByText('3. 插件与诊断')).toBeInTheDocument();
    expect(screen.getByText('4. 个人偏好状态')).toBeInTheDocument();
    expect(screen.getByText('5. 病例概览')).toBeInTheDocument();
    expect(screen.getByText('离线演示 (mock)')).toBeInTheDocument();
    expect(screen.getByText('演示病例')).toBeInTheDocument();
    expect(calls).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '重新检测' }));
    await waitFor(() => expect(calls).toBe(2));
  });

  it('SettingsModal navigates multi-page tabs, toggles theme/density, and respects policy locks', () => {
    (window as unknown as Record<string, unknown>).__CLINICAL_OS_POLICY__ = {
      lockProviderConfig: true,
      lockSourceMounts: true,
    };

    const onReconnect = vi.fn();
    render(
      <SettingsModal
        open
        baseUrl="http://127.0.0.1:3000"
        providerConfig={BASE_PROVIDER_CONFIG}
        onReconnect={onReconnect}
        onClose={() => {}}
      />,
    );

    // Default tab: 模型服务
    expect(screen.getByRole('tab', { name: '模型服务' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/由机构策略统一托管/)).toBeInTheDocument();

    // Switch to 外观 tab
    fireEvent.click(screen.getByRole('tab', { name: '外观' }));
    expect(screen.getByText(/受策略托管/)).toBeInTheDocument();
    expect(screen.getByText(/模型服务配置、知识库挂载/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '暗夜阅读室' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: '紧凑' }));
    expect(document.documentElement.getAttribute('data-density')).toBe('compact');

    // Switch to 服务地址 tab
    fireEvent.click(screen.getByRole('tab', { name: '服务地址' }));
    fireEvent.change(screen.getByLabelText('后端服务地址'), {
      target: { value: 'https://clinic.internal:8443' },
    });
    fireEvent.click(screen.getByRole('button', { name: '重新连接' }));
    expect(onReconnect).toHaveBeenCalledWith('https://clinic.internal:8443');

    // Switch to MCP 工具 tab
    fireEvent.click(screen.getByRole('tab', { name: 'MCP 工具' }));
    expect(screen.getByText(/外部工具返回仅作观察参考 · 非绿灯/)).toBeInTheDocument();
  });

  it('SettingsModal renders desktop managed backend status and actions on connection tab', async () => {
    window.localStorage.setItem('clinical_os_studio.base_url', 'https://remote.clinic:8443');
    const onUseManaged = vi.fn();
    const onRestart = vi.fn();

    render(
      <SettingsModal
        open
        initialTab="connection"
        baseUrl="https://remote.clinic:8443"
        providerConfig={BASE_PROVIDER_CONFIG}
        isDesktop
        managedBackend={{
          managed: true,
          url: 'http://127.0.0.1:55111',
          pid: 6789,
          bin_path: 'C:\\bin\\clinical-os.exe',
          error: null,
        }}
        usingManagedBackend={false}
        onUseManagedBackend={onUseManaged}
        onRestartLocalBackend={onRestart}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('本机托管服务')).toBeInTheDocument();
    expect(screen.getByText('http://127.0.0.1:55111')).toBeInTheDocument();
    expect(screen.getByText('6789')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '恢复本机托管服务' }));
    expect(onUseManaged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '重启本机服务' }));
    await waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
  });

  it('ProviderConfigForm preserves existing reasoning_effort when editing max_tokens and disables control for anthropic-messages', async () => {
    let savedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/provider/config') && init?.method === 'POST') {
        savedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({ ...BASE_PROVIDER_CONFIG, ...savedBody });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { rerender } = render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={{ ...BASE_PROVIDER_CONFIG, model: 'deepseek-chat', reasoning_effort: 'high' }}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    const effortSlider = screen.getByRole('slider', { name: '默认思考强度' });
    expect(effortSlider).toHaveAttribute('data-effort', 'high');
    expect(effortSlider).toHaveAttribute('aria-valuenow', '4');

    fireEvent.change(screen.getByLabelText('最大输出长度（tokens）'), {
      target: { value: '8192' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存模型配置' }));

    await waitFor(() => expect(savedBody).not.toBeNull());
    expect(savedBody).toMatchObject({ max_tokens: 8192, reasoning_effort: 'high' });

    rerender(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={{
          ...BASE_PROVIDER_CONFIG,
          provider: 'anthropic-messages',
          reasoning_effort: 'high',
        }}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('slider', { name: '默认思考强度' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText(/安全忽略思考强度/)).toBeInTheDocument();
  });

  it('SettingsModal manages multi-provider profiles (masked key states, clear_api_key, activate error guide, delete confirm, zero localStorage key writes)', async () => {
    const putBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const deletedUrls: string[] = [];
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/provider/profiles/') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        putBodies.push({ url, body });
        return jsonResponse({
          ok: true,
          profile: {
            id: 'deepseek-daily',
            name: String(body.name ?? 'DeepSeek 日常'),
            provider: 'openai-chat',
            base_url: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            api_key_env: 'DEEPSEEK_API_KEY',
            has_api_key: !body.clear_api_key,
            has_saved_api_key: !body.clear_api_key,
            api_key_source: body.clear_api_key ? 'none' : 'override',
            max_tokens: 8192,
            auto_compact_percent: 80,
            input_modalities: ['text'],
            reasoning_effort: 'medium',
          },
          active_profile_id: 'deepseek-daily',
          provider_config: { ...BASE_PROVIDER_CONFIG, active_profile_id: 'deepseek-daily' },
        });
      }
      if (url.includes('/api/provider/profiles/') && init?.method === 'DELETE') {
        deletedUrls.push(url);
        return jsonResponse({
          ok: true,
          profile_id: 'deepseek-daily',
          deleted: true,
          active_profile_id: null,
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const onSwitchProfile = vi.fn(async (id: string) => {
      if (id === 'claude-missing') {
        return { ok: false, code: 'invalid_config', error: '缺少 ANTHROPIC_API_KEY' };
      }
      return { ok: true };
    });
    const onProviderSaved = vi.fn();

    render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={{ ...BASE_PROVIDER_CONFIG, active_profile_id: 'deepseek-daily' }}
        providerProfiles={[
          {
            id: 'deepseek-daily',
            name: 'DeepSeek 日常',
            provider: 'openai-chat',
            base_url: 'https://api.deepseek.com/v1',
            model: 'deepseek-chat',
            api_key_env: 'DEEPSEEK_API_KEY',
            has_api_key: true,
            has_saved_api_key: true,
            api_key_source: 'override',
            context_window_tokens: 131072,
            max_tokens: 8192,
            auto_compact_percent: 80,
            input_modalities: ['text'],
            reasoning_effort: 'medium',
          },
          {
            id: 'claude-missing',
            name: 'Claude 审阅',
            provider: 'anthropic-messages',
            base_url: 'https://api.anthropic.com',
            model: 'claude-sonnet',
            api_key_env: 'ANTHROPIC_API_KEY',
            has_api_key: false,
            has_saved_api_key: false,
            api_key_source: 'none',
            max_tokens: 8192,
            auto_compact_percent: 80,
            input_modalities: ['text'],
          },
        ]}
        activeProfileId="deepseek-daily"
        onSwitchProfile={onSwitchProfile}
        onProviderSaved={onProviderSaved}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('已存密钥')).toBeInTheDocument();
    expect(screen.getByText('未配置密钥')).toBeInTheDocument();
    expect(screen.getByText('当前使用中')).toBeInTheDocument();

    // Activating a profile missing its key shows error and offers one-click edit jump
    fireEvent.click(screen.getByRole('button', { name: '启用' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('无法启用「Claude 审阅」');
    fireEvent.click(screen.getByRole('button', { name: '编辑补填' }));
    expect(screen.getByLabelText('档案名称')).toHaveValue('Claude 审阅');

    // Editing saved-key profile shows keep-existing placeholder and supports clear_api_key
    fireEvent.click(screen.getByRole('button', { name: '编辑档案 DeepSeek 日常' }));
    const keyInput = screen.getByLabelText('API Key（可选）') as HTMLInputElement;
    expect(keyInput.value).toBe('');
    expect(keyInput.placeholder).toContain('已保存密钥，留空保持不变');

    fireEvent.click(screen.getByLabelText('清除已保存密钥（回退到环境变量）'));
    fireEvent.click(screen.getByRole('button', { name: '保存档案' }));
    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]?.url).toContain('/api/provider/profiles/deepseek-daily');
    expect(putBodies[0]?.body).toMatchObject({ clear_api_key: true, activate: false });
    expect(putBodies[0]?.body.api_key).toBeUndefined();

    // Deleting active profile requires confirm and shows non-alarming continuation notice
    fireEvent.click(screen.getByRole('button', { name: '删除档案 DeepSeek 日常' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(deletedUrls).toHaveLength(1));
    expect(deletedUrls[0]).toContain('/api/provider/profiles/deepseek-daily');

    // Zero API key writes to localStorage
    for (const call of setItemSpy.mock.calls) {
      expect(String(call[1])).not.toContain('sk-');
    }
  });
});
