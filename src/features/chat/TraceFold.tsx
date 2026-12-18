import { AlertTriangle, CheckCircle2, ChevronRight, Loader2, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { ToolStep, TurnStatus } from '../../state/types';
import {
  formatToolStepLabel,
  isKnownToolName,
  isMcpToolName,
  parseMcpToolName,
} from './toolLabels';

export interface TraceFoldProps {
  reasoning: string;
  reasoningDurationMs: number | null;
  steps: ToolStep[];
  loopWarnings: string[];
  status: TurnStatus;
  hasContent: boolean;
}

function formatPayload(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function buildSummaryText(props: TraceFoldProps): string {
  const parts: string[] = [];

  if (props.reasoning.length > 0) {
    if (props.status === 'streaming' && !props.hasContent) {
      parts.push('正在思考…');
    } else if (props.reasoningDurationMs !== null) {
      const secs = Math.max(1, Math.round(props.reasoningDurationMs / 1000));
      parts.push(`思考了 ${secs} 秒`);
    } else {
      parts.push('思考过程');
    }
  } else if (props.status === 'streaming' && props.steps.length === 0 && !props.hasContent) {
    parts.push('正在思考…');
  }

  if (props.steps.length > 0) {
    const labels: string[] = [];
    for (const step of props.steps) {
      const mcp = parseMcpToolName(step.toolName);
      const label = mcp
        ? `外部工具（${mcp.server}）`
        : formatToolStepLabel(step.toolName, step.args);
      if (!labels.includes(label)) {
        labels.push(label);
      }
    }
    const preview = labels.slice(0, 3).join('、');
    const suffix = labels.length > 3 ? ` 等 ${props.steps.length} 项` : '';
    parts.push(`已调用 ${props.steps.length} 项工具（${preview}${suffix}）`);
  }

  if (props.loopWarnings.length > 0) {
    parts.push(`${props.loopWarnings.length} 条循环提醒`);
  }

  return parts.join(' · ') || '过程轨迹';
}

export function TraceFold(props: TraceFoldProps) {
  const { reasoning, steps, loopWarnings, status, hasContent } = props;
  const [expanded, setExpanded] = useState(false);

  const hasTrace =
    reasoning.length > 0 ||
    steps.length > 0 ||
    loopWarnings.length > 0 ||
    (status === 'streaming' && !hasContent);

  if (!hasTrace) {
    return null;
  }

  const summary = buildSummaryText(props);
  const isRunning =
    status === 'streaming' && (!hasContent || steps.some((s) => s.status === 'running'));

  return (
    <div className="mb-2.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-opacity hover:opacity-90"
        style={{
          color: 'var(--ink-muted)',
          backgroundColor: expanded ? 'var(--bg-hover)' : 'transparent',
          transitionDuration: 'var(--dur-fast)',
          transitionTimingFunction: 'var(--ease-out)',
        }}
      >
        <ChevronRight
          className="h-3.5 w-3.5 shrink-0 transition-transform"
          style={{
            transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
            transitionDuration: 'var(--dur-normal)',
            transitionTimingFunction: 'var(--ease-out)',
          }}
          aria-hidden="true"
        />
        {isRunning && (
          <Loader2
            className="h-3 w-3 shrink-0 animate-spin"
            style={{ color: 'var(--ink-secondary)' }}
            aria-hidden="true"
          />
        )}
        <span className="truncate tabular-nums">{summary}</span>
        {loopWarnings.length > 0 && (
          <AlertTriangle
            className="h-3 w-3 shrink-0"
            style={{ color: 'var(--color-unverified)' }}
            aria-hidden="true"
          />
        )}
      </button>

      {expanded && (
        <div
          className="mt-1.5 space-y-3 px-3 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderLeft: '2px solid var(--border-hairline)',
            borderRadius: '0 var(--radius-sm) var(--radius-sm) 0',
            color: 'var(--ink-secondary)',
          }}
        >
          {reasoning.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                推理过程
              </p>
              <p className="whitespace-pre-wrap leading-relaxed">{reasoning}</p>
            </div>
          )}

          {steps.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-medium" style={{ color: 'var(--ink-muted)' }}>
                工具与调用轨迹
              </p>
              <ul className="space-y-2">
                {steps.map((step) => {
                  const label = formatToolStepLabel(step.toolName, step.args);
                  const known = isKnownToolName(step.toolName);
                  const mcp = isMcpToolName(step.toolName) ? parseMcpToolName(step.toolName) : null;
                  const formattedArgs = formatPayload(step.args);
                  const formattedResult = formatPayload(step.result);

                  return (
                    <li
                      key={step.id}
                      className="space-y-1.5 p-2"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
                            {label}
                          </span>
                          {mcp && (
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: 'var(--bg-selection)',
                                color: 'var(--ink-secondary)',
                              }}
                              title={`外部 MCP 服务：${mcp.server}`}
                            >
                              外部 MCP · {mcp.server}
                            </span>
                          )}
                          {known && label !== step.toolName && (
                            <code
                              className="shrink-0 text-[11px]"
                              style={{
                                color: 'var(--ink-muted)',
                                fontFamily: 'var(--font-mono)',
                              }}
                            >
                              {step.toolName}
                            </code>
                          )}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[11px]">
                          {step.status === 'running' && (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              <span style={{ color: 'var(--ink-muted)' }}>执行中</span>
                            </>
                          )}
                          {step.status === 'completed' && (
                            <>
                              <CheckCircle2
                                className="h-3 w-3"
                                style={{ color: 'var(--color-pass)' }}
                                aria-hidden="true"
                              />
                              <span style={{ color: 'var(--ink-muted)' }}>完成</span>
                            </>
                          )}
                          {step.status === 'error' && (
                            <>
                              <XCircle
                                className="h-3 w-3"
                                style={{ color: 'var(--color-fail)' }}
                                aria-hidden="true"
                              />
                              <span style={{ color: 'var(--color-fail)' }}>失败</span>
                            </>
                          )}
                        </span>
                      </div>

                      {formattedArgs && (
                        <div className="space-y-0.5">
                          <p className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                            参数
                          </p>
                          <pre
                            className="max-h-36 overflow-auto whitespace-pre-wrap break-all p-1.5 text-[11px]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderRadius: 'var(--radius-sm)',
                              fontFamily: 'var(--font-mono)',
                              color: 'var(--ink-secondary)',
                            }}
                          >
                            {formattedArgs}
                          </pre>
                        </div>
                      )}

                      {formattedResult && (
                        <div className="space-y-0.5">
                          <p className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                            输出
                          </p>
                          <pre
                            className="max-h-44 overflow-auto whitespace-pre-wrap break-all p-1.5 text-[11px]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderRadius: 'var(--radius-sm)',
                              fontFamily: 'var(--font-mono)',
                              color: 'var(--ink-secondary)',
                            }}
                          >
                            {formattedResult}
                          </pre>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {loopWarnings.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-medium" style={{ color: 'var(--color-unverified)' }}>
                循环提醒
              </p>
              <ul className="space-y-1">
                {loopWarnings.map((warning, idx) => (
                  <li
                    key={idx}
                    className="px-2 py-1 text-[11px]"
                    style={{
                      backgroundColor: 'var(--color-unverified-bg)',
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--color-unverified)',
                    }}
                  >
                    {warning}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
