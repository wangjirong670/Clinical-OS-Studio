import { Check, Copy, FilePenLine } from 'lucide-react';
import { useState, type ComponentPropsWithoutRef } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { AssistantThreadMessage, UsageSnapshot } from '../../state/types';
import { computeCacheHitPercent, computeEffectiveContextTokens } from '../../state/usage';
import { TraceFold } from './TraceFold';

export interface AssistantMessageProps {
  message: AssistantThreadMessage;
  modelName?: string | null;
  provider?: string | null;
  onOpenReview?: () => void;
}

const MARKDOWN_COMPONENTS: Components = {
  h1: (props: ComponentPropsWithoutRef<'h1'>) => (
    <h1
      className="mt-4 mb-2 text-lg font-semibold leading-snug first:mt-0"
      style={{ color: 'var(--ink-primary)' }}
      {...props}
    />
  ),
  h2: (props: ComponentPropsWithoutRef<'h2'>) => (
    <h2
      className="mt-4 mb-2 text-base font-semibold leading-snug first:mt-0"
      style={{ color: 'var(--ink-primary)' }}
      {...props}
    />
  ),
  h3: (props: ComponentPropsWithoutRef<'h3'>) => (
    <h3
      className="mt-3 mb-1.5 text-sm font-semibold leading-snug first:mt-0"
      style={{ color: 'var(--ink-primary)' }}
      {...props}
    />
  ),
  p: (props: ComponentPropsWithoutRef<'p'>) => (
    <p
      className="my-2 first:mt-0 last:mb-0"
      style={{
        color: 'var(--ink-primary)',
        fontSize: 'var(--font-size-ui)',
        lineHeight: 'var(--line-height-ui)',
      }}
      {...props}
    />
  ),
  ul: (props: ComponentPropsWithoutRef<'ul'>) => (
    <ul
      className="my-2 list-disc space-y-1 pl-5"
      style={{ fontSize: 'var(--font-size-ui)', lineHeight: 'var(--line-height-ui)' }}
      {...props}
    />
  ),
  ol: (props: ComponentPropsWithoutRef<'ol'>) => (
    <ol
      className="my-2 list-decimal space-y-1 pl-5"
      style={{ fontSize: 'var(--font-size-ui)', lineHeight: 'var(--line-height-ui)' }}
      {...props}
    />
  ),
  li: (props: ComponentPropsWithoutRef<'li'>) => (
    <li
      style={{ color: 'var(--ink-primary)', lineHeight: 'var(--line-height-ui)' }}
      {...props}
    />
  ),
  blockquote: (props: ComponentPropsWithoutRef<'blockquote'>) => (
    <blockquote
      className="my-2.5 pl-3 text-sm leading-relaxed"
      style={{
        borderLeft: '2px solid var(--border-hairline)',
        color: 'var(--ink-secondary)',
      }}
      {...props}
    />
  ),
  pre: (props: ComponentPropsWithoutRef<'pre'>) => (
    <pre
      className="my-2.5 overflow-x-auto p-3 text-xs leading-relaxed"
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-sm)',
        fontFamily: 'var(--font-mono)',
        color: 'var(--ink-primary)',
      }}
      {...props}
    />
  ),
  code: ({ className, children, ...rest }: ComponentPropsWithoutRef<'code'>) => {
    const isBlock = typeof className === 'string' && className.includes('language-');
    if (isBlock) {
      return (
        <code className={className} style={{ fontFamily: 'var(--font-mono)' }} {...rest}>
          {children}
        </code>
      );
    }
    return (
      <code
        className="px-1 py-0.5 text-[12px]"
        style={{
          backgroundColor: 'var(--bg-hover)',
          borderRadius: 'var(--radius-sm)',
          fontFamily: 'var(--font-mono)',
          color: 'var(--ink-primary)',
        }}
        {...rest}
      >
        {children}
      </code>
    );
  },
  table: (props: ComponentPropsWithoutRef<'table'>) => (
    <div className="my-3 overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-xs tabular-nums"
        style={{ border: '1px solid var(--border-hairline)' }}
        {...props}
      />
    </div>
  ),
  th: (props: ComponentPropsWithoutRef<'th'>) => (
    <th
      className="px-2.5 py-1.5 font-medium"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderBottom: '1px solid var(--border-hairline)',
        color: 'var(--ink-secondary)',
      }}
      {...props}
    />
  ),
  td: (props: ComponentPropsWithoutRef<'td'>) => (
    <td
      className="px-2.5 py-1.5"
      style={{
        borderTop: '1px solid var(--border-subtle)',
        color: 'var(--ink-primary)',
      }}
      {...props}
    />
  ),
  hr: () => (
    <hr className="my-4 border-0" style={{ borderTop: '1px solid var(--border-subtle)' }} />
  ),
  a: (props: ComponentPropsWithoutRef<'a'>) => (
    <a
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2"
      style={{ color: 'var(--ink-primary)' }}
      {...props}
    />
  ),
};

function formatUsageSummary(
  usage: UsageSnapshot | null,
  provider?: string | null,
): {
  tokensText: string;
  cacheText: string;
} {
  if (!usage) {
    return { tokensText: 'tokens —', cacheText: '缓存 —' };
  }

  const effectiveInput = computeEffectiveContextTokens(usage, provider ?? undefined);
  const computedTotal =
    effectiveInput !== null
      ? effectiveInput + (usage.outputTokens ?? 0)
      : usage.outputTokens;
  const total =
    usage.totalTokens !== null && (computedTotal === null || usage.totalTokens >= computedTotal)
      ? usage.totalTokens
      : computedTotal;

  const tokensText = total !== null ? `${total.toLocaleString()} tokens` : 'tokens —';

  let cacheText = '缓存 —';
  const cachePct = computeCacheHitPercent(usage, provider ?? undefined);
  if (cachePct !== null) {
    cacheText = `缓存 ${cachePct}%`;
  } else {
    const rawCache = usage.cacheReadTokens ?? usage.cachedTokens;
    if (typeof rawCache === 'number' && Number.isFinite(rawCache) && rawCache >= 0) {
      cacheText = `缓存 ${rawCache.toLocaleString()}`;
    }
  }

  return { tokensText, cacheText };
}

export function AssistantMessage({
  message,
  modelName,
  provider,
  onOpenReview,
}: AssistantMessageProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard?.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable in restricted environments
    }
  };

  const { tokensText, cacheText } = formatUsageSummary(message.usage, provider);
  const displayModel = modelName && modelName.trim().length > 0 ? modelName : '未知';

  return (
    <article
      aria-label="助手回复"
      data-turn-status={message.status}
      className="group space-y-1.5"
    >
      {/* Parallel folded trace strictly ABOVE formal prose */}
      <TraceFold
        reasoning={message.reasoning}
        reasoningDurationMs={message.reasoningDurationMs}
        steps={message.steps}
        loopWarnings={message.loopWarnings}
        status={message.status}
        hasContent={message.content.length > 0}
      />

      {/* Formal markdown prose printed directly on paper (no heavy bubble box) */}
      {message.content.length > 0 && (
        <div data-testid="assistant-prose">
          <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
            {message.content}
          </Markdown>
        </div>
      )}

      {message.status === 'interrupted' && (
        <div className="pt-1">
          <span
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px]"
            style={{
              backgroundColor: 'var(--color-pure-bg)',
              color: 'var(--color-pure)',
            }}
          >
            已中止
          </span>
        </div>
      )}

      {message.status === 'error' && (
        <div
          role="alert"
          className="mt-1.5 px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-fail)',
          }}
        >
          {message.errorMessage ?? '流式响应异常中断'}
        </div>
      )}

      {/* End-of-turn edit card: shown ONLY when this turn actually wrote/edited files */}
      {message.turnHasEdits && (
        <div
          data-testid="turn-edit-card"
          className="mt-2 flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--ink-primary)',
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <FilePenLine
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--ink-secondary)' }}
              aria-hidden="true"
            />
            <span className="truncate font-medium">
              {message.editedPaths.length > 0
                ? `已编辑 ${message.editedPaths.length} 个文件`
                : '草稿已更新'}
            </span>
            {message.editedPaths.length > 0 && (
              <span
                className="truncate text-[11px]"
                style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}
              >
                {message.editedPaths.slice(0, 2).join(', ')}
                {message.editedPaths.length > 2 ? ` 等 ${message.editedPaths.length} 项` : ''}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenReview}
            disabled={!onOpenReview}
            className="shrink-0 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-primary)',
            }}
          >
            审阅
          </button>
        </div>
      )}

      {/* Restrained metadata row below prose */}
      {message.status !== 'streaming' && (
        <footer
          className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] tabular-nums"
          style={{ color: 'var(--ink-muted)' }}
        >
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!message.content}
            className="inline-flex items-center gap-1 transition-colors hover:text-[var(--ink-primary)] disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>已复制</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>复制</span>
              </>
            )}
          </button>

          <span aria-hidden="true">·</span>
          <span>{displayModel}</span>
          <span aria-hidden="true">·</span>
          <span>{cacheText}</span>
          <span aria-hidden="true">·</span>
          <span>{tokensText}</span>
        </footer>
      )}
    </article>
  );
}
