import { Lock, PencilLine, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '../../components/Badge';
import { DiffViewer, countDiffLines, type DiffViewMode } from '../../components/DiffViewer';
import { deriveGateState, extractAckBinding } from '../../state/gate';
import { useActiveThread, useAppDispatch } from '../../state/store';
import { getBranchFiles, previewBranch, writeBranchFile } from '../../transport/cases';
import type {
  BranchFile,
  ClinicalKind,
  MergeOutcome,
  VerifyReport,
} from '../../transport/types';
import { ConfirmMergeModal } from './ConfirmMergeModal';
import { DraftEditor } from './DraftEditor';
import { VerifyReportPanel } from './VerifyReportPanel';

export interface ReviewPanelProps {
  open: boolean;
  baseUrl: string;
  caseId: string | null;
  branchName: string | null;
  refreshNonce?: number;
  onMergeSucceeded?: (params: {
    caseId: string;
    branchName: string;
    threadKey: string;
    receiptId: string;
    subject: string;
    clinicalKind: ClinicalKind;
    occurredAt: string;
    confirmedBy?: string;
    outcome: MergeOutcome;
  }) => Promise<void> | void;
  onRequestClose?: () => void;
}

let receiptCounter = 0;
function nextReceiptId(): string {
  receiptCounter += 1;
  return `receipt-${Date.now()}-${receiptCounter}`;
}

export function ReviewPanel({
  open,
  baseUrl,
  caseId,
  branchName,
  refreshNonce = 0,
  onMergeSucceeded,
  onRequestClose,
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

  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [saveDraftError, setSaveDraftError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const requestSeqRef = useRef(0);

  const isWorkingBranch = Boolean(caseId && branchName && branchName !== 'main');
  const isStreamingOnBranch = activeThread.activeStream !== null;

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
      setEditingPath(null);
      setConfirmOpen(false);
      return;
    }
    void loadPreview();
  }, [open, isWorkingBranch, refreshNonce, loadPreview]);

  const previewData = activeThread.preview;
  const report = previewData ? (previewData.report ?? previewData.preview.verify_report) : null;
  const gate = deriveGateState(report);
  const ackTuple = extractAckBinding(previewData);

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

  if (!isWorkingBranch || !caseId || !branchName) {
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

  const isPhysicallyLocked =
    gate.state === 'FAIL' ||
    gate.state === 'LOCKED_UNKNOWN' ||
    Boolean(previewData?.preview.has_conflicts) ||
    ackTuple === null;

  const openConfirmDisabled = loading || !previewData || isPhysicallyLocked;

  const handleSaveDraft = async (filePath: string, content: string) => {
    const targetThreadKey = threadKeyRef.current;
    setSavingDraft(true);
    setSaveDraftError(null);

    try {
      const saved = await writeBranchFile(
        caseId,
        branchName,
        { path: filePath, content },
        baseUrl,
      );
      dispatch({
        type: 'MARK_DRAFT_SAVED',
        threadKey: targetThreadKey,
        newHeadOid: saved.new_head_oid,
      });
      setEditingPath(null);
      await loadPreview();
    } catch (err) {
      setSaveDraftError(err instanceof Error ? err.message : '保存草稿失败');
    } finally {
      setSavingDraft(false);
    }
  };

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
            disabled={openConfirmDisabled}
            aria-disabled={openConfirmDisabled}
            data-locked={isPhysicallyLocked ? 'true' : 'false'}
            onClick={() => {
              if (!openConfirmDisabled) {
                setConfirmOpen(true);
              }
            }}
            title={
              isPhysicallyLocked
                ? '门禁未通过或存在冲突，已物理锁死合并'
                : '核对并确认·留痕后合入正式病历'
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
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
            editingPath={editingPath}
            renderFileActions={(diff) =>
              !diff.is_binary && editingPath !== diff.path ? (
                <button
                  type="button"
                  onClick={() => {
                    setSaveDraftError(null);
                    setEditingPath(diff.path);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <PencilLine className="h-3 w-3" aria-hidden="true" />
                  <span>编辑草稿</span>
                </button>
              ) : null
            }
            renderInlineEditor={(diff, currentContent) => (
              <DraftEditor
                filePath={diff.path}
                initialContent={currentContent}
                isStreamingOnBranch={isStreamingOnBranch}
                saving={savingDraft}
                error={saveDraftError}
                onSave={(nextContent) => void handleSaveDraft(diff.path, nextContent)}
                onCancel={() => {
                  setSaveDraftError(null);
                  setEditingPath(null);
                }}
              />
            )}
          />

          <ConfirmMergeModal
            open={confirmOpen}
            baseUrl={baseUrl}
            caseId={caseId}
            branchName={branchName}
            sessionId={activeThread.sessionId}
            preview={previewData}
            ackBinding={activeThread.ackBinding}
            isStreamingOnBranch={isStreamingOnBranch}
            onAckChange={(acknowledged) =>
              dispatch({
                type: 'SET_ACK_BINDING',
                threadKey: activeThread.key,
                acknowledged,
              })
            }
            onPatchReport={(nextReport: VerifyReport) =>
              dispatch({
                type: 'PATCH_PREVIEW_REPORT',
                threadKey: activeThread.key,
                report: nextReport,
              })
            }
            onRefreshPreview={() => {
              void loadPreview();
            }}
            onMergeSucceeded={({ subject, clinicalKind, occurredAt, confirmedBy, outcome }) => {
              setConfirmOpen(false);
              const receiptId = nextReceiptId();
              if (onMergeSucceeded) {
                void onMergeSucceeded({
                  caseId,
                  branchName,
                  threadKey: activeThread.key,
                  receiptId,
                  subject,
                  clinicalKind,
                  occurredAt,
                  confirmedBy,
                  outcome,
                });
              } else {
                dispatch({
                  type: 'RECORD_MERGE_SUCCESS',
                  threadKey: activeThread.key,
                  receiptId,
                  subject,
                  clinicalKind,
                  occurredAt,
                  confirmedBy,
                  mergeCommitOid: outcome.merge_commit_oid,
                  mergedBranchOid: outcome.merged_branch_oid,
                  previousMainOid: outcome.previous_main_oid,
                  reportSha256: outcome.report.report_sha256,
                  branchName,
                });
                onRequestClose?.();
              }
            }}
            onClose={() => setConfirmOpen(false)}
          />
        </>
      )}
    </div>
  );
}
