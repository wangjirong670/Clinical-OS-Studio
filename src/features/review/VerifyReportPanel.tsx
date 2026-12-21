import { AlertTriangle, BookOpen, CheckCircle2, Lock, MinusCircle, ShieldAlert } from 'lucide-react';
import { deriveGateState } from '../../state/gate';
import type { CheckResult, PreviewDetail, VerifyReport } from '../../transport/types';

export interface VerifyReportPanelProps {
  preview: PreviewDetail;
  report: VerifyReport | null | undefined;
  onInspectSource?: (relPath: string, line?: number) => void;
}

function extractAnchorLine(item: CheckResult): number | undefined {
  if (item.context_excerpt) {
    const match = /^\s*>\s*(\d+)\s*[:|]/m.exec(item.context_excerpt);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  if (item.detail) {
    const enMatch = /\bline\s+(\d+)\b/i.exec(item.detail);
    if (enMatch?.[1]) {
      const parsed = Number.parseInt(enMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    const zhMatch = /第\s*(\d+)\s*行/.exec(item.detail);
    if (zhMatch?.[1]) {
      const parsed = Number.parseInt(zhMatch[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

export function formatCheckKindLabel(kind: string, checker?: string, detail?: string): string {
  switch (kind) {
    case 'verify_quote':
      return '原文引文校验';
    case 'calc':
      return '临床算式校验';
    case 'date_diff':
      return '时间窗校验';
    case 'custom': {
      const hint = `${checker ?? ''} ${detail ?? ''}`.toLowerCase();
      if (
        hint.includes('clinical_dose_unit') ||
        hint.includes('weight_dose') ||
        hint.includes('unit_convert') ||
        hint.includes('剂量') ||
        hint.includes('单位')
      ) {
        return '临床剂量与单位核对';
      }
      return checker ? `专项核对（${checker}）` : '临床专项核对';
    }
    default:
      return kind;
  }
}

function ContextExcerptBlock({
  excerpt,
  status,
}: {
  excerpt: string;
  status: CheckResult['status'];
}) {
  const lines = excerpt.split(/\r?\n/);
  const anchorColor =
    status === 'FAIL'
      ? 'var(--color-fail)'
      : status === 'UNVERIFIED'
        ? 'var(--color-unverified)'
        : 'var(--color-pass)';
  const anchorBg =
    status === 'FAIL'
      ? 'var(--color-fail-bg)'
      : status === 'UNVERIFIED'
        ? 'var(--color-unverified-bg)'
        : 'var(--diff-anchor-bg)';

  return (
    <div
      data-testid={status === 'PASS' ? 'pass-context-excerpt' : 'check-context-excerpt'}
      className="mt-2 overflow-x-auto py-1.5 text-[11px] leading-relaxed tabular-nums"
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-sm)',
        fontFamily: 'var(--font-mono)',
      }}
    >
      {lines.map((line, idx) => {
        const isAnchor = /^\s*>/.test(line);
        return (
          <div
            key={idx}
            data-anchor-line={isAnchor ? 'true' : undefined}
            className="whitespace-pre px-2.5 py-0.5"
            style={{
              backgroundColor: isAnchor ? anchorBg : 'transparent',
              color: isAnchor ? anchorColor : 'var(--ink-secondary)',
              fontWeight: isAnchor ? 600 : 400,
              borderLeft: isAnchor ? `2px solid ${anchorColor}` : '2px solid transparent',
            }}
          >
            {line}
          </div>
        );
      })}
    </div>
  );
}

export function CheckResultCard({
  item,
  onInspectSource,
}: {
  item: CheckResult;
  onInspectSource?: (relPath: string, line?: number) => void;
}) {
  const borderColor =
    item.status === 'FAIL'
      ? 'var(--color-fail-border)'
      : item.status === 'UNVERIFIED'
        ? 'var(--color-unverified-border)'
        : 'var(--color-pass-border)';

  const statusColor =
    item.status === 'FAIL'
      ? 'var(--color-fail)'
      : item.status === 'UNVERIFIED'
        ? 'var(--color-unverified)'
        : 'var(--color-pass)';

  const statusLabel =
    item.status === 'FAIL' ? '未通过' : item.status === 'UNVERIFIED' ? '未核验' : '已核对';

  const anchorLine = extractAnchorLine(item);

  return (
    <div
      data-check-status={item.status}
      className="p-3 text-xs"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        border: `1px solid ${borderColor}`,
        borderRadius: 'var(--radius-md)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-medium" style={{ color: statusColor }}>
            {statusLabel}
          </span>
          <span style={{ color: 'var(--ink-secondary)' }}>
            {formatCheckKindLabel(item.kind, item.checker, item.detail)}
          </span>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          {item.source_rel_path && (
            <span
              className="truncate text-[11px]"
              style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-muted)' }}
            >
              {item.source_rel_path}
            </span>
          )}
          {item.source_rel_path && onInspectSource && (
            <button
              type="button"
              onClick={() => onInspectSource(item.source_rel_path!, anchorLine)}
              className="inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-secondary)',
              }}
            >
              <BookOpen className="h-3 w-3" aria-hidden="true" />
              <span>查看真源全文</span>
            </button>
          )}
        </div>
      </div>

      <p
        className="mt-1.5 whitespace-pre-wrap leading-relaxed"
        style={{ color: 'var(--ink-primary)' }}
      >
        {item.detail}
      </p>

      {/* Anti-green-light-blindness: always expand context_excerpt whenever present */}
      {item.context_excerpt && item.context_excerpt.trim().length > 0 && (
        <ContextExcerptBlock excerpt={item.context_excerpt} status={item.status} />
      )}
    </div>
  );
}

export function VerifyReportPanel({ preview, report, onInspectSource }: VerifyReportPanelProps) {
  const gate = deriveGateState(report);
  const results = Array.isArray(report?.results) ? report.results : [];

  const failItems = results.filter((r) => r.status === 'FAIL');
  const unverifiedItems = results.filter((r) => r.status === 'UNVERIFIED');
  const passItems = results.filter((r) => r.status === 'PASS');

  return (
    <div className="space-y-3">
      {preview.has_conflicts && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-fail)',
          }}
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">检测到合并冲突</p>
            {preview.conflict_paths.length > 0 && (
              <p style={{ fontFamily: 'var(--font-mono)' }}>
                {preview.conflict_paths.join(', ')}
              </p>
            )}
          </div>
        </div>
      )}

      {gate.state === 'LOCKED_UNKNOWN' && (
        <div
          role="alert"
          data-gate-panel="LOCKED_UNKNOWN"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-selection)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--ink-primary)',
          }}
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--ink-secondary)' }} aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">校验报告缺失或状态异常，已物理锁死合入</p>
            <p style={{ color: 'var(--ink-secondary)' }}>
              {gate.reason ?? '后端未返回可验证的完整校验报告，系统禁止放行。'}
            </p>
          </div>
        </div>
      )}

      {gate.state === 'FAIL' && (
        <div
          role="alert"
          data-gate-panel="FAIL"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-fail)',
          }}
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">红灯阻断：存在确定性校验失败项，已物理锁死合入（无绕过入口）</p>
            <p className="tabular-nums">
              失败 {report?.fail_count ?? failItems.length} 项 · 请先修正草稿后重新核验。
            </p>
          </div>
        </div>
      )}

      {gate.state === 'UNVERIFIED' && (
        <div
          role="status"
          data-gate-panel="UNVERIFIED"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-unverified-bg)',
            border: '1px solid var(--color-unverified-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-unverified)',
          }}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">存在待核验或过期项，不可静默放行</p>
            {report?.claims_stale && (
              <p>
                草稿已有新改动，核验快照已过期，合入前请重新核验或由医生知情确认。
              </p>
            )}
            {(report?.unverified_count ?? 0) > 0 && (
              <p className="tabular-nums">
                未核验 {report?.unverified_count} 项（如缺失只读真源或文件校验摘要发生变动）。
              </p>
            )}
          </div>
        </div>
      )}

      {gate.state === 'PURE_CLINICAL' && (
        <div
          role="status"
          data-gate-panel="PURE_CLINICAL"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-pure-bg)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-pure)',
          }}
        >
          <MinusCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
              纯临床记录（无机器校验项）
            </p>
            <p>不含机器引文或算式校验项，属纯临床记录，确认时免额外勾选。</p>
          </div>
        </div>
      )}

      {gate.state === 'PASS' && (
        <div
          role="status"
          data-gate-panel="PASS"
          className="flex items-start gap-2.5 p-3 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-pass-bg)',
            border: '1px solid var(--color-pass-border)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--color-pass)',
          }}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium tabular-nums">
              确定性核验通过（{report?.pass_count ?? passItems.length} 项）
            </p>
            <p>以下已默认展开原文前后上下文，供直接核对原貌。</p>
          </div>
        </div>
      )}

      {(failItems.length > 0 || unverifiedItems.length > 0 || passItems.length > 0) && (
        <div className="space-y-2">
          {failItems.map((item) => (
            <CheckResultCard
              key={`fail-${item.spec_id}`}
              item={item}
              onInspectSource={onInspectSource}
            />
          ))}
          {unverifiedItems.map((item) => (
            <CheckResultCard
              key={`unverified-${item.spec_id}`}
              item={item}
              onInspectSource={onInspectSource}
            />
          ))}
          {passItems.map((item) => (
            <CheckResultCard
              key={`pass-${item.spec_id}`}
              item={item}
              onInspectSource={onInspectSource}
            />
          ))}
        </div>
      )}
    </div>
  );
}
