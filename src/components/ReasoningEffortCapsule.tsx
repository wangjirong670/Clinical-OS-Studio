import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { ReasoningEffort } from '../transport/types';

export type ReasoningEffortValue = ReasoningEffort | null;

export interface ReasoningEffortStepMeta {
  key: 'off' | 'default' | 'low' | 'medium' | 'high';
  value: ReasoningEffortValue;
  shortLabel: string;
  fullLabel: string;
  description: string;
  fillPercent: number;
  particleCount: number;
  flowDurationSec: number;
  sweepOpacity: number;
  sweepDurationSec: number;
}

export const REASONING_EFFORT_STEPS: readonly ReasoningEffortStepMeta[] = [
  {
    key: 'off',
    value: 'off',
    shortLabel: '关',
    fullLabel: '关闭',
    description: 'OpenAI 协议显式发送 none，尽量关闭内部推理链',
    fillPercent: 0,
    particleCount: 0,
    flowDurationSec: 0,
    sweepOpacity: 0,
    sweepDurationSec: 0,
  },
  {
    key: 'default',
    value: null,
    shortLabel: '默认',
    fullLabel: '默认',
    description: '不注入额外字段，完全跟随上游模型默认思考策略',
    fillPercent: 28,
    particleCount: 4,
    flowDurationSec: 5.8,
    sweepOpacity: 0,
    sweepDurationSec: 0,
  },
  {
    key: 'low',
    value: 'low',
    shortLabel: '低',
    fullLabel: '低',
    description: '轻度思考，响应更快，适合简明问答与常规整理',
    fillPercent: 52,
    particleCount: 6,
    flowDurationSec: 3.2,
    sweepOpacity: 0.25,
    sweepDurationSec: 3.6,
  },
  {
    key: 'medium',
    value: 'medium',
    shortLabel: '中',
    fullLabel: '中',
    description: '均衡推理深度与速度，适合日常病历梳理与核对',
    fillPercent: 76,
    particleCount: 9,
    flowDurationSec: 1.7,
    sweepOpacity: 0.45,
    sweepDurationSec: 2.1,
  },
  {
    key: 'high',
    value: 'high',
    shortLabel: '高',
    fullLabel: '高',
    description: '深度思考，适合复杂鉴别梳理与多源证据综合',
    fillPercent: 100,
    particleCount: 12,
    flowDurationSec: 0.85,
    sweepOpacity: 0.72,
    sweepDurationSec: 1.15,
  },
] as const;

interface ParticleSeed {
  id: number;
  yPercent: number;
  sizePx: number;
  delayRatio: number;
  opacity: number;
  driftPx: number;
  staticXRatio: number;
}

const PARTICLE_SEEDS: readonly ParticleSeed[] = [
  { id: 0, yPercent: 24, sizePx: 2.2, delayRatio: 0.05, opacity: 0.34, driftPx: -1.5, staticXRatio: 0.14 },
  { id: 1, yPercent: 68, sizePx: 1.8, delayRatio: 0.27, opacity: 0.28, driftPx: 1.5, staticXRatio: 0.31 },
  { id: 2, yPercent: 44, sizePx: 2.5, delayRatio: 0.51, opacity: 0.4, driftPx: -1, staticXRatio: 0.56 },
  { id: 3, yPercent: 78, sizePx: 2, delayRatio: 0.76, opacity: 0.32, driftPx: 1.2, staticXRatio: 0.79 },
  { id: 4, yPercent: 20, sizePx: 1.8, delayRatio: 0.16, opacity: 0.35, driftPx: 1.6, staticXRatio: 0.22 },
  { id: 5, yPercent: 56, sizePx: 2.4, delayRatio: 0.39, opacity: 0.42, driftPx: -1.6, staticXRatio: 0.45 },
  { id: 6, yPercent: 34, sizePx: 2, delayRatio: 0.63, opacity: 0.38, driftPx: 1.2, staticXRatio: 0.67 },
  { id: 7, yPercent: 74, sizePx: 2.6, delayRatio: 0.88, opacity: 0.46, driftPx: -1.4, staticXRatio: 0.86 },
  { id: 8, yPercent: 48, sizePx: 1.9, delayRatio: 0.11, opacity: 0.44, driftPx: 1.5, staticXRatio: 0.38 },
  { id: 9, yPercent: 28, sizePx: 2.8, delayRatio: 0.46, opacity: 0.52, driftPx: -1.8, staticXRatio: 0.61 },
  { id: 10, yPercent: 64, sizePx: 2.2, delayRatio: 0.71, opacity: 0.48, driftPx: 1.4, staticXRatio: 0.74 },
  { id: 11, yPercent: 40, sizePx: 3, delayRatio: 0.93, opacity: 0.56, driftPx: -1.2, staticXRatio: 0.91 },
];

const EFFORT_SHORT_LABEL: Record<ReasoningEffort, string> = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
};

export function getReasoningStepIndex(value: ReasoningEffortValue): number {
  const idx = REASONING_EFFORT_STEPS.findIndex((s) => s.value === value);
  return idx >= 0 ? idx : 1;
}

export interface ReasoningEffortCapsuleProps {
  id?: string;
  ariaLabel?: string;
  value: ReasoningEffortValue;
  /** Global default effort, shown in tooltips when value is null (inherit default). */
  defaultEffort?: ReasoningEffortValue;
  disabled?: boolean;
  /** When set (e.g. anthropic-messages), renders a calm ignored state and blocks interaction. */
  ignoredNotice?: string | null;
  size?: 'compact' | 'full';
  showCaption?: boolean;
  title?: string;
  onChange: (next: ReasoningEffortValue) => void;
}

export function ReasoningEffortCapsule({
  id,
  ariaLabel = '思考强度',
  value,
  defaultEffort = null,
  disabled = false,
  ignoredNotice = null,
  size = 'compact',
  showCaption = false,
  title,
  onChange,
}: ReasoningEffortCapsuleProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const isIgnored = Boolean(ignoredNotice);
  const isDisabled = disabled || isIgnored;
  const stepIndex = isIgnored ? 0 : getReasoningStepIndex(value);
  const activeStep = REASONING_EFFORT_STEPS[stepIndex] ?? REASONING_EFFORT_STEPS[1]!;

  const commitByIndex = useCallback(
    (rawIndex: number) => {
      if (isDisabled) return;
      const clamped = Math.max(0, Math.min(REASONING_EFFORT_STEPS.length - 1, rawIndex));
      const target = REASONING_EFFORT_STEPS[clamped];
      if (target && target.value !== value) {
        onChange(target.value);
      }
    },
    [isDisabled, onChange, value],
  );

  const commitByClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el || isDisabled || !Number.isFinite(clientX)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
      const index = Math.floor(ratio * REASONING_EFFORT_STEPS.length);
      commitByIndex(index);
    },
    [commitByIndex, isDisabled],
  );

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (isDisabled || e.button !== 0) return;
    draggingRef.current = true;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom / unsupported environments safely ignore pointer capture
    }
    commitByClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || isDisabled) return;
    commitByClientX(e.clientX);
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isDisabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      commitByIndex(stepIndex + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      commitByIndex(stepIndex - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      commitByIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      commitByIndex(REASONING_EFFORT_STEPS.length - 1);
    }
  };

  const travelWidthPx = size === 'full' ? 380 : 196;
  const activeFillWidthPx = Math.max(
    44,
    Math.round(travelWidthPx * (activeStep.fillPercent / 100)),
  );
  const activeParticles = isIgnored
    ? []
    : PARTICLE_SEEDS.slice(0, activeStep.particleCount);

  const capsuleStyle = {
    '--capsule-fill': `${isIgnored ? 0 : activeStep.fillPercent}%`,
    '--capsule-flow-duration': `${activeStep.flowDurationSec || 6}s`,
    '--capsule-sweep-opacity': String(isIgnored ? 0 : activeStep.sweepOpacity),
    '--capsule-sweep-duration': `${activeStep.sweepDurationSec || 3}s`,
  } as CSSProperties;

  const valueText = isIgnored
    ? '思考 · 协议忽略'
    : activeStep.value === null && defaultEffort
      ? `默认（继承全局：${EFFORT_SHORT_LABEL[defaultEffort]}）`
      : activeStep.fullLabel;

  const computedTitle =
    ignoredNotice ??
    title ??
    (activeStep.value === null && defaultEffort
      ? `思考强度：默认（当前全局 ${EFFORT_SHORT_LABEL[defaultEffort]}），可点击或左右拖动切换`
      : `思考强度：${activeStep.fullLabel}（${activeStep.description}），可点击或左右拖动切换`);

  return (
    <div className={`reasoning-capsule-wrap reasoning-capsule-wrap--${size}`}>
      <div
        ref={trackRef}
        id={id}
        role="slider"
        tabIndex={isDisabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={REASONING_EFFORT_STEPS.length - 1}
        aria-valuenow={stepIndex}
        aria-valuetext={valueText}
        aria-disabled={isDisabled ? 'true' : undefined}
        data-effort={isIgnored ? 'ignored' : activeStep.key}
        data-ignored={isIgnored ? 'true' : 'false'}
        data-dragging={dragging ? 'true' : 'false'}
        data-fill-percent={String(isIgnored ? 0 : activeStep.fillPercent)}
        data-particle-count={String(activeParticles.length)}
        data-flow-duration={String(isIgnored ? 0 : activeStep.flowDurationSec)}
        title={computedTitle}
        style={capsuleStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={handleKeyDown}
        className={`reasoning-capsule reasoning-capsule--${size}`}
      >
        <div className="reasoning-capsule__fill" aria-hidden="true">
          {activeStep.sweepOpacity > 0 && !isIgnored && (
            <div className="reasoning-capsule__sweep" />
          )}
          <div className="reasoning-capsule__particles">
            {activeParticles.map((p) => {
              const pStyle = {
                '--p-y': `${p.yPercent}%`,
                '--p-size': `${p.sizePx}px`,
                '--p-delay': String(p.delayRatio),
                '--p-opacity': String(p.opacity),
                '--p-drift': `${p.driftPx}px`,
                '--p-mid-x': `${Math.round(activeFillWidthPx * 0.5)}px`,
                '--p-end-x': `${activeFillWidthPx + 10}px`,
                '--p-static-x': `${Math.round(activeFillWidthPx * p.staticXRatio)}px`,
              } as CSSProperties;
              return (
                <span
                  key={p.id}
                  className="reasoning-capsule__particle"
                  style={pStyle}
                />
              );
            })}
          </div>
          {!isIgnored && activeStep.fillPercent > 0 && (
            <span className="reasoning-capsule__edge" />
          )}
        </div>

        {isIgnored ? (
          <span className="reasoning-capsule__ignored-label">思考 · 协议忽略</span>
        ) : (
          <div className="reasoning-capsule__segments">
            {REASONING_EFFORT_STEPS.map((step, idx) => {
              const isSelected = idx === stepIndex;
              const label =
                size === 'compact'
                  ? step.value === null && defaultEffort && isSelected
                    ? `默认·${EFFORT_SHORT_LABEL[defaultEffort]}`
                    : step.shortLabel
                  : step.fullLabel;
              return (
                <button
                  key={step.key}
                  type="button"
                  tabIndex={-1}
                  disabled={isDisabled}
                  data-effort-option={step.key}
                  data-active={isSelected ? 'true' : 'false'}
                  onPointerDown={(e) => {
                    // Let track handle unified drag+click smoothly
                    if (isDisabled) e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitByIndex(idx);
                  }}
                  className="reasoning-capsule__segment"
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showCaption && !isIgnored && (
        <p className="reasoning-capsule__caption">
          当前档位：{activeStep.fullLabel} — {activeStep.description}
        </p>
      )}
    </div>
  );
}
