import { ArrowUp, RotateCcw, Square } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { ContextRing } from '../../components/ContextRing';
import type { BranchInfo } from '../../transport/types';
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

const MAX_TEXTAREA_HEIGHT_PX = 180;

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

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [composer.draft]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      isComposingRef.current ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229
    ) {
      return;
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
          onChange={(e) => composer.setDraft(e.target.value)}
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
              : '输入临床问题或诊疗记录…（Enter 发送，Shift+Enter 换行）'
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
