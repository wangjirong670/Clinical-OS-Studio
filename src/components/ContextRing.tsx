import { Loader2, Minimize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { UsageSnapshot } from '../state/types';
import {
  computeCacheHitPercent,
  computeEffectiveContextTokens,
  type SessionUsageAggregate,
} from '../state/usage';

export interface ContextRingProps {
  usage: UsageSnapshot | null;
  sessionUsage?: SessionUsageAggregate | null;
  provider?: string | null;
  contextWindowTokens?: number | null;
  autoCompactPercent?: number;
  compactionCount?: number;
  disabled?: boolean;
  compacting?: boolean;
  onCompact: () => void;
}

function formatCompactTokens(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return '—';
  if (value >= 10000) {
    const wan = value / 10000;
    return `${wan >= 100 ? wan.toFixed(1) : wan.toFixed(2).replace(/\.?0+$/, '')}万`;
  }
  return value.toLocaleString();
}

function formatPercent(numerator: number | null, denominator: number | null): string {
  if (
    numerator === null ||
    denominator === null ||
    !Number.isFinite(numerator) ||
    !Number.isFinite(denominator) ||
    denominator <= 0
  ) {
    return '—';
  }
  const pct = Math.min(100, Math.max(0, (numerator / denominator) * 100));
  return `${pct.toFixed(1)}%`;
}

export function ContextRing({
  usage,
  sessionUsage = null,
  provider,
  contextWindowTokens,
  autoCompactPercent = 80,
  compactionCount = 0,
  disabled = false,
  compacting = false,
  onCompact,
}: ContextRingProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const effectiveTokens = computeEffectiveContextTokens(usage, provider ?? undefined);
  const usedTokens =
    typeof effectiveTokens === 'number' && Number.isFinite(effectiveTokens) && effectiveTokens > 0
      ? effectiveTokens
      : null;
  const windowTokens =
    typeof contextWindowTokens === 'number' &&
    Number.isFinite(contextWindowTokens) &&
    contextWindowTokens > 0
      ? contextWindowTokens
      : null;

  const exactPercent =
    usedTokens !== null && windowTokens !== null
      ? Math.min(100, Math.max(0, (usedTokens / windowTokens) * 100))
      : null;
  const percent = exactPercent !== null ? Math.round(exactPercent) : null;
  const ringLabel =
    exactPercent === null
      ? '—'
      : exactPercent > 0 && exactPercent < 10
        ? `${exactPercent.toFixed(1)}%`
        : `${Math.round(exactPercent)}%`;
  const remainingTokens =
    usedTokens !== null && windowTokens !== null ? Math.max(0, windowTokens - usedTokens) : null;

  const cacheReadTokens =
    usage?.cacheReadTokens ?? usage?.cachedTokens ?? null;
  const cacheWriteTokens = usage?.cacheWriteTokens ?? null;
  const outputTokens = usage?.outputTokens ?? null;
  const cacheHitPercent = computeCacheHitPercent(usage, provider ?? undefined);
  const freshInputTokens =
    usedTokens !== null && cacheReadTokens !== null && cacheReadTokens >= 0
      ? Math.max(0, usedTokens - cacheReadTokens)
      : usage?.inputTokens ?? null;

  const hasCacheBreakdown =
    (cacheReadTokens !== null && cacheReadTokens > 0) ||
    (cacheWriteTokens !== null && cacheWriteTokens > 0) ||
    (freshInputTokens !== null && freshInputTokens > 0) ||
    (outputTokens !== null && outputTokens > 0);

  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset =
    exactPercent !== null ? circumference * (1 - exactPercent / 100) : circumference;
  const isNearThreshold = percent !== null && percent >= autoCompactPercent;

  const handleCompactClick = () => {
    if (disabled || compacting) return;
    setOpen(false);
    onCompact();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={compacting}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-busy={compacting}
        aria-label={
          exactPercent !== null
            ? `上下文水位 ${ringLabel}（点击查看详情）`
            : '上下文水位未知（点击查看详情）'
        }
        title={
          compacting
            ? '正在压缩上下文…'
            : exactPercent !== null
              ? `上下文已用 ${ringLabel}（点击查看使用情况）`
              : '上下文水位未知（点击查看使用情况）'
        }
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs tabular-nums transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
        style={{ color: 'var(--ink-secondary)' }}
      >
        {compacting ? (
          <Loader2
            className="h-3.5 w-3.5 animate-spin"
            style={{ color: 'var(--ink-secondary)' }}
            aria-hidden="true"
          />
        ) : (
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            className="-rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="var(--border-hairline)"
              strokeWidth="2"
            />
            {exactPercent !== null && (
              <circle
                cx="8"
                cy="8"
                r={radius}
                fill="none"
                stroke={isNearThreshold ? 'var(--color-unverified)' : 'var(--accent)'}
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeDashoffset}
              />
            )}
          </svg>
        )}
        <span>{compacting ? '压缩中' : ringLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="上下文使用情况"
          className="absolute bottom-full left-0 z-30 mb-2 w-80 p-3.5 text-xs tabular-nums"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-popover)',
            color: 'var(--ink-primary)',
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              上下文窗口
            </span>
            <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              {compactionCount > 0 ? `已压缩 ${compactionCount} 次` : '尚未压缩'}
            </span>
          </div>

          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {exactPercent !== null ? `已使用 ${exactPercent.toFixed(1)}%` : '水位待首轮回报'}
            </span>
            <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              {formatCompactTokens(usedTokens)} / {formatCompactTokens(windowTokens)}
            </span>
          </div>

          {/* Primary usage bar */}
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--border-hairline)' }}
          >
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${exactPercent ?? 0}%`,
                backgroundColor: isNearThreshold
                  ? 'var(--color-unverified)'
                  : 'var(--accent)',
              }}
            />
          </div>

          {/* Window stats */}
          <dl className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-2" style={{ color: 'var(--ink-secondary)' }}>
                <span
                  className="h-2 w-2 rounded-sm"
                  style={{
                    backgroundColor: isNearThreshold
                      ? 'var(--color-unverified)'
                      : 'var(--accent)',
                  }}
                />
                <span>当前已用上下文</span>
              </dt>
              <dd className="flex items-center gap-2.5">
                <span style={{ color: 'var(--ink-secondary)' }}>
                  {formatCompactTokens(usedTokens)}
                </span>
                <span className="w-11 text-right font-medium" style={{ color: 'var(--ink-primary)' }}>
                  {formatPercent(usedTokens, windowTokens)}
                </span>
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-2" style={{ color: 'var(--ink-secondary)' }}>
                <span
                  className="h-2 w-2 rounded-sm"
                  style={{ backgroundColor: 'var(--border-strong)' }}
                />
                <span>剩余空间</span>
              </dt>
              <dd className="flex items-center gap-2.5">
                <span style={{ color: 'var(--ink-secondary)' }}>
                  {formatCompactTokens(remainingTokens)}
                </span>
                <span className="w-11 text-right" style={{ color: 'var(--ink-muted)' }}>
                  {formatPercent(remainingTokens, windowTokens)}
                </span>
              </dd>
            </div>

            <div className="flex items-center justify-between gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>自动压缩阈值</dt>
              <dd style={{ color: 'var(--ink-secondary)' }}>{autoCompactPercent}%</dd>
            </div>
          </dl>

          {/* Cache & turn breakdown (only real reported counters) */}
          {hasCacheBreakdown && (
            <div
              className="mt-3 pt-3"
              style={{ borderTop: '1px solid var(--border-subtle)' }}
            >
              {cacheHitPercent !== null && (
                <div
                  className="mb-2 h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--border-hairline)' }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${cacheHitPercent}%`,
                      backgroundColor: 'var(--ink-secondary)',
                    }}
                  />
                </div>
              )}

              <dl className="space-y-1.5">
                {cacheReadTokens !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-2" style={{ color: 'var(--ink-secondary)' }}>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: 'var(--ink-secondary)' }}
                      />
                      <span>缓存复用上下文</span>
                    </dt>
                    <dd className="flex items-center gap-2.5">
                      <span style={{ color: 'var(--ink-secondary)' }}>
                        {formatCompactTokens(cacheReadTokens)}
                      </span>
                      <span className="w-11 text-right font-medium">
                        {cacheHitPercent !== null ? `${cacheHitPercent}%` : '—'}
                      </span>
                    </dd>
                  </div>
                )}

                {freshInputTokens !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="flex items-center gap-2" style={{ color: 'var(--ink-secondary)' }}>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: 'var(--ink-muted)' }}
                      />
                      <span>本步新增输入</span>
                    </dt>
                    <dd className="flex items-center gap-2.5">
                      <span style={{ color: 'var(--ink-secondary)' }}>
                        {formatCompactTokens(freshInputTokens)}
                      </span>
                      <span className="w-11 text-right" style={{ color: 'var(--ink-muted)' }}>
                        {formatPercent(freshInputTokens, usedTokens)}
                      </span>
                    </dd>
                  </div>
                )}

                {cacheWriteTokens !== null && cacheWriteTokens > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: 'var(--ink-muted)' }}>缓存写入</dt>
                    <dd style={{ color: 'var(--ink-secondary)' }}>
                      {formatCompactTokens(cacheWriteTokens)}
                    </dd>
                  </div>
                )}

                {outputTokens !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: 'var(--ink-muted)' }}>本步输出</dt>
                    <dd style={{ color: 'var(--ink-secondary)' }}>
                      {formatCompactTokens(outputTokens)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}

          {/* Cumulative session telemetry (mirrors LuoYin SessionUsageSummary) */}
          {sessionUsage && sessionUsage.turns > 0 && (
            <div
              className="mt-3 pt-3"
              style={{ borderTop: '1px solid var(--border-subtle)' }}
              data-testid="session-usage-summary"
            >
              <div
                className="mb-1.5 flex items-center justify-between text-[11px] font-medium"
                style={{ color: 'var(--ink-secondary)' }}
              >
                <span>本会话累计（{sessionUsage.turns} 轮）</span>
                <span>总计 {formatCompactTokens(sessionUsage.totalTokens)}</span>
              </div>
              <dl className="space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: 'var(--ink-muted)' }}>累计有效输入 / 输出</dt>
                  <dd style={{ color: 'var(--ink-secondary)' }}>
                    {formatCompactTokens(sessionUsage.effectiveInputTokens)} /{' '}
                    {formatCompactTokens(sessionUsage.outputTokens)}
                  </dd>
                </div>
                {sessionUsage.cacheHitPercent !== null && sessionUsage.cacheReadTokens > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: 'var(--ink-muted)' }}>会话平均缓存命中</dt>
                    <dd style={{ color: 'var(--ink-primary)' }}>
                      {formatCompactTokens(sessionUsage.cacheReadTokens)}（{sessionUsage.cacheHitPercent}%）
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}

          {/* Bottom compact action */}
          <div
            className="mt-3 flex items-center justify-between gap-2 pt-3"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            <span className="text-[11px] leading-snug" style={{ color: 'var(--ink-muted)' }}>
              压缩仅生成派生摘要，不修改正式病历
            </span>
            <button
              type="button"
              disabled={disabled || compacting}
              onClick={handleCompactClick}
              className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-primary)',
              }}
            >
              {compacting ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Minimize2 className="h-3 w-3" aria-hidden="true" />
              )}
              <span>压缩上下文</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
