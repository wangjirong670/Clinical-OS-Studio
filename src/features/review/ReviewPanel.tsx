import { Lock, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../../components/Badge';
import { DiffViewer, countDiffLines, type DiffViewMode } from '../../components/DiffViewer';
import { deriveGateState } from '../../state/gate';
import { useActiveThread, useAppDispatch } from '../../state/store';
import { getBranchFiles, previewBranch } from '../../transport/cases';
import type { BranchFile } from '../../transport/types';
import { VerifyReportPanel } from './VerifyReportPanel';

export interface ReviewPanelProps {
  open: boolean;
  baseUrl: string;
  caseId: string | null;
  branchName: string | null;
  refreshNonce?: number;
}

export function ReviewPanel({
  open,
  baseUrl,
  caseId,
  branchName,
  refreshNonce = 0,
}: ReviewPanelProps) {
  const dispatch = useAppDispatch();
  const activeThread = useActiveThread();
  const threadKeyRef = useRef(activeThread.key);
  threadKeyRef.current = activeThread.key;

  const [mainFiles, setMainFiles] = useState<BranchFile[]>([]);
  const [branchFiles, setBranchFiles] = useState<BranchFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DiffViewMode>('unified');

  const requestSeqRef = useRef(0);

  const isWorkingBranch = Boolean(caseId && branchName && branchName !== 'main');

  const loadPreview = useCallback(async () => {
    if (!caseId || !branchName || branchName === 'main') {
      return;
    }

    const seq = ++requestSeqRef.current;
    const targetThreadKey = threadKeyRef.current;
    setLoading(true);
    setError(null);

    try {
      const [previewRes, mainRes, branchRes] = await Promise.all([
        previewBranch(caseId, branchName, true, baseUrl),
        getBranchFiles(caseId, 'main', baseUrl),
        getBranchFiles(caseId, branchName, baseUrl),
      ]);

      if (seq !== requestSeqRef.current) return;

      setMainFiles(mainRes.files);
      setBranchFiles(branchRes.files);
      dispatch({
        type: 'SET_PREVIEW',
        threadKey: targetThreadKey,
        preview: previewRes,
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : '加载审阅预览失败');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [baseUrl, branchName, caseId, dispatch]);

  useEffect(() => {
    if (!open || !isWorkingBranch) {
      return;
    }
    void loadPreview();
  }, [open, isWorkingBranch, refreshNonce, loadPreview]);

  const previewData = activeThread.preview;
  const report = previewData ? (previewData.report ?? previewData.preview.verify_report) : null;
  const gate = deriveGateState(report);

  const totals = useMemo(() => {
    if (!previewData) return { files: 0, additions: 0, deletions: 0 };
    const mainMap = new Map(mainFiles.map((f) => [f.path, f.content]));
    const branchMap = new Map(branchFiles.map((f) => [f.path, f.content]));
    let additions = 0;
    let deletions = 0;
    for (const diff of previewData.preview.diffs) {
      const counts = countDiffLines(
        diff,
        mainMap.get(diff.path) ?? '',
        branchMap.get(diff.path) ?? '',
      );
      additions += counts.additions;
      deletions += counts.deletions;
    }
    return {
      files: previewData.preview.diffs.length,
      additions,
      deletions,
    };
  }, [branchFiles, mainFiles, previewData]);

  if (!isWorkingBranch) {
    return (
      <div
        className="space-y-2 p-4 text-xs leading-relaxed"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-md)',
          color: 'var(--ink-secondary)',
        }}
      >
        <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
          当前处于正式病历（只读）
        </p>
        <p style={{ color: 'var(--ink-muted)' }}>
          切换到草稿分支并产生修改后，可在此查看确定性三灯核验、逐文件 Diff 并执行「确认·留痕并合入」。
        </p>
      </div>
    );
  }

  const isPhysicallyLocked = gate.state === 'FAIL' || gate.state === 'LOCKED_UNKNOWN';

  return (
    <div className="space-y-4">
      {/* Top single-line action bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 p-2.5"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-md)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            {totals.files} 个文件{' '}
            <span style={{ color: 'var(--color-pass)' }}>+{totals.additions}</span>{' '}
            <span style={{ color: 'var(--color-fail)' }}>-{totals.deletions}</span>
          </span>
          <Badge state={gate.state} />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadPreview()}
            disabled={loading}
            aria-label="刷新审阅预览"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-secondary)',
            }}
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>刷新</span>
          </button>

          <button
            type="button"
            disabled
            aria-disabled="true"
            data-locked={isPhysicallyLocked ? 'true' : 'false'}
            title={
              isPhysicallyLocked
                ? '门禁未通过，已物理锁死合并'
                : '当前为只读审阅视图（S7 将接通确认·留痕弹窗）'
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: isPhysicallyLocked ? 'var(--bg-selection)' : 'var(--ink-primary)',
              color: isPhysicallyLocked ? 'var(--ink-muted)' : 'var(--bg-elevated)',
              borderRadius: 'var(--radius-sm)',
            }}
          >
            {isPhysicallyLocked && <Lock className="h-3 w-3" aria-hidden="true" />}
            <span>确认·留痕并合入</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 p-3 text-xs"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-fail)',
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPreview()}
            className="shrink-0 underline underline-offset-2"
          >
            重试
          </button>
        </div>
      )}

      {loading && !previewData && (
        <div className="py-8 text-center text-xs" style={{ color: 'var(--ink-muted)' }}>
          正在核验并生成差异预览…
        </div>
      )}

      {previewData && (
        <>
          <VerifyReportPanel preview={previewData.preview} report={report} />
          <DiffViewer
            diffs={previewData.preview.diffs}
            mainFiles={mainFiles}
            branchFiles={branchFiles}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
          />
        </>
      )}
    </div>
  );
}
