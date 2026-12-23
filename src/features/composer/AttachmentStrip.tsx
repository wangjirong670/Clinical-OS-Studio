import { AlertCircle, FileText, FolderOpen, Image as ImageIcon, Loader2, RotateCw, X } from 'lucide-react';
import { TEMP_MOUNT_TOOLTIP, type PendingTempMount } from '../../state/tempMounts';
import type { PendingAttachment } from '../../state/types';
import { getAttachmentUrl } from '../../transport/attachments';

export interface AttachmentStripProps {
  baseUrl: string;
  attachments: PendingAttachment[];
  tempMounts?: PendingTempMount[];
  inputModalities?: string[];
  onRetry: (localId: string) => void;
  onRemove: (localId: string) => void;
  onRemoveTempMount?: (alias: string) => void;
}

export function AttachmentStrip({
  baseUrl,
  attachments,
  tempMounts = [],
  onRetry,
  onRemove,
  onRemoveTempMount,
}: AttachmentStripProps) {
  if (attachments.length === 0 && tempMounts.length === 0) {
    return null;
  }

  return (
    <div
      aria-label="待发送观察附件"
      className="mb-2 space-y-1.5 pb-2"
      style={{ borderBottom: '1px solid var(--border-subtle)' }}
    >
      <div className="flex flex-wrap gap-1.5">
        {tempMounts.map((mount) => (
          <div
            key={`tmp-${mount.alias}`}
            data-testid={`temp-mount-capsule-${mount.alias}`}
            title={`${mount.path}\n${TEMP_MOUNT_TOOLTIP}`}
            className="flex max-w-full items-center gap-1.5 px-2 py-1 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-primary)',
            }}
          >
            <FolderOpen
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--ink-secondary)' }}
              aria-hidden="true"
            />
            <span className="max-w-[160px] truncate font-medium">{mount.displayName}</span>
            <span
              className="shrink-0 rounded px-1 py-0.5 text-[10px]"
              style={{
                backgroundColor: 'var(--color-pure-bg)',
                color: 'var(--color-pure)',
              }}
            >
              临时
            </span>
            {onRemoveTempMount && (
              <button
                type="button"
                onClick={() => onRemoveTempMount(mount.alias)}
                aria-label={`移除临时目录 ${mount.displayName}`}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        {attachments.map((item) => {
          const isError = item.status === 'error';
          const isUploading = item.status === 'uploading';
          const isImageReady =
            item.status === 'ready' && item.kind === 'image' && item.pointer?.id;

          return (
            <div
              key={item.localId}
              className="flex max-w-full items-center gap-2 px-2 py-1 text-xs"
              style={{
                backgroundColor: isError ? 'var(--color-fail-bg)' : 'var(--bg-surface)',
                border: `1px solid ${isError ? 'var(--color-fail-border)' : 'var(--border-hairline)'}`,
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-primary)',
              }}
            >
              {isImageReady ? (
                <img
                  src={getAttachmentUrl(item.pointer!.id, baseUrl)}
                  alt={item.filename}
                  className="h-6 w-6 shrink-0 rounded object-cover"
                  style={{ border: '1px solid var(--border-subtle)' }}
                />
              ) : isUploading ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin"
                  style={{ color: 'var(--ink-muted)' }}
                  aria-hidden="true"
                />
              ) : isError ? (
                <AlertCircle
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--color-fail)' }}
                  aria-hidden="true"
                />
              ) : item.kind === 'image' ? (
                <ImageIcon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--ink-secondary)' }}
                  aria-hidden="true"
                />
              ) : (
                <FileText
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--ink-secondary)' }}
                  aria-hidden="true"
                />
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="max-w-[160px] truncate font-medium">
                    {item.filename}
                  </span>
                  <span
                    className="shrink-0 rounded px-1 py-0.5 text-[10px]"
                    style={{
                      backgroundColor: 'var(--color-pure-bg)',
                      color: 'var(--color-pure)',
                    }}
                  >
                    仅作观察参考 · 非绿灯
                  </span>
                </div>
                {isUploading && (
                  <p className="text-[10px]" style={{ color: 'var(--ink-muted)' }}>
                    上传中…
                  </p>
                )}
                {isError && (
                  <p className="text-[10px]" style={{ color: 'var(--color-fail)' }}>
                    {item.error ?? '上传失败'}
                  </p>
                )}
              </div>

              {isError && (
                <button
                  type="button"
                  onClick={() => onRetry(item.localId)}
                  aria-label={`重试 ${item.filename}`}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  <RotateCw className="h-3 w-3" aria-hidden="true" />
                  <span>重试</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onRemove(item.localId)}
                aria-label={`移除 ${item.filename}`}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--ink-muted)' }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
