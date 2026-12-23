import { ArrowDown, ChevronDown, ChevronRight, FolderOpen, Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { formatBranchHumanLabel } from '../../state/branching';
import type { CompactionDividerMessage, ThreadMessage } from '../../state/types';
import { getAttachmentUrl } from '../../transport/attachments';
import { AssistantMessage } from './AssistantMessage';
import { SystemReceiptMessage } from './SystemReceiptMessage';

export interface ChatStreamProps {
  threadKey: string;
  messages: ThreadMessage[];
  baseUrl?: string;
  modelName?: string | null;
  provider?: string | null;
  caseName?: string | null;
  activeBranch?: string | null;
  sessionId?: string | null;
  mainFilesCount?: number;
  mainHistoryCount?: number;
  onOpenReview?: () => void;
}

function CompactionDivider({ message }: { message: CompactionDividerMessage }) {
  const [open, setOpen] = useState(false);
  const hasSummary = typeof message.summary === 'string' && message.summary.trim().length > 0;

  return (
    <div role="separator" className="space-y-1.5 py-2 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
      <div className="flex items-center gap-3 tabular-nums">
        <span className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
        <span>
          上下文已压缩（第 {message.epoch} 轮 · 折叠 {message.foldedMessages} 条，保留{' '}
          {message.keptMessages} 条）
        </span>
        <span className="h-px flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px]">
        <span>压缩摘要仅作派生视图，不替代正式病历或只读真源事实</span>
        {hasSummary && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
          >
            {open ? (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{open ? '收起派生摘要' : '查看派生摘要'}</span>
          </button>
        )}
      </div>

      {open && hasSummary && (
        <div
          data-testid="compaction-summary-panel"
          className="mx-auto max-w-[92%] whitespace-pre-wrap px-3 py-2 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-secondary)',
          }}
        >
          {message.summary}
        </div>
      )}
    </div>
  );
}

const NEAR_BOTTOM_THRESHOLD_PX = 64;

function isImageAttachmentName(filename?: string): boolean {
  if (!filename) return false;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(filename);
}

export function ChatStream({
  threadKey,
  messages,
  baseUrl,
  modelName,
  provider,
  caseName,
  activeBranch,
  sessionId,
  mainFilesCount = 0,
  mainHistoryCount = 0,
  onOpenReview,
}: ChatStreamProps) {
  const branding = getBrandingConfig();
  const scrollRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);

  // Reset anchoring when switching threads
  useEffect(() => {
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [threadKey]);

  // Stick to bottom only when user is already near bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isNearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance <= NEAR_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    setShowJumpToBottom(!nearBottom && messages.length > 0);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    el.scrollTop = el.scrollHeight;
  };

  const isCaseContext = Boolean(caseName);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={scrollRef}
        data-testid="chat-scroll-viewport"
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-6 pb-8 pt-2"
      >
        <div className="mx-auto w-full max-w-[var(--reader-max-width)]">
          {messages.length === 0 ? (
            <section aria-label="主工作台画布" className="py-12">
              {isCaseContext ? (
                <div className="space-y-3">
                  <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
                    病例工作区 · {activeBranch ? formatBranchHumanLabel(activeBranch) : ''}
                  </p>
                  <h2 className="text-xl font-medium" style={{ color: 'var(--ink-primary)' }}>
                    {caseName}
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {sessionId
                      ? `已载入会话 ${sessionId}（暂无消息记录）。`
                      : '已准备就绪，可直接开始围绕当前草稿分支的临床对话。'}
                  </p>
                  <p className="tabular-nums text-xs" style={{ color: 'var(--ink-muted)' }}>
                    正式病历文件 {mainFilesCount} 个 · 历史提交 {mainHistoryCount} 条
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
                    {branding.appName}
                  </p>
                  <h2 className="text-xl font-medium" style={{ color: 'var(--ink-primary)' }}>
                    {sessionId ? '纯问答会话已载入' : branding.welcomeTitle}
                  </h2>
                  <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {sessionId
                      ? `当前为未分组纯问答会话 ${sessionId}（暂无消息记录），不会写入任何正式病历账本。`
                      : branding.welcomeSubtitle}
                  </p>
                </div>
              )}
            </section>
          ) : (
            <div
              className="flex flex-col"
              style={{ gap: 'var(--space-chat-turn-gap)', paddingBlock: 'var(--space-section-gap)' }}
            >
              {messages.map((msg) => {
                if (msg.kind === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div
                        className="max-w-[85%] space-y-2"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          border: '1px solid var(--accent-border)',
                          borderRadius: 'var(--radius-md)',
                          color: 'var(--ink-primary)',
                          padding: 'var(--space-row-gap) var(--space-card-pad)',
                          fontSize: 'var(--font-size-ui)',
                          lineHeight: 'var(--line-height-ui)',
                        }}
                      >
                        {msg.tempMounts && msg.tempMounts.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {msg.tempMounts.map((mount) => (
                              <span
                                key={mount.alias}
                                title={`${mount.path}\n@source:${mount.alias}/`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  border: '1px solid var(--border-hairline)',
                                  borderRadius: 'var(--radius-sm)',
                                  color: 'var(--ink-secondary)',
                                }}
                              >
                                <FolderOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span className="max-w-[160px] truncate">{mount.displayName}</span>
                                <span
                                  className="rounded px-1 py-0.5 text-[10px]"
                                  style={{
                                    backgroundColor: 'var(--color-pure-bg)',
                                    color: 'var(--color-pure)',
                                  }}
                                >
                                  只读目录
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {msg.attachments.map((att) => {
                              const label = att.filename || att.id;
                              const isImg = isImageAttachmentName(att.filename);
                              return (
                                <div
                                  key={att.id}
                                  className="inline-flex items-center gap-1.5 px-2 py-1 text-xs"
                                  style={{
                                    backgroundColor: 'var(--bg-surface)',
                                    border: '1px solid var(--border-hairline)',
                                    borderRadius: 'var(--radius-sm)',
                                    color: 'var(--ink-secondary)',
                                  }}
                                >
                                  {isImg ? (
                                    <img
                                      src={getAttachmentUrl(att.id, baseUrl)}
                                      alt={label}
                                      className="h-5 w-5 shrink-0 rounded object-cover"
                                    />
                                  ) : (
                                    <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  )}
                                  <span className="max-w-[160px] truncate">{label}</span>
                                  <span
                                    className="rounded px-1 py-0.5 text-[10px]"
                                    style={{
                                      backgroundColor: 'var(--color-pure-bg)',
                                      color: 'var(--color-pure)',
                                    }}
                                  >
                                    仅作观察参考 · 非绿灯
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                      </div>
                    </div>
                  );
                }

                if (msg.kind === 'assistant') {
                  return (
                    <AssistantMessage
                      key={msg.id}
                      message={msg}
                      modelName={modelName}
                      provider={provider}
                      onOpenReview={onOpenReview}
                    />
                  );
                }

                if (msg.kind === 'compaction_divider') {
                  return <CompactionDivider key={msg.id} message={msg} />;
                }

                return <SystemReceiptMessage key={msg.id} message={msg} />;
              })}
            </div>
          )}
        </div>
      </div>

      {showJumpToBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          aria-label="回到底部"
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs transition-opacity hover:opacity-90"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            boxShadow: 'var(--shadow-popover)',
            color: 'var(--ink-secondary)',
          }}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          <span>回到底部</span>
        </button>
      )}
    </div>
  );
}
