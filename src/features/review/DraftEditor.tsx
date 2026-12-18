import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';

export interface DraftEditorProps {
  filePath: string;
  initialContent: string;
  isStreamingOnBranch: boolean;
  saving: boolean;
  error: string | null;
  onSave: (content: string) => void;
  onCancel: () => void;
}

export function DraftEditor({
  filePath,
  initialContent,
  isStreamingOnBranch,
  saving,
  error,
  onSave,
  onCancel,
}: DraftEditorProps) {
  const [content, setContent] = useState(initialContent);

  return (
    <div className="space-y-2.5 p-3" data-testid={`draft-editor-${filePath}`}>
      {isStreamingOnBranch && (
        <div
          role="status"
          className="flex items-start gap-2 px-3 py-2 text-xs leading-relaxed"
          style={{
            backgroundColor: 'var(--color-unverified-bg)',
            border: '1px solid var(--color-unverified-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-unverified)',
          }}
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前草稿正在由 AI 生成，保存可能发生覆盖。</span>
        </div>
      )}

      <textarea
        aria-label={`编辑草稿 ${filePath}`}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        disabled={saving}
        rows={10}
        className="w-full resize-y p-2.5 text-xs leading-relaxed focus:outline-none disabled:opacity-60"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-sm)',
          fontFamily: 'var(--font-mono)',
          color: 'var(--ink-primary)',
        }}
      />

      {error && (
        <div
          role="alert"
          className="px-2.5 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--color-fail-bg)',
            border: '1px solid var(--color-fail-border)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--color-fail)',
          }}
        >
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-2.5 py-1 text-xs transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
          style={{
            border: '1px solid var(--border-hairline)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--ink-secondary)',
          }}
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => onSave(content)}
          disabled={saving}
          className="px-3 py-1 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--ink-primary)',
            color: 'var(--bg-elevated)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          {saving ? '保存中…' : '保存草稿'}
        </button>
      </div>
    </div>
  );
}
