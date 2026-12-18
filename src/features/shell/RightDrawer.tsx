import { X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  clampDrawerWidth,
  getDrawerWidthPreference,
  MAX_DRAWER_WIDTH,
  MIN_DRAWER_WIDTH,
  setDrawerWidthPreference,
} from '../../config/connection';
import { formatBranchHumanLabel } from '../../state/branching';

export interface RightDrawerProps {
  open: boolean;
  caseName: string | null;
  branchName: string | null;
  onClose: () => void;
  children?: ReactNode;
}

export function RightDrawer({
  open,
  caseName,
  branchName,
  onClose,
  children,
}: RightDrawerProps) {
  const [width, setWidth] = useState<number>(() => getDrawerWidthPreference());
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current) return;
      const delta = dragStateRef.current.startX - e.clientX;
      const next = clampDrawerWidth(dragStateRef.current.startWidth + delta);
      setWidth(next);
    };

    const handlePointerUp = () => {
      if (!dragStateRef.current) return;
      dragStateRef.current = null;
      setDrawerWidthPreference(widthRef.current);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  if (!open) {
    return null;
  }

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStateRef.current = {
      startX: e.clientX,
      startWidth: widthRef.current,
    };
  };

  const handleResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = setDrawerWidthPreference(widthRef.current + 16);
      setWidth(next);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = setDrawerWidthPreference(widthRef.current - 16);
      setWidth(next);
    }
  };

  const branchLabel = branchName ? formatBranchHumanLabel(branchName) : null;

  return (
    <aside
      aria-label="审阅抽屉"
      className="relative flex h-full shrink-0 flex-col"
      style={{
        width: `${width}px`,
        backgroundColor: 'var(--bg-surface)',
        borderLeft: '1px solid var(--border-hairline)',
      }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整审阅抽屉宽度"
        aria-valuemin={MIN_DRAWER_WIDTH}
        aria-valuemax={MAX_DRAWER_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={handleResizePointerDown}
        onKeyDown={handleResizeKeyDown}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize select-none transition-colors hover:bg-[var(--bg-selection)]"
      />

      <header
        className="flex h-12 shrink-0 items-center justify-between px-4"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium" style={{ color: 'var(--ink-primary)' }}>
            审阅
          </h2>
          {branchLabel && (
            <span
              className="rounded-full px-2 py-0.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-selection)',
                color: 'var(--ink-secondary)',
              }}
            >
              {branchLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="关闭审阅抽屉"
          className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--ink-muted)' }}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        {children ?? (
          <div
            className="space-y-2 p-4 text-sm"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-md)',
              color: 'var(--ink-secondary)',
            }}
          >
            <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
              {caseName ? `${caseName} · 草稿核对准备就绪` : '审阅面板'}
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
              {branchName === 'main'
                ? '当前处于只读正式病历分支。切换到草稿分支并产生改动后，可在此核对三灯校验、逐文件 Diff 并执行「确认·留痕并合入」。'
                : '选择草稿分支后即可查看差异与确定性三灯校验。'}
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
