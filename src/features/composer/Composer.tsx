import { ArrowUp, FolderUp, Paperclip, Plus, RotateCcw, Square } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { ContextRing } from '../../components/ContextRing';
import { getPolicyConfig, type ComposerSkillChip } from '../../config/policy';
import { useActiveThread } from '../../state/store';
import type { BranchInfo, ReasoningEffort } from '../../transport/types';
import { AttachmentStrip } from './AttachmentStrip';
import { CompletionPopover } from './CompletionPopover';
import { makeClipboardImageFilename, useAttachmentManager } from './useAttachmentManager';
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
  provider?: string | null;
  inputModalities?: string[];
  contextWindowTokens?: number | null;
  autoCompactPercent?: number;
  defaultReasoningEffort?: ReasoningEffort | null;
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

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (file: File) => void, errCb?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntryLike[]) => void, errCb?: (err: unknown) => void) => void;
  };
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

  const slashMatch = /^\/([^\s]*)$/.exec(before);
  if (slashMatch) {
    const query = slashMatch[1] ?? '';
    return {
      kind: 'command',
      query,
      startIndex: 0,
      endIndex: safePos,
    };
  }

  return null;
}

function readFileEntry(entry: WebkitEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error('Entry does not support file()'));
      return;
    }
    entry.file(resolve, reject);
  });
}

async function readDirectoryFilesRecursive(
  dirEntry: WebkitEntryLike,
  prefix = '',
): Promise<Array<{ relPath: string; file: Blob; contentType?: string }>> {
  if (!dirEntry.createReader) return [];
  const reader = dirEntry.createReader();
  const collected: Array<{ relPath: string; file: Blob; contentType?: string }> = [];

  const readBatch = (): Promise<WebkitEntryLike[]> =>
    new Promise((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });

  while (true) {
    const batch = await readBatch();
    if (batch.length === 0) break;
    for (const child of batch) {
      const childRel = prefix ? `${prefix}/${child.name}` : child.name;
      if (child.isFile) {
        const file = await readFileEntry(child);
        collected.push({
          relPath: childRel,
          file,
          contentType: file.type || undefined,
        });
      } else if (child.isDirectory) {
        const nested = await readDirectoryFilesRecursive(child, childRel);
        collected.push(...nested);
      }
    }
  }

  return collected;
}

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  off: '关闭',
  low: '低',
  medium: '中',
  high: '高',
};

export function Composer({
  baseUrl,
  activeCaseId,
  activeBranch,
  modelName,
  provider,
  inputModalities,
  contextWindowTokens,
  autoCompactPercent = 80,
  defaultReasoningEffort = null,
  disabledReadOnly = false,
  onEnsureWorkBranch,
  onSessionRegistered,
}: ComposerProps) {
  const [effortOverride, setEffortOverride] = useState<ReasoningEffort | null>(null);
  const isAnthropic = provider === 'anthropic-messages';
  const activeThread = useActiveThread();
  const composer = useComposerController({
    baseUrl,
    activeCaseId,
    activeBranch,
    reasoningEffortOverride: isAnthropic ? null : effortOverride,
    defaultReasoningEffort,
    onEnsureWorkBranch,
    onSessionRegistered,
  });

  const attachments = useAttachmentManager(baseUrl);

  const catalog = useCompletionCatalog({
    baseUrl,
    activeCaseId,
    activeBranch,
    branchHead: composer.branchHead,
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);
  const dragDepthRef = useRef(0);

  const [cursorPos, setCursorPos] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  useEffect(() => {
    const hasFiles = (dt: DataTransfer | null): boolean => {
      if (!dt) return false;
      if (dt.files && dt.files.length > 0) return true;
      return Array.from(dt.types ?? []).includes('Files');
    };
    const preventWindowFileDrop = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented) return;
      if (hasFiles(e.dataTransfer)) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventWindowFileDrop);
    window.addEventListener('drop', preventWindowFileDrop);
    return () => {
      window.removeEventListener('dragover', preventWindowFileDrop);
      window.removeEventListener('drop', preventWindowFileDrop);
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [composer.draft]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttachMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [attachMenuOpen]);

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

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    for (const file of files) {
      attachments.enqueueSingleFile(file, file.name);
    }
    e.target.value = '';
  };

  const handleFolderInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0) {
      e.target.value = '';
      return;
    }

    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const folderName = firstRel.includes('/') ? firstRel.split('/')[0]! : 'folder';
    const mapped = files.map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const trimmedRel =
        rel.startsWith(`${folderName}/`) ? rel.slice(folderName.length + 1) : rel;
      return {
        relPath: trimmedRel || file.name,
        file,
        contentType: file.type || undefined,
      };
    });

    attachments.enqueueFolderFiles(folderName, mapped);
    e.target.value = '';
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabledReadOnly) return;

    const clipboard = e.clipboardData;
    if (!clipboard) return;

    const pastedFiles: Array<{ file: Blob; name: string }> = [];
    if (clipboard.items && clipboard.items.length > 0) {
      for (const item of Array.from(clipboard.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) {
            const name =
              typeof f.name === 'string' && f.name.trim().length > 0
                ? f.name
                : makeClipboardImageFilename(f.type);
            pastedFiles.push({ file: f, name });
          }
        }
      }
    } else if (clipboard.files && clipboard.files.length > 0) {
      for (const f of Array.from(clipboard.files)) {
        const name =
          typeof f.name === 'string' && f.name.trim().length > 0
            ? f.name
            : makeClipboardImageFilename(f.type);
        pastedFiles.push({ file: f, name });
      }
    }

    // CRITICAL: NEVER preventDefault on plain-text paste when no files/images exist
    if (pastedFiles.length === 0) {
      return;
    }

    e.preventDefault();
    for (const item of pastedFiles) {
      attachments.enqueueSingleFile(item.file, item.name);
    }
  };

  const hasDraggedFiles = (e: DragEvent<HTMLDivElement>): boolean => {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    const types = Array.from(dt.types ?? []);
    if (types.includes('Files')) return true;
    if (dt.items && Array.from(dt.items).some((item) => item.kind === 'file')) return true;
    return false;
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (disabledReadOnly || !hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (disabledReadOnly || !hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (disabledReadOnly) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (disabledReadOnly) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingOver(false);
    setDropError(null);

    try {
      // Snapshot DataTransfer items & files synchronously before any await,
      // because browsers clear DataTransfer once the drop handler yields.
      const items = e.dataTransfer?.items ? Array.from(e.dataTransfer.items) : [];
      const fallbackFiles = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      const entries: WebkitEntryLike[] = [];
      for (const item of items) {
        const getEntry = (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null })
          .webkitGetAsEntry;
        if (typeof getEntry === 'function') {
          const entry = getEntry.call(item);
          if (entry) entries.push(entry);
        }
      }

      let enqueued = 0;
      if (entries.length > 0) {
        for (const entry of entries) {
          if (entry.isDirectory) {
            const folderFiles = await readDirectoryFilesRecursive(entry);
            attachments.enqueueFolderFiles(entry.name, folderFiles);
            enqueued += 1;
          } else if (entry.isFile) {
            const file = await readFileEntry(entry);
            attachments.enqueueSingleFile(file, file.name);
            enqueued += 1;
          }
        }
        if (enqueued > 0) {
          return;
        }
      }

      for (const file of fallbackFiles) {
        attachments.enqueueSingleFile(file, file.name);
      }
    } catch (err) {
      setDropError(
        err instanceof Error && err.message
          ? `拖入内容读取失败：${err.message}`
          : '拖入内容读取失败，请改用「+」选择文件或文件夹',
      );
    }
  };

  const attachmentBlockingReason = composer.hasUploadingAttachment
    ? '有附件正在上传，请等待完成后发送'
    : composer.hasErrorAttachment
      ? '存在上传失败的附件，请重试或移除后再发送'
      : null;

  const canSend =
    !disabledReadOnly &&
    !composer.isStreaming &&
    !composer.compacting &&
    !composer.resetting &&
    !composer.hasUploadingAttachment &&
    !composer.hasErrorAttachment &&
    (composer.draft.trim().length > 0 || composer.readyAttachmentCount > 0);

  const visibleError = dropError ?? composer.actionError;
  const skillChips: ComposerSkillChip[] = getPolicyConfig().composerSkillChips;

  const insertSkillChip = (chip: ComposerSkillChip) => {
    if (disabledReadOnly) return;
    const rawCmd = chip.command.trim();
    if (!rawCmd) return;
    const token = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
    const existing = composer.draft;
    const nextDraft = existing.trim().length === 0 ? `${token} ` : `${token} ${existing}`;
    composer.setDraft(nextDraft);
    const nextCursor = `${token} `.length;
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

  return (
    <div className="mx-auto w-full max-w-[var(--reader-max-width)]">
      {skillChips.length > 0 && (
        <div
          aria-label="快捷技能"
          className="mb-2 flex flex-wrap items-center gap-1.5"
        >
          {skillChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={disabledReadOnly}
              title={chip.description || chip.command}
              onClick={() => insertSkillChip(chip)}
              className="rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--ink-secondary)',
              }}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {(visibleError || attachmentBlockingReason) && (
        <div
          role="alert"
          className="mb-2 px-3 py-1.5 text-xs"
          style={{
            backgroundColor: visibleError || composer.hasErrorAttachment
              ? 'var(--color-fail-bg)'
              : 'var(--color-unverified-bg)',
            border: `1px solid ${
              visibleError || composer.hasErrorAttachment
                ? 'var(--color-fail-border)'
                : 'var(--color-unverified-border)'
            }`,
            borderRadius: 'var(--radius-sm)',
            color: visibleError || composer.hasErrorAttachment
              ? 'var(--color-fail)'
              : 'var(--color-unverified)',
          }}
        >
          {visibleError ?? attachmentBlockingReason}
        </div>
      )}

      {!visibleError && !attachmentBlockingReason && composer.actionNotice && (
        <div
          role="status"
          className="mb-2 px-3 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-secondary)',
          }}
        >
          {composer.actionNotice}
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
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => void handleDrop(e)}
        data-dragging={isDraggingOver ? 'true' : 'false'}
        className="transition-colors"
        style={{
          backgroundColor: isDraggingOver ? 'var(--bg-surface)' : 'var(--surface-composer)',
          border: isDraggingOver
            ? '1px dashed var(--ink-secondary)'
            : '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-composer)',
          padding: 'var(--space-composer-pad-y) var(--space-composer-pad-x)',
        }}
      >
        <AttachmentStrip
          baseUrl={baseUrl}
          attachments={attachments.pendingAttachments}
          inputModalities={inputModalities}
          onRetry={attachments.retryAttachment}
          onRemove={attachments.removeAttachment}
        />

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
            setDropError(null);
            setCursorPos(nextPos);
            composer.setDraft(nextVal);
          }}
          onClick={syncCursorFromInput}
          onKeyUp={syncCursorFromInput}
          onPaste={handlePaste}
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
              : '输入临床问题或诊疗记录，@ 引用路径，/ 调用技能，可贴图或拖入文件'
          }
          className="w-full resize-none bg-transparent outline-none disabled:cursor-not-allowed disabled:opacity-60"
          style={{
            color: 'var(--ink-primary)',
            maxHeight: `${MAX_TEXTAREA_HEIGHT_PX}px`,
            fontSize: 'var(--font-size-ui)',
            lineHeight: 'var(--line-height-ui)',
          }}
        />

        {/* Hidden native file & folder pickers */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="上传文件或图片"
          onChange={handleFileInputChange}
          className="hidden"
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          aria-label="上传文件夹"
          onChange={handleFolderInputChange}
          className="hidden"
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        />

        <div className="mt-2 flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <div ref={plusMenuRef} className="relative">
              <button
                type="button"
                disabled={disabledReadOnly}
                onClick={() => setAttachMenuOpen((v) => !v)}
                aria-label="添加观察附件"
                aria-expanded={attachMenuOpen}
                aria-haspopup="menu"
                title="添加文件、图片或文件夹（仅作观察参考）"
                className="flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                style={{ color: 'var(--ink-secondary)' }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>

              {attachMenuOpen && (
                <div
                  role="menu"
                  aria-label="选择观察附件类型"
                  className="absolute bottom-full left-0 z-20 mb-2 w-48 p-1"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-popover)',
                  }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      color: 'var(--ink-primary)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>选择文件或图片</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      folderInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      color: 'var(--ink-primary)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <FolderUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>选择文件夹</span>
                  </button>
                  <p
                    className="mt-1 px-2.5 py-1 text-[10px]"
                    style={{
                      color: 'var(--ink-muted)',
                      borderTop: '1px solid var(--border-subtle)',
                    }}
                  >
                    仅作观察参考 · 非绿灯
                  </p>
                </div>
              )}
            </div>

            {modelName && (
              <span
                className="truncate px-1.5 text-xs"
                style={{ color: 'var(--ink-muted)' }}
              >
                {modelName}
              </span>
            )}

            <select
              aria-label="思考强度"
              value={isAnthropic ? '' : (effortOverride ?? '')}
              disabled={composer.isStreaming || disabledReadOnly || isAnthropic}
              title={
                isAnthropic
                  ? '当前协议（Anthropic Messages）安全忽略思考强度'
                  : '单次对话思考强度（不修改全局设置）'
              }
              onChange={(e) => {
                const v = e.target.value;
                setEffortOverride(
                  v === 'off' || v === 'low' || v === 'medium' || v === 'high' ? v : null,
                );
              }}
              className="rounded-full px-2 py-0.5 text-[11px] outline-none transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: 'transparent',
                color: 'var(--ink-secondary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <option value="">
                {isAnthropic
                  ? '思考 · 协议忽略'
                  : defaultReasoningEffort
                    ? `思考 · 默认(${EFFORT_LABELS[defaultReasoningEffort]})`
                    : '思考 · 默认'}
              </option>
              <option value="off">思考 · 关闭</option>
              <option value="low">思考 · 低</option>
              <option value="medium">思考 · 中</option>
              <option value="high">思考 · 高</option>
            </select>

            <ContextRing
              usage={composer.usage}
              provider={provider}
              contextWindowTokens={contextWindowTokens}
              autoCompactPercent={autoCompactPercent}
              compactionCount={
                activeThread.messages.filter((m) => m.kind === 'compaction_divider').length
              }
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
