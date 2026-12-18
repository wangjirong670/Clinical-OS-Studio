import { Lock } from 'lucide-react';
import type { GateState } from '../state/gate';

export interface BadgeProps {
  state: GateState;
}

interface BadgeVisualConfig {
  label: string;
  color: string;
  bg: string;
  border: string;
  dotKind: 'lock' | 'solid' | 'hollow';
}

const BADGE_CONFIG: Record<GateState, BadgeVisualConfig> = {
  LOCKED_UNKNOWN: {
    label: '报告异常 · 已锁死',
    color: 'var(--color-pure)',
    bg: 'var(--bg-selection)',
    border: 'var(--border-hairline)',
    dotKind: 'lock',
  },
  FAIL: {
    label: '红灯阻断',
    color: 'var(--color-fail)',
    bg: 'var(--color-fail-bg)',
    border: 'var(--color-fail-border)',
    dotKind: 'solid',
  },
  UNVERIFIED: {
    label: '待知情确认',
    color: 'var(--color-unverified)',
    bg: 'var(--color-unverified-bg)',
    border: 'var(--color-unverified-border)',
    dotKind: 'solid',
  },
  PURE_CLINICAL: {
    label: '纯临床记录',
    color: 'var(--color-pure)',
    bg: 'var(--color-pure-bg)',
    border: 'var(--border-hairline)',
    dotKind: 'hollow',
  },
  PASS: {
    label: '校验通过',
    color: 'var(--color-pass)',
    bg: 'var(--color-pass-bg)',
    border: 'var(--color-pass-border)',
    dotKind: 'solid',
  },
};

export function Badge({ state }: BadgeProps) {
  const cfg = BADGE_CONFIG[state];

  return (
    <span
      data-gate-state={state}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium"
      style={{
        color: cfg.color,
        backgroundColor: cfg.bg,
        border: `1px solid ${cfg.border}`,
      }}
    >
      {cfg.dotKind === 'lock' ? (
        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : cfg.dotKind === 'hollow' ? (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            border: `1.5px solid ${cfg.color}`,
            backgroundColor: 'transparent',
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: cfg.color }}
        />
      )}
      <span>{cfg.label}</span>
    </span>
  );
}
