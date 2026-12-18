import { parseDiffFromFile } from '@pierre/diffs';
import {
  FileDiff,
  WorkerPoolContextProvider,
  type FileDiffMetadata,
} from '@pierre/diffs/react';
import DiffsWorkerUrl from '@pierre/diffs/worker/worker.js?worker&url';
import { Columns2, FileCode2, Rows2 } from 'lucide-react';
import {
  Component,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import type { BranchFile, PreviewDiffItem } from '../transport/types';

export type DiffViewMode = 'unified' | 'split';

export interface DiffViewerProps {
  diffs: PreviewDiffItem[];
  mainFiles: BranchFile[];
  branchFiles: BranchFile[];
  viewMode: DiffViewMode;
  onViewModeChange: (mode: DiffViewMode) => void;
  editingPath?: string | null;
  renderFileActions?: (diff: PreviewDiffItem, currentContent: string) => ReactNode;
  renderInlineEditor?: (diff: PreviewDiffItem, currentContent: string) => ReactNode;
}

const LARGE_FILE_CHAR_LIMIT = 200_000;
const LARGE_FILE_LINE_LIMIT = 2500;
const MAX_FALLBACK_LINES = 600;

export interface DiffCounts {
  additions: number;
  deletions: number;
}

export function countDiffLines(
  diff: PreviewDiffItem,
  oldContent: string,
  newContent: string,
): DiffCounts {
  if (diff.is_binary) {
    return { additions: 0, deletions: 0 };
  }
  if (typeof diff.unified_diff === 'string' && diff.unified_diff.length > 0) {
    let additions = 0;
    let deletions = 0;
    for (const line of diff.unified_diff.split(/\r?\n/)) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        additions += 1;
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        deletions += 1;
      }
    }
    return { additions, deletions };
  }
  const oldCount = oldContent ? oldContent.split(/\r?\n/).length : 0;
  const newCount = newContent ? newContent.split(/\r?\n/).length : 0;
  if (diff.kind === 'added') return { additions: newCount, deletions: 0 };
  if (diff.kind === 'deleted') return { additions: 0, deletions: oldCount };
  return { additions: 0, deletions: 0 };
}

function getKindBadge(kind: string): { label: string; color: string } {
  if (kind === 'added') return { label: '新增', color: 'var(--color-pass)' };
  if (kind === 'deleted') return { label: '删除', color: 'var(--color-fail)' };
  return { label: '修改', color: 'var(--ink-secondary)' };
}

function workerFactory(): Worker {
  return new Worker(DiffsWorkerUrl, { type: 'module' });
}

function canUsePierreWorker(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

interface FallbackLine {
  type: 'add' | 'del' | 'context' | 'hunk';
  oldLineNo: number | null;
  newLineNo: number | null;
  text: string;
}

function buildFallbackLines(
  diff: PreviewDiffItem,
  oldContent: string,
  newContent: string,
): FallbackLine[] {
  if (typeof diff.unified_diff === 'string' && diff.unified_diff.trim().length > 0) {
    const rawLines = diff.unified_diff.split(/\r?\n/);
    // Trim trailing empty line caused by trailing newline
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }
    const result: FallbackLine[] = [];
    let oldNo = 1;
    let newNo = 1;
    for (const raw of rawLines) {
      if (raw.startsWith('@@')) {
        const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
        if (match) {
          oldNo = Number(match[1]);
          newNo = Number(match[2]);
        }
        result.push({ type: 'hunk', oldLineNo: null, newLineNo: null, text: raw });
      } else if (raw.startsWith('+') && !raw.startsWith('+++')) {
        result.push({ type: 'add', oldLineNo: null, newLineNo: newNo++, text: raw.slice(1) });
      } else if (raw.startsWith('-') && !raw.startsWith('---')) {
        result.push({ type: 'del', oldLineNo: oldNo++, newLineNo: null, text: raw.slice(1) });
      } else {
        const text = raw.startsWith(' ') ? raw.slice(1) : raw;
        result.push({ type: 'context', oldLineNo: oldNo++, newLineNo: newNo++, text });
      }
    }
    return result;
  }

  if (diff.kind === 'added') {
    return newContent.split(/\r?\n/).map((text, idx) => ({
      type: 'add',
      oldLineNo: null,
      newLineNo: idx + 1,
      text,
    }));
  }

  if (diff.kind === 'deleted') {
    return oldContent.split(/\r?\n/).map((text, idx) => ({
      type: 'del',
      oldLineNo: idx + 1,
      newLineNo: null,
      text,
    }));
  }

  return [];
}

function FallbackDiffTable({
  lines,
  viewMode,
}: {
  lines: FallbackLine[];
  viewMode: DiffViewMode;
}) {
  if (lines.length === 0) {
    return (
      <div className="px-3 py-3 text-xs" style={{ color: 'var(--ink-muted)' }}>
        无可显示的文本差异行。
      </div>
    );
  }

  if (viewMode === 'split') {
    return (
      <div
        data-diff-layout="split"
        className="overflow-x-auto text-xs tabular-nums"
        style={{ fontFamily: 'var(--font-mono)' }}
      >
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => {
              if (line.type === 'hunk') {
                return (
                  <tr key={idx} style={{ backgroundColor: 'var(--diff-hunk-bg)' }}>
                    <td
                      colSpan={4}
                      className="px-2.5 py-1 text-[11px]"
                      style={{ color: 'var(--ink-muted)' }}
                    >
                      {line.text}
                    </td>
                  </tr>
                );
              }
              const leftText = line.type === 'add' ? '' : line.text;
              const rightText = line.type === 'del' ? '' : line.text;
              const leftBg = line.type === 'del' ? 'var(--diff-del-bg)' : 'transparent';
              const rightBg = line.type === 'add' ? 'var(--diff-add-bg)' : 'transparent';

              return (
                <tr key={idx} className="align-top">
                  <td
                    className="w-9 select-none px-2 py-0.5 text-right text-[11px]"
                    style={{
                      color: 'var(--ink-muted)',
                      backgroundColor: line.type === 'del' ? 'var(--diff-del-gutter)' : 'transparent',
                    }}
                  >
                    {line.oldLineNo ?? ''}
                  </td>
                  <td
                    className="w-1/2 whitespace-pre-wrap break-all px-2 py-0.5"
                    style={{
                      backgroundColor: leftBg,
                      color: line.type === 'del' ? 'var(--color-fail)' : 'var(--ink-primary)',
                      borderRight: '1px solid var(--border-subtle)',
                    }}
                  >
                    {leftText}
                  </td>
                  <td
                    className="w-9 select-none px-2 py-0.5 text-right text-[11px]"
                    style={{
                      color: 'var(--ink-muted)',
                      backgroundColor: line.type === 'add' ? 'var(--diff-add-gutter)' : 'transparent',
                    }}
                  >
                    {line.newLineNo ?? ''}
                  </td>
                  <td
                    className="w-1/2 whitespace-pre-wrap break-all px-2 py-0.5"
                    style={{
                      backgroundColor: rightBg,
                      color: line.type === 'add' ? 'var(--color-pass)' : 'var(--ink-primary)',
                    }}
                  >
                    {rightText}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div
      data-diff-layout="unified"
      className="overflow-x-auto text-xs tabular-nums"
      style={{ fontFamily: 'var(--font-mono)' }}
    >
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, idx) => {
            const bg =
              line.type === 'add'
                ? 'var(--diff-add-bg)'
                : line.type === 'del'
                  ? 'var(--diff-del-bg)'
                  : line.type === 'hunk'
                    ? 'var(--diff-hunk-bg)'
                    : 'transparent';
            const gutterBg =
              line.type === 'add'
                ? 'var(--diff-add-gutter)'
                : line.type === 'del'
                  ? 'var(--diff-del-gutter)'
                  : 'transparent';
            const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
            const fg =
              line.type === 'add'
                ? 'var(--color-pass)'
                : line.type === 'del'
                  ? 'var(--color-fail)'
                  : line.type === 'hunk'
                    ? 'var(--ink-muted)'
                    : 'var(--ink-primary)';

            return (
              <tr key={idx} style={{ backgroundColor: bg }}>
                <td
                  className="w-9 select-none px-1.5 py-0.5 text-right text-[11px]"
                  style={{ color: 'var(--ink-muted)', backgroundColor: gutterBg }}
                >
                  {line.oldLineNo ?? ''}
                </td>
                <td
                  className="w-9 select-none px-1.5 py-0.5 text-right text-[11px]"
                  style={{ color: 'var(--ink-muted)', backgroundColor: gutterBg }}
                >
                  {line.newLineNo ?? ''}
                </td>
                <td
                  className="w-4 select-none px-1 py-0.5 text-center"
                  style={{ color: fg }}
                >
                  {line.type === 'hunk' ? '' : prefix}
                </td>
                <td
                  className="whitespace-pre-wrap break-all pr-3 py-0.5"
                  style={{ color: fg }}
                >
                  {line.text}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

class DiffErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(_err: Error, _info: ErrorInfo) {
    // Fallback UI handles rendering safely when WebComponent/Worker fails
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

function SingleFileDiffCard({
  diff,
  oldContent,
  newContent,
  viewMode,
  usePierre,
  isEditing,
  fileActions,
  inlineEditor,
}: {
  diff: PreviewDiffItem;
  oldContent: string;
  newContent: string;
  viewMode: DiffViewMode;
  usePierre: boolean;
  isEditing: boolean;
  fileActions?: ReactNode;
  inlineEditor?: ReactNode;
}) {
  const [expandLarge, setExpandLarge] = useState(false);

  const kindBadge = getKindBadge(diff.kind);
  const counts = useMemo(
    () => countDiffLines(diff, oldContent, newContent),
    [diff, oldContent, newContent],
  );

  const isLargeFile = useMemo(() => {
    if (diff.is_binary) return false;
    const totalChars = oldContent.length + newContent.length;
    if (totalChars > LARGE_FILE_CHAR_LIMIT) return true;
    const diffLineCount = diff.unified_diff ? diff.unified_diff.split(/\r?\n/).length : 0;
    return diffLineCount > LARGE_FILE_LINE_LIMIT;
  }, [diff.is_binary, diff.unified_diff, newContent.length, oldContent.length]);

  const fallbackLines = useMemo(
    () => buildFallbackLines(diff, oldContent, newContent),
    [diff, oldContent, newContent],
  );

  const pierreDiff = useMemo<FileDiffMetadata | null>(() => {
    if (!usePierre || diff.is_binary || isLargeFile) return null;
    try {
      return parseDiffFromFile(
        {
          name: diff.path,
          contents: diff.kind === 'added' ? '' : oldContent,
          cacheKey: `old:${diff.path}:${oldContent.length}`,
        },
        {
          name: diff.path,
          contents: diff.kind === 'deleted' ? '' : newContent,
          cacheKey: `new:${diff.path}:${newContent.length}`,
        },
      );
    } catch {
      return null;
    }
  }, [diff.kind, diff.is_binary, diff.path, isLargeFile, newContent, oldContent, usePierre]);

  return (
    <section
      aria-label={`文件差异 ${diff.path}`}
      className="overflow-hidden"
      style={{
        backgroundColor: 'var(--diff-surface)',
        border: '1px solid var(--border-hairline)',
        borderRadius: 'var(--radius-md)',
      }}
    >
      <header
        className="flex items-center justify-between gap-2 px-3 py-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ink-muted)' }} aria-hidden="true" />
          <span
            className="truncate text-xs font-medium"
            style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-primary)' }}
          >
            {diff.path}
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: 'var(--bg-selection)',
              color: kindBadge.color,
            }}
          >
            {kindBadge.label}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!diff.is_binary && (
            <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
              <span style={{ color: 'var(--color-pass)' }}>+{counts.additions}</span>
              <span style={{ color: 'var(--color-fail)' }}>-{counts.deletions}</span>
            </div>
          )}
          {fileActions}
        </div>
      </header>

      {isEditing && inlineEditor ? (
        inlineEditor
      ) : diff.is_binary ? (
        <div className="px-3.5 py-3 text-xs" style={{ color: 'var(--ink-muted)' }}>
          二进制文件 · 不支持文本 Diff 预览
        </div>
      ) : isLargeFile && !expandLarge ? (
        <div className="flex items-center justify-between gap-3 px-3.5 py-3 text-xs">
          <span style={{ color: 'var(--ink-secondary)' }}>
            文件体积较大（{Math.max(oldContent.length, newContent.length).toLocaleString()} 字符），已折叠保护界面流畅度。
          </span>
          <button
            type="button"
            onClick={() => setExpandLarge(true)}
            className="shrink-0 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-primary)',
            }}
          >
            查看精简差异
          </button>
        </div>
      ) : isLargeFile && expandLarge ? (
        <div>
          <FallbackDiffTable
            lines={fallbackLines.slice(0, MAX_FALLBACK_LINES)}
            viewMode={viewMode}
          />
          {fallbackLines.length > MAX_FALLBACK_LINES && (
            <div
              className="px-3 py-2 text-[11px]"
              style={{
                borderTop: '1px solid var(--border-subtle)',
                color: 'var(--ink-muted)',
              }}
            >
              仅显示前 {MAX_FALLBACK_LINES} 行差异（共 {fallbackLines.length} 行）。
            </div>
          )}
        </div>
      ) : pierreDiff ? (
        <div className="paper-diff-host">
          <DiffErrorBoundary
            fallback={<FallbackDiffTable lines={fallbackLines} viewMode={viewMode} />}
          >
            <FileDiff
              fileDiff={pierreDiff}
              options={{
                diffStyle: viewMode,
                themeType: 'light',
                overflow: 'wrap',
                disableFileHeader: true,
              }}
            />
          </DiffErrorBoundary>
        </div>
      ) : (
        <FallbackDiffTable lines={fallbackLines} viewMode={viewMode} />
      )}
    </section>
  );
}

export function DiffViewer({
  diffs,
  mainFiles,
  branchFiles,
  viewMode,
  onViewModeChange,
  editingPath = null,
  renderFileActions,
  renderInlineEditor,
}: DiffViewerProps) {
  const mainMap = useMemo(
    () => new Map(mainFiles.map((f) => [f.path, f.content])),
    [mainFiles],
  );
  const branchMap = useMemo(
    () => new Map(branchFiles.map((f) => [f.path, f.content])),
    [branchFiles],
  );

  const usePierre = canUsePierreWorker();

  const content = (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
          逐文件变更（{diffs.length}）
        </h3>

        <div
          role="group"
          aria-label="Diff 视图模式"
          className="inline-flex items-center p-0.5"
          style={{
            backgroundColor: 'var(--bg-selection)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <button
            type="button"
            aria-pressed={viewMode === 'unified'}
            onClick={() => onViewModeChange('unified')}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: viewMode === 'unified' ? 'var(--bg-elevated)' : 'transparent',
              borderRadius: 'var(--radius-sm)',
              color: viewMode === 'unified' ? 'var(--ink-primary)' : 'var(--ink-muted)',
            }}
          >
            <Rows2 className="h-3 w-3" aria-hidden="true" />
            <span>统一</span>
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'split'}
            onClick={() => onViewModeChange('split')}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: viewMode === 'split' ? 'var(--bg-elevated)' : 'transparent',
              borderRadius: 'var(--radius-sm)',
              color: viewMode === 'split' ? 'var(--ink-primary)' : 'var(--ink-muted)',
            }}
          >
            <Columns2 className="h-3 w-3" aria-hidden="true" />
            <span>分栏</span>
          </button>
        </div>
      </div>

      {diffs.length === 0 ? (
        <div
          className="px-4 py-6 text-center text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--ink-muted)',
          }}
        >
          当前草稿分支相对正式病历暂无文件变动。
        </div>
      ) : (
        <div className="space-y-3">
          {diffs.map((diff) => {
            const oldContent = mainMap.get(diff.path) ?? '';
            const newContent = branchMap.get(diff.path) ?? '';
            const isEditing = editingPath === diff.path;
            return (
              <SingleFileDiffCard
                key={diff.path}
                diff={diff}
                oldContent={oldContent}
                newContent={newContent}
                viewMode={viewMode}
                usePierre={usePierre}
                isEditing={isEditing}
                fileActions={renderFileActions?.(diff, newContent)}
                inlineEditor={isEditing ? renderInlineEditor?.(diff, newContent) : undefined}
              />
            );
          })}
        </div>
      )}
    </div>
  );

  if (!usePierre) {
    return content;
  }

  return (
    <WorkerPoolContextProvider
      poolOptions={{ workerFactory }}
      highlighterOptions={{ theme: { light: 'github-light', dark: 'github-dark' } }}
    >
      {content}
    </WorkerPoolContextProvider>
  );
}
