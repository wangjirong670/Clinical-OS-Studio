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

export type RightDrawerTab = 'review' | 'timeline' | 'sources';

export interface RightDrawerProps {
  open: boolean;
  activeTab?: RightDrawerTab;
  onTabChange?: (tab: RightDrawerTab) => void;
  onClose: () => void;
  title?: string;
  width?: number;
  reviewContent?: ReactNode;
  timelineContent?: ReactNode;
  sourcesContent?: ReactNode;
  extraCards?: ReactNode;
  /** 向后兼容旧调用方与 M1 单测：若未传 reviewContent 则渲染 children */
  children?: ReactNode;
  /** 向后兼容旧调用方：可选病例名与分支名 */
  caseName?: string | null;
  branchName?: string | null;
}

const DRAWER_TABS: Array<{ id: RightDrawerTab; label: string }> = [
  { id: 'review', label: '审阅' },
  { id: 'timeline', label: '时间线与账本' },
  { id: 'sources', label: '真源与观察' },
];

const TAB_DEFAULT_TITLES: Record<RightDrawerTab, string> = {
  review: '审阅',
  timeline: '时间线与账本',
  sources: '真源与观察',
};

export function RightDrawer({
  open,
  activeTab,
  onTabChange,
  onClose,
  title,
  width: controlledWidth,
  reviewContent,
  timelineContent,
  sourcesContent,
  extraCards,
  children,
  caseName = null,
  branchName = null,
}: RightDrawerProps) {
  const [internalTab, setInternalTab] = useState<RightDrawerTab>('review');
  const [internalWidth, setInternalWidth] = useState<number>(() => getDrawerWidthPreference());
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const currentWidth =
    typeof controlledWidth === 'number' ? clampDrawerWidth(controlledWidth) : internalWidth;
  const widthRef = useRef(currentWidth);
  widthRef.current = currentWidth;

  const resolvedTab: RightDrawerTab = activeTab ?? internalTab;

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current) return;
      const delta = dragStateRef.current.startX - e.clientX;
      const next = clampDrawerWidth(dragStateRef.current.startWidth + delta);
      setInternalWidth(next);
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

  const handleSelectTab = (tab: RightDrawerTab) => {
    if (activeTab === undefined) {
      setInternalTab(tab);
    }
    onTabChange?.(tab);
  };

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
      setInternalWidth(next);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = setDrawerWidthPreference(widthRef.current - 16);
      setInternalWidth(next);
    }
  };

  const branchLabel = branchName ? formatBranchHumanLabel(branchName) : null;
  const hasTabbedContent =
    activeTab !== undefined ||
    onTabChange !== undefined ||
    timelineContent !== undefined ||
    sourcesContent !== undefined ||
    reviewContent !== undefined;

  const fallbackReview = (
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
  );

  const renderBody = () => {
    if (resolvedTab === 'timeline') {
      return (
        timelineContent ?? (
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
            暂无时间线内容。
          </p>
        )
      );
    }
    if (resolvedTab === 'sources') {
      return (
        sourcesContent ?? (
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-muted)' }}>
            暂无真源与观察内容。
          </p>
        )
      );
    }
    return reviewContent ?? children ?? fallbackReview;
  };

  const headingText = title ?? TAB_DEFAULT_TITLES[resolvedTab];

  return (
    <aside
      aria-label="审阅抽屉"
      className="relative flex h-full shrink-0 flex-col"
      style={{
        width: `${currentWidth}px`,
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
        aria-valuenow={currentWidth}
        tabIndex={0}
        onPointerDown={handleResizePointerDown}
        onKeyDown={handleResizeKeyDown}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize select-none transition-colors hover:bg-[var(--bg-selection)]"
      />

      <header
        className="shrink-0 px-4"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div
          className="flex items-center justify-between gap-2"
          style={{ height: 'var(--topbar-height)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <h2
              className="truncate text-sm font-medium"
              style={{ color: 'var(--ink-primary)' }}
            >
              {headingText}
            </h2>
            {branchLabel && resolvedTab === 'review' && (
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-xs"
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
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--ink-muted)' }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {hasTabbedContent && (
          <nav
            role="tablist"
            aria-label="右抽屉标签页"
            className="flex items-center gap-1 pb-2"
          >
            {DRAWER_TABS.map((tab) => {
              const isActive = resolvedTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => handleSelectTab(tab.id)}
                  className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    backgroundColor: isActive ? 'var(--bg-selection)' : 'transparent',
                    color: isActive ? 'var(--ink-primary)' : 'var(--ink-muted)',
                    boxShadow: isActive ? 'inset 0 -2px 0 var(--accent)' : 'none',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      <div
        className="flex-1 overflow-y-auto"
        style={{ padding: 'var(--space-drawer-pad)' }}
        role="tabpanel"
        aria-label={headingText}
      >
        {renderBody()}
        {extraCards && (
          <div
            data-slot="drawer-extra-cards"
            className="mt-5 space-y-2 pt-4"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            {extraCards}
          </div>
        )}
      </div>
    </aside>
  );
}
