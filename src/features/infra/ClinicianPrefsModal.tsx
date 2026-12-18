import { AlertTriangle, Check, FileText } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  getClinicianInstructions,
  updateClinicianInstructions,
} from '../../transport/system';
import type { ClinicianInstructionsView } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface ClinicianPrefsPanelProps {
  active?: boolean;
  baseUrl: string;
  caseId?: string | null;
  branch?: string | null;
  sessionId?: string | null;
  showSaveButton?: boolean;
}

export interface ClinicianPrefsModalProps {
  open: boolean;
  baseUrl: string;
  caseId?: string | null;
  branch?: string | null;
  sessionId?: string | null;
  onClose: () => void;
}

export function ClinicianPrefsPanel({
  active = true,
  baseUrl,
  caseId,
  branch,
  sessionId,
  showSaveButton = true,
}: ClinicianPrefsPanelProps) {
  const [view, setView] = useState<ClinicianInstructionsView | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [requiresNewSession, setRequiresNewSession] = useState(false);

  const loadInstructions = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSaveMessage(null);
    setRequiresNewSession(false);
    try {
      const res = await getClinicianInstructions(
        {
          caseId: caseId ?? undefined,
          branch: branch ?? undefined,
          sessionId: sessionId ?? undefined,
        },
        baseUrl,
      );
      setView(res);
      setDraft(res.content ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取个人偏好失败');
    } finally {
      setLoading(false);
    }
  }, [baseUrl, branch, caseId, sessionId]);

  useEffect(() => {
    if (active) {
      void loadInstructions();
    }
  }, [active, loadInstructions]);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSaveMessage(null);
    setRequiresNewSession(false);
    try {
      const res = await updateClinicianInstructions(draft, baseUrl);
      setRequiresNewSession(res.requires_new_session);
      setSaveMessage(
        res.requires_new_session
          ? '已保存，将在新开对话中生效（当前会话保持原快照不变）'
          : '个人偏好已保存。',
      );
      setView((prev) =>
        prev
          ? { ...prev, path: res.path, exists: res.exists, content: draft }
          : {
              path: res.path,
              exists: res.exists,
              content: draft,
              clinician_instructions_loaded: false,
              clinician_instructions_snapshot_taken: false,
            },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存个人偏好失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="infra-panel-stack">
      <div className="infra-banner infra-banner--error" role="alert">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          <strong>隐私与边界红线：</strong>
          此处仅记录个人书写与协作偏好，严禁写入任何具体患者事实、姓名、检验数值或诊疗经过。
        </span>
      </div>

      {view && (
        <section className="infra-section" aria-label="当前会话快照状态">
          <div className="infra-list-row">
            <span className="infra-section-title flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              当前会话加载状态
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`infra-chip${view.clinician_instructions_loaded ? ' infra-chip--pass' : ''}`}>
                {view.clinician_instructions_loaded ? '已加载' : '未加载'}
              </span>
              <span className="infra-chip">
                {view.clinician_instructions_snapshot_taken ? '已固定快照' : '尚未生成快照'}
              </span>
            </div>
          </div>
          {view.path && <p className="infra-muted infra-mono">{view.path}</p>}
          {view.read_error && (
            <div className="infra-banner infra-banner--warn">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>读取提示：{view.read_error}</span>
            </div>
          )}
        </section>
      )}

      <div className="infra-field">
        <label htmlFor="clinician-prefs-editor" className="infra-label">
          偏好内容（Markdown）
        </label>
        <textarea
          id="clinician-prefs-editor"
          className="infra-textarea infra-textarea--mono"
          disabled={loading || saving}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setSaveMessage(null);
          }}
          placeholder={
            loading
              ? '正在读取…'
              : '例如：\n- 病程记录优先采用简洁分点格式\n- 涉及剂量核对时主动列出计算式与单位'
          }
        />
      </div>

      {error && (
        <div className="infra-banner infra-banner--error" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {saveMessage && (
        <div
          className={`infra-banner ${requiresNewSession ? 'infra-banner--warn' : 'infra-banner--pass'}`}
          role="status"
        >
          {requiresNewSession ? (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{saveMessage}</span>
        </div>
      )}

      {showSaveButton && (
        <div className="flex justify-end">
          <button
            type="button"
            className="infra-btn infra-btn--primary"
            disabled={loading || saving}
            onClick={() => void handleSave()}
          >
            {saving ? '保存中…' : '保存偏好'}
          </button>
        </div>
      )}
    </div>
  );
}

export function ClinicianPrefsModal({
  open,
  baseUrl,
  caseId,
  branch,
  sessionId,
  onClose,
}: ClinicianPrefsModalProps) {
  return (
    <InfraModal
      open={open}
      title="个人临床偏好"
      subtitle="自由 Markdown（CLINICIAN.md），仅影响书写风格与协作习惯"
      wide
      onClose={onClose}
      footer={
        <button type="button" className="infra-btn infra-btn--secondary" onClick={onClose}>
          关闭
        </button>
      }
    >
      <ClinicianPrefsPanel
        active={open}
        baseUrl={baseUrl}
        caseId={caseId}
        branch={branch}
        sessionId={sessionId}
      />
    </InfraModal>
  );
}
