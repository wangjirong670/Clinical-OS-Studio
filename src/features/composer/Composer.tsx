import { ArrowUp, RotateCcw, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ContextRing } from '../../components/ContextRing';
import type { BranchInfo } from '../../transport/types';
import { CompletionPopover } from './CompletionPopover';
import {
  MAX_COMPLETION_ITEMS,
  useCompletionCatalog,
  type CompletionItem,
  type CompletionKind,
} from './useCompletionCatalog';
import { useComposerController } from './useComposerController';

export interface ComposerProps {
  baseUrl: string;
  activeCaseId: string | null;
  activeBranch: string | null;
  modelName?: string | null;
  contextWindowTokens?: number | null;
  autoCompactPercent?: number;
  disabledReadOnly?: boolean;
  onEnsureWorkBranch: (
    caseId: string,
  ) => Promise<{ branch: BranchInfo; threadKey: string }>;
  onSessionRegistered?: (
    sessionId: string,
    scope?: { caseId: string; branch: string },
  ) => void;
}

interface ActiveTrigger {
  kind: CompletionKind;
  query: string;
  startIndex: number;
  endIndex: number;
}

const MAX_TEXTAREA_HEIGHT_PX = 180;

function detectCompletionTrigger(text: string, cursorPos: number): ActiveTrigger | null {
  const safePos = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safePos);

  const mentionMatch = /(?:^|\s)@([^\s]*)$/.exec(before);
  if (mentionMatch) {
    const query = mentionMatch[1] ?? '';
    return {
      kind: 'mention',
      query,
      startIndex: before.length - query.length - 1,
      endIndex: safePos,
    };
  }

  const slashMatch = /(?:^|\s)\/([^\s]*)$/.exec(before);
  if (slashMatch) {
    const query = slashMatch[1] ?? '';
    return {
      kind: 'command',
      query,
      startIndex: before.length - query.length - 1,
      endIndex: safePos,
    };
  }

  return null;
}

export function Composer({
  baseUrl,
  activeCaseId,
  activeBranch,
  modelName,
  contextWindowTokens,
  autoCompactPercent = 80,
  disabledReadOnly = false,
  onEnsureWorkBranch,
  onSessionRegistered,
}: ComposerProps) {
  const composer = useComposerController({
    baseUrl,
    activeCaseId,
    activeBranch,
    onEnsureWorkBranch,
    onSessionRegistered,
  });

  const catalog = useCompletionCatalog({
    baseUrl,
    activeCaseId,
    activeBranch,
    branchHead: composer.branchHead,
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isComposingRef = useRef(false);

  const [cursorPos, setCursorPos] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [composer.draft]);

  const effectiveCursor = Math.min(cursorPos, composer.draft.length);
  const trigger = useMemo(
    () => (disabledReadOnly ? null : detectCompletionTrigger(composer.draft, effectiveCursor)),
    [composer.draft, disabledReadOnly, effectiveCursor],
  );

  const triggerKey = trigger ? `${trigger.kind}:${trigger.startIndex}` : null;
  const popoverOpen = trigger !== null && triggerKey !== dismissedKey;

  useEffect(() => {
    if (!trigger) {
      setDismissedKey(null);
      return;
    }
    if (popoverOpen) {
      void catalog.ensureLoaded(trigger.kind);
    }
  }, [catalog.ensureLoaded, popoverOpen, trigger]);

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger?.kind, trigger?.query, trigger?.startIndex]);

  const { visibleItems, totalMatches } = useMemo(() => {
    if (!trigger) {
      return { visibleItems: [] as CompletionItem[], totalMatches: 0 };
    }
    const needle = trigger.query.trim().toLowerCase();

    if (trigger.kind === 'mention') {
      const matched = needle
        ? catalog.mentionItems.filter((item) => item.label.toLowerCase().includes(needle))
        : catalog.mentionItems;
      return {
        visibleItems: matched.slice(0, MAX_COMPLETION_ITEMS),
        totalMatches: matched.length,
      };
    }

    const matched = needle
      ? catalog.commandItems.filter(
          (item) =>
            item.name.toLowerCase().includes(needle) ||
            item.description.toLowerCase().includes(needle),
        )
      : catalog.commandItems;
    return {
      visibleItems: matched.slice(0, MAX_COMPLETION_ITEMS),
      totalMatches: matched.length,
    };
  }, [catalog.commandItems, catalog.mentionItems, trigger]);

  const safeActiveIndex =
    visibleItems.length > 0 ? Math.min(activeIndex, visibleItems.length - 1) : 0;

  const selectCompletionItem = (item: CompletionItem) => {
    if (!trigger) return;

    if (item.kind === 'command' && item.source === 'builtin') {
      const remaining = (
        composer.draft.slice(0, trigger.startIndex) + composer.draft.slice(trigger.endIndex)
      ).trim();
      composer.setDraft(remaining);
      setCursorPos(0);
      setDismissedKey(null);
      if (item.name === 'compact') {
        void composer.handleCompact();
      } else if (item.name === 'reset') {
        void composer.handleReset();
      }
      return;
    }

    const inserted = `${item.insertText} `;
    const nextDraft =
      composer.draft.slice(0, trigger.startIndex) +
      inserted +
      composer.draft.slice(trigger.endIndex);
    const nextCursor = trigger.startIndex + inserted.length;

    composer.setDraft(nextDraft);
    setCursorPos(nextCursor);
    setDismissedKey(null);

    queueMicrotask(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        if (typeof el.setSelectionRange === 'function') {
          el.setSelectionRange(nextCursor, nextCursor);
        }
      }
    });
  };

  const syncCursorFromInput = () => {
    const el = textareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      setCursorPos(el.selectionStart);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      isComposingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
    }

    if (popoverOpen) {
      if (e.key === 'ArrowDown' && visibleItems.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % visibleItems.length);
        return;
      }
      if (e.key === 'ArrowUp' && visibleItems.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + visibleItems.length) % visibleItems.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedKey(triggerKey);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        if (visibleItems.length > 0) {
          e.preventDefault();
          const chosen = visibleItems[safeActiveIndex];
          if (chosen) {
            selectCompletionItem(chosen);
          }
          return;
        }
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!disabledReadOnly) {
        void composer.handleSend();
      }
    }
  };

  const canSend =
    !disabledReadOnly &&
    !composer.isStreaming &&
    !composer.compacting &&
    !composer.resetting &&
    composer.draft.trim().length > 0;

  return (
    <div className="mx-auto w-full max-w-[var(--reader-max-width)]">
      {composer.actionError && (
        <div
          role="alert"
          className="mb-2 px-3 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-fail)',
          }}
        >
          {composer.actionError}
        </div>
      )}

      {popoverOpen && trigger && (
        <CompletionPopover
          kind={trigger.kind}
          items={visibleItems}
          totalMatches={totalMatches}
          activeIndex={safeActiveIndex}
          loading={catalog.loading}
          onSelect={selectCompletionItem}
          onHoverIndex={setActiveIndex}
        />
      )}

      <div
        className="px-3.5 pb-2.5 pt-3"
        style={{
          backgroundColor: 'var(--surface-composer)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-composer)',
        }}
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={composer.draft}
          disabled={disabledReadOnly}
          onChange={(e) => {
            const nextVal = e.target.value;
            const nextPos =
              typeof e.target.selectionStart === 'number'
                ? e.target.selectionStart
                : nextVal.length;
            setCursorPos(nextPos);
            composer.setDraft(nextVal);
          }}
          onClick={syncCursorFromInput}
          onKeyUp={syncCursorFromInput}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          onKeyDown={handleKeyDown}
          aria-label="消息输入框"
          placeholder={
            disabledReadOnly
              ? '只读模式：配置 API Key 后可发送消息'
              : '输入临床问题或诊疗记录，@ 引用路径，/ 调用命令或技能'
          }
          className="w-full resize-none bg-transparent text-sm leading-relaxed outline-none disabled:cursor-not-allowed disabled:opacity-60"
          style={{
            color: 'var(--ink-primary)',
            maxHeight: `${MAX_TEXTAREA_HEIGHT_PX}px`,
          }}
        />

        <div className="mt-2 flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {modelName && (
              <span
                className="truncate px-1.5 text-xs"
                style={{ color: 'var(--ink-muted)' }}
              >
                {modelName}
              </span>
            )}

            <ContextRing
              usage={composer.usage}
              contextWindowTokens={contextWindowTokens}
              autoCompactPercent={autoCompactPercent}
              disabled={composer.isStreaming || disabledReadOnly}
              compacting={composer.compacting}
              onCompact={() => void composer.handleCompact()}
            />

            <button
              type="button"
              onClick={() => void composer.handleReset()}
              disabled={composer.isStreaming || composer.resetting || disabledReadOnly}
              aria-label="重置当前会话"
              title="重置当前会话 (/reset)"
              className="flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              style={{ color: 'var(--ink-muted)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {composer.isStreaming ? (
              <button
                type="button"
                onClick={composer.handleAbort}
                aria-label="中止"
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--bg-selection)',
                  color: 'var(--ink-primary)',
                }}
              >
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                <span>中止</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void composer.handleSend()}
                disabled={!canSend}
                aria-label="发送"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium transition-opacity disabled:cursor-not-allowed disabled:opacity-35"
                style={{
                  backgroundColor: 'var(--ink-primary)',
                  color: 'var(--surface-composer)',
                }}
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
