import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { SystemReceiptMessage as SystemReceiptMessageModel } from '../../state/types';
import type { ClinicalKind } from '../../transport/types';

export interface SystemReceiptMessageProps {
  message: SystemReceiptMessageModel;
}

function formatClinicalKindLabel(kind: ClinicalKind): string {
  switch (kind) {
    case 'visit':
      return '病程记录';
    case 'estimate-change':
      return '评估变更';
    case 'correction':
      return '红字冲正';
  }
}

export function SystemReceiptMessage({ message }: SystemReceiptMessageProps) {
  const [auditOpen, setAuditOpen] = useState(false);

  return (
    <div
      data-testid="system-receipt-card"
      className="space-y-2 px-3.5 py-2.5 text-xs"
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-hairline)',
        borderRadius: 'var(--radius-md)',
        color: 'var(--ink-secondary)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--bg-selection)',
              color: 'var(--ink-primary)',
            }}
          >
            <Check className="h-2.5 w-2.5" aria-hidden="true" />
          </span>
          <span className="font-medium" style={{ color: 'var(--ink-primary)' }}>
            已确认·留痕
          </span>
          <span
            className="rounded px-1.5 py-0.5 text-[11px]"
            style={{
              backgroundColor: 'var(--bg-selection)',
              color: 'var(--ink-secondary)',
            }}
          >
            {formatClinicalKindLabel(message.clinicalKind)}
          </span>
          <span className="truncate font-medium" style={{ color: 'var(--ink-primary)' }}>
            {message.subject}
          </span>
        </div>

        <button
          type="button"
          aria-expanded={auditOpen}
          onClick={() => setAuditOpen((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] transition-colors hover:text-[var(--ink-primary)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          {auditOpen ? (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          )}
          <span>审计凭证</span>
        </button>
      </div>

      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums"
        style={{ color: 'var(--ink-muted)' }}
      >
        <span>发生时间：{message.occurredAt}</span>
        {message.confirmedBy && <span>确认者：{message.confirmedBy}</span>}
      </div>

      {auditOpen && (
        <dl
          data-testid="audit-credentials-panel"
          className="grid grid-cols-1 gap-1 pt-2 text-[11px] tabular-nums"
          style={{
            borderTop: '1px solid var(--border-subtle)',
            fontFamily: 'var(--font-mono)',
            color: 'var(--ink-secondary)',
          }}
        >
          <div className="flex flex-wrap gap-2">
            <dt style={{ color: 'var(--ink-muted)' }}>merge_commit_oid:</dt>
            <dd className="break-all">{message.mergeCommitOid}</dd>
          </div>
          {message.mergedBranchOid && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>merged_branch_oid:</dt>
              <dd className="break-all">{message.mergedBranchOid}</dd>
            </div>
          )}
          {message.previousMainOid && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>previous_main_oid:</dt>
              <dd className="break-all">{message.previousMainOid}</dd>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <dt style={{ color: 'var(--ink-muted)' }}>report_sha256:</dt>
            <dd className="break-all">{message.reportSha256}</dd>
          </div>
          {message.confirmedAt && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>Confirmed-At:</dt>
              <dd className="break-all">{message.confirmedAt}</dd>
            </div>
          )}
          {message.verifiedSummary && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>Verified-Summary:</dt>
              <dd className="break-all">{message.verifiedSummary}</dd>
            </div>
          )}
          {message.correctsCommit && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>Corrects-Commit:</dt>
              <dd className="break-all">{message.correctsCommit}</dd>
            </div>
          )}
          {message.sessionRef && (
            <div className="flex flex-wrap gap-2">
              <dt style={{ color: 'var(--ink-muted)' }}>Session-Ref:</dt>
              <dd className="break-all">{message.sessionRef}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
