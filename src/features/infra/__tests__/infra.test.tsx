import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from '../../../transport/types';
import { ClinicianPrefsModal } from '../ClinicianPrefsModal';
import { DoctorModal } from '../DoctorModal';
import { McpModal } from '../McpModal';
import { PluginsModal } from '../PluginsModal';
import { ProviderSetupCard } from '../ProviderSetupCard';
import { SettingsModal } from '../SettingsModal';
import { SourcesMountsModal } from '../SourcesMountsModal';

function selectCustomOption(label: string, optionText: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole('option', { name: optionText }));
}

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

  it('ProviderSetupCard probes models (with kind + api_key_env), drops air fields, and saves config', async () => {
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
              id: 'claude-3-5-sonnet',
              display_name: 'Claude 3.5 Sonnet',
              context_window: 200000,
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

    selectCustomOption('接口类型', 'Anthropic Messages');
    fireEvent.click(screen.getByRole('button', { name: '读取环境变量名' }));
    fireEvent.change(screen.getByPlaceholderText(/OPENAI_API_KEY/), {
      target: { value: 'ANTHROPIC_API_KEY' },
    });
    fireEvent.click(screen.getByRole('button', { name: '探测可用模型' }));

    expect(await screen.findByText('claude-3-5-sonnet')).toBeInTheDocument();
    expect(probeBody).toMatchObject({
      kind: 'anthropic_messages',
      provider: 'anthropic_messages',
      api_key_env: 'ANTHROPIC_API_KEY',
    });

    // Auto-filled single matched model metadata; air fields removed
    expect(screen.getByLabelText('上下文窗口（tokens）')).toHaveValue(200000);
    expect(screen.getByLabelText('最大输出长度（tokens）')).toHaveValue(8192);
    expect(screen.queryByLabelText('支持图片视觉输入')).not.toBeInTheDocument();
    expect(screen.queryByText('模型显示名称')).not.toBeInTheDocument();

    // Clear context window and keep reasoning default -> explicit clear flags
    fireEvent.change(screen.getByLabelText('上下文窗口（tokens）'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(savedBody).toMatchObject({
      provider: 'anthropic_messages',
      kind: 'anthropic_messages',
      model: 'claude-3-5-sonnet',
      context_window_tokens: null,
      clear_context_window: true,
      max_tokens: 8192,
      reasoning_effort: null,
      clear_reasoning_effort: true,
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

  it('PluginsModal renders local plugins, badges, skills, and diagnostics without marketplace', () => {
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
            source_file_count: 4,
            has_mcp_config: true,
          },
        ]}
        diagnostics={[{ path: 'plugins/broken/plugin.toml', message: '清单字段缺失' }]}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/不提供远程插件市场/)).toBeInTheDocument();
    expect(screen.getByText('cardiology-pack')).toBeInTheDocument();
    expect(screen.getByText('v1.2.0')).toBeInTheDocument();
    expect(screen.getByText('含真源（4 份）')).toBeInTheDocument();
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
          mcp_enabled: true,
          mcp_servers: [
            {
              name: 'pubmed-ro',
              source: 'user',
              transport: 'stdio',
              enabled: true,
              status: 'ready',
              tools: ['search_articles'],
              read_only: true,
            },
          ],
          mcp: {
            initialized: true,
            servers: [
              {
                name: 'pubmed-ro',
                source: 'user',
                transport: 'stdio',
                enabled: true,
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
      if (url.includes('/api/operator') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({
          ok: true,
          enabled: true,
          filename: 'CLINICIAN.md',
          path: '/home/doc/.clinical-os/CLINICIAN.md',
          exists: true,
          content: '- 简洁分点',
          snapshot_taken: true,
        });
      }
      if (url.endsWith('/api/operator') && init?.method === 'PUT') {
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
          ok: true,
          distro: 'Clinical-OS',
          distro_version: '1.0.0',
          kernel_abi_version: '0.1.0',
          provider: {
            config: {
              kind: 'mock',
              model: 'mock-v1',
              base_url: 'http://127.0.0.1:3000',
              config_source: 'cli',
              has_api_key: true,
              api_key_source: 'mock',
            },
            probe: { reachable: true, models: [], error: null },
          },
          sources: {
            primary_root: '/sources',
            saved_mounts: [],
            plugin_mounts: [],
          },
          plugins: {
            plugins: [{ name: 'demo', skills: ['s1', 's2'] }],
            diagnostics: [],
          },
          clinician: {
            ok: true,
            enabled: true,
            filename: 'CLINICIAN.md',
            path: '/CLINICIAN.md',
            exists: false,
            content: '',
            snapshot_taken: false,
          },
          ledgers: {
            data_dir_configured: true,
            ledgers: [
              {
                ledger_id: 'c1',
                name: '演示病例',
                main_head: 'oid1',
                branch_count: 1,
                stale_lock_count: 0,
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

    // Default tab: 模型服务（已收口为当前生效模型只读卡 + 已保存的模型档案）
    expect(screen.getByRole('tab', { name: '模型服务' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/已锁定模型服务配置/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '另存为模型档案' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存模型配置' })).not.toBeInTheDocument();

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

  it('SettingsModal removes duplicate in-memory ProviderConfigForm, shows active read-only card, and supports save-current-as-profile', () => {
    render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={{
          ...BASE_PROVIDER_CONFIG,
          provider: 'anthropic_messages' as unknown as ProviderConfig['provider'],
          model: 'claude-sonnet-4',
          base_url: 'https://api.anthropic.com',
          api_key_source: 'env',
          api_key_env: 'ANTHROPIC_API_KEY',
          has_api_key: true,
          context_window_tokens: 200000,
          auto_compact_percent: 75,
          active_profile_id: null,
        }}
        providerProfiles={[]}
        activeProfileId={null}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    // Duplicate legacy form is gone
    expect(screen.queryByText('当前模型配置')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存模型配置' })).not.toBeInTheDocument();

    // Active read-only summary card correctly maps snake_case protocol without resetting to openai-chat
    const activeCard = screen.getByRole('region', { name: '当前生效模型' });
    expect(activeCard).toHaveTextContent('Anthropic Messages');
    expect(activeCard).toHaveTextContent('claude-sonnet-4');
    expect(activeCard).toHaveTextContent('环境变量 (ANTHROPIC_API_KEY)');
    expect(activeCard).toHaveTextContent('未关联档案（环境变量/启动参数）');
    expect(activeCard).toHaveTextContent('窗口 200k · 自动压缩 75%');

    // One-click "另存为模型档案" opens pre-filled create editor without air fields
    fireEvent.click(screen.getByRole('button', { name: '另存为模型档案' }));
    expect(screen.getByRole('form', { name: '新建模型档案' })).toBeInTheDocument();
    expect(screen.getByLabelText('接口类型')).toHaveTextContent('Anthropic Messages');
    expect(screen.getByLabelText('模型标识（Model ID）')).toHaveValue('claude-sonnet-4');
    expect(screen.getByLabelText('自动压缩阈值（%）')).toHaveValue(75);
    expect(screen.getByLabelText('推理强度')).toBeDisabled();
    expect(screen.queryByLabelText('支持图片视觉输入')).not.toBeInTheDocument();
    expect(screen.queryByText('模型显示名称')).not.toBeInTheDocument();
  });

  it('ProviderProfilesSection fixes snake_case kind, probe kind/api_key_env, label↔name, save+activate chaining, and clearing fields', async () => {
    const callOrder: string[] = [];
    let probeBody: Record<string, unknown> | null = null;
    let putBody: Record<string, unknown> | null = null;
    const onProviderSaved = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/provider/probe') && method === 'POST') {
        callOrder.push('probe');
        probeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          reachable: true,
          models: [
            {
              id: 'gpt-5',
              context_window: 256000,
              max_output_tokens: 16384,
            },
          ],
          matched_model: null,
          error: null,
        });
      }
      if (url.endsWith('/api/provider/profiles/openai-resp') && method === 'PUT') {
        callOrder.push('put');
        putBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          profile: {
            id: 'openai-resp',
            label: String(putBody.label ?? putBody.name ?? 'openai-resp'),
            kind: 'openai_responses',
            base_url: String(putBody.base_url ?? ''),
            model: String(putBody.model ?? ''),
            api_key_env: String(putBody.api_key_env ?? ''),
            has_api_key: true,
            has_saved_api_key: false,
            api_key_source: 'env',
            context_window_tokens: null,
            max_tokens: Number(putBody.max_tokens ?? 8192),
            auto_compact_percent: Number(putBody.auto_compact_percent ?? 80),
            reasoning_effort: null,
          },
          active_profile_id: null,
          provider_config: BASE_PROVIDER_CONFIG,
        });
      }
      if (url.endsWith('/api/provider/profiles/openai-resp/activate') && method === 'POST') {
        callOrder.push('activate');
        return jsonResponse({
          ...BASE_PROVIDER_CONFIG,
          provider: 'openai_responses',
          model: 'gpt-5',
          active_profile_id: 'openai-resp',
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={BASE_PROVIDER_CONFIG}
        providerProfiles={[
          {
            id: 'openai-resp',
            name: '旧英文占位名',
            label: '院内主模型（中文）',
            provider: 'openai_responses' as unknown as ProviderConfig['provider'],
            base_url: 'https://api.openai.com/v1',
            model: 'gpt-4.1',
            api_key_env: 'OPENAI_API_KEY',
            has_api_key: true,
            has_saved_api_key: false,
            api_key_source: 'env',
            context_window_tokens: 128000,
            max_tokens: 8192,
            auto_compact_percent: 80,
            input_modalities: ['text'],
            reasoning_effort: 'high',
          },
        ]}
        activeProfileId={null}
        onProviderSaved={onProviderSaved}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    // Displays Chinese label and normalized snake_case kind
    expect(screen.getByText('院内主模型（中文）')).toBeInTheDocument();
    expect(screen.getByText('OpenAI Responses')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '编辑档案 院内主模型（中文）' }));
    expect(screen.getByLabelText('档案名称')).toHaveValue('院内主模型（中文）');
    expect(screen.getByLabelText('接口类型')).toHaveTextContent('OpenAI Responses');
    expect(screen.getByLabelText('推理强度')).toHaveTextContent('高');

    // Probe forwards kind + api_key_env
    fireEvent.click(screen.getByRole('button', { name: '探测可用模型' }));
    expect(await screen.findByText('gpt-5')).toBeInTheDocument();
    expect(probeBody).toMatchObject({
      kind: 'openai_responses',
      provider: 'openai_responses',
      api_key_env: 'OPENAI_API_KEY',
    });

    // Clear context window + reset reasoning effort to off + adjust auto_compact_percent
    fireEvent.change(screen.getByLabelText('档案名称'), { target: { value: '门诊主力中文名' } });
    fireEvent.change(screen.getByLabelText('上下文窗口（tokens）'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('自动压缩阈值（%）'), { target: { value: '70' } });
    selectCustomOption('推理强度', '关闭');

    // "保存并立即启用" MUST chain PUT -> POST /activate
    fireEvent.click(screen.getByRole('button', { name: '保存并立即启用' }));

    await waitFor(() => expect(callOrder).toEqual(['probe', 'put', 'activate']));
    expect(putBody).toMatchObject({
      name: '门诊主力中文名',
      label: '门诊主力中文名',
      kind: 'openai_responses',
      model: 'gpt-5',
      auto_compact_percent: 70,
      context_window_tokens: null,
      clear_context_window: true,
      reasoning_effort: null,
      clear_reasoning_effort: true,
      activate: false,
    });
    expect(await screen.findByText(/已保存并启用档案「门诊主力中文名」/)).toBeInTheDocument();
    expect(onProviderSaved).toHaveBeenCalled();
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

    const profilesList = screen.getByRole('list', { name: '已保存模型档案列表' });
    expect(within(profilesList).getByText('已存密钥')).toBeInTheDocument();
    expect(within(profilesList).getByText('未配置密钥')).toBeInTheDocument();
    expect(within(profilesList).getByText('当前使用中')).toBeInTheDocument();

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
    expect(putBodies[0]?.body).toMatchObject({
      name: 'DeepSeek 日常',
      label: 'DeepSeek 日常',
      clear_api_key: true,
      activate: false,
    });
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

  it('ProviderProfilesSection enforces strict apiKeyMode mutual exclusion for probe and save (key vs env)', async () => {
    const probeBodies: Array<Record<string, unknown>> = [];
    const putBodies: Array<{ url: string; body: Record<string, unknown> }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/provider/probe') && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        probeBodies.push(body);
        return jsonResponse({
          reachable: true,
          models: [{ id: 'local-qwen', context_window: 32768, max_output_tokens: 4096 }],
          matched_model: null,
          error: null,
        });
      }
      if (url.includes('/api/provider/profiles/') && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        putBodies.push({ url, body });
        return jsonResponse({
          ok: true,
          profile: {
            id: url.split('/').pop() ?? 'profile',
            label: String(body.label ?? body.name ?? 'profile'),
            kind: String(body.kind ?? 'openai_chat'),
            base_url: String(body.base_url ?? ''),
            model: String(body.model ?? ''),
            api_key_env: typeof body.api_key_env === 'string' ? body.api_key_env : '',
            has_api_key: !body.clear_api_key,
            has_saved_api_key: !body.clear_api_key,
            api_key_source: body.api_key_env ? 'env' : 'none',
            max_tokens: 4096,
            auto_compact_percent: 80,
          },
          active_profile_id: null,
          provider_config: BASE_PROVIDER_CONFIG,
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={BASE_PROVIDER_CONFIG}
        providerProfiles={[
          {
            id: 'saved-key-profile',
            name: '已存明文档案',
            label: '已存明文档案',
            provider: 'openai-chat',
            base_url: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
            api_key_env: 'OPENAI_API_KEY',
            has_api_key: true,
            has_saved_api_key: true,
            api_key_source: 'override',
            max_tokens: 4096,
            auto_compact_percent: 80,
            input_modalities: ['text'],
          },
        ]}
        activeProfileId={null}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    // Case A: key mode (new keyless local model) must omit api_key_env on probe and explicitly send api_key_env: null on save
    fireEvent.click(screen.getByRole('button', { name: '新增模型' }));
    fireEvent.change(screen.getByLabelText('档案名称'), { target: { value: '本机免密模型' } });
    fireEvent.change(screen.getByLabelText('档案标识（ID）'), { target: { value: 'local-free' } });
    fireEvent.change(screen.getByLabelText('服务地址（Base URL）'), {
      target: { value: 'http://127.0.0.1:11434/v1' },
    });
    fireEvent.click(screen.getByRole('button', { name: '探测可用模型' }));

    await waitFor(() => expect(probeBodies).toHaveLength(1));
    expect('api_key_env' in probeBodies[0]!).toBe(false);
    expect('api_key' in probeBodies[0]!).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '保存档案' }));
    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]?.url).toContain('/api/provider/profiles/local-free');
    expect('api_key_env' in putBodies[0]!.body).toBe(true);
    expect(putBodies[0]?.body.api_key_env).toBeNull();
    expect('api_key' in putBodies[0]!.body).toBe(false);

    // Case B: switching an override-key profile to env mode must omit plaintext api_key on probe/save and auto-send clear_api_key: true
    fireEvent.click(screen.getByRole('button', { name: '编辑档案 已存明文档案' }));
    fireEvent.change(screen.getByLabelText('API Key（可选）'), {
      target: { value: 'sk-temp-should-not-leak' },
    });
    fireEvent.click(screen.getByRole('button', { name: '引用环境变量' }));
    fireEvent.change(screen.getByLabelText('密钥环境变量名'), {
      target: { value: 'ALT_OPENAI_KEY' },
    });
    fireEvent.click(screen.getByRole('button', { name: '探测可用模型' }));

    await waitFor(() => expect(probeBodies).toHaveLength(2));
    expect(probeBodies[1]?.api_key_env).toBe('ALT_OPENAI_KEY');
    expect('api_key' in probeBodies[1]!).toBe(false);
    expect('profile_id' in probeBodies[1]!).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '保存档案' }));
    await waitFor(() => expect(putBodies).toHaveLength(2));
    expect(putBodies[1]?.url).toContain('/api/provider/profiles/saved-key-profile');
    expect(putBodies[1]?.body).toMatchObject({
      api_key_env: 'ALT_OPENAI_KEY',
      clear_api_key: true,
    });
    expect('api_key' in putBodies[1]!.body).toBe(false);
  });

  it('allows configuring independent compact helper profile via CustomSelect and calls PUT /api/provider/compact-profile', async () => {
    const compactCalls: Array<Record<string, unknown>> = [];
    const onProviderSaved = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/provider/compact-profile') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        compactCalls.push(body);
        return jsonResponse({ ok: true, compact_profile_id: body.profile_id ?? null });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <SettingsModal
        open
        initialTab="provider"
        baseUrl="http://127.0.0.1:3000"
        providerConfig={{
          provider: 'openai-chat',
          model: 'gpt-4o',
          model_display_name: null,
          base_url: 'https://api.openai.com/v1',
          api_key_env: 'OPENAI_API_KEY',
          api_key_source: 'override',
          has_api_key: true,
          config_source: 'profile',
          max_tokens: 4096,
          context_window_tokens: 128000,
          auto_compact_percent: 80,
          input_modalities: ['text'],
          persisted: true,
          model_profiles: [],
          active_profile_id: 'main-pro',
        }}
        providerProfiles={[
          {
            id: 'main-pro',
            name: '主力临床模型',
            provider: 'openai-chat',
            base_url: 'https://api.openai.com/v1',
            model: 'gpt-4o',
            api_key_env: 'OPENAI_API_KEY',
            has_api_key: true,
            has_saved_api_key: true,
            api_key_source: 'override',
            max_tokens: 4096,
            auto_compact_percent: 80,
            input_modalities: ['text'],
          },
          {
            id: 'cheap-flash',
            name: '轻量压缩模型',
            provider: 'openai-chat',
            base_url: 'https://api.openai.com/v1',
            model: 'gpt-4o-mini',
            api_key_env: 'OPENAI_API_KEY',
            has_api_key: true,
            has_saved_api_key: true,
            api_key_source: 'override',
            max_tokens: 4096,
            auto_compact_percent: 80,
            input_modalities: ['text'],
          },
        ]}
        activeProfileId="main-pro"
        compactProfileId={null}
        onProviderSaved={onProviderSaved}
        onReconnect={() => {}}
        onClose={() => {}}
      />,
    );

    const compactSection = screen.getByTestId('compact-profile-setting');
    const trigger = within(compactSection).getByRole('combobox');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: '轻量压缩模型 · gpt-4o-mini' }));

    await waitFor(() => expect(compactCalls).toHaveLength(1));
    expect(compactCalls[0]).toEqual({ profile_id: 'cheap-flash' });
    expect(onProviderSaved).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(/上下文压缩辅助模型已设为「轻量压缩模型」/),
    ).toBeInTheDocument();
  });
});
