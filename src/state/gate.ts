import type { PreviewResponse } from '../transport/types';

export type GateState =
  | 'LOCKED_UNKNOWN'
  | 'FAIL'
  | 'UNVERIFIED'
  | 'PURE_CLINICAL'
  | 'PASS';

export interface GateDerivation {
  state: GateState;
  canMerge: boolean;
  requiresAck: boolean;
  reason?: string;
}

export interface AckBinding {
  branchHead: string;
  mainHead: string;
  reportSha256: string;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Pure zero-IO five-state gate derivation.
 * Any missing, malformed, or internally contradictory VerifyReport falls back to LOCKED_UNKNOWN
 * (physically blocking merge with no status light).
 */
export function deriveGateState(report: unknown): GateDerivation {
  if (typeof report !== 'object' || report === null || Array.isArray(report)) {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Missing or malformed verification report',
    };
  }

  const rec = report as Record<string, unknown>;
  const passCount = rec.pass_count;
  const unverifiedCount = rec.unverified_count;
  const failCount = rec.fail_count;
  const claimsStale = rec.claims_stale;
  const overallStatus = rec.overall_status;
  const reportSha = rec.report_sha256;
  const branchHead = rec.branch_head;

  if (
    !isNonNegativeInt(passCount) ||
    !isNonNegativeInt(unverifiedCount) ||
    !isNonNegativeInt(failCount)
  ) {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Invalid or missing verification counts',
    };
  }

  if (typeof claimsStale !== 'boolean') {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Missing or non-boolean claims_stale flag',
    };
  }

  if (overallStatus !== 'PASS' && overallStatus !== 'UNVERIFIED' && overallStatus !== 'FAIL') {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Invalid or missing overall_status',
    };
  }

  if (!isNonEmptyString(reportSha) || !isNonEmptyString(branchHead)) {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Missing report_sha256 or branch_head',
    };
  }

  // Consistency enforcement: overall_status MUST match counts and claims_stale.
  if (failCount > 0) {
    if (overallStatus !== 'FAIL') {
      return {
        state: 'LOCKED_UNKNOWN',
        canMerge: false,
        requiresAck: false,
        reason: 'Contradictory report: fail_count > 0 without overall_status === FAIL',
      };
    }
    return { state: 'FAIL', canMerge: false, requiresAck: false };
  }

  if (unverifiedCount > 0 || claimsStale === true) {
    if (overallStatus !== 'UNVERIFIED') {
      return {
        state: 'LOCKED_UNKNOWN',
        canMerge: false,
        requiresAck: false,
        reason:
          'Contradictory report: unverified_count > 0 or claims_stale without overall_status === UNVERIFIED',
      };
    }
    return { state: 'UNVERIFIED', canMerge: false, requiresAck: true };
  }

  if (passCount === 0 && unverifiedCount === 0 && failCount === 0 && claimsStale === false) {
    if (overallStatus !== 'UNVERIFIED') {
      return {
        state: 'LOCKED_UNKNOWN',
        canMerge: false,
        requiresAck: false,
        reason: 'Contradictory report: 0/0/0 pure clinical record must have overall_status === UNVERIFIED',
      };
    }
    return { state: 'PURE_CLINICAL', canMerge: true, requiresAck: false };
  }

  // passCount > 0 && unverifiedCount === 0 && failCount === 0 && claimsStale === false
  if (overallStatus !== 'PASS') {
    return {
      state: 'LOCKED_UNKNOWN',
      canMerge: false,
      requiresAck: false,
      reason: 'Contradictory report: all-pass counts without overall_status === PASS',
    };
  }

  return { state: 'PASS', canMerge: true, requiresAck: false };
}

/**
 * Extracts the authoritative ack-binding tuple strictly from backend preview fields.
 * Never synthesizes missing fields on the frontend.
 */
export function extractAckBinding(
  previewResponse: PreviewResponse | null | undefined,
): AckBinding | null {
  if (!previewResponse?.preview) return null;
  const branchHead = previewResponse.preview.branch_head;
  const mainHead = previewResponse.preview.main_head;
  const report = previewResponse.report ?? previewResponse.preview.verify_report;
  const reportSha256 = report?.report_sha256;

  if (
    !isNonEmptyString(branchHead) ||
    !isNonEmptyString(mainHead) ||
    !isNonEmptyString(reportSha256)
  ) {
    return null;
  }

  return {
    branchHead,
    mainHead,
    reportSha256,
  };
}

export function isAckValid(
  ack: AckBinding | null | undefined,
  current: AckBinding | null | undefined,
): boolean {
  if (!ack || !current) return false;
  if (
    !isNonEmptyString(ack.branchHead) ||
    !isNonEmptyString(ack.mainHead) ||
    !isNonEmptyString(ack.reportSha256)
  ) {
    return false;
  }
  return (
    ack.branchHead === current.branchHead &&
    ack.mainHead === current.mainHead &&
    ack.reportSha256 === current.reportSha256
  );
}
