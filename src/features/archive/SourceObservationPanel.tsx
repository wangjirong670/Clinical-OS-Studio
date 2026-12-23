import {
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  File,
  FolderPlus,
  Image as ImageIcon,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CustomSelect } from '../../components/CustomSelect';
import { isTempMountAlias } from '../../state/tempMounts';
import { getAttachmentUrl } from '../../transport/attachments';
import { getSourceContext } from '../../transport/sources';
import type { SourceContextResponse, SourceMountsOverview } from '../../transport/types';
import './archive.css';

export interface SourceJumpTarget {
  relPath: string;
  line?: number;
  requestId: number;
}

export interface ObservationAttachmentItem {
  id: string;
  filename: string;
  contentType: string;
  bytes?: number;
  createdAt?: string;
  messageRole?: 'user' | 'assistant';
}

export interface SourceObservationPanelProps {
  caseId: string | null;
  sourceFiles: string[];
  sourceMounts?: SourceMountsOverview | null;
  attachments: ObservationAttachmentItem[];
  jumpTarget?: SourceJumpTarget | null;
  onOpenMountsModal?: () => void;
  onRemoveMount?: (alias: string) => Promise<void> | void;
  baseUrl?: string;
}

const PAGE_SIZE = 120;
const OBSERVATION_BADGE_TEXT = '仅作观察参考 · 非绿灯';

function isImageAttachment(item: ObservationAttachmentItem): boolean {
  if (/^image\//i.test(item.contentType)) return true;
  return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(item.filename);
}

function formatBytes(bytes: number | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function computeWindowForLine(line: number | undefined): { startLine: number; endLine: number } {
  if (!line || !Number.isFinite(line) || line <= 0) {
    return { startLine: 1, endLine: PAGE_SIZE };
  }
  const startLine = Math.max(1, Math.floor(line) - 40);
  return { startLine, endLine: startLine + PAGE_SIZE - 1 };
}

export function SourceObservationPanel({
  caseId,
  sourceFiles,
  sourceMounts = null,
  attachments,
  jumpTarget = null,
  onOpenMountsModal,
  onRemoveMount,
  baseUrl,
}: SourceObservationPanelProps) {
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [windowRange, setWindowRange] = useState<{ startLine: number; endLine: number }>({
    startLine: 1,
    endLine: PAGE_SIZE,
  });
  const [highlightLine, setHighlightLine] = useState<number | null>(null);
  const [contextData, setContextData] = useState<SourceContextResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxItem, setLightboxItem] = useState<ObservationAttachmentItem | null>(null);

  const reqSeqRef = useRef(0);
  const lastJumpIdRef = useRef<number | null>(null);
  const lineRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const fileOptions = useMemo(() => {
    const list = [...sourceFiles];
    if (jumpTarget?.relPath && !list.includes(jumpTarget.relPath)) {
      list.unshift(jumpTarget.relPath);
    }
    if (selectedPath && !list.includes(selectedPath)) {
      list.unshift(selectedPath);
    }
    return list;
  }, [jumpTarget?.relPath, selectedPath, sourceFiles]);

  // Apply jumpTarget when requestId advances
  useEffect(() => {
    if (!jumpTarget || jumpTarget.requestId === lastJumpIdRef.current) {
      return;
    }
    lastJumpIdRef.current = jumpTarget.requestId;
    setSelectedPath(jumpTarget.relPath);
    setWindowRange(computeWindowForLine(jumpTarget.line));
    setHighlightLine(jumpTarget.line && jumpTarget.line > 0 ? jumpTarget.line : null);
  }, [jumpTarget]);

  // Default to first source file if nothing selected yet
  useEffect(() => {
    if (!selectedPath && sourceFiles.length > 0) {
      setSelectedPath(sourceFiles[0]!);
    }
  }, [selectedPath, sourceFiles]);

  const loadContext = useCallback(async () => {
    if (!selectedPath) {
      setContextData(null);
      setError(null);
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await getSourceContext(
        {
          relPath: selectedPath,
          startLine: windowRange.startLine,
          endLine: windowRange.endLine,
        },
        baseUrl,
      );
      if (seq !== reqSeqRef.current) return;
      setContextData(res);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : '加载真源原文失败');
      setContextData(null);
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [baseUrl, selectedPath, windowRange.endLine, windowRange.startLine]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  // Scroll highlighted line into view when context arrives
  useEffect(() => {
    if (!highlightLine || !contextData) return;
    const node = lineRefs.current.get(highlightLine);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [contextData, highlightLine]);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightboxItem) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxItem]);

  const handleSelectFile = (nextPath: string) => {
    setSelectedPath(nextPath);
    setWindowRange({ startLine: 1, endLine: PAGE_SIZE });
    setHighlightLine(null);
  };

  const canPrevPage = (contextData?.start_line ?? windowRange.startLine) > 1;
  const canNextPage =
    contextData !== null &&
    contextData.end_line > 0 &&
    contextData.end_line < contextData.total_lines;

  const handlePrevPage = () => {
    if (!canPrevPage) return;
    const currentStart = contextData?.start_line ?? windowRange.startLine;
    const nextStart = Math.max(1, currentStart - PAGE_SIZE);
    setWindowRange({ startLine: nextStart, endLine: nextStart + PAGE_SIZE - 1 });
  };

  const handleNextPage = () => {
    if (!contextData || !canNextPage) return;
    const nextStart = contextData.end_line + 1;
    setWindowRange({
      startLine: nextStart,
      endLine: Math.min(contextData.total_lines, nextStart + PAGE_SIZE - 1),
    });
  };

  return (
    <div className="archive-panel">
      {/* Section 1: Read-only source context browser */}
      <section aria-label="真源原文浏览器" className="archive-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3
            className="inline-flex items-center gap-1.5 text-xs font-medium"
            style={{ color: 'var(--ink-primary)' }}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>只读真源原文</span>
          </h3>
          {onOpenMountsModal && (
            <button type="button" className="archive-btn" onClick={onOpenMountsModal}>
              <FolderPlus className="h-3 w-3" aria-hidden="true" />
              <span>挂载资料目录</span>
            </button>
          )}
        </div>

        {sourceMounts &&
          (sourceMounts.primary ||
            sourceMounts.saved_mounts.length > 0 ||
            sourceMounts.plugin_mounts.length > 0) && (() => {
            const permanentSaved = sourceMounts.saved_mounts.filter(
              (m) => !isTempMountAlias(m.alias),
            );
            const tempSaved = sourceMounts.saved_mounts.filter((m) =>
              isTempMountAlias(m.alias),
            );
            const hasPermanent =
              Boolean(sourceMounts.primary) ||
              permanentSaved.length > 0 ||
              sourceMounts.plugin_mounts.length > 0;
            return (
              <div className="space-y-2 border-t pt-2.5 text-[11px]" style={{ borderColor: 'var(--border-subtle)' }}>
                {hasPermanent && (
                  <div className="space-y-1">
                    <p className="font-medium" style={{ color: 'var(--ink-secondary)' }}>
                      常驻知识库
                    </p>
                    <ul className="space-y-1">
                      {sourceMounts.primary && (
                        <li className="flex items-center justify-between gap-2 archive-muted">
                          <span className="truncate font-mono">{sourceMounts.primary.alias}</span>
                          <span className="shrink-0">主源</span>
                        </li>
                      )}
                      {permanentSaved.map((m) => (
                        <li key={m.alias} className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono" style={{ color: 'var(--ink-primary)' }}>
                            {m.alias}
                          </span>
                          {onRemoveMount && (
                            <button
                              type="button"
                              aria-label={`卸载 ${m.alias}`}
                              onClick={() => void onRemoveMount(m.alias)}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 archive-muted hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </li>
                      ))}
                      {sourceMounts.plugin_mounts.map((m) => (
                        <li key={`plugin-${m.alias}`} className="flex items-center justify-between gap-2 archive-muted">
                          <span className="truncate font-mono">{m.alias}</span>
                          <span className="shrink-0">插件</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {tempSaved.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-medium" style={{ color: 'var(--ink-secondary)' }}>
                      临时会话挂载
                    </p>
                    <ul className="space-y-1">
                      {tempSaved.map((m) => (
                        <li key={m.alias} className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-mono" style={{ color: 'var(--ink-primary)' }}>
                              {m.alias}
                            </span>
                            <span
                              className="shrink-0 rounded px-1 py-0.5 text-[10px]"
                              style={{
                                backgroundColor: 'var(--color-pure-bg)',
                                color: 'var(--color-pure)',
                              }}
                            >
                              临时
                            </span>
                          </div>
                          {onRemoveMount && (
                            <button
                              type="button"
                              aria-label={`卸载 ${m.alias}`}
                              onClick={() => void onRemoveMount(m.alias)}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 archive-muted hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            );
          })()}

        {fileOptions.length === 0 ? (
          <div className="space-y-2 py-2 text-xs leading-relaxed archive-muted">
            <p>尚未挂载任何只读指南或教材资料目录。</p>
            {onOpenMountsModal && (
              <button type="button" className="archive-btn" onClick={onOpenMountsModal}>
                <FolderPlus className="h-3 w-3" aria-hidden="true" />
                <span>立即挂载资料目录</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <label htmlFor="source-observation-file-select" className="sr-only">
                选择真源文件
              </label>
              <CustomSelect<string>
                id="source-observation-file-select"
                aria-label="选择真源文件"
                size="sm"
                mono
                value={selectedPath}
                options={fileOptions.map((relPath) => ({
                  value: relPath,
                  label: relPath,
                }))}
                onChange={handleSelectFile}
              />
            </div>

            {loading && (
              <p className="py-4 text-center text-xs archive-muted">正在读取真源原文…</p>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-xs"
                style={{
                  borderColor: 'var(--color-fail-border)',
                  backgroundColor: 'var(--color-fail-bg)',
                  color: 'var(--color-fail)',
                }}
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void loadContext()}
                  className="shrink-0 underline underline-offset-2"
                >
                  重试
                </button>
              </div>
            )}

            {!loading && !error && contextData && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] archive-muted tabular-nums">
                  <span>
                    {contextData.end_line === 0 || contextData.lines.length === 0
                      ? `无匹配行 / 共 ${contextData.total_lines} 行`
                      : `第 ${contextData.start_line}–${contextData.end_line} 行 / 共 ${contextData.total_lines} 行`}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="archive-btn"
                      onClick={handlePrevPage}
                      disabled={!canPrevPage}
                    >
                      <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                      <span>上一页</span>
                    </button>
                    <button
                      type="button"
                      className="archive-btn"
                      onClick={handleNextPage}
                      disabled={!canNextPage}
                    >
                      <span>下一页</span>
                      <ChevronRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {contextData.hint && (
                  <p
                    role="status"
                    className="rounded-md border px-2.5 py-1.5 text-[11px] archive-muted"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)',
                    }}
                  >
                    {contextData.hint}
                  </p>
                )}

                <div className="archive-source-viewer" data-testid="source-context-lines">
                  {contextData.lines.map((line) => {
                    const isHighlighted = highlightLine === line.line_number;
                    return (
                      <div
                        key={line.line_number}
                        ref={(node) => {
                          if (node) {
                            lineRefs.current.set(line.line_number, node);
                          } else {
                            lineRefs.current.delete(line.line_number);
                          }
                        }}
                        data-line-number={line.line_number}
                        data-highlighted={isHighlighted ? 'true' : 'false'}
                        className="archive-source-line"
                      >
                        <span className="archive-source-lineno">{line.line_number}</span>
                        <span className="archive-source-text">{line.text}</span>
                      </div>
                    );
                  })}
                </div>

                <details className="pt-0.5">
                  <summary className="cursor-pointer select-none text-[11px] archive-muted hover:text-[var(--ink-primary)]">
                    文件校验信息
                  </summary>
                  <dl
                    className="archive-meta-grid archive-mono mt-1.5 rounded-md border p-2 text-[11px]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)',
                    }}
                  >
                    <dt className="archive-meta-label">路径</dt>
                    <dd className="break-all">{contextData.rel_path}</dd>
                    <dt className="archive-meta-label">sha256</dt>
                    <dd className="break-all">{contextData.sha256}</dd>
                    <dt className="archive-meta-label">encoding</dt>
                    <dd>{contextData.encoding}</dd>
                    <dt className="archive-meta-label">total_lines</dt>
                    <dd className="tabular-nums">{contextData.total_lines}</dd>
                  </dl>
                </details>
              </div>
            )}
          </>
        )}
      </section>

      {/* Section 2: Observation attachments gallery */}
      <section aria-label="观察附件画廊" className="archive-card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            className="inline-flex items-center gap-1.5 text-xs font-medium"
            style={{ color: 'var(--ink-primary)' }}
          >
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>观察附件</span>
          </h3>
          <span className="archive-tag archive-tag-observation">
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{OBSERVATION_BADGE_TEXT}</span>
          </span>
        </div>

        <p className="text-[11px] leading-relaxed archive-muted">
          {caseId
            ? '仓外上传的图片、化验单与文件均不参与确定性绿灯校验，仅作临床观察辅助参考。'
            : '请先选择病例查看关联会话中的观察附件。'}
        </p>

        {attachments.length === 0 ? (
          <p className="py-2 text-xs archive-muted">当前会话暂无观察附件。</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="observation-gallery">
            {attachments.map((item) => {
              const url = getAttachmentUrl(item.id, baseUrl);
              const isImg = isImageAttachment(item);
              const sizeLabel = formatBytes(item.bytes);

              return (
                <article
                  key={item.id}
                  data-testid={`observation-item-${item.id}`}
                  className="flex flex-col gap-2 rounded-md border p-2 text-xs"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)',
                  }}
                >
                  <span className="archive-tag archive-tag-observation w-fit">
                    {OBSERVATION_BADGE_TEXT}
                  </span>

                  {isImg ? (
                    <button
                      type="button"
                      onClick={() => setLightboxItem(item)}
                      aria-label={`放大预览 ${item.filename}`}
                      className="overflow-hidden rounded border text-left transition-opacity hover:opacity-90"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <img
                        src={url}
                        alt={item.filename}
                        className="h-28 w-full object-cover"
                        loading="lazy"
                      />
                    </button>
                  ) : (
                    <div
                      className="flex h-16 items-center gap-2 rounded border px-3"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-elevated)',
                      }}
                    >
                      <File className="h-5 w-5 shrink-0 archive-muted" aria-hidden="true" />
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] hover:underline"
                        style={{ color: 'var(--ink-primary)' }}
                      >
                        <span className="truncate">{item.filename}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    </div>
                  )}

                  <div className="space-y-0.5 text-[11px]">
                    <p className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
                      {item.filename}
                    </p>
                    <p className="archive-muted tabular-nums">
                      {item.messageRole === 'assistant'
                        ? '来自回复'
                        : item.messageRole === 'user'
                          ? '来自提问'
                          : '会话附件'}
                      {sizeLabel ? ` · ${sizeLabel}` : ''}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {lightboxItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`预览图片 ${lightboxItem.filename}`}
          className="archive-lightbox-backdrop"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="archive-lightbox-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="truncate text-sm font-medium">{lightboxItem.filename}</span>
                <span className="archive-tag archive-tag-observation">
                  {OBSERVATION_BADGE_TEXT}
                </span>
              </div>
              <button
                type="button"
                className="archive-btn"
                aria-label="关闭大图预览"
                onClick={() => setLightboxItem(null)}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <img
              src={getAttachmentUrl(lightboxItem.id, baseUrl)}
              alt={lightboxItem.filename}
              className="archive-lightbox-img"
            />
          </div>
        </div>
      )}
    </div>
  );
}
