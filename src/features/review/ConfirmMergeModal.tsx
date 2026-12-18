import { AlertTriangle, ChevronDown, ChevronUp, Lock, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge } from '../../components/Badge';
import { deriveGateState, extractAckBinding, isAckValid, type AckBinding } from '../../state/gate';
import { mergeBranch } from '../../transport/cases';
import { ApiError } from '../../transport/client';
import type {
  ClinicalKind,
  MergeOutcome,
  PreviewResponse,
  VerifyReport,
} from '../../transport/types';

export interface ConfirmMergeModalProps {
  open: boolean;
  baseUrl: string;
  caseId: string;
  branchName: string;
  sessionId: string | null;
  preview: PreviewResponse;
  ackBinding: AckBinding | null;
  isStreamingOnBranch: boolean;
  onAckChange: (acknowledged: boolean) => void;
  onPatchReport: (report: VerifyReport) => void;
  onRefreshPreview: () => void;
  onMergeSucceeded: (params: {
    subject: string;
    clinicalKind: ClinicalKind;
    occurredAt: string;
    confirmedBy?: string;
    outcome: MergeOutcome;
  }) => void;
  onClose: () => void;
}

function normalizeClinicalKind(raw: string | undefined): ClinicalKind {
  if (raw === 'estimate-change' || raw === 'correction') return raw;
  return 'visit';
}

function formatKindLabel(kind: ClinicalKind): string {
  switch (kind) {
    case 'visit':
      return '病程记录 (visit)';
    case 'estimate-change':
      return '评估变更 (estimate-change)';
    case 'correction':
      return '红字冲正 (correction)';
  }
}

export function ConfirmMergeModal({
  open,
  baseUrl,
  caseId,
  branchName,
  sessionId,
  preview,
  ackBinding,
  isStreamingOnBranch,
  onAckChange,
  onPatchReport,
  onRefreshPreview,
  onMergeSucceeded,
  onClose,
}: ConfirmMergeModalProps) {
  const report = preview.report ?? preview.preview.verify_report;
  const gate = deriveGateState(report);
  const currentTuple = extractAckBinding(preview);
  const ackValid = isAckValid(ackBinding, currentTuple);

  const initialKind = normalizeClinicalKind(preview.proposal_draft?.kind);
  const initialOccurredAt = preview.proposal_draft?.occurred_at || preview.default_occurred_at || '';
  const initialSubject =
    preview.proposal_draft?.subject || preview.proposal_draft?.summary || '';
  const initialConfirmedBy =
    preview.proposal_draft?.confirmed_by || preview.default_confirmed_by || '';
  const initialCorrectsCommit = preview.proposal_draft?.corrects_commit || '';

  const [kind, setKind] = useState<ClinicalKind>(initialKind);
  const [occurredAt, setOccurredAt] = useState(initialOccurredAt);
  const [subject, setSubject] = useState(initialSubject);
  const [confirmedBy, setConfirmedBy] = useState(initialConfirmedBy);
  const [correctsCommit, setCorrectsCommit] = useState(initialCorrectsCommit);
  const [deleteBranch, setDeleteBranch] = useState(!isStreamingOnBranch);

  const canCompact =
    (gate.state === 'PASS' || gate.state === 'PURE_CLINICAL') &&
    initialKind !== 'correction' &&
    initialSubject.trim().length > 0 &&
    initialOccurredAt.trim().length > 0;
  const [expanded, setExpanded] = useState(!canCompact);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const ackCheckboxRef = useRef<HTMLInputElement>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);

  // Reset form state whenever modal opens
  useEffect(() => {
    if (!open) return;
    const nextKind = normalizeClinicalKind(preview.proposal_draft?.kind);
    const nextOccurred = preview.proposal_draft?.occurred_at || preview.default_occurred_at || '';
    const nextSubject =
      preview.proposal_draft?.subject || preview.proposal_draft?.summary || '';
    const nextConfirmedBy =
      preview.proposal_draft?.confirmed_by || preview.default_confirmed_by || '';
    const nextCorrects = preview.proposal_draft?.corrects_commit || '';

    setKind(nextKind);
    setOccurredAt(nextOccurred);
    setSubject(nextSubject);
    setConfirmedBy(nextConfirmedBy);
    setCorrectsCommit(nextCorrects);
    setDeleteBranch(!isStreamingOnBranch);
    setSubmitError(null);
    setSubmitting(false);

    const nextCanCompact =
      (gate.state === 'PASS' || gate.state === 'PURE_CLINICAL') &&
      nextKind !== 'correction' &&
      nextSubject.trim().length > 0 &&
      nextOccurred.trim().length > 0;
    setExpanded(!nextCanCompact);
    // Focus appropriate control after mount
    requestAnimationFrame(() => {
      if (gate.state === 'UNVERIFIED' && ackCheckboxRef.current) {
        ackCheckboxRef.current.focus();
      } else if (!nextSubject.trim() && subjectInputRef.current) {
        subjectInputRef.current.focus();
      } else if (submitButtonRef.current && !submitButtonRef.current.disabled) {
        submitButtonRef.current.focus();
      } else {
        dialogRef.current?.focus();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose, submitting]);

  if (!open) return null;

  const isPhysicallyLocked =
    gate.state === 'FAIL' ||
    gate.state === 'LOCKED_UNKNOWN' ||
    preview.preview.has_conflicts ||
    currentTuple === null;

  const needsYellowAck = gate.state === 'UNVERIFIED';
  const missingCorrectionTarget = kind === 'correction' && !correctsCommit.trim();
  const missingRequired = !subject.trim() || !occurredAt.trim() || missingCorrectionTarget;

  const submitDisabled =
    submitting ||
    isPhysicallyLocked ||
    missingRequired ||
    (needsYellowAck && !ackValid);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitDisabled) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await mergeBranch(
        caseId,
        branchName,
        {
          expected_branch_head: preview.preview.branch_head,
          expected_main_head: preview.preview.main_head,
          kind,
          occurred_at: occurredAt.trim(),
          corrects_commit: kind === 'correction' ? correctsCommit.trim() : undefined,
          subject: subject.trim(),
          confirmed_by: confirmedBy.trim() || undefined,
          session_ref: sessionId ?? 'ui-manual',
          acknowledge_unverified: needsYellowAck ? true : undefined,
          delete_branch: isStreamingOnBranch ? false : deleteBranch,
        },
        baseUrl,
      );

      onMergeSucceeded({
        subject: subject.trim(),
        clinicalKind: kind,
        occurredAt: occurredAt.trim(),
        confirmedBy: confirmedBy.trim() || undefined,
        outcome: res.outcome,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.report) {
          onPatchReport(err.report);
        }
        if (err.status === 422 || err.code === 'verification_failed_blocked') {
          onAckChange(false);
          setSubmitError(err.error || '确定性校验未通过，已物理锁死合入。');
          if (!err.report) {
            onRefreshPreview();
          }
        } else if (err.status === 428 || err.code === 'unverified_requires_ack') {
          onAckChange(false);
          setSubmitError(err.error || '存在未核验项或校验状态已更新，请重新核对并勾选知情确认。');
        } else {
          setSubmitError(err.error);
        }
      } else {
        setSubmitError(err instanceof Error ? err.message : '确认·留痕合入失败');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-scrim)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-merge-title"
        tabIndex={-1}
        className="w-full max-w-md p-5 focus:outline-none"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--ink-primary)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 id="confirm-merge-title" className="text-sm font-semibold">
                确认·留痕并合入正式病历
              </h2>
              <Badge state={gate.state} />
            </div>
            <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
              由临床操作者直连过账（0 LLM 参与），合入后写入只读不可篡改账本。
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭确认·留痕弹窗"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          {isPhysicallyLocked && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 text-xs leading-relaxed"
              style={{
                backgroundColor:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? 'var(--color-fail-bg)'
                    : 'var(--bg-selection)',
                border:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? '1px solid var(--color-fail-border)'
                    : '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-md)',
                color:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? 'var(--color-fail)'
                    : 'var(--ink-primary)',
              }}
            >
              {gate.state === 'FAIL' || preview.preview.has_conflicts ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {preview.preview.has_conflicts
                  ? '存在合并冲突，已物理锁死合入。'
                  : gate.state === 'FAIL'
                    ? '存在确定性校验失败项，已物理锁死合入，无绕过入口。'
                    : '校验报告缺失或状态异常，已物理锁死合入。'}
              </span>
            </div>
          )}

          {/* Compact prefilled summary card */}
          {!expanded && (
            <div
              className="space-y-2 p-3 text-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                  {subject}
                </span>
                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] transition-colors hover:text-[var(--ink-primary)]"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  <span>微调信息</span>
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                <span>类型：{formatKindLabel(kind)}</span>
                <span>发生：{occurredAt}</span>
                {confirmedBy && <span>确认者：{confirmedBy}</span>}
              </div>
            </div>
          )}

          {/* Expanded editable fields */}
          {expanded && (
            <div className="space-y-3 text-xs">
              {canCompact && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="inline-flex items-center gap-0.5 text-[11px] transition-colors hover:text-[var(--ink-primary)]"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    <span>收起微调</span>
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              )}

              <label className="block space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>临床记录类型 (Clinical-Kind)</span>
                <select
                  aria-label="临床记录类型"
                  value={kind}
                  onChange={(e) => setKind(normalizeClinicalKind(e.target.value))}
                  disabled={submitting}
                  className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <option value="visit">病程记录 (visit)</option>
                  <option value="estimate-change">评估变更 (estimate-change)</option>
                  <option value="correction">红字冲正 (correction)</option>
                </select>
              </label>

              {kind === 'correction' && (
                <label className="block space-y-1">
                  <span style={{ color: 'var(--color-correction)' }}>
                    被冲正历史记录 (Corrects-Commit) *
                  </span>
                  <select
                    aria-label="被冲正历史记录"
                    value={correctsCommit}
                    onChange={(e) => setCorrectsCommit(e.target.value)}
                    disabled={submitting}
                    className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    <option value="">请选择需要冲正的正式提交…</option>
                    {preview.main_history.map((entry) => (
                      <option key={entry.commit_oid} value={entry.commit_oid}>
                        {entry.commit_oid.slice(0, 8)} · {entry.subject}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>留痕摘要标题 (Subject) *</span>
                <input
                  ref={subjectInputRef}
                  type="text"
                  aria-label="留痕摘要标题"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={submitting}
                  placeholder="例如：术后 6 个月门诊复查记录"
                  className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                />
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span style={{ color: 'var(--ink-secondary)' }}>发生时间 (Occurred-At) *</span>
                  <input
                    type="text"
                    aria-label="发生时间"
                    value={occurredAt}
                    onChange={(e) => setOccurredAt(e.target.value)}
                    disabled={submitting}
                    className="w-full px-2.5 py-1.5 text-xs tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-sm)',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                </label>

                <label className="block space-y-1">
                  <span style={{ color: 'var(--ink-secondary)' }}>确认者 (Confirmed-By)</span>
                  <input
                    type="text"
                    aria-label="确认者"
                    value={confirmedBy}
                    onChange={(e) => setConfirmedBy(e.target.value)}
                    disabled={submitting}
                    className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-hairline)',
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 pt-0.5">
                <input
                  type="checkbox"
                  checked={isStreamingOnBranch ? false : deleteBranch}
                  disabled={submitting || isStreamingOnBranch}
                  onChange={(e) => setDeleteBranch(e.target.checked)}
                />
                <span style={{ color: 'var(--ink-secondary)' }}>
                  合入后自动清理本次草稿分支
                  {isStreamingOnBranch && '（当前仍有活跃生成流，暂不自动清理）'}
                </span>
              </label>
            </div>
          )}

          {/* Yellow-light tuple-bound acknowledgment (NOT shown for PURE_CLINICAL!) */}
          {needsYellowAck && !isPhysicallyLocked && (
            <div
              className="p-3 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--color-unverified-bg)',
                border: '1px solid var(--color-unverified-border)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-unverified)',
              }}
            >
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  ref={ackCheckboxRef}
                  type="checkbox"
                  checked={ackValid}
                  disabled={submitting || currentTuple === null}
                  onChange={(e) => onAckChange(e.target.checked)}
                  className="mt-0.5 shrink-0"
                />
                <span>我已知晓上述未核验项并承担临床复核责任</span>
              </label>
            </div>
          )}

          {gate.state === 'PURE_CLINICAL' && (
            <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
              ⚪ 纯临床记录（0 项机器校验），免额外打勾可直接确认·留痕。
            </p>
          )}

          {isStreamingOnBranch && (
            <div
              role="status"
              className="flex items-start gap-2 px-3 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--color-unverified-bg)',
                border: '1px solid var(--color-unverified-border)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--color-unverified)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>当前分支仍有活跃流式响应，本次合入将保留工作分支（delete_branch=false）。</span>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="px-3 py-2 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--color-fail-bg)',
                border: '1px solid var(--color-fail-border)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--color-fail)',
              }}
            >
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-3 py-1.5 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-secondary)',
              }}
            >
              取消
            </button>

            <button
              ref={submitButtonRef}
              type="submit"
              disabled={submitDisabled}
              data-locked={isPhysicallyLocked ? 'true' : 'false'}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: isPhysicallyLocked ? 'var(--bg-selection)' : 'var(--ink-primary)',
                color: isPhysicallyLocked ? 'var(--ink-muted)' : 'var(--bg-elevated)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              {isPhysicallyLocked && <Lock className="h-3 w-3" aria-hidden="true" />}
              <span>{submitting ? '过账中…' : '确认·留痕并合入'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
