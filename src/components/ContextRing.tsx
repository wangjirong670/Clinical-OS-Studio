import { Loader2 } from 'lucide-react';
import type { UsageSnapshot } from '../state/types';
import { computeEffectiveContextTokens } from '../state/usage';

export interface ContextRingProps {
  usage: UsageSnapshot | null;
  provider?: string | null;
  contextWindowTokens?: number | null;
  autoCompactPercent?: number;
  disabled?: boolean;
  compacting?: boolean;
  onCompact: () => void;
}

export function ContextRing({
  usage,
  provider,
  contextWindowTokens,
  autoCompactPercent = 80,
  disabled = false,
  compacting = false,
  onCompact,
}: ContextRingProps) {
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

  const percent =
    usedTokens !== null && windowTokens !== null
      ? Math.min(100, Math.max(0, Math.round((usedTokens / windowTokens) * 100)))
      : null;

  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset =
    percent !== null ? circumference * (1 - percent / 100) : circumference;
  const isNearThreshold = percent !== null && percent >= autoCompactPercent;

  return (
    <button
      type="button"
      onClick={onCompact}
      disabled={disabled || compacting}
      aria-busy={compacting}
      aria-label={
        percent !== null
          ? `上下文水位 ${percent}%（点击压缩上下文）`
          : '上下文水位未知（点击压缩上下文）'
      }
      title={
        compacting
          ? '正在压缩上下文…'
          : percent !== null
            ? `上下文已用 ${percent}%（点击手动 /compact）`
            : '上下文水位未知（点击手动 /compact）'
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
          {percent !== null && (
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke={isNearThreshold ? 'var(--color-unverified)' : 'var(--ink-secondary)'}
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
            />
          )}
        </svg>
      )}
      <span>{compacting ? '压缩中' : percent !== null ? `${percent}%` : '—'}</span>
    </button>
  );
}
