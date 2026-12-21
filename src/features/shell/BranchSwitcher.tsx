import { Check, ChevronDown, GitBranch, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatBranchHumanLabel } from '../../state/branching';
import type { BranchInfo } from '../../transport/types';

export interface BranchSwitcherProps {
  activeBranch: string;
  branches: BranchInfo[];
  hasMultipleWorkBranches?: boolean;
  readOnly?: boolean;
  onSelectBranch: (branchName: string) => void;
  onCreateWorkBranch: (customName?: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteWorkBranch?: (branchName: string) => Promise<{ ok: boolean; error?: string }>;
}

export function BranchSwitcher({
  activeBranch,
  branches,
  hasMultipleWorkBranches = false,
  readOnly = false,
  onSelectBranch,
  onCreateWorkBranch,
  onDeleteWorkBranch,
}: BranchSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [creating, setCreating] = useState(false);
  const [confirmDeleteBranch, setConfirmDeleteBranch] = useState<string | null>(null);
  const [deletingBranch, setDeletingBranch] = useState<string | null>(null);
  const [showInternalNames, setShowInternalNames] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteBranch(null);
      setError(null);
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const sortedBranches = [...branches].sort((a, b) => {
    const aMain = a.is_main || a.name === 'main';
    const bMain = b.is_main || b.name === 'main';
    if (aMain !== bMain) return aMain ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  const handleCreate = async (e?: FormEvent) => {
    e?.preventDefault();
    if (readOnly || creating) return;
    setCreating(true);
    setError(null);
    const res = await onCreateWorkBranch(customName.trim() || undefined);
    setCreating(false);
    if (res.ok) {
      setCustomName('');
      setOpen(false);
    } else {
      setError(res.error ?? '创建草稿失败');
    }
  };

  const handleConfirmDelete = async (branchName: string) => {
    if (readOnly || !onDeleteWorkBranch || deletingBranch) return;
    setDeletingBranch(branchName);
    setError(null);
    const res = await onDeleteWorkBranch(branchName);
    setDeletingBranch(null);
    if (res.ok) {
      setConfirmDeleteBranch(null);
    } else {
      setError(res.error ?? '删除草稿失败');
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={activeBranch}
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors hover:bg-[var(--bg-selection)]"
        style={{
          backgroundColor: 'var(--bg-hover)',
          color: 'var(--ink-secondary)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{formatBranchHumanLabel(activeBranch)}</span>
        {hasMultipleWorkBranches && (
          <span
            className="tabular-nums text-[11px]"
            style={{ color: 'var(--ink-muted)' }}
          >
            ({branches.filter((b) => !b.is_main && b.name !== 'main').length})
          </span>
        )}
        <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="草稿分支切换"
          className="absolute left-0 top-full z-30 mt-1.5 w-72 p-2"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-popover)',
          }}
        >
          <div className="mb-1.5 flex items-center justify-between px-2 py-1">
            <p className="text-xs font-medium" style={{ color: 'var(--ink-primary)' }}>
              切换草稿或正式病历
            </p>
            <button
              type="button"
              onClick={() => setShowInternalNames((v) => !v)}
              className="text-[10px] transition-colors hover:text-[var(--ink-primary)]"
              style={{ color: 'var(--ink-muted)' }}
            >
              {showInternalNames ? '隐藏代号' : '高级'}
            </button>
          </div>

          <ul className="max-h-52 space-y-0.5 overflow-y-auto">
            {sortedBranches.map((branch) => {
              const isSelected = branch.name === activeBranch;
              const isMain = Boolean(branch.is_main || branch.name === 'main');
              const isConfirmingDelete = confirmDeleteBranch === branch.name;
              const isDeletingThis = deletingBranch === branch.name;

              return (
                <li key={branch.name} className="space-y-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title={branch.name}
                      onClick={() => {
                        onSelectBranch(branch.name);
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-1.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
                      style={{
                        backgroundColor: isSelected ? 'var(--bg-selection)' : 'transparent',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      <div className="min-w-0">
                        <p
                          className="truncate text-xs font-medium"
                          style={{ color: 'var(--ink-primary)' }}
                        >
                          {formatBranchHumanLabel(branch.name)}
                        </p>
                        {showInternalNames && (
                          <p
                            className="truncate text-[10px]"
                            style={{
                              color: 'var(--ink-muted)',
                              fontFamily: 'var(--font-mono)',
                            }}
                          >
                            {branch.name}
                          </p>
                        )}
                      </div>
                      {isSelected && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--ink-primary)' }}
                          aria-hidden="true"
                        />
                      )}
                    </button>

                    {!isMain && !readOnly && onDeleteWorkBranch && (
                      <button
                        type="button"
                        aria-label={`删除草稿 ${formatBranchHumanLabel(branch.name)}`}
                        title="删除废弃草稿"
                        disabled={isDeletingThis}
                        onClick={() =>
                          setConfirmDeleteBranch(isConfirmingDelete ? null : branch.name)
                        }
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--color-fail-bg)] disabled:opacity-40"
                        style={{ color: 'var(--ink-muted)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {isConfirmingDelete && !isMain && (
                    <div
                      className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: 'var(--color-fail-bg)',
                        border: '1px solid var(--color-fail-border)',
                        borderRadius: 'var(--radius-sm)',
                        color: 'var(--color-fail)',
                      }}
                    >
                      <span className="truncate">确认删除该废弃草稿？</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeletingThis}
                          onClick={() => setConfirmDeleteBranch(null)}
                          className="px-1.5 py-0.5 text-[11px]"
                          style={{ color: 'var(--ink-secondary)' }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={isDeletingThis}
                          onClick={() => void handleConfirmDelete(branch.name)}
                          className="px-2 py-0.5 text-[11px] font-medium disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--color-fail)',
                            color: 'var(--bg-elevated)',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          {isDeletingThis ? '删除中…' : '确认删除'}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <div
            className="mt-2 space-y-2 pt-2"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            {readOnly ? (
              <p className="px-1 py-1 text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                该病例已归档（只读模式），取消归档后可新建或删除草稿。
              </p>
            ) : (
              <>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => void handleCreate()}
                  className="flex w-full items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {creating ? '正在创建…' : '新建草稿'}
                </button>

                <form onSubmit={(e) => void handleCreate(e)} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="可选：自定义草稿名"
                    className="min-w-0 flex-1 px-2 py-1 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                  {customName.trim().length > 0 && (
                    <button
                      type="submit"
                      disabled={creating}
                      className="shrink-0 px-2 py-1 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--ink-primary)',
                        color: 'var(--bg-elevated)',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      创建
                    </button>
                  )}
                </form>
              </>
            )}

            {error && (
              <p className="px-1 text-xs" style={{ color: 'var(--color-fail)' }}>
                {error}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
