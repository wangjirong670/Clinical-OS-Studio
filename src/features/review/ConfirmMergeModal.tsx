import { AlertTriangle, ChevronDown, ChevronUp, Lock, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge } from '../../components/Badge';
import { deriveGateState, extractAckBinding, isAckValid, type AckBinding } from '../../state/gate';
import { mergeBranch } from '../../transport/ledgers';
import { ApiError } from '../../transport/client';
import type {
  ClinicalEncounterKind,
  ClinicalKind,
  MainHistoryEntry,
  MergeOutcome,
  PreviewResponse,
  VerifyReport,
} from '../../transport/types';
import { formatCheckKindLabel } from './VerifyReportPanel';

export interface MergeSuccessPayload {
  subject: string;
  clinicalKind: ClinicalKind;
  occurredAt: string;
  confirmedBy?: string;
  confirmedAt: string;
  verifiedSummary: string;
  correctsCommit: string | null;
  sessionRef: string;
  outcome: MergeOutcome;
}

export interface ConfirmMergeModalProps {
  open: boolean;
  baseUrl: string;
  caseId: string;
  branchName: string;
  sessionId: string | null;
  preview: PreviewResponse;
  ackBinding: AckBinding | null;
  isStreamingOnBranch: boolean;
  isPreviewStale?: boolean;
  initialCorrectionOid?: string | null;
  onAckChange: (acknowledged: boolean) => void;
  onPatchReport: (report: VerifyReport) => void;
  onRefreshPreview: () => void;
  onMergeSucceeded: (params: MergeSuccessPayload) => void;
  onClose: () => void;
}

const ENCOUNTER_OPTIONS: Array<{ value: '' | ClinicalEncounterKind; label: string }> = [
  { value: '', label: '不指定（可选）' },
  { value: 'outpatient', label: '门诊（outpatient）' },
  { value: 'follow-up', label: '随访复诊（follow-up）' },
  { value: 'inpatient', label: '住院（inpatient）' },
  { value: 'emergency', label: '急诊（emergency）' },
  { value: 'consultation', label: '会诊（consultation）' },
];

function normalizeClinicalKind(raw: string | undefined): ClinicalKind {
  if (raw === 'estimate-change' || raw === 'correction') return raw;
  return 'entry';
}

function formatKindLabel(kind: ClinicalKind): string {
  switch (kind) {
    case 'entry':
      return '常规诊疗';
    case 'estimate-change':
      return '估计变更';
    case 'correction':
      return '红字冲正';
  }
}

function formatEncounterLabel(value: '' | ClinicalEncounterKind): string | null {
  if (!value) return null;
  const found = ENCOUNTER_OPTIONS.find((item) => item.value === value);
  return found ? found.label : value;
}

function formatHistoryOption(entry: MainHistoryEntry): string {
  const occurred = entry.trailers?.occurred_at?.trim();
  const shortOid = entry.commit_oid.slice(0, 8);
  if (occurred) {
    return `${occurred} · ${entry.subject}（${shortOid}）`;
  }
  return `${entry.subject}（${shortOid}）`;
}

function formatVerifiedSummary(report: VerifyReport): string {
  return `${report.overall_status} (pass=${report.pass_count}, unverified=${report.unverified_count}, fail=${report.fail_count})`;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RFC3339_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/i;

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidOccurredAt(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;

  const dateMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateMatch) {
    return isValidCalendarDate(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]));
  }

  const rfcMatch = RFC3339_RE.exec(trimmed);
  if (!rfcMatch) return false;
  const y = Number(rfcMatch[1]);
  const m = Number(rfcMatch[2]);
  const d = Number(rfcMatch[3]);
  const hh = Number(rfcMatch[4]);
  const mm = Number(rfcMatch[5]);
  const ss = Number(rfcMatch[6]);
  if (!isValidCalendarDate(y, m, d)) return false;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 60) return false;
  if (rfcMatch[7] !== undefined && rfcMatch[8] !== undefined) {
    const tzH = Number(rfcMatch[7]);
    const tzM = Number(rfcMatch[8]);
    if (tzH < 0 || tzH > 23 || tzM < 0 || tzM > 59) return false;
  }
  return true;
}

function getPreviewSyncKey(preview: PreviewResponse): string {
  const report = preview.report ?? preview.preview.verify_report;
  const draft = preview.proposal_draft;
  return [
    preview.preview.branch_head,
    preview.preview.main_head,
    report?.report_sha256 ?? '',
    draft?.kind ?? '',
    draft?.occurred_at ?? '',
    draft?.subject ?? draft?.summary ?? '',
    draft?.confirmed_by ?? '',
    draft?.corrects_commit ?? '',
    draft?.updated_at ?? '',
  ].join('|');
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
  isPreviewStale = false,
  initialCorrectionOid = null,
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

  const normalizedInitialCorrection = initialCorrectionOid?.trim() || '';
  const initialKind: ClinicalKind = normalizedInitialCorrection
    ? 'correction'
    : normalizeClinicalKind(preview.proposal_draft?.kind);
  const initialOccurredAt = preview.proposal_draft?.occurred_at || preview.default_occurred_at || '';
  const initialSubject =
    preview.proposal_draft?.subject || preview.proposal_draft?.summary || '';
  const initialConfirmedBy =
    preview.proposal_draft?.confirmed_by || preview.default_confirmed_by || '';
  const initialCorrectsCommit =
    normalizedInitialCorrection || preview.proposal_draft?.corrects_commit || '';

  const [kind, setKind] = useState<ClinicalKind>(initialKind);
  const [encounter, setEncounter] = useState<'' | ClinicalEncounterKind>('');
  const [occurredAt, setOccurredAt] = useState(initialOccurredAt);
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const [confirmedBy, setConfirmedBy] = useState(initialConfirmedBy);
  const [correctsCommit, setCorrectsCommit] = useState(initialCorrectsCommit);
  const [deleteBranch, setDeleteBranch] = useState(!isStreamingOnBranch);

  const canCompact =
    (gate.state === 'PASS' || gate.state === 'PURE_CLINICAL') &&
    initialKind !== 'correction' &&
    initialSubject.trim().length > 0 &&
    isValidOccurredAt(initialOccurredAt);
  const [expanded, setExpanded] = useState(!canCompact);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const ackCheckboxRef = useRef<HTMLInputElement>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);
  const dirtyFieldsRef = useRef<Set<string>>(new Set());
  const prevSyncKeyRef = useRef<string>('');
  const wasOpenRef = useRef(false);

  const syncKey = getPreviewSyncKey(preview);

  // Initialize when modal opens, and sync untouched prefilled fields if preview updates while open.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    const nextNormalizedCorrection = initialCorrectionOid?.trim() || '';
    const nextKind: ClinicalKind = nextNormalizedCorrection
      ? 'correction'
      : normalizeClinicalKind(preview.proposal_draft?.kind);
    const nextOccurred = preview.proposal_draft?.occurred_at || preview.default_occurred_at || '';
    const nextSubject =
      preview.proposal_draft?.subject || preview.proposal_draft?.summary || '';
    const nextConfirmedBy =
      preview.proposal_draft?.confirmed_by || preview.default_confirmed_by || '';
    const nextCorrects =
      nextNormalizedCorrection || preview.proposal_draft?.corrects_commit || '';

    if (justOpened) {
      dirtyFieldsRef.current.clear();
      prevSyncKeyRef.current = syncKey;

      setKind(nextKind);
      setEncounter('');
      setOccurredAt(nextOccurred);
      setSubject(nextSubject);
      setBody('');
      setConfirmedBy(nextConfirmedBy);
      setCorrectsCommit(nextCorrects);
      setDeleteBranch(!isStreamingOnBranch);
      setSubmitError(null);
      setSubmitting(false);

      const nextCanCompact =
        (gate.state === 'PASS' || gate.state === 'PURE_CLINICAL') &&
        nextKind !== 'correction' &&
        nextSubject.trim().length > 0 &&
        isValidOccurredAt(nextOccurred);
      setExpanded(!nextCanCompact);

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
    } else if (prevSyncKeyRef.current !== syncKey) {
      prevSyncKeyRef.current = syncKey;
      const dirty = dirtyFieldsRef.current;
      if (!dirty.has('kind')) setKind(nextKind);
      if (!dirty.has('occurredAt')) setOccurredAt(nextOccurred);
      if (!dirty.has('subject')) setSubject(nextSubject);
      if (!dirty.has('confirmedBy')) setConfirmedBy(nextConfirmedBy);
      if (!dirty.has('correctsCommit')) setCorrectsCommit(nextCorrects);
      if (isStreamingOnBranch) {
        setDeleteBranch(false);
      }
      if (nextKind === 'correction' || !isValidOccurredAt(nextOccurred) || !nextSubject.trim()) {
        setExpanded(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, syncKey, isStreamingOnBranch, initialCorrectionOid]);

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
    isPreviewStale ||
    gate.state === 'FAIL' ||
    gate.state === 'LOCKED_UNKNOWN' ||
    preview.preview.has_conflicts ||
    currentTuple === null;

  const needsYellowAck = gate.state === 'UNVERIFIED';
  const unverifiedItems = Array.isArray(report?.results)
    ? report.results.filter((r) => r.status === 'UNVERIFIED')
    : [];

  const noHistoryForCorrection = kind === 'correction' && preview.main_history.length === 0;
  const missingCorrectionTarget = kind === 'correction' && !correctsCommit.trim();
  const missingCorrectionBody = kind === 'correction' && !body.trim();
  const occurredAtInvalid = occurredAt.trim().length > 0 && !isValidOccurredAt(occurredAt);
  const missingRequired =
    !subject.trim() ||
    !occurredAt.trim() ||
    occurredAtInvalid ||
    missingCorrectionTarget ||
    missingCorrectionBody ||
    noHistoryForCorrection;

  const submitDisabled =
    submitting ||
    isPhysicallyLocked ||
    missingRequired ||
    (needsYellowAck && !ackValid);

  const sessionRef = sessionId ?? 'ui-manual';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitDisabled) return;

    setSubmitting(true);
    setSubmitError(null);

    const trimmedSubject = subject.trim();
    const trimmedBody = body.trim();
    const trimmedOccurredAt = occurredAt.trim();
    const trimmedConfirmedBy = confirmedBy.trim();
    const selectedCorrects = kind === 'correction' ? correctsCommit.trim() : null;
    const extraTrailers: Array<[string, string]> | undefined = encounter
      ? [['X-Clinical-Encounter', encounter]]
      : undefined;

    try {
      const res = await mergeBranch(
        caseId,
        branchName,
        {
          expected_branch_head: preview.preview.branch_head,
          expected_main_head: preview.preview.main_head,
          kind,
          occurred_at: trimmedOccurredAt,
          corrects_commit: selectedCorrects ?? undefined,
          subject: trimmedSubject,
          body: trimmedBody || undefined,
          confirmed_by: trimmedConfirmedBy || undefined,
          session_ref: sessionRef,
          extra_trailers: extraTrailers,
          acknowledge_unverified: needsYellowAck ? true : undefined,
          delete_branch: isStreamingOnBranch ? false : deleteBranch,
        },
        baseUrl,
      );

      const outcomeConfirmedAt = (res.outcome as { confirmed_at?: string }).confirmed_at;

      onMergeSucceeded({
        subject: trimmedSubject,
        clinicalKind: kind,
        occurredAt: trimmedOccurredAt,
        confirmedBy: trimmedConfirmedBy || undefined,
        confirmedAt: outcomeConfirmedAt || new Date().toISOString(),
        verifiedSummary: formatVerifiedSummary(res.outcome.report),
        correctsCommit: selectedCorrects,
        sessionRef,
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
          setSubmitError(err.error || '存在未核验项或核验状态已更新，请重新核对并勾选知情确认。');
          if (!err.report) {
            onRefreshPreview();
          }
        } else if (err.status === 403 || err.code === 'policy_denied') {
          setSubmitError(err.error || '临床策略门禁拒绝合入，请核对必填字段与就诊类型后重试。');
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
        className="max-h-[90vh] w-full max-w-md overflow-y-auto p-5 focus:outline-none"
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
              由临床操作者直接确认过账（不经过模型），合入后写入只读不可篡改账本。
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
              className="flex items-start justify-between gap-2 p-3 text-xs leading-relaxed"
              style={{
                backgroundColor:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? 'var(--color-fail-bg)'
                    : isPreviewStale
                      ? 'var(--color-unverified-bg)'
                      : 'var(--bg-selection)',
                border:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? '1px solid var(--color-fail-border)'
                    : isPreviewStale
                      ? '1px solid var(--color-unverified-border)'
                      : '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-md)',
                color:
                  gate.state === 'FAIL' || preview.preview.has_conflicts
                    ? 'var(--color-fail)'
                    : isPreviewStale
                      ? 'var(--color-unverified)'
                      : 'var(--ink-primary)',
              }}
            >
              <div className="flex items-start gap-2">
                {gate.state === 'FAIL' || preview.preview.has_conflicts ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : isPreviewStale ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isPreviewStale
                    ? '草稿已有新改动，当前核验快照已过期，已锁定合入，请先重新核验。'
                    : preview.preview.has_conflicts
                      ? '存在合并冲突，已物理锁死合入。'
                      : gate.state === 'FAIL'
                        ? '存在确定性校验失败项，已物理锁死合入，无绕过入口。'
                        : '校验报告缺失或状态异常，已物理锁死合入。'}
                </span>
              </div>
              {isPreviewStale && (
                <button
                  type="button"
                  onClick={onRefreshPreview}
                  className="inline-flex shrink-0 items-center gap-1 underline underline-offset-2"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  重新核验
                </button>
              )}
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
                {formatEncounterLabel(encounter) && (
                  <span>就诊：{formatEncounterLabel(encounter)}</span>
                )}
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
                <span style={{ color: 'var(--ink-secondary)' }}>临床记录类型</span>
                <select
                  aria-label="临床记录类型"
                  value={kind}
                  onChange={(e) => {
                    dirtyFieldsRef.current.add('kind');
                    setKind(normalizeClinicalKind(e.target.value));
                  }}
                  disabled={submitting}
                  className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <option value="entry">常规诊疗</option>
                  <option value="estimate-change">估计变更</option>
                  <option value="correction">红字冲正</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>就诊类型（可选）</span>
                <select
                  aria-label="就诊类型"
                  value={encounter}
                  onChange={(e) => setEncounter(e.target.value as '' | ClinicalEncounterKind)}
                  disabled={submitting}
                  className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  {ENCOUNTER_OPTIONS.map((opt) => (
                    <option key={opt.value || 'none'} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {kind === 'correction' && (
                <label className="block space-y-1">
                  <span style={{ color: 'var(--color-correction)' }}>
                    被冲正历史记录 *
                  </span>
                  {noHistoryForCorrection ? (
                    <div
                      role="alert"
                      className="px-2.5 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--color-fail-bg)',
                        border: '1px solid var(--color-fail-border)',
                        borderRadius: 'var(--radius-sm)',
                        color: 'var(--color-fail)',
                      }}
                    >
                      当前尚无正式记录可供冲正
                    </div>
                  ) : (
                    <select
                      aria-label="被冲正历史记录"
                      value={correctsCommit}
                      onChange={(e) => {
                        dirtyFieldsRef.current.add('correctsCommit');
                        setCorrectsCommit(e.target.value);
                      }}
                      disabled={submitting}
                      className="w-full px-2.5 py-1.5 text-xs focus:outline-none"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--border-hairline)',
                        borderRadius: 'var(--radius-sm)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      <option value="">请选择需要冲正的正式记录…</option>
                      {correctsCommit &&
                        !preview.main_history.some((entry) => entry.commit_oid === correctsCommit) && (
                          <option value={correctsCommit}>
                            已选定目标（{correctsCommit.slice(0, 8)}）
                          </option>
                        )}
                      {preview.main_history.map((entry) => (
                        <option key={entry.commit_oid} value={entry.commit_oid}>
                          {formatHistoryOption(entry)}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )}

              <label className="block space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>留痕摘要标题 *</span>
                <input
                  ref={subjectInputRef}
                  type="text"
                  aria-label="留痕摘要标题"
                  value={subject}
                  onChange={(e) => {
                    dirtyFieldsRef.current.add('subject');
                    setSubject(e.target.value);
                  }}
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

              <label className="block space-y-1">
                <span
                  style={{
                    color: kind === 'correction' ? 'var(--color-correction)' : 'var(--ink-secondary)',
                  }}
                >
                  {kind === 'correction' ? '冲正依据（必填） *' : '补充说明（可选）'}
                </span>
                <textarea
                  aria-label={kind === 'correction' ? '冲正依据' : '补充说明'}
                  aria-required={kind === 'correction'}
                  aria-invalid={missingCorrectionBody}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={submitting}
                  rows={2}
                  placeholder={
                    kind === 'correction'
                      ? '必填：请写明客观冲正依据（如检验复核结果、原始病历核对结论等）'
                      : '可选：记录本次确认补充背景'
                  }
                  className="w-full resize-y px-2.5 py-1.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: `1px solid ${missingCorrectionBody ? 'var(--color-fail-border)' : 'var(--border-hairline)'}`,
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                />
                {missingCorrectionBody && (
                  <span className="block text-[10px]" style={{ color: 'var(--color-fail)' }}>
                    红字冲正必须填写客观冲正依据后方可确认·留痕。
                  </span>
                )}
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span style={{ color: 'var(--ink-secondary)' }}>发生时间 *</span>
                  <input
                    type="text"
                    aria-label="发生时间"
                    aria-invalid={occurredAtInvalid}
                    value={occurredAt}
                    onChange={(e) => {
                      dirtyFieldsRef.current.add('occurredAt');
                      setOccurredAt(e.target.value);
                    }}
                    disabled={submitting}
                    placeholder="2026-12-18T10:15:00Z"
                    className="w-full px-2.5 py-1.5 text-xs tabular-nums focus:outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: `1px solid ${occurredAtInvalid ? 'var(--color-fail-border)' : 'var(--border-hairline)'}`,
                      borderRadius: 'var(--radius-sm)',
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                  <span
                    className="block text-[10px] leading-snug"
                    style={{ color: occurredAtInvalid ? 'var(--color-fail)' : 'var(--ink-muted)' }}
                  >
                    {occurredAtInvalid
                      ? '格式无效：请填写 YYYY-MM-DD 或带时区时间戳（如 2026-12-18T10:15:00Z / +08:00）'
                      : '支持 YYYY-MM-DD 或 UTC/时区时间戳（如 ...Z / +08:00）'}
                  </span>
                </label>

                <label className="block space-y-1">
                  <span style={{ color: 'var(--ink-secondary)' }}>确认者</span>
                  <input
                    type="text"
                    aria-label="确认者"
                    value={confirmedBy}
                    onChange={(e) => {
                      dirtyFieldsRef.current.add('confirmedBy');
                      setConfirmedBy(e.target.value);
                    }}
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
                  {isStreamingOnBranch && '（当前仍有回复生成中，将暂不清理）'}
                </span>
              </label>
            </div>
          )}

          {/* Yellow-light tuple-bound acknowledgment + inline unverified/stale details */}
          {needsYellowAck && !isPhysicallyLocked && (
            <div
              className="space-y-2 p-3 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--color-unverified-bg)',
                border: '1px solid var(--color-unverified-border)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--color-unverified)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">待知情确认原因</span>
                <button
                  type="button"
                  onClick={onRefreshPreview}
                  className="inline-flex items-center gap-1 text-[11px] underline underline-offset-2"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  重新核验
                </button>
              </div>

              {(report?.claims_stale || unverifiedItems.length > 0) && (
                <ul className="max-h-28 space-y-1 overflow-y-auto pr-1 text-[11px]" data-testid="modal-unverified-reasons">
                  {report?.claims_stale && (
                    <li>• 草稿已有新改动，核验快照已过期。</li>
                  )}
                  {unverifiedItems.map((item) => (
                    <li key={item.spec_id}>
                      • {formatCheckKindLabel(item.kind, item.checker, item.detail)}
                      {item.source_rel_path ? `（${item.source_rel_path}）` : ''}：{item.detail}
                    </li>
                  ))}
                </ul>
              )}

              <label className="flex cursor-pointer items-start gap-2 pt-0.5">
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
              ⚪ 纯临床记录（无机器校验项），免额外打勾可直接确认·留痕。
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
              <span>当前分支仍有活跃生成回复，本次合入后将保留当前草稿分支。</span>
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
