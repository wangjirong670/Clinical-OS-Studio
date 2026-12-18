import { Columns2, FileCode2, Rows2 } from 'lucide-react';
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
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

/**
 * Fast non-cryptographic content fingerprint (FNV-1a 32-bit + length) so equal-length
 * edits such as "37.2" -> "38.5" always invalidate @pierre/diffs caches.
 */
export function contentFingerprint(content: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < content.length; i += 1) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${content.length}:${(hash >>> 0).toString(16)}`;
}

function splitLinesPreservingEmpty(content: string): string[] {
  if (content.length === 0) return [];
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function hasStandardUnifiedPatchHeaders(rawLines: string[]): boolean {
  return rawLines.some((line) => line.startsWith('@@ ') || /^@@ -\d+/.test(line));
}

export interface ParsedDiffLine {
  type: 'add' | 'del' | 'context' | 'hunk';
  oldLineNo: number | null;
  newLineNo: number | null;
  text: string;
}

/**
 * Parses backend unified_diff in two modes:
 * 1) Standard unified patch (contains `@@` hunk headers): skips `diff `, `index `,
 *    `--- `, `+++ ` ONLY outside a hunk (before the first `@@`), so deleted Markdown
 *    horizontal rules like `----` inside a hunk are NEVER dropped.
 * 2) Raw change-line mode (produced by Clinical-OS `render_blob_diff`, no `@@` headers):
 *    NEVER skips `--- ` or `+++ `; every `+`/`-` line is a real addition/deletion.
 */
export function parseUnifiedDiffLines(unifiedDiff: string): ParsedDiffLine[] {
  const rawLines = unifiedDiff.split(/\r?\n/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const isStandardPatch = hasStandardUnifiedPatchHeaders(rawLines);
  const result: ParsedDiffLine[] = [];
  let inHunk = !isStandardPatch;
  let oldNo = 1;
  let newNo = 1;

  for (const raw of rawLines) {
    if (isStandardPatch && raw.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
      if (match) {
        oldNo = Number(match[1]);
        newNo = Number(match[2]);
      }
      inHunk = true;
      result.push({ type: 'hunk', oldLineNo: null, newLineNo: null, text: raw });
      continue;
    }

    if (isStandardPatch && !inHunk) {
      // Standard patch metadata header outside any hunk.
      if (
        raw.startsWith('diff ') ||
        raw.startsWith('index ') ||
        raw.startsWith('--- ') ||
        raw.startsWith('+++ ') ||
        raw.startsWith('new file mode ') ||
        raw.startsWith('deleted file mode ') ||
        raw.startsWith('old mode ') ||
        raw.startsWith('new mode ') ||
        raw.startsWith('similarity index ') ||
        raw.startsWith('rename from ') ||
        raw.startsWith('rename to ')
      ) {
        continue;
      }
    }

    if (raw.startsWith('+')) {
      result.push({ type: 'add', oldLineNo: null, newLineNo: newNo++, text: raw.slice(1) });
    } else if (raw.startsWith('-')) {
      result.push({ type: 'del', oldLineNo: oldNo++, newLineNo: null, text: raw.slice(1) });
    } else if (raw.startsWith('\\')) {
      // "\ No newline at end of file" metadata marker in standard patches.
      continue;
    } else {
      const text = raw.startsWith(' ') ? raw.slice(1) : raw;
      result.push({ type: 'context', oldLineNo: oldNo++, newLineNo: newNo++, text });
    }
  }

  return result;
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
    for (const line of parseUnifiedDiffLines(diff.unified_diff)) {
      if (line.type === 'add') additions += 1;
      else if (line.type === 'del') deletions += 1;
    }
    return { additions, deletions };
  }
  const oldCount = splitLinesPreservingEmpty(oldContent).length;
  const newCount = splitLinesPreservingEmpty(newContent).length;
  if (diff.kind === 'added') return { additions: newCount, deletions: 0 };
  if (diff.kind === 'deleted') return { additions: 0, deletions: oldCount };
  return { additions: 0, deletions: 0 };
}

/**
 * Verifies whether a naive 2-way comparison of `mainFiles` vs `branchFiles` matches
 * the backend's authoritative 3-way dry-run merge `unified_diff`.
 * When `main` has concurrent edits that `branch` did not touch, the 2-way comparison
 * would falsely show `main`'s new lines as deleted; in that case we MUST fall back to
 * faithfully rendering the backend `unified_diff`.
 */
export function doesTwoWayMatchUnifiedDiff(
  diff: PreviewDiffItem,
  oldContent: string,
  newContent: string,
): boolean {
  if (diff.kind === 'added' || diff.kind === 'deleted') {
    return true;
  }
  if (typeof diff.unified_diff !== 'string' || diff.unified_diff.length === 0) {
    return false;
  }

  const parsed = parseUnifiedDiffLines(diff.unified_diff);
  const patchAdds = new Map<string, number>();
  const patchDels = new Map<string, number>();
  for (const line of parsed) {
    if (line.type === 'add') {
      patchAdds.set(line.text, (patchAdds.get(line.text) ?? 0) + 1);
    } else if (line.type === 'del') {
      patchDels.set(line.text, (patchDels.get(line.text) ?? 0) + 1);
    }
  }

  const oldLines = splitLinesPreservingEmpty(oldContent);
  const newLines = splitLinesPreservingEmpty(newContent);

  const oldFreq = new Map<string, number>();
  for (const l of oldLines) oldFreq.set(l, (oldFreq.get(l) ?? 0) + 1);

  const newFreq = new Map<string, number>();
  for (const l of newLines) newFreq.set(l, (newFreq.get(l) ?? 0) + 1);

  // Every net line added in 2-way diff must be covered by patchAdds, and net line deleted by patchDels.
  const allKeys = new Set([...oldFreq.keys(), ...newFreq.keys()]);
  for (const key of allKeys) {
    const delta = (newFreq.get(key) ?? 0) - (oldFreq.get(key) ?? 0);
    const patchDelta = (patchAdds.get(key) ?? 0) - (patchDels.get(key) ?? 0);
    if (delta !== patchDelta) {
      return false;
    }
  }

  return true;
}

function getKindBadge(kind: string): { label: string; color: string } {
  if (kind === 'added') return { label: '新增', color: 'var(--color-pass)' };
  if (kind === 'deleted') return { label: '删除', color: 'var(--color-fail)' };
  if (kind === 'renamed') return { label: '重命名', color: 'var(--ink-secondary)' };
  return { label: '修改', color: 'var(--ink-secondary)' };
}

function resolveDocumentThemeType(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  const root = document.documentElement;
  const dataTheme = root.dataset.theme?.toLowerCase();
  if (dataTheme === 'dark') return 'dark';
  if (dataTheme === 'light') return 'light';
  if (root.classList.contains('dark')) return 'dark';
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const scheme = window.getComputedStyle(root).colorScheme?.toLowerCase() ?? '';
    if (scheme.includes('dark') && !scheme.includes('light')) {
      return 'dark';
    }
  }
  return 'light';
}

function useDocumentThemeType(): 'light' | 'dark' {
  const [themeType, setThemeType] = useState<'light' | 'dark'>(() => resolveDocumentThemeType());

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const sync = () => setThemeType(resolveDocumentThemeType());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    });
    return () => observer.disconnect();
  }, []);

  return themeType;
}

function canUsePierreWorker(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

interface LazyPierreRendererProps {
  filePath: string;
  oldContent: string;
  newContent: string;
  viewMode: DiffViewMode;
  themeType: 'light' | 'dark';
  fallback: ReactNode;
}

const HIGHLIGHTER_OPTIONS = {
  theme: { light: 'github-light', dark: 'github-dark' },
} as const;

let cachedLazyPierre: ComponentType<LazyPierreRendererProps> | null = null;

function getLazyPierreRenderer(): ComponentType<LazyPierreRendererProps> {
  if (cachedLazyPierre) return cachedLazyPierre;

  cachedLazyPierre = lazy(async () => {
    const [diffsMod, reactMod, workerMod] = await Promise.all([
      import('@pierre/diffs'),
      import('@pierre/diffs/react'),
      import('@pierre/diffs/worker/worker.js?worker&url'),
    ]);

    const { parseDiffFromFile } = diffsMod;
    const { FileDiff, WorkerPoolContextProvider } = reactMod;
    const workerUrl = workerMod.default;
    const poolOptions = {
      workerFactory: () => new Worker(workerUrl, { type: 'module' }),
    };

    function PierreDiffInner({
      filePath,
      oldContent,
      newContent,
      viewMode,
      themeType,
      fallback,
    }: LazyPierreRendererProps) {
      const fileDiff = useMemo(() => {
        try {
          return parseDiffFromFile(
            {
              name: filePath,
              contents: oldContent,
              cacheKey: `old:${filePath}:${contentFingerprint(oldContent)}`,
            },
            {
              name: filePath,
              contents: newContent,
              cacheKey: `new:${filePath}:${contentFingerprint(newContent)}`,
            },
          );
        } catch {
          return null;
        }
      }, [filePath, oldContent, newContent]);

      if (!fileDiff) {
        return <>{fallback}</>;
      }

      return (
        <div className="paper-diff-host">
          <DiffErrorBoundary fallback={fallback}>
            <WorkerPoolContextProvider
              poolOptions={poolOptions}
              highlighterOptions={HIGHLIGHTER_OPTIONS}
            >
              <FileDiff
                fileDiff={fileDiff}
                options={{
                  diffStyle: viewMode,
                  themeType,
                  overflow: 'wrap',
                  disableFileHeader: true,
                }}
              />
            </WorkerPoolContextProvider>
          </DiffErrorBoundary>
        </div>
      );
    }

    return { default: PierreDiffInner };
  });

  return cachedLazyPierre;
}

function buildFallbackLines(
  diff: PreviewDiffItem,
  oldContent: string,
  newContent: string,
): ParsedDiffLine[] {
  if (typeof diff.unified_diff === 'string' && diff.unified_diff.length > 0) {
    return parseUnifiedDiffLines(diff.unified_diff);
  }

  if (diff.kind === 'added') {
    return splitLinesPreservingEmpty(newContent).map((text, idx) => ({
      type: 'add',
      oldLineNo: null,
      newLineNo: idx + 1,
      text,
    }));
  }

  if (diff.kind === 'deleted') {
    return splitLinesPreservingEmpty(oldContent).map((text, idx) => ({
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
  lines: ParsedDiffLine[];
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
  themeType,
  isEditing,
  fileActions,
  inlineEditor,
}: {
  diff: PreviewDiffItem;
  oldContent: string;
  newContent: string;
  viewMode: DiffViewMode;
  usePierre: boolean;
  themeType: 'light' | 'dark';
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

  const twoWayMatchesBackend = useMemo(
    () => doesTwoWayMatchUnifiedDiff(diff, oldContent, newContent),
    [diff, oldContent, newContent],
  );

  const canRenderWithPierre =
    usePierre && !diff.is_binary && !isLargeFile && twoWayMatchesBackend;

  const fallbackTable = <FallbackDiffTable lines={fallbackLines} viewMode={viewMode} />;
  const LazyPierre = canRenderWithPierre ? getLazyPierreRenderer() : null;

  const oldForPierre = diff.kind === 'added' ? '' : oldContent;
  const newForPierre = diff.kind === 'deleted' ? '' : newContent;

  const oldPath = (diff as { old_path?: string }).old_path;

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
            {oldPath ? `${oldPath} → ${diff.path}` : diff.path}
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
          二进制文件 · 不支持文本差异预览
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
      ) : LazyPierre ? (
        <Suspense fallback={fallbackTable}>
          <LazyPierre
            filePath={diff.path}
            oldContent={oldForPierre}
            newContent={newForPierre}
            viewMode={viewMode}
            themeType={themeType}
            fallback={fallbackTable}
          />
        </Suspense>
      ) : (
        <div>
          {!twoWayMatchesBackend && diff.unified_diff && (
            <div
              data-testid="three-way-merge-diff-note"
              className="px-3 py-1.5 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderBottom: '1px solid var(--border-subtle)',
                color: 'var(--ink-muted)',
              }}
            >
              正式病历另有并行更新，已按试合并结果忠实展示本次改动。
            </div>
          )}
          {fallbackTable}
        </div>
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
  const themeType = useDocumentThemeType();

  return (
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
          当前草稿相对正式病历暂无文件变动。
        </div>
      ) : (
        <div className="space-y-3">
          {diffs.map((diff) => {
            const oldPath = (diff as { old_path?: string }).old_path;
            const oldContent = mainMap.get(oldPath ?? diff.path) ?? '';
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
                themeType={themeType}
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
}
