const TOOL_LABEL_MAP: Record<string, string> = {
  case_read: '查阅正式病历',
  case_write: '起草病历文件',
  case_edit: '修改病历草稿',
  write_file: '写入草稿文件',
  edit_file: '编辑草稿文件',
  search_source: '检索只读真源',
  read_source: '阅读真源原文',
  verify_quote: '核验引文',
  calc: '医学算式计算',
  date_diff: '时间窗计算',
  subagent: '只读子任务',
};

/**
 * Maps known clinical-os tool names to concise human labels.
 * Unknown tool names MUST pass through verbatim without argument inspection.
 */
export function getToolLabel(toolName: string): string {
  return Object.prototype.hasOwnProperty.call(TOOL_LABEL_MAP, toolName)
    ? TOOL_LABEL_MAP[toolName]!
    : toolName;
}

export function isKnownToolName(toolName: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOOL_LABEL_MAP, toolName);
}
