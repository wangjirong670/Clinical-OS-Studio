import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServerSummary, PluginInfo } from '../../../transport/types';
import { McpModal } from '../McpModal';
import { PLUGIN_AUTHORING_PREFILL, PluginsModal } from '../PluginsModal';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const USER_STDIO_SERVER: McpServerSummary = {
  name: 'pubmed-ro',
  source: 'user',
  transport: 'stdio',
  enabled: true,
  read_only: true,
  status: 'connected',
  tools: ['search_articles'],
  command: 'npx',
  args: ['-y', 'server-pubmed'],
  env_keys: ['PUBMED_API_KEY'],
};

const PLUGIN_HTTP_SERVER: McpServerSummary = {
  name: 'cardio-lookup',
  source: 'plugin:cardiology-pack',
  transport: 'http',
  enabled: true,
  read_only: true,
  status: 'error',
  tools: ['lookup_guideline'],
  url: 'https://mcp.example.org/cardio',
  header_keys: ['Authorization'],
  error: '上游超时（504）',
};

const SAMPLE_PLUGINS: PluginInfo[] = [
  {
    name: 'cardiology-pack',
    version: '1.2.0',
    description: '心内科只读指南与技能包',
    enabled: true,
    has_sources: true,
    source_file_count: 6,
    has_mcp_config: true,
    skills: [
      'hf-review',
      {
        name: 'ecg-checklist',
        qualified_name: 'cardiology-pack:ecg-checklist',
        description: '心电图判读核对清单',
      },
    ],
  },
  {
    name: 'renal-dose',
    version: '0.4.0',
    description: '肾功能剂量参考插件',
    enabled: false,
    has_sources: false,
    has_mcp: false,
    skills: ['egfr-check'],
  },
];

describe('McpModal (module 3)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('groups servers by user vs plugin source, shows status chips, and protects plugin servers from deletion', () => {
    render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[USER_STDIO_SERVER, PLUGIN_HTTP_SERVER]}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/外部工具返回仅作观察参考 · 非绿灯/)).toBeInTheDocument();
    expect(screen.getByText('用户自配服务（1）')).toBeInTheDocument();
    expect(screen.getByText('插件自带服务（1）')).toBeInTheDocument();

    const userItem = screen.getByText('pubmed-ro').closest('li')!;
    expect(within(userItem).getByText('已连接')).toBeInTheDocument();
    expect(within(userItem).getByText('只读')).toBeInTheDocument();
    expect(within(userItem).getByText('search_articles')).toBeInTheDocument();
    expect(within(userItem).getByRole('button', { name: '编辑 pubmed-ro' })).toBeInTheDocument();
    expect(within(userItem).getByRole('button', { name: '删除 pubmed-ro' })).toBeInTheDocument();
    expect(within(userItem).getByRole('switch', { name: '禁用服务 pubmed-ro' })).toBeChecked();

    const pluginItem = screen.getByText('cardio-lookup').closest('li')!;
    expect(within(pluginItem).getByText('插件：cardiology-pack')).toBeInTheDocument();
    expect(within(pluginItem).getByText('错误')).toBeInTheDocument();
    expect(within(pluginItem).getByText('上游超时（504）')).toBeInTheDocument();
    expect(within(pluginItem).getByText(/前往「插件与技能」/)).toBeInTheDocument();
    expect(within(pluginItem).queryByRole('button', { name: /删除/ })).not.toBeInTheDocument();
    expect(within(pluginItem).queryByRole('button', { name: /编辑/ })).not.toBeInTheDocument();
  });

  it('adds stdio server, edits existing server keeping secret keys when blank, toggles, and deletes with confirm', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const deleteCalls: string[] = [];
    const onServersChanged = vi.fn();
    const onReloaded = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/api/mcp/servers/') && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        putCalls.push({ url, body });
        if (url.endsWith('/drug-db')) {
          return jsonResponse({
            ok: true,
            mcp_enabled: true,
            mcp_servers: [
              USER_STDIO_SERVER,
              {
                name: 'drug-db',
                source: 'user',
                transport: 'stdio',
                enabled: true,
                read_only: true,
                status: 'connected',
                tools: ['lookup_drug'],
                command: 'uvx',
                args: ['drug-mcp'],
              },
            ],
          });
        }
        return jsonResponse({
          ok: true,
          mcp_enabled: true,
          mcp_servers: [
            {
              ...USER_STDIO_SERVER,
              enabled: body.enabled !== false,
              status: body.enabled === false ? 'disabled' : 'connected',
            },
          ],
        });
      }
      if (url.endsWith('/api/mcp/servers/pubmed-ro') && method === 'DELETE') {
        deleteCalls.push(url);
        return jsonResponse({
          ok: true,
          name: 'pubmed-ro',
          deleted: true,
          mcp_servers: [],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[USER_STDIO_SERVER]}
        onReloaded={onReloaded}
        onServersChanged={onServersChanged}
        onClose={() => {}}
      />,
    );

    // Add new stdio server
    fireEvent.click(screen.getByRole('button', { name: '新增服务' }));
    fireEvent.change(screen.getByLabelText('服务名称'), { target: { value: 'drug-db' } });
    fireEvent.change(screen.getByLabelText('启动命令（command）'), { target: { value: 'uvx' } });
    fireEvent.change(screen.getByLabelText('启动参数（每行一个）'), {
      target: { value: 'drug-mcp' },
    });
    fireEvent.change(screen.getByLabelText('环境变量'), { target: { value: 'DRUG_TOKEN=abc' } });
    fireEvent.click(screen.getByRole('button', { name: '保存服务' }));

    expect(await screen.findByText('drug-db')).toBeInTheDocument();
    expect(putCalls[0]?.url).toContain('/api/mcp/servers/drug-db');
    expect(putCalls[0]?.body).toMatchObject({
      transport: 'stdio',
      read_only: true,
      command: 'uvx',
      args: ['drug-mcp'],
      env: { DRUG_TOKEN: 'abc' },
    });

    // Edit existing server: shows saved key name with keep-blank hint, sends no env when blank
    fireEvent.click(screen.getByRole('button', { name: '编辑 pubmed-ro' }));
    expect(screen.getByText('PUBMED_API_KEY')).toBeInTheDocument();
    expect(screen.getByText(/已保存键名，留空保留原值/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存服务' }));

    await waitFor(() => expect(putCalls).toHaveLength(2));
    expect(putCalls[1]?.body.env).toBeUndefined();

    // Toggle disable switch
    fireEvent.click(screen.getByRole('switch', { name: '禁用服务 pubmed-ro' }));
    await waitFor(() => expect(putCalls).toHaveLength(3));
    expect(putCalls[2]?.body.enabled).toBe(false);
    expect(await screen.findByText('已禁用')).toBeInTheDocument();

    // Delete with inline confirm
    fireEvent.click(screen.getByRole('button', { name: '删除 pubmed-ro' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(deleteCalls).toHaveLength(1));
    expect(await screen.findByText('当前未配置外部只读 MCP 服务。')).toBeInTheDocument();
    expect(onServersChanged).toHaveBeenCalled();
    expect(onReloaded).toHaveBeenCalled();
  });

  it('validates and imports .mcp.json with overwrite option and refreshes from reloadMcp mcp_servers', async () => {
    let importBody: Record<string, unknown> | null = null;
    const onReloaded = vi.fn();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/mcp/servers/import-json') && init?.method === 'POST') {
        importBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          imported: ['lab-ref'],
          skipped: ['old-one'],
          mcp_servers: [
            {
              name: 'lab-ref',
              source: 'user',
              transport: 'http',
              enabled: true,
              read_only: true,
              status: 'connected',
              tools: ['get_range'],
              url: 'https://lab.example/mcp',
            },
          ],
        });
      }
      if (url.endsWith('/api/mcp/reload') && init?.method === 'POST') {
        return jsonResponse({
          ok: true,
          mcp_enabled: true,
          mcp_servers: [
            {
              name: 'reloaded-srv',
              source: 'user',
              transport: 'stdio',
              enabled: true,
              read_only: true,
              status: 'ready',
              tools: ['ping'],
            },
          ],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[]}
        onReloaded={onReloaded}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '粘贴 JSON 导入' }));
    const jsonBox = screen.getByLabelText('标准 .mcp.json 内容');
    fireEvent.change(jsonBox, { target: { value: '{bad json' } });
    fireEvent.click(screen.getByRole('button', { name: '校验并导入' }));
    expect(screen.getByRole('alert')).toHaveTextContent('JSON 格式有误');

    const validJson = JSON.stringify({
      mcpServers: { 'lab-ref': { url: 'https://lab.example/mcp' } },
    });
    fireEvent.change(jsonBox, { target: { value: validJson } });
    fireEvent.click(screen.getByLabelText('覆盖同名服务'));
    fireEvent.click(screen.getByRole('button', { name: '校验并导入' }));

    expect(await screen.findByText('lab-ref')).toBeInTheDocument();
    expect(importBody).toEqual({ raw_json: validJson, overwrite: true });
    expect(screen.getByText(/已导入 1 项，跳过 1 项同名服务/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重载配置' }));
    expect(await screen.findByText('reloaded-srv')).toBeInTheDocument();
    expect(onReloaded).toHaveBeenLastCalledWith(
      expect.objectContaining({
        servers: [expect.objectContaining({ name: 'reloaded-srv' })],
      }),
    );
  });

  it('disables add, import, reload, toggle, edit, and delete controls when policy locked', () => {
    render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[USER_STDIO_SERVER]}
        locked
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/重载配置已由机构策略锁定/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增服务' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '粘贴 JSON 导入' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重载配置' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: '禁用服务 pubmed-ro' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '编辑 pubmed-ro' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '删除 pubmed-ro' })).toBeDisabled();
  });

  it('resets local override snapshot when props update or modal reopens', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/api/mcp/reload') && init?.method === 'POST') {
        return jsonResponse({
          ok: true,
          mcp_enabled: true,
          mcp_servers: [
            {
              name: 'stale-reloaded',
              source: 'user',
              transport: 'stdio',
              enabled: true,
              read_only: true,
              status: 'connected',
              tools: [],
            },
          ],
          warnings: ['旧告警'],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { rerender } = render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[USER_STDIO_SERVER]}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '重载配置' }));
    expect(await screen.findByText('stale-reloaded')).toBeInTheDocument();
    expect(screen.getByText('旧告警')).toBeInTheDocument();

    // Parent pushes fresh props
    rerender(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[PLUGIN_HTTP_SERVER]}
        diagnostics={[{ path: 'mcp.json', source: 'user', server: 'cardio-lookup', message: '新诊断' }]}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText('stale-reloaded')).not.toBeInTheDocument();
    expect(screen.getByText('cardio-lookup')).toBeInTheDocument();
    expect(screen.getByText(/新诊断/)).toBeInTheDocument();

    // Reload again, then close and reopen with original servers
    fireEvent.click(screen.getByRole('button', { name: '重载配置' }));
    expect(await screen.findByText('stale-reloaded')).toBeInTheDocument();

    rerender(
      <McpModal
        open={false}
        baseUrl="http://127.0.0.1:3000"
        servers={[PLUGIN_HTTP_SERVER]}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );
    rerender(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[PLUGIN_HTTP_SERVER]}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText('stale-reloaded')).not.toBeInTheDocument();
    expect(screen.getByText('cardio-lookup')).toBeInTheDocument();
  });

  it('switches MCP transport to http via CustomSelect and submits url/headers', async () => {
    const putCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/mcp/servers/lab-http') && init?.method === 'PUT') {
        putCalls.push({
          url,
          body: JSON.parse(String(init.body)) as Record<string, unknown>,
        });
        return jsonResponse({
          ok: true,
          mcp_enabled: true,
          mcp_servers: [
            {
              name: 'lab-http',
              source: 'user',
              transport: 'http',
              enabled: true,
              read_only: true,
              status: 'connected',
              tools: ['get_lab_ref'],
              url: 'https://lab.example/mcp',
              header_keys: ['Authorization'],
            },
          ],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <McpModal
        open
        baseUrl="http://127.0.0.1:3000"
        servers={[]}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '新增服务' }));
    fireEvent.change(screen.getByLabelText('服务名称'), { target: { value: 'lab-http' } });

    const transportTrigger = screen.getByRole('combobox', { name: '传输类型' });
    fireEvent.click(transportTrigger);
    fireEvent.click(await screen.findByRole('option', { name: 'http（远程只读端点）' }));

    expect(screen.getByLabelText('服务地址（url）')).toBeInTheDocument();
    expect(screen.queryByLabelText('启动命令（command）')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('服务地址（url）'), {
      target: { value: 'https://lab.example/mcp' },
    });
    fireEvent.change(screen.getByLabelText('请求头'), {
      target: { value: 'Authorization: Bearer tok-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存服务' }));

    expect(await screen.findByText('lab-http')).toBeInTheDocument();
    expect(putCalls).toHaveLength(1);
    expect(putCalls[0]?.url).toContain('/api/mcp/servers/lab-http');
    expect(putCalls[0]?.body).toMatchObject({
      transport: 'http',
      read_only: true,
      url: 'https://lab.example/mcp',
      headers: { Authorization: 'Bearer tok-123' },
    });
  });
});

describe('PluginsModal (module 3)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders skill chips, source count, has_mcp_config badge, and avoids marketplace wording/actions', () => {
    render(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={SAMPLE_PLUGINS}
        diagnostics={[{ path: 'plugins/bad/plugin.json', message: '缺少 name 字段' }]}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('含真源（6 份）')).toBeInTheDocument();
    expect(screen.getByText('含 MCP')).toBeInTheDocument();
    expect(screen.getByText('/hf-review')).toBeInTheDocument();
    expect(screen.getByText('/ecg-checklist')).toBeInTheDocument();
    expect(screen.getByText('已启用')).toBeInTheDocument();
    expect(screen.getByText('已禁用')).toBeInTheDocument();
    expect(screen.getByText('缺少 name 字段')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /市场|商店|Git/i })).not.toBeInTheDocument();
  });

  it('supports local import (with directory picker), toggle enable, uninstall confirm, reload, and AI authoring callback', async () => {
    let importBody: Record<string, unknown> | null = null;
    let patchBody: Record<string, unknown> | null = null;
    let deletedUrl = '';
    const onPluginsChanged = vi.fn();
    const onStartPluginAuthoring = vi.fn();
    const onClose = vi.fn();
    const onPickDirectory = vi.fn(async () => 'D:\\Plugins\\ortho-pack');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/plugins/import') && method === 'POST') {
        importBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          plugin: { name: 'ortho-pack', version: '1.0.0', enabled: true, skills: ['fracture'] },
          plugins: [
            ...SAMPLE_PLUGINS,
            { name: 'ortho-pack', version: '1.0.0', enabled: true, skills: ['fracture'] },
          ],
        });
      }
      if (url.endsWith('/api/plugins/cardiology-pack') && method === 'PATCH') {
        patchBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          ok: true,
          name: 'cardiology-pack',
          enabled: false,
          plugins: [
            { ...SAMPLE_PLUGINS[0]!, enabled: false },
            SAMPLE_PLUGINS[1]!,
          ],
        });
      }
      if (url.endsWith('/api/plugins/renal-dose') && method === 'DELETE') {
        deletedUrl = url;
        return jsonResponse({
          ok: true,
          name: 'renal-dose',
          deleted: true,
          plugins: [{ ...SAMPLE_PLUGINS[0]!, enabled: false }],
        });
      }
      if (url.endsWith('/api/plugins/reload') && method === 'POST') {
        return jsonResponse({
          ok: true,
          plugins: [{ name: 'reloaded-plugin', enabled: true, skills: ['triage'] }],
          diagnostics: [],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    render(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={SAMPLE_PLUGINS}
        onPickDirectory={onPickDirectory}
        onPluginsChanged={onPluginsChanged}
        onStartPluginAuthoring={onStartPluginAuthoring}
        onClose={onClose}
      />,
    );

    // Import local plugin via picker
    fireEvent.click(screen.getByRole('button', { name: '导入本地插件' }));
    fireEvent.click(screen.getByRole('button', { name: '选择目录' }));
    await waitFor(() =>
      expect(screen.getByLabelText('插件目录绝对路径')).toHaveValue('D:\\Plugins\\ortho-pack'),
    );
    fireEvent.click(screen.getByLabelText('覆盖同名插件'));
    fireEvent.click(screen.getByRole('button', { name: '确认导入' }));

    expect(await screen.findByText('ortho-pack')).toBeInTheDocument();
    expect(importBody).toEqual({ source_path: 'D:\\Plugins\\ortho-pack', overwrite: true });

    // Toggle plugin disabled
    fireEvent.click(screen.getByRole('switch', { name: '禁用插件 cardiology-pack' }));
    await waitFor(() => expect(patchBody).toEqual({ enabled: false }));

    // Uninstall requires two-step confirm mentioning main history preservation
    fireEvent.click(screen.getByRole('button', { name: '卸载插件 renal-dose' }));
    expect(screen.getByText(/已落印到 main 的历史引文留痕不受影响/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
    await waitFor(() => expect(deletedUrl).toContain('/api/plugins/renal-dose'));

    // Reload plugins
    fireEvent.click(screen.getByRole('button', { name: '重载插件' }));
    expect(await screen.findByText('reloaded-plugin')).toBeInTheDocument();
    expect(screen.getByText('/triage')).toBeInTheDocument();
    expect(onPluginsChanged).toHaveBeenCalledTimes(4);

    // AI authoring triggers callback and closes modal
    fireEvent.click(screen.getByRole('button', { name: 'AI 制作新插件' }));
    expect(onStartPluginAuthoring).toHaveBeenCalledWith(PLUGIN_AUTHORING_PREFILL);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables mutating plugin controls when policy locked', () => {
    render(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={SAMPLE_PLUGINS}
        locked
        onStartPluginAuthoring={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/插件变更已由机构策略锁定/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入本地插件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重载插件' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'AI 制作新插件' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: '禁用插件 cardiology-pack' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '卸载插件 cardiology-pack' })).toBeDisabled();
  });

  it('resets local override snapshot when props update or modal reopens', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/api/plugins/reload') && init?.method === 'POST') {
        return jsonResponse({
          ok: true,
          plugins: [{ name: 'stale-plugin', enabled: true, skills: ['old-skill'] }],
          diagnostics: [{ path: 'old.json', message: '旧插件诊断' }],
        });
      }
      return jsonResponse({ ok: false }, 404);
    });

    const { rerender } = render(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={SAMPLE_PLUGINS}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '重载插件' }));
    expect(await screen.findByText('stale-plugin')).toBeInTheDocument();
    expect(screen.getByText('旧插件诊断')).toBeInTheDocument();

    // Parent pushes updated plugin list and diagnostics
    rerender(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={[{ name: 'fresh-plugin', enabled: true, skills: ['new-skill'] }]}
        diagnostics={[{ path: 'new.json', message: '新插件诊断' }]}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText('stale-plugin')).not.toBeInTheDocument();
    expect(screen.getByText('fresh-plugin')).toBeInTheDocument();
    expect(screen.getByText('新插件诊断')).toBeInTheDocument();

    // Reload again, then close and reopen
    fireEvent.click(screen.getByRole('button', { name: '重载插件' }));
    expect(await screen.findByText('stale-plugin')).toBeInTheDocument();

    rerender(
      <PluginsModal
        open={false}
        baseUrl="http://127.0.0.1:3000"
        plugins={[{ name: 'fresh-plugin', enabled: true, skills: ['new-skill'] }]}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );
    rerender(
      <PluginsModal
        open
        baseUrl="http://127.0.0.1:3000"
        plugins={[{ name: 'fresh-plugin', enabled: true, skills: ['new-skill'] }]}
        diagnostics={[]}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText('stale-plugin')).not.toBeInTheDocument();
    expect(screen.getByText('fresh-plugin')).toBeInTheDocument();
  });
});
