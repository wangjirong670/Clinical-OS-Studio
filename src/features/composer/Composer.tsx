import {
  ArrowUp,
  Check,
  FolderPlus,
  Paperclip,
  Plus,
  RotateCcw,
  Settings2,
  Square,
} from 'lucide-react';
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
import { ReasoningEffortCapsule } from '../../components/ReasoningEffortCapsule';
import { aggregateSessionUsage } from '../../state/usage';
import { getPolicyConfig, type ComposerSkillChip } from '../../config/policy';
import {
  inspectDroppedPath,
  isTauriDesktop,
  listenNativeDragDrop,
  pickDirectory,
} from '../../desktop/bridge';
import { useActiveThread, useAppDispatch } from '../../state/store';
import { buildTempMountAlias, extractDisplayNameFromPath } from '../../state/tempMounts';
import { addSourceMount, removeSourceMount } from '../../transport/sources';
import type {
  BranchInfo,
  ProviderKind,
  ProviderProfileView,
  ReasoningEffort,
} from '../../transport/types';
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
  providerProfiles?: ProviderProfileView[];
  activeProfileId?: string | null;
  onSwitchProfile?: (
    profileId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
  onOpenModelSettings?: (editProfileId?: string) => void;
  disabledReadOnly?: boolean;
  disabledArchived?: boolean;
  prefillRequest?: { text: string; requestId: number } | null;
  catalogRefreshNonce?: number;
  onOpenSourcesMounts?: () => void;
  onSourceMounted?: () => void;
  onEnsureWorkBranch: (
    caseId: string,
  ) => Promise<{ branch: BranchInfo; threadKey: string }>;
  onSessionRegistered?: (
    sessionId: string,
    scope?: { caseId: string; branch: string },
  ) => void;
  onCleanupTempMounts?: (threadKey: string) => void;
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

const COMPOSER_PROVIDER_LABELS: Record<ProviderKind, string> = {
  'openai-chat': 'OpenAI 兼容',
  'openai-responses': 'Responses',
  'anthropic-messages': 'Anthropic',
  mock: 'Mock',
};

const COMPOSER_EFFORT_SHORT: Record<ReasoningEffort, string> = {
  off: '关',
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
  providerProfiles = [],
  activeProfileId = null,
  onSwitchProfile,
  onOpenModelSettings,
  disabledReadOnly = false,
  disabledArchived = false,
  prefillRequest = null,
  catalogRefreshNonce = 0,
  onOpenSourcesMounts,
  onSourceMounted,
  onEnsureWorkBranch,
  onSessionRegistered,
  onCleanupTempMounts,
}: ComposerProps) {
  const isInputLocked = disabledReadOnly || disabledArchived;
  const [effortOverride, setEffortOverride] = useState<ReasoningEffort | null>(null);
  const [localCatalogNonce, setLocalCatalogNonce] = useState(0);
  const isAnthropic = provider === 'anthropic-messages';
  const dispatch = useAppDispatch();
  const activeThread = useActiveThread();
  const composer = useComposerController({
    baseUrl,
    activeCaseId,
    activeBranch,
    reasoningEffortOverride: isAnthropic ? null : effortOverride,
    defaultReasoningEffort,
    onEnsureWorkBranch,
    onSessionRegistered,
    onCleanupTempMounts,
  });

  const attachments = useAttachmentManager(baseUrl);

  const catalog = useCompletionCatalog({
    baseUrl,
    activeCaseId,
    activeBranch,
    branchHead: composer.branchHead,
    refreshNonce: catalogRefreshNonce + localCatalogNonce,
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastPrefillIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const effortMenuRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);
  const dragDepthRef = useRef(0);

  const [cursorPos, setCursorPos] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);
  const [switchingProfileId, setSwitchingProfileId] = useState<string | null>(null);
  const [modelSwitchNotice, setModelSwitchNotice] = useState<string | null>(null);
  const [modelSwitchError, setModelSwitchError] = useState<{
    message: string;
    fixProfileId?: string;
  } | null>(null);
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

  useEffect(() => {
    if (!modelMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    if (!effortMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (effortMenuRef.current && !effortMenuRef.current.contains(e.target as Node)) {
        setEffortMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEffortMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [effortMenuOpen]);

  useEffect(() => {
    if (!prefillRequest || prefillRequest.requestId === lastPrefillIdRef.current) {
      return;
    }
    lastPrefillIdRef.current = prefillRequest.requestId;
    const text = prefillRequest.text;
    composer.setDraft(text);
    setCursorPos(text.length);
    setDismissedKey(null);
    queueMicrotask(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        if (typeof el.setSelectionRange === 'function') {
          el.setSelectionRange(text.length, text.length);
        }
      }
    });
  }, [composer.setDraft, prefillRequest]);

  const effectiveCursor = Math.min(cursorPos, composer.draft.length);
  const trigger = useMemo(
    () => (isInputLocked ? null : detectCompletionTrigger(composer.draft, effectiveCursor)),
    [composer.draft, effectiveCursor, isInputLocked],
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
      if (!isInputLocked) {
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

  const mountTempDirectory = async (dirPath: string, explicitName?: string) => {
    const displayName = explicitName?.trim() || extractDisplayNameFromPath(dirPath);
    const alias = buildTempMountAlias(displayName);
    const res = await addSourceMount({ path: dirPath, alias }, baseUrl);
    dispatch({
      type: 'ADD_PENDING_TEMP_MOUNT',
      threadKey: activeThread.key,
      mount: {
        alias: res.mount.alias,
        displayName,
        path: res.mount.path || dirPath,
      },
    });
    setLocalCatalogNonce((n) => n + 1);
    onSourceMounted?.();
    setModelSwitchNotice(`已挂载临时只读文件夹「${displayName}」，仅本条消息引用`);
  };

  const handleRemoveTempMount = async (alias: string) => {
    setModelSwitchNotice((prev) =>
      prev && prev.startsWith('已挂载临时只读文件夹') ? null : prev,
    );
    dispatch({
      type: 'REMOVE_PENDING_TEMP_MOUNT',
      threadKey: activeThread.key,
      alias,
    });
    try {
      await removeSourceMount(alias, baseUrl);
    } catch {
      // Ignore 404 or already-removed mounts
    }
    setLocalCatalogNonce((n) => n + 1);
    onSourceMounted?.();
  };

  useEffect(() => {
    if (activeThread.pendingTempMounts.length === 0) {
      setModelSwitchNotice((prev) =>
        prev && prev.startsWith('已挂载临时只读文件夹') ? null : prev,
      );
    }
  }, [activeThread.pendingTempMounts.length]);

  const nativeDropCallbacksRef = useRef({
    isInputLocked,
    mountTempDirectory,
    enqueueSingleFile: attachments.enqueueSingleFile,
  });
  nativeDropCallbacksRef.current = {
    isInputLocked,
    mountTempDirectory,
    enqueueSingleFile: attachments.enqueueSingleFile,
  };

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listenNativeDragDrop({
      onEnter: () => {
        if (nativeDropCallbacksRef.current.isInputLocked) return;
        setIsDraggingOver(true);
      },
      onLeave: () => {
        setIsDraggingOver(false);
      },
      onDrop: (paths) => {
        setIsDraggingOver(false);
        if (nativeDropCallbacksRef.current.isInputLocked) return;
        setDropError(null);
        void (async () => {
          for (const rawPath of paths) {
            try {
              const info = await inspectDroppedPath(rawPath);
              if (info.kind === 'directory') {
                await nativeDropCallbacksRef.current.mountTempDirectory(info.path, info.name);
              } else {
                const blob = new Blob([new Uint8Array(info.bytes)]);
                nativeDropCallbacksRef.current.enqueueSingleFile(blob, info.name);
              }
            } catch (err) {
              setDropError(
                err instanceof Error && err.message
                  ? `拖入内容处理失败：${err.message}`
                  : '拖入内容处理失败，请改用「+」选择文件或文件夹',
              );
            }
          }
        })();
      },
    }).then((cleanup) => {
      if (disposed) {
        cleanup();
      } else {
        unlisten = cleanup;
      }
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleMountFolderClick = async () => {
    setAttachMenuOpen(false);
    setDropError(null);
    if (!isTauriDesktop()) {
      onOpenSourcesMounts?.();
      return;
    }
    try {
      const selectedPath = await pickDirectory('选择要只读挂载的资料文件夹');
      if (!selectedPath) return;
      await mountTempDirectory(selectedPath);
    } catch (err) {
      setDropError(
        err instanceof Error && err.message
          ? `挂载资料文件夹失败：${err.message}`
          : '挂载资料文件夹失败，请检查目录路径与权限',
      );
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (isInputLocked) return;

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
    if (isInputLocked || !hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (isInputLocked || !hasDraggedFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (isInputLocked) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    if (isInputLocked) return;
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
      let sawDirectory = false;
      if (entries.length > 0) {
        for (const entry of entries) {
          if (entry.isDirectory) {
            sawDirectory = true;
          } else if (entry.isFile) {
            const file = await readFileEntry(entry);
            attachments.enqueueSingleFile(file, file.name);
            enqueued += 1;
          }
        }
        if (sawDirectory) {
          setDropError('文件夹请通过「+ → 挂载文件夹」以只读真源方式挂载');
        }
        if (enqueued > 0 || sawDirectory) {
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
    !isInputLocked &&
    !composer.isStreaming &&
    !composer.compacting &&
    !composer.resetting &&
    !composer.hasUploadingAttachment &&
    !composer.hasErrorAttachment &&
    (composer.draft.trim().length > 0 || composer.readyAttachmentCount > 0);

  const visibleError = modelSwitchError?.message ?? dropError ?? composer.actionError;
  const visibleNotice = modelSwitchNotice ?? composer.actionNotice;
  const policy = getPolicyConfig();
  const skillChips: ComposerSkillChip[] = policy.composerSkillChips;
  const activeProfile = activeProfileId
    ? providerProfiles.find((p) => p.id === activeProfileId) ?? null
    : null;
  const canOpenModelMenu = Boolean(
    !policy.lockProviderConfig && (onSwitchProfile || onOpenModelSettings),
  );

  const handleSelectProfile = async (profile: ProviderProfileView) => {
    if (!onSwitchProfile || switchingProfileId) return;
    if (profile.id === activeProfileId) {
      setModelMenuOpen(false);
      return;
    }
    setSwitchingProfileId(profile.id);
    setModelSwitchError(null);
    setModelSwitchNotice(null);
    try {
      const res = await onSwitchProfile(profile.id);
      if (!res.ok) {
        const needsKeyFix = res.code === 'invalid_config';
        setModelSwitchError({
          message: needsKeyFix
            ? `无法切换至「${profile.name}」：${res.error || '缺少有效 API Key'}。`
            : res.error || `切换至「${profile.name}」失败`,
          fixProfileId: needsKeyFix ? profile.id : undefined,
        });
        return;
      }
      setModelMenuOpen(false);
      setModelSwitchNotice(
        composer.isStreaming
          ? `已切换至「${profile.name}」，将在下一轮对话生效`
          : `已切换至「${profile.name}」（${profile.model_display_name || profile.model}）`,
      );
    } finally {
      setSwitchingProfileId(null);
    }
  };

  const insertSkillChip = (chip: ComposerSkillChip) => {
    if (isInputLocked) return;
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
              disabled={isInputLocked}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{visibleError ?? attachmentBlockingReason}</span>
            {modelSwitchError?.fixProfileId && onOpenModelSettings && (
              <button
                type="button"
                onClick={() => {
                  const targetId = modelSwitchError.fixProfileId;
                  setModelSwitchError(null);
                  setModelMenuOpen(false);
                  onOpenModelSettings(targetId);
                }}
                className="rounded px-2 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--ink-primary)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                编辑补填
              </button>
            )}
          </div>
        </div>
      )}

      {!visibleError && !attachmentBlockingReason && visibleNotice && (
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
          {visibleNotice}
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
        className="composer-shell transition-colors"
        style={{
          backgroundColor: isDraggingOver ? 'var(--accent-soft)' : 'var(--surface-composer)',
          border: isDraggingOver
            ? '1px dashed var(--accent)'
            : '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-composer)',
          padding: 'var(--space-composer-pad-y) var(--space-composer-pad-x)',
        }}
      >
        <AttachmentStrip
          baseUrl={baseUrl}
          attachments={attachments.pendingAttachments}
          tempMounts={activeThread.pendingTempMounts}
          inputModalities={inputModalities}
          onRetry={attachments.retryAttachment}
          onRemove={attachments.removeAttachment}
          onRemoveTempMount={(alias) => void handleRemoveTempMount(alias)}
        />

        <textarea
          ref={textareaRef}
          rows={1}
          value={composer.draft}
          disabled={isInputLocked}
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
            disabledArchived
              ? '该病例已归档（只读模式），取消归档后可继续接诊'
              : disabledReadOnly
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

        {/* Hidden native file picker */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="上传文件或图片"
          onChange={handleFileInputChange}
          className="hidden"
        />

        <div className="mt-2 flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <div ref={plusMenuRef} className="relative">
              <button
                type="button"
                disabled={isInputLocked}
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
                    onClick={() => void handleMountFolderClick()}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      color: 'var(--ink-primary)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>挂载文件夹（只读真源）</span>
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

            {(modelName || activeProfile || canOpenModelMenu) &&
              (canOpenModelMenu ? (
                <div ref={modelMenuRef} className="relative min-w-0">
                  <button
                    type="button"
                    aria-label="切换模型"
                    aria-haspopup="menu"
                    aria-expanded={modelMenuOpen}
                    title={
                      activeProfile
                        ? `当前档案：${activeProfile.name} (${activeProfile.model})`
                        : modelName
                          ? `当前模型：${modelName}（点击切换或管理模型档案）`
                          : '选择或管理模型档案'
                    }
                    onClick={() => {
                      setModelMenuOpen((v) => !v);
                      setModelSwitchError(null);
                    }}
                    className="inline-flex max-w-[190px] items-center rounded-full px-2 py-0.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      color: 'var(--ink-secondary)',
                      backgroundColor: modelMenuOpen ? 'var(--bg-selection)' : 'transparent',
                    }}
                  >
                    <span className="truncate">
                      {activeProfile ? activeProfile.name : modelName || '选择模型'}
                    </span>
                  </button>

                  {modelMenuOpen && (
                    <div
                      role="menu"
                      aria-label="模型档案选单"
                      className="absolute bottom-full left-0 z-30 mb-1.5 w-64 p-1.5"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        border: '1px solid var(--border-hairline)',
                        borderRadius: 'var(--radius-md)',
                        boxShadow: 'var(--shadow-popover)',
                      }}
                    >
                      <div
                        className="mb-1 flex items-center justify-between px-2 py-1 text-[11px]"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <span>切换模型</span>
                        {composer.isStreaming && <span>下轮生效</span>}
                      </div>

                      {!activeProfile && modelName && (
                        <div
                          className="mb-1 flex items-center justify-between gap-2 px-2 py-1.5 text-xs"
                          style={{
                            color: 'var(--ink-primary)',
                            backgroundColor: 'var(--bg-surface)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          <span className="truncate font-medium">{modelName}</span>
                          <span
                            className="shrink-0 text-[10px]"
                            style={{ color: 'var(--ink-muted)' }}
                          >
                            当前
                          </span>
                        </div>
                      )}

                      {providerProfiles.length === 0 ? (
                        <p
                          className="px-2 py-1.5 text-[11px]"
                          style={{ color: 'var(--ink-muted)' }}
                        >
                          还没有保存其他模型，去设置里添加后即可在此一键切换。
                        </p>
                      ) : (
                        <div className="max-h-56 space-y-0.5 overflow-y-auto">
                          {providerProfiles.map((profile) => {
                            const isSelected = profile.id === activeProfileId;
                            const isBusy = switchingProfileId === profile.id;
                            const missingKey =
                              profile.provider !== 'mock' && !profile.has_api_key;
                            return (
                              <button
                                key={profile.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={isSelected}
                                disabled={Boolean(switchingProfileId)}
                                onClick={() => void handleSelectProfile(profile)}
                                className="flex w-full items-start justify-between gap-2 px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                                style={{
                                  borderRadius: 'var(--radius-sm)',
                                  backgroundColor: isSelected
                                    ? 'var(--bg-selection)'
                                    : 'transparent',
                                  color: 'var(--ink-primary)',
                                }}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-xs font-medium">
                                      {profile.name}
                                    </span>
                                    {missingKey && (
                                      <span
                                        className="shrink-0 rounded px-1 py-0.2 text-[10px]"
                                        style={{
                                          backgroundColor: 'var(--bg-surface)',
                                          color: 'var(--ink-muted)',
                                          border: '1px solid var(--border-subtle)',
                                        }}
                                      >
                                        缺密钥
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="truncate text-[10px]"
                                    style={{ color: 'var(--ink-muted)' }}
                                  >
                                    {COMPOSER_PROVIDER_LABELS[profile.provider]} ·{' '}
                                    {profile.model_display_name || profile.model}
                                  </div>
                                </div>
                                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                                  {isBusy ? (
                                    <span className="text-[10px]">…</span>
                                  ) : isSelected ? (
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  ) : null}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {onOpenModelSettings && (
                        <div
                          className="mt-1 pt-1"
                          style={{ borderTop: '1px solid var(--border-subtle)' }}
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setModelMenuOpen(false);
                              onOpenModelSettings();
                            }}
                            className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                            style={{
                              color: 'var(--ink-secondary)',
                              borderRadius: 'var(--radius-sm)',
                            }}
                          >
                            <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>管理模型配置…</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                modelName && (
                  <span
                    className="truncate px-1.5 text-xs"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {modelName}
                  </span>
                )
              ))}

            <div ref={effortMenuRef} className="relative">
              <button
                type="button"
                aria-label="思考强度"
                aria-haspopup="dialog"
                aria-expanded={effortMenuOpen}
                disabled={composer.isStreaming || isInputLocked || isAnthropic}
                title={
                  isAnthropic
                    ? '当前协议（Anthropic Messages）安全忽略思考强度'
                    : '点击调节本轮对话思考强度'
                }
                onClick={() => setEffortMenuOpen((v) => !v)}
                className="inline-flex items-center rounded-full px-2 py-0.5 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  color: effortOverride ? 'var(--accent)' : 'var(--ink-secondary)',
                  backgroundColor: effortMenuOpen ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                {isAnthropic
                  ? '思考 · 协议忽略'
                  : effortOverride
                    ? `思考 · ${COMPOSER_EFFORT_SHORT[effortOverride]}`
                    : defaultReasoningEffort
                      ? `思考 · 默认(${COMPOSER_EFFORT_SHORT[defaultReasoningEffort]})`
                      : '思考 · 默认'}
              </button>

              {effortMenuOpen && !isAnthropic && (
                <div
                  role="dialog"
                  aria-label="调节思考强度"
                  className="absolute bottom-full left-0 z-30 mb-1.5 w-72 p-3"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-md)',
                    boxShadow: 'var(--shadow-popover)',
                  }}
                >
                  <div
                    className="mb-2 flex items-center justify-between text-[11px]"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <span>思考强度</span>
                    <span>拖动或点击切换</span>
                  </div>
                  <ReasoningEffortCapsule
                    ariaLabel="思考强度滑条"
                    size="full"
                    showCaption
                    value={effortOverride}
                    defaultEffort={defaultReasoningEffort}
                    disabled={composer.isStreaming || isInputLocked}
                    onChange={setEffortOverride}
                  />
                </div>
              )}
            </div>

            <ContextRing
              usage={composer.usage}
              sessionUsage={aggregateSessionUsage(activeThread.messages, provider ?? undefined)}
              provider={provider}
              contextWindowTokens={contextWindowTokens}
              autoCompactPercent={autoCompactPercent}
              compactionCount={
                activeThread.messages.filter((m) => m.kind === 'compaction_divider').length
              }
              disabled={composer.isStreaming || isInputLocked}
              compacting={composer.compacting}
              onCompact={() => void composer.handleCompact()}
            />

            <button
              type="button"
              onClick={() => void composer.handleReset()}
              disabled={composer.isStreaming || composer.resetting || isInputLocked}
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
                  backgroundColor: 'var(--accent)',
                  color: 'var(--accent-ink)',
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
