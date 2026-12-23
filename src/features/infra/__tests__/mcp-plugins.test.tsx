import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpServerSummary, PluginInfo } from '../../../transport/types';
import { McpModal } from '../McpModal';
import { PluginsModal } from '../PluginsModal';

const BASE = 'http://127.0.0.1:3000';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('McpModal (read-only status + reload)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('displays read-only runtime status, servers, warnings, and reloads via POST /api/mcp/reload', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/mcp/reload') && method === 'POST') {
        return jsonResponse({
          ok: true,
          mcp_enabled: true,
          mcp_tool_count: 2,
          warnings: [],
          mcp_servers: [
            {
              name: 'pubmed-ro',
              source: 'plugin:literature',
              transport: 'stdio',
              read_only: true,
              status: 'connected',
              tools: ['search_articles', 'fetch_abstract'],
            },
          ],
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${method} ${url}` }, 404);
    });

    const onReloaded = vi.fn();
    const initialServers: McpServerSummary[] = [
      {
        name: 'pubmed-ro',
        source: 'plugin:literature',
        transport: 'stdio',
        read_only: true,
        status: 'connected',
        tools: ['search_articles'],
      },
    ];

    render(
      <McpModal
        open
        baseUrl={BASE}
        mcpEnabled
        mcpToolCount={1}
        mcpWarnings={['旧配置告警']}
        servers={initialServers}
        onReloaded={onReloaded}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText(/在工作区或专科插件的/)).toBeInTheDocument();
    expect(screen.getAllByText(/\.mcp\.json/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('已启用')).toBeInTheDocument();
    expect(screen.getByText('1 项')).toBeInTheDocument();
    expect(screen.getByText('旧配置告警')).toBeInTheDocument();
    expect(screen.getByText('pubmed-ro')).toBeInTheDocument();

    // No CRUD controls remain
    expect(screen.queryByRole('button', { name: /添加|新增|删除|导入 JSON/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重载 MCP' }));

    await waitFor(() => {
      expect(screen.getByText('已重载 MCP 运行时（当前共 2 项只读工具）。')).toBeInTheDocument();
    });
    expect(onReloaded).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${BASE}/api/mcp/reload`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('hides reload button when locked by policy', () => {
    render(
      <McpModal
        open
        baseUrl={BASE}
        mcpEnabled={false}
        mcpToolCount={0}
        locked
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('未启用')).toBeInTheDocument();
    expect(screen.getByText(/已锁定 MCP 重载/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重载 MCP' })).not.toBeInTheDocument();
  });
});

describe('PluginsModal (read-only display)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders mounted plugins, skills, read-only source badges, diagnostics, and refresh action', () => {
    const onRefresh = vi.fn();
    const plugins: PluginInfo[] = [
      {
        name: 'cardiology-pack',
        version: '1.2.0',
        description: '心内科只读专科指南插件',
        enabled: true,
        has_sources: true,
        source_file_count: 4,
        has_mcp: true,
        skills: [
          { name: 'hf-workup', description: '心衰评估流程' },
          'ecg-notes',
        ],
      },
    ];

    render(
      <PluginsModal
        open
        plugins={plugins}
        diagnostics={[{ path: 'plugins/bad-pack', message: '缺少 plugin.json' }]}
        onRefresh={onRefresh}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('cardiology-pack')).toBeInTheDocument();
    expect(screen.getByText('v1.2.0')).toBeInTheDocument();
    expect(screen.getByText('已挂载')).toBeInTheDocument();
    expect(screen.getByText('只读真源 4')).toBeInTheDocument();
    expect(screen.getByText('MCP 配置')).toBeInTheDocument();
    expect(screen.getByText('/hf-workup')).toBeInTheDocument();
    expect(screen.getByText('/ecg-notes')).toBeInTheDocument();
    expect(screen.getByText('缺少 plugin.json')).toBeInTheDocument();
    expect(screen.getByText('plugins/bad-pack')).toBeInTheDocument();

    // No CRUD controls remain
    expect(screen.queryByRole('button', { name: /导入|卸载|删除|重载插件|启用|停用/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '刷新状态' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows empty state cleanly when no plugins are mounted', () => {
    render(<PluginsModal open plugins={[]} onClose={() => {}} />);
    expect(screen.getByText('当前工作区暂未挂载专科插件。')).toBeInTheDocument();
  });
});
