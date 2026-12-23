import { AlertTriangle, Check, FolderOpen, Lock, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { isTempMountAlias } from '../../state/tempMounts';
import { addSourceMount, listSourceMounts, removeSourceMount } from '../../transport/sources';
import type { MountEntry, MountsResponse } from '../../transport/types';
import { InfraModal } from './InfraModal';

export interface SourcesMountsModalProps {
  open: boolean;
  baseUrl: string;
  locked?: boolean;
  /** Optional native directory picker hook for M3 Tauri shell integration. */
  onPickDirectory?: () => Promise<string | null>;
  onMountsChanged?: () => Promise<void> | void;
  onClose: () => void;
}

export function SourcesMountsModal({
  open,
  baseUrl,
  locked = false,
  onPickDirectory,
  onMountsChanged,
  onClose,
}: SourcesMountsModalProps) {
  const [mounts, setMounts] = useState<MountsResponse['mounts'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dirPath, setDirPath] = useState('');
  const [alias, setAlias] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [removingAlias, setRemovingAlias] = useState<string | null>(null);

  const loadMounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listSourceMounts(baseUrl);
      setMounts(res.mounts);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载知识库挂载列表失败');
    } finally {
      setLoading(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    if (open) {
      setNotice(null);
      void loadMounts();
    }
  }, [open, loadMounts]);

  const handlePickDirectory = async () => {
    if (!onPickDirectory || locked) return;
    try {
      const picked = await onPickDirectory();
      if (picked) {
        setDirPath(picked);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '打开系统目录选择器失败');
    }
  };

  const handleAddMount = async (e: FormEvent) => {
    e.preventDefault();
    if (locked || submitting) return;
    const trimmedPath = dirPath.trim();
    if (!trimmedPath) {
      setError('请填写本地资料目录的绝对路径');
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await addSourceMount(
        {
          path: trimmedPath,
          alias: alias.trim() || undefined,
        },
        baseUrl,
      );
      setMounts(res.mounts);
      setDirPath('');
      setAlias('');
      setNotice(`已挂载只读资料目录「${res.mount.alias}」。`);
      await onMountsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '挂载资料目录失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMount = async (targetAlias: string) => {
    if (locked || removingAlias) return;
    setRemovingAlias(targetAlias);
    setError(null);
    setNotice(null);
    try {
      const res = await removeSourceMount(targetAlias, baseUrl);
      setMounts(res.mounts);
      setNotice(`已卸载资料目录「${targetAlias}」。`);
      await onMountsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '卸载资料目录失败');
    } finally {
      setRemovingAlias(null);
    }
  };

  const renderMountRow = (entry: MountEntry, options: { removable?: boolean; badge: string }) => (
    <li key={`${options.badge}-${entry.alias}-${entry.path}`} className="infra-list-item">
      <div className="infra-list-row">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold infra-mono" style={{ color: 'var(--ink-primary)' }}>
            {entry.alias}
          </span>
          <span className="infra-chip">{options.badge}</span>
          <span className={`infra-chip${entry.available ? '' : ' infra-chip--warn'}`}>
            {entry.available ? `${entry.file_count} 文件` : '目录不可达'}
          </span>
        </div>
        {options.removable && (
          <button
            type="button"
            className="infra-btn infra-btn--danger"
            disabled={locked || removingAlias === entry.alias}
            aria-label={`卸载 ${entry.alias}`}
            onClick={() => void handleRemoveMount(entry.alias)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {removingAlias === entry.alias ? '卸载中…' : '卸载'}
          </button>
        )}
      </div>
      <p className="infra-muted infra-mono">{entry.path}</p>
    </li>
  );

  return (
    <InfraModal
      open={open}
      title="知识库挂载"
      subtitle="管理只读临床指南、教材与参考资料目录"
      wide
      onClose={onClose}
      footer={
        <button type="button" className="infra-btn infra-btn--primary" onClick={onClose}>
          关闭
        </button>
      }
    >
      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>资料目录挂载已由机构策略锁定，仅供只读查看，不可新增或卸载。</span>
        </div>
      )}

      {error && (
        <div className="infra-banner infra-banner--error" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      <section className="infra-section" aria-label="新增资料目录挂载">
        <h3 className="infra-section-title">挂载新资料目录</h3>
        <form onSubmit={(e) => void handleAddMount(e)} className="flex flex-col gap-2.5">
          <div className="infra-field">
            <div className="infra-list-row">
              <label htmlFor="mount-dir-path" className="infra-label">
                本地目录绝对路径
              </label>
              {onPickDirectory && (
                <button
                  type="button"
                  className="infra-btn infra-btn--secondary"
                  disabled={locked}
                  onClick={() => void handlePickDirectory()}
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  选择目录
                </button>
              )}
            </div>
            <input
              id="mount-dir-path"
              type="text"
              className="infra-input infra-input--mono"
              disabled={locked || submitting}
              value={dirPath}
              onChange={(e) => setDirPath(e.target.value)}
              placeholder="例如 D:\Guidelines\Cardiology 或 /data/guidelines"
            />
          </div>

          <div className="infra-field">
            <label htmlFor="mount-alias" className="infra-label">
              别名（可选）
            </label>
            <input
              id="mount-alias"
              type="text"
              className="infra-input infra-input--mono"
              disabled={locked || submitting}
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="例如 cardiology（留空自动生成）"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="infra-btn infra-btn--primary"
              disabled={locked || submitting}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {submitting ? '挂载中…' : '挂载目录'}
            </button>
          </div>
        </form>
      </section>

      <section className="infra-section" aria-label="已挂载资料目录">
        <h3 className="infra-section-title">当前挂载清单</h3>
        {loading && !mounts ? (
          <p className="infra-section-desc">正在读取挂载清单…</p>
        ) : !mounts ||
          (!mounts.primary &&
            mounts.saved_mounts.length === 0 &&
            mounts.plugin_mounts.length === 0) ? (
          <p className="infra-section-desc">尚未挂载任何只读资料目录。</p>
        ) : (() => {
          const permanentSaved = mounts.saved_mounts.filter((m) => !isTempMountAlias(m.alias));
          const tempSaved = mounts.saved_mounts.filter((m) => isTempMountAlias(m.alias));
          const hasPermanent =
            Boolean(mounts.primary) || permanentSaved.length > 0 || mounts.plugin_mounts.length > 0;
          return (
            <div className="flex flex-col gap-3">
              {hasPermanent && (
                <div className="flex flex-col gap-1.5" aria-label="常驻知识库">
                  <p className="text-[11px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    常驻知识库
                  </p>
                  <ul className="infra-list">
                    {mounts.primary && renderMountRow(mounts.primary, { badge: '主源' })}
                    {permanentSaved.map((entry) =>
                      renderMountRow(entry, { removable: true, badge: '自定义挂载' }),
                    )}
                    {mounts.plugin_mounts.map((entry) =>
                      renderMountRow(entry, { badge: '插件自带' }),
                    )}
                  </ul>
                </div>
              )}
              {tempSaved.length > 0 && (
                <div className="flex flex-col gap-1.5" aria-label="临时会话挂载">
                  <p className="text-[11px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    临时会话挂载
                  </p>
                  <ul className="infra-list">
                    {tempSaved.map((entry) =>
                      renderMountRow(entry, { removable: true, badge: '临时' }),
                    )}
                  </ul>
                </div>
              )}
            </div>
          );
        })()}
      </section>
    </InfraModal>
  );
}
