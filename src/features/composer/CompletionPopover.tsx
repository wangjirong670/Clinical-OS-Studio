import { AtSign, Slash } from 'lucide-react';
import {
  MAX_COMPLETION_ITEMS,
  type CompletionItem,
  type CompletionKind,
} from './useCompletionCatalog';

export interface CompletionPopoverProps {
  kind: CompletionKind;
  items: CompletionItem[];
  totalMatches: number;
  activeIndex: number;
  loading?: boolean;
  onSelect: (item: CompletionItem) => void;
  onHoverIndex: (index: number) => void;
}

export function CompletionPopover({
  kind,
  items,
  totalMatches,
  activeIndex,
  loading = false,
  onSelect,
  onHoverIndex,
}: CompletionPopoverProps) {
  const isTruncated = totalMatches > MAX_COMPLETION_ITEMS;

  return (
    <div
      role="listbox"
      aria-label={kind === 'mention' ? '路径引用补全' : '命令与专科技能补全'}
      className="mb-2 overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        border: '1px solid var(--border-hairline)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-popover)',
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderBottom: '1px solid var(--border-subtle)',
          color: 'var(--ink-muted)',
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          {kind === 'mention' ? (
            <>
              <AtSign className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>插入路径引用文本（供模型按需调工具查阅）</span>
            </>
          ) : (
            <>
              <Slash className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>内置命令与专科插件技能</span>
            </>
          )}
        </span>

        {isTruncated && (
          <span className="shrink-0 tabular-nums">
            显示前 {MAX_COMPLETION_ITEMS} / 共 {totalMatches} 项，继续输入缩小范围
          </span>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="px-3 py-2.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
          正在加载列表…
        </div>
      ) : items.length === 0 ? (
        <div className="px-3 py-2.5 text-xs" style={{ color: 'var(--ink-muted)' }}>
          {kind === 'mention' ? '暂无匹配的路径引用' : '暂无匹配的命令或技能'}
        </div>
      ) : (
        <ul className="max-h-60 overflow-y-auto p-1">
          {items.map((item, idx) => {
            const selected = idx === activeIndex;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(e) => {
                    // Prevent textarea blur before selection completes
                    e.preventDefault();
                    onSelect(item);
                  }}
                  onMouseEnter={() => onHoverIndex(idx)}
                  className="flex w-full items-center justify-between gap-3 px-2.5 py-1.5 text-left text-xs transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--bg-selection)' : 'transparent',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <span
                    className="min-w-0 truncate font-medium"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  >
                    {item.label}
                  </span>

                  <span
                    className="shrink-0 truncate text-[11px]"
                    style={{ color: 'var(--ink-muted)' }}
                  >
                    {item.kind === 'mention'
                      ? item.detail
                      : item.source === 'builtin'
                        ? `内置 · ${item.description}`
                        : item.pluginName
                          ? `${item.pluginName} · ${item.description}`
                          : item.description}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
