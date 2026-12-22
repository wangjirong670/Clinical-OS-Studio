import type { ThreadMessage, UsageSnapshot } from './types';

export interface SessionUsageAggregate {
  turns: number;
  effectiveInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  cacheHitPercent: number | null;
}

function toNonNegativeInt(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
    return null;
  }
  return Math.floor(val);
}

/**
 * Mirrors backend `Clinical-OS/src/agent/compact.rs::effective_context_tokens`.
 * Handles both OpenAI (cached tokens included in `input_tokens`) and
 * Anthropic (`input_tokens` excludes `cache_read_tokens` and `cache_write_tokens`).
 */
export function computeEffectiveContextTokens(
  usage: UsageSnapshot | null | undefined,
  provider?: string,
): number | null {
  if (!usage) return null;
  const input = toNonNegativeInt(usage.inputTokens);
  if (input === null) return null;

  const cacheRead = toNonNegativeInt(usage.cacheReadTokens ?? usage.cachedTokens);
  const cacheWrite = toNonNegativeInt(usage.cacheWriteTokens);

  if (typeof provider === 'string' && provider.toLowerCase().includes('anthropic')) {
    return input + (cacheRead ?? 0) + (cacheWrite ?? 0);
  }

  if (cacheWrite !== null) {
    return input + (cacheRead ?? 0) + cacheWrite;
  }

  if (cacheRead !== null && cacheRead > input) {
    return input + cacheRead;
  }

  return input;
}

/**
 * Mirrors backend `Clinical-OS/src/cli/render.rs` cache hit ratio formula:
 * `cr.min(used) * 100 / used`, floored to integer percent in [0, 100].
 */
export function computeCacheHitPercent(
  usage: UsageSnapshot | null | undefined,
  provider?: string,
): number | null {
  if (!usage) return null;
  const effective = computeEffectiveContextTokens(usage, provider);
  if (effective === null || effective <= 0) return null;

  const cacheRead = toNonNegativeInt(usage.cacheReadTokens ?? usage.cachedTokens);
  if (cacheRead === null) return null;

  return Math.floor((Math.min(cacheRead, effective) * 100) / effective);
}

/**
 * Deterministically aggregates cumulative token usage and average prompt-cache hit rate
 * across all assistant messages in a thread (mirrors LuoYin `LoadedTranscript::usage_summary`).
 */
export function aggregateSessionUsage(
  messages: ThreadMessage[],
  provider?: string,
): SessionUsageAggregate | null {
  let turns = 0;
  let effectiveInputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;

  for (const msg of messages) {
    if (msg.kind !== 'assistant' || !msg.usage) continue;
    const eff = computeEffectiveContextTokens(msg.usage, provider);
    const out = toNonNegativeInt(msg.usage.outputTokens) ?? 0;
    const cr = toNonNegativeInt(msg.usage.cacheReadTokens ?? msg.usage.cachedTokens) ?? 0;
    const cw = toNonNegativeInt(msg.usage.cacheWriteTokens) ?? 0;
    if (eff === null && out === 0 && cr === 0 && cw === 0) continue;

    turns += 1;
    effectiveInputTokens += eff ?? 0;
    outputTokens += out;
    cacheReadTokens += cr;
    cacheWriteTokens += cw;
  }

  if (turns === 0) return null;
  const totalTokens = effectiveInputTokens + outputTokens;
  const cacheHitPercent =
    effectiveInputTokens > 0
      ? Math.floor((Math.min(cacheReadTokens, effectiveInputTokens) * 100) / effectiveInputTokens)
      : null;

  return {
    turns,
    effectiveInputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    cacheHitPercent,
  };
}
