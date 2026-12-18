import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  GitCommitHorizontal,
  History,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPolicyConfig } from '../../config/policy';
import { exportCaseMain, getBranchFiles, getCaseTimeline } from '../../transport/cases';
import type { BranchFile, MainHistoryEntry, TimelineEntry } from '../../transport/types';
import './archive.css';

export interface TimelineLedgerPanelProps {
  caseId: string | null;
  mainHistory: MainHistoryEntry[];
  onOpenMergeCorrection?: (targetCommitOid: string) => void;
  baseUrl?: string;
}

type AuditViewMode = 'all' | 'effective';

function shortOid(oid: string): string {
  return oid.length > 8 ? oid.slice(0, 8) : oid;
}

function formatKindLabel(kind: TimelineEntry['kind'] | string): string {
  switch (kind) {
    case 'visit':
      return '病程记录';
    case 'estimate-change':
      return '评估变更';
    case 'correction':
      return '红字冲正';
    default:
      return kind;
  }
}

function formatTimestamp(raw: string | null | undefined): string {
  if (!raw || raw.trim().length === 0) return '未记录';
  return raw;
}

function compareOccurredAtAsc(a: TimelineEntry, b: TimelineEntry): number {
  const ta = Date.parse(a.occurred_at);
  const tb = Date.parse(b.occurred_at);
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid && ta !== tb) {
    return ta - tb;
  }
  const cmp = a.occurred_at.localeCompare(b.occurred_at);
  if (cmp !== 0) return cmp;
  return a.commit_oid.localeCompare(b.commit_oid);
}

function applyExportHeader(markdown: string, caseId: string, exportedAt: string): string {
  const template = getPolicyConfig().exportHeaderTemplate;
  if (!template || template.trim().length === 0) {
    return markdown;
  }
  const header = template
    .replaceAll('{{case_id}}', caseId)
    .replaceAll('{{exported_at}}', exportedAt);
  return `${header.trimEnd()}\n\n${markdown}`;
}

function triggerMarkdownDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename.endsWith('.md') ? filename : `${filename}.md`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}

export function TimelineLedgerPanel({
  caseId,
  mainHistory,
  onOpenMergeCorrection,
  baseUrl,
}: TimelineLedgerPanelProps) {
  const [entries, setEntries] = useState<TimelineEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<AuditViewMode>('all');
  const [highlightedOid, setHighlightedOid] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [mainSectionOpen, setMainSectionOpen] = useState(false);
  const [mainFiles, setMainFiles] = useState<BranchFile[]>([]);
  const [mainFilesLoading, setMainFilesLoading] = useState(false);
  const [mainFilesError, setMainFilesError] = useState<string | null>(null);
  const [selectedMainPath, setSelectedMainPath] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const mainReqSeqRef = useRef(0);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const pendingScrollOidRef = useRef<string | null>(null);

  const historyMap = useMemo(() => {
    const map = new Map<string, MainHistoryEntry>();
    for (const item of mainHistory) {
      map.set(item.commit_oid, item);
    }
    return map;
  }, [mainHistory]);

  const loadTimeline = useCallback(async () => {
    if (!caseId) {
      setEntries([]);
      setError(null);
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await getCaseTimeline(caseId, baseUrl);
      if (seq !== reqSeqRef.current) return;
      const sorted = [...res.entries].sort(compareOccurredAtAsc);
      setEntries(sorted);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : '加载时间线失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [baseUrl, caseId]);

  const loadMainFiles = useCallback(async () => {
    if (!caseId) {
      setMainFiles([]);
      setSelectedMainPath(null);
      return;
    }
    const seq = ++mainReqSeqRef.current;
    setMainFilesLoading(true);
    setMainFilesError(null);
    try {
      const res = await getBranchFiles(caseId, 'main', baseUrl);
      if (seq !== mainReqSeqRef.current) return;
      setMainFiles(res.files);
      setSelectedMainPath((prev) => {
        if (prev && res.files.some((f) => f.path === prev)) return prev;
        return res.files[0]?.path ?? null;
      });
    } catch (err) {
      if (seq !== mainReqSeqRef.current) return;
      setMainFilesError(err instanceof Error ? err.message : '加载正式病历文件失败');
    } finally {
      if (seq === mainReqSeqRef.current) {
        setMainFilesLoading(false);
      }
    }
  }, [baseUrl, caseId]);

  useEffect(() => {
    setHighlightedOid(null);
    setExportNotice(null);
    setExportError(null);
    setMainFiles([]);
    setSelectedMainPath(null);
    void loadTimeline();
  }, [loadTimeline]);

  useEffect(() => {
    if (mainSectionOpen && caseId) {
      void loadMainFiles();
    }
  }, [mainSectionOpen, caseId, loadMainFiles]);

  const visibleEntries = useMemo(() => {
    if (viewMode === 'effective') {
      return entries.filter((entry) => entry.effective);
    }
    return entries;
  }, [entries, viewMode]);

  useEffect(() => {
    const targetOid = pendingScrollOidRef.current;
    if (!targetOid) return;
    const node = cardRefs.current.get(targetOid);
    if (!node) return;
    pendingScrollOidRef.current = null;
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [visibleEntries, highlightedOid]);

  const jumpToCommit = (targetOid: string) => {
    setHighlightedOid(targetOid);
    const existsInVisible = visibleEntries.some((item) => item.commit_oid === targetOid);
    if (!existsInVisible && viewMode !== 'all') {
      pendingScrollOidRef.current = targetOid;
      setViewMode('all');
      return;
    }
    const node = cardRefs.current.get(targetOid);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleExport = async () => {
    if (!caseId) return;
    setExporting(true);
    setExportNotice(null);
    setExportError(null);
    try {
      const res = await exportCaseMain(caseId, baseUrl);
      const exportedAt = new Date().toISOString();
      const finalMarkdown = applyExportHeader(res.markdown, res.case_id, exportedAt);
      const filename = res.filename || `${res.case_id}-main.md`;
      triggerMarkdownDownload(filename, finalMarkdown);
      setExportNotice(`已导出 ${res.file_count} 个正式病历文件`);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出正式病历失败');
    } finally {
      setExporting(false);
    }
  };

  const selectedMainFile = useMemo(
    () => mainFiles.find((file) => file.path === selectedMainPath) ?? null,
    [mainFiles, selectedMainPath],
  );

  if (!caseId) {
    return (
      <div className="archive-card text-xs leading-relaxed archive-muted">
        请先选择一个病例，即可查看按业务发生时间升序排列的正式病历时间线与审计账本。
      </div>
    );
  }

  const supersededCount = entries.filter((item) => !item.effective).length;

  return (
    <div className="archive-panel">
      <div className="archive-toolbar">
        <div className="archive-segmented" role="group" aria-label="时间线视图切换">
          <button
            type="button"
            className="archive-segmented-btn"
            aria-pressed={viewMode === 'all'}
            onClick={() => setViewMode('all')}
          >
            全量审计
          </button>
          <button
            type="button"
            className="archive-segmented-btn"
            aria-pressed={viewMode === 'effective'}
            onClick={() => setViewMode('effective')}
          >
            仅当前有效
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="archive-btn"
            onClick={() => void loadTimeline()}
            disabled={loading}
            aria-label="刷新时间线"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>刷新</span>
          </button>

          <button
            type="button"
            className="archive-btn"
            onClick={() => void handleExport()}
            disabled={exporting}
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>{exporting ? '导出中…' : '导出正式病历'}</span>
          </button>
        </div>
      </div>

      {viewMode === 'effective' && supersededCount > 0 && (
        <p className="text-[11px] archive-muted">
          当前已隐藏 {supersededCount} 条被冲正记录；切换回「全量审计」可查看完整红字冲正链路。
        </p>
      )}

      {exportNotice && (
        <p className="text-[11px]" role="status" style={{ color: 'var(--ink-secondary)' }}>
          {exportNotice}
        </p>
      )}

      {exportError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border p-2.5 text-xs"
          style={{
            borderColor: 'var(--color-fail-border)',
            backgroundColor: 'var(--color-fail-bg)',
            color: 'var(--color-fail)',
          }}
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{exportError}</span>
        </div>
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
            onClick={() => void loadTimeline()}
            className="shrink-0 underline underline-offset-2"
          >
            重试
          </button>
        </div>
      )}

      {loading && entries.length === 0 ? (
        <p className="py-6 text-center text-xs archive-muted">正在加载不可篡改账本…</p>
      ) : visibleEntries.length === 0 ? (
        <div className="archive-card flex items-center gap-2 text-xs archive-muted">
          <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前尚无正式确认·留痕记录。</span>
        </div>
      ) : (
        <ol className="archive-timeline-list" aria-label="正式病历时间线">
          {visibleEntries.map((entry) => {
            const history = historyMap.get(entry.commit_oid);
            const trailers = history?.trailers;
            const confirmedAt = trailers?.confirmed_at ?? null;
            const isSuperseded = !entry.effective;
            const isCorrection = entry.kind === 'correction';
            const isHighlighted = highlightedOid === entry.commit_oid;
            const dotVariant = isSuperseded
              ? 'superseded'
              : isCorrection
                ? 'correction'
                : 'normal';

            return (
              <li
                key={entry.commit_oid}
                data-commit-oid={entry.commit_oid}
                data-testid={`timeline-entry-${entry.commit_oid}`}
                data-effective={String(entry.effective)}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                className="archive-timeline-node"
              >
                <span className="archive-timeline-dot" data-variant={dotVariant} aria-hidden="true" />
                <article
                  ref={(node) => {
                    if (node) {
                      cardRefs.current.set(entry.commit_oid, node);
                    } else {
                      cardRefs.current.delete(entry.commit_oid);
                    }
                  }}
                  data-superseded={isSuperseded ? 'true' : 'false'}
                  data-highlighted={isHighlighted ? 'true' : 'false'}
                  className="archive-card space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`archive-tag ${isCorrection || isSuperseded ? 'archive-tag-correction' : ''}`}
                        >
                          {formatKindLabel(entry.kind)}
                        </span>
                        {isSuperseded && (
                          <span className="archive-tag archive-tag-correction">已被冲正</span>
                        )}
                      </div>

                      <h3
                        className={`font-medium leading-snug ${isSuperseded ? 'line-through' : ''}`}
                        style={{
                          color: isSuperseded ? 'var(--color-correction)' : 'var(--ink-primary)',
                        }}
                      >
                        {entry.subject}
                      </h3>
                    </div>

                    {entry.effective && onOpenMergeCorrection && (
                      <button
                        type="button"
                        className="archive-link-btn shrink-0"
                        onClick={() => onOpenMergeCorrection(entry.commit_oid)}
                      >
                        发起红字冲正
                      </button>
                    )}
                  </div>

                  {/* Dual timestamps separated explicitly */}
                  <dl className="archive-meta-grid tabular-nums">
                    <dt className="archive-meta-label">发生时间（业务）</dt>
                    <dd>{formatTimestamp(entry.occurred_at)}</dd>
                    <dt className="archive-meta-label">确认入账时间</dt>
                    <dd>{formatTimestamp(confirmedAt)}</dd>
                  </dl>

                  {/* Bidirectional red-line correction links */}
                  {(entry.corrects_commit || entry.corrected_by.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {entry.corrects_commit && (
                        <button
                          type="button"
                          className="archive-link-btn"
                          onClick={() => jumpToCommit(entry.corrects_commit!)}
                        >
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          <span>查看被冲正记录（{shortOid(entry.corrects_commit)}）</span>
                        </button>
                      )}
                      {entry.corrected_by.map((byOid) => (
                        <button
                          key={byOid}
                          type="button"
                          className="archive-link-btn"
                          onClick={() => jumpToCommit(byOid)}
                        >
                          <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
                          <span>查看冲正记录（{shortOid(byOid)}）</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Audit voucher collapsed by default */}
                  <details className="pt-1">
                    <summary className="cursor-pointer select-none text-[11px] archive-muted hover:text-[var(--ink-primary)]">
                      审计凭证
                    </summary>
                    <div
                      className="mt-2 space-y-1.5 rounded-md border p-2 text-[11px]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-surface)',
                      }}
                    >
                      <dl className="archive-meta-grid archive-mono">
                        <dt className="archive-meta-label">Commit SHA</dt>
                        <dd className="break-all">{entry.commit_oid}</dd>
                        {trailers?.verified_report_sha256 && (
                          <>
                            <dt className="archive-meta-label">Report SHA-256</dt>
                            <dd className="break-all">{trailers.verified_report_sha256}</dd>
                          </>
                        )}
                        {trailers?.confirmed_by && (
                          <>
                            <dt className="archive-meta-label">Confirmed-By</dt>
                            <dd>{trailers.confirmed_by}</dd>
                          </>
                        )}
                        {trailers?.verified_summary && (
                          <>
                            <dt className="archive-meta-label">Verified-Summary</dt>
                            <dd>{trailers.verified_summary}</dd>
                          </>
                        )}
                        {trailers?.session_ref && (
                          <>
                            <dt className="archive-meta-label">Session-Ref</dt>
                            <dd className="break-all">{trailers.session_ref}</dd>
                          </>
                        )}
                        {entry.corrects_commit && (
                          <>
                            <dt className="archive-meta-label">Corrects-Commit</dt>
                            <dd className="break-all">{entry.corrects_commit}</dd>
                          </>
                        )}
                        {history && history.parent_oids.length > 0 && (
                          <>
                            <dt className="archive-meta-label">Parent OIDs</dt>
                            <dd className="break-all">{history.parent_oids.join(', ')}</dd>
                          </>
                        )}
                      </dl>
                      {history?.raw_message && (
                        <div className="pt-1">
                          <p className="mb-1 text-[10px] archive-muted">Git Trailers 原文</p>
                          <pre
                            className="overflow-x-auto whitespace-pre-wrap rounded p-2 text-[10px] leading-relaxed archive-mono"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--ink-secondary)',
                              border: '1px solid var(--border-subtle)',
                            }}
                          >
                            {history.raw_message}
                          </pre>
                        </div>
                      )}
                    </div>
                  </details>
                </article>
              </li>
            );
          })}
        </ol>
      )}

      {/* Read-only official record (main) browser */}
      <section
        aria-label="只读正式病历浏览"
        className="archive-card space-y-2.5"
      >
        <button
          type="button"
          onClick={() => setMainSectionOpen((v) => !v)}
          aria-expanded={mainSectionOpen}
          className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium"
          style={{ color: 'var(--ink-primary)' }}
        >
          <span className="inline-flex items-center gap-1.5">
            {mainSectionOpen ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>只读正式病历浏览</span>
          </span>
          <span className="archive-tag">只读 · 不可修改</span>
        </button>

        {mainSectionOpen && (
          <div className="space-y-2 pt-1">
            {mainFilesLoading && (
              <p className="text-[11px] archive-muted">正在读取正式病历文件…</p>
            )}
            {mainFilesError && (
              <p className="text-[11px]" role="alert" style={{ color: 'var(--color-fail)' }}>
                {mainFilesError}
              </p>
            )}
            {!mainFilesLoading && !mainFilesError && mainFiles.length === 0 && (
              <p className="text-[11px] archive-muted">正式病历分支暂无文件。</p>
            )}
            {mainFiles.length > 0 && (
              <>
                <div className="flex flex-wrap gap-1.5" role="list" aria-label="正式病历文件列表">
                  {mainFiles.map((file) => {
                    const active = file.path === selectedMainPath;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedMainPath(file.path)}
                        aria-pressed={active}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] archive-mono transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: active ? 'var(--bg-selection)' : 'var(--bg-surface)',
                          color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{file.path}</span>
                      </button>
                    );
                  })}
                </div>

                {selectedMainFile && (
                  <pre
                    data-testid="readonly-main-preview"
                    className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border p-3 text-xs leading-relaxed"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--ink-primary)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {selectedMainFile.content}
                  </pre>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
