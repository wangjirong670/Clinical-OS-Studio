const TOOL_LABEL_MAP: Record<string, string> = {
  case_workspace: '管理病例工作区',
  case_read: '查阅正式病历',
  case_write: '起草病历文件',
  case_edit: '修改病历草稿',
  list_sources: '列出只读真源',
  search_source: '检索只读真源',
  read_source: '阅读真源原文',
  verify_quote: '核验引文',
  calc: '医学算式计算',
  date_diff: '时间窗计算',
  current_time: '获取当前时间',
  read_skill: '读取专科技能',
  read_attachment: '读取观察附件',
  view_image: '查看观察图片',
  plugin_author: '维护专科插件',
  subagent: '只读子代理',
};

export interface ParsedMcpToolName {
  server: string;
  tool: string;
}

/**
 * Maps known clinical-os built-in tool names to concise human labels.
 * Unknown tool names (including external MCP tools) pass through verbatim
 * without inspecting arguments.
 */
export function getToolLabel(toolName: string): string {
  return Object.prototype.hasOwnProperty.call(TOOL_LABEL_MAP, toolName)
    ? TOOL_LABEL_MAP[toolName]!
    : toolName;
}

export function isKnownToolName(toolName: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_LABEL_MAP, toolName);
}

export function isMcpToolName(toolName: string): boolean {
  return toolName.startsWith('mcp__');
}

export function parseMcpToolName(toolName: string): ParsedMcpToolName | null {
  if (!isMcpToolName(toolName)) return null;
  const rest = toolName.slice('mcp__'.length);
  const sepIdx = rest.indexOf('__');
  if (sepIdx <= 0) {
    return rest.length > 0 ? { server: rest, tool: toolName } : null;
  }
  const server = rest.slice(0, sepIdx).trim();
  const tool = rest.slice(sepIdx + 2).trim();
  if (!server || !tool) return null;
  return { server, tool };
}

function parseToolArgsObject(args: unknown): Record<string, unknown> | null {
  if (typeof args === 'object' && args !== null && !Array.isArray(args)) {
    return args as Record<string, unknown>;
  }
  if (typeof args === 'string') {
    const trimmed = args.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function extractSubagentModel(args: unknown): string | null {
  const obj = parseToolArgsObject(args);
  if (!obj) return null;
  const raw = obj.model;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

const CASE_READ_ACTION_LABELS: Record<string, string> = {
  timeline: '查看临床时间线',
};

export function formatToolStepLabel(toolName: string, args?: unknown): string {
  if (toolName === 'subagent') {
    const model = extractSubagentModel(args);
    return model ? `只读子代理[${model}]` : '只读子代理';
  }
  if (toolName === 'case_read') {
    const obj = parseToolArgsObject(args);
    const action = typeof obj?.action === 'string' ? obj.action.trim() : '';
    if (action && Object.prototype.hasOwnProperty.call(CASE_READ_ACTION_LABELS, action)) {
      return CASE_READ_ACTION_LABELS[action]!;
    }
  }
  return getToolLabel(toolName);
}
