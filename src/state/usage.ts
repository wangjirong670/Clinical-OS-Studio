import type { UsageSnapshot } from './types';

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
