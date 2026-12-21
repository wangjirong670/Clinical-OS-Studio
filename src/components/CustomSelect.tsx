import { Check, ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import '../styles/custom-select.css';

export interface CustomSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export type CustomSelectSize = 'sm' | 'md';

export interface CustomSelectProps<T extends string = string> {
  value: T;
  options: ReadonlyArray<CustomSelectOption<T>>;
  onChange: (value: T) => void;
  id?: string;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: CustomSelectSize;
  className?: string;
  menuClassName?: string;
  mono?: boolean;
  maxMenuHeight?: number;
  emptyText?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'data-testid'?: string;
}

type MenuPlacement = 'top' | 'bottom';

interface MenuPosition {
  placement: MenuPlacement;
  style: CSSProperties;
}

const DEFAULT_MAX_MENU_HEIGHT = 260;
const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

function findFirstEnabledIndex<T extends string>(
  options: ReadonlyArray<CustomSelectOption<T>>,
): number {
  return options.findIndex((opt) => !opt.disabled);
}

function findLastEnabledIndex<T extends string>(
  options: ReadonlyArray<CustomSelectOption<T>>,
): number {
  for (let i = options.length - 1; i >= 0; i -= 1) {
    if (!options[i]?.disabled) return i;
  }
  return -1;
}

function findNextEnabledIndex<T extends string>(
  options: ReadonlyArray<CustomSelectOption<T>>,
  startIndex: number,
  step: 1 | -1,
): number {
  const len = options.length;
  if (len === 0) return -1;
  for (let offset = 1; offset <= len; offset += 1) {
    const idx = (startIndex + step * offset + len) % len;
    if (!options[idx]?.disabled) return idx;
  }
  return -1;
}

function computeMenuPosition(
  trigger: HTMLElement,
  optionCount: number,
  preferredMaxHeight: number,
): MenuPosition | null {
  const rect = trigger.getBoundingClientRect();
  const isZeroRect =
    rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.bottom === 0;

  // jsdom layout fallback: keep menu visible and clickable
  if (isZeroRect) {
    return {
      placement: 'bottom',
      style: {
        top: 0,
        left: 0,
        minWidth: 160,
        maxHeight: preferredMaxHeight,
      },
    };
  }

  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;

  // Close if trigger scrolled completely outside the viewport
  if (rect.bottom < 0 || rect.top > vh) {
    return null;
  }

  const estimatedHeight = Math.min(preferredMaxHeight, Math.max(optionCount * 36 + 10, 44));
  const spaceBelow = vh - rect.bottom - MENU_GAP - VIEWPORT_MARGIN;
  const spaceAbove = rect.top - MENU_GAP - VIEWPORT_MARGIN;
  const shouldFlipTop = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
  const placement: MenuPlacement = shouldFlipTop ? 'top' : 'bottom';
  const availableSpace = Math.max(96, shouldFlipTop ? spaceAbove : spaceBelow);
  const maxHeight = Math.min(preferredMaxHeight, availableSpace);

  const minWidth = Math.min(Math.max(rect.width, 140), Math.max(vw - VIEWPORT_MARGIN * 2, 120));
  const maxWidth = Math.max(vw - VIEWPORT_MARGIN * 2, 120);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, vw - minWidth - VIEWPORT_MARGIN));

  const style: CSSProperties = {
    left,
    minWidth,
    maxWidth,
    maxHeight,
    ...(placement === 'top'
      ? { bottom: Math.max(VIEWPORT_MARGIN, vh - rect.top + MENU_GAP) }
      : { top: Math.max(VIEWPORT_MARGIN, rect.bottom + MENU_GAP) }),
  };

  return { placement, style };
}

export function CustomSelect<T extends string = string>({
  value,
  options,
  onChange,
  id,
  name,
  placeholder = '请选择…',
  disabled = false,
  size = 'md',
  className,
  menuClassName,
  mono = false,
  maxMenuHeight = DEFAULT_MAX_MENU_HEIGHT,
  emptyText = '暂无可选项',
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  'aria-label': ariaLabelAttr,
  'aria-labelledby': ariaLabelledByAttr,
  'aria-describedby': ariaDescribedByAttr,
  'data-testid': dataTestId,
}: CustomSelectProps<T>) {
  const reactId = useId();
  const listboxId = `${id ?? reactId}-listbox`;
  const getOptionId = useCallback((idx: number) => `${listboxId}-opt-${idx}`, [listboxId]);

  const resolvedAriaLabel = ariaLabelAttr ?? ariaLabel;
  const resolvedAriaLabelledBy = ariaLabelledByAttr ?? ariaLabelledBy;
  const resolvedAriaDescribedBy = ariaDescribedByAttr ?? ariaDescribedBy;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<MenuPosition>({
    placement: 'bottom',
    style: { maxHeight: maxMenuHeight },
  });

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setActiveIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  const openMenu = useCallback(
    (initialActive?: number) => {
      if (disabled) return;
      const trigger = triggerRef.current;
      if (trigger) {
        const nextPos = computeMenuPosition(trigger, options.length, maxMenuHeight);
        if (nextPos) {
          setPosition(nextPos);
        }
      }
      setOpen(true);
      if (typeof initialActive === 'number') {
        setActiveIndex(initialActive);
      } else if (selectedIndex >= 0 && !options[selectedIndex]?.disabled) {
        setActiveIndex(selectedIndex);
      } else {
        setActiveIndex(findFirstEnabledIndex(options));
      }
    },
    [disabled, maxMenuHeight, options, selectedIndex],
  );

  const selectIndex = useCallback(
    (idx: number) => {
      const opt = options[idx];
      if (!opt || opt.disabled) return;
      if (opt.value !== value) {
        onChange(opt.value);
      }
      closeMenu(true);
    },
    [closeMenu, onChange, options, value],
  );

  // Sync menu position immediately when opened or option count changes
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const nextPos = computeMenuPosition(triggerRef.current, options.length, maxMenuHeight);
    if (!nextPos) {
      setOpen(false);
      return;
    }
    setPosition(nextPos);
  }, [open, options.length, maxMenuHeight]);

  // Close when disabled toggles on
  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
      setActiveIndex(-1);
    }
  }, [disabled, open]);

  // Scroll active option into view inside the menu
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const el = document.getElementById(getOptionId(activeIndex));
    if (el && menuRef.current?.contains(el) && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, getOptionId, open]);

  // Outside click & external scroll/resize tracking (never close on internal menu scroll)
  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      closeMenu(false);
    };

    const reposition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const nextPos = computeMenuPosition(trigger, options.length, maxMenuHeight);
      if (!nextPos) {
        closeMenu(false);
        return;
      }
      setPosition(nextPos);
    };

    const handleScroll = (e: Event) => {
      const target = e.target;
      if (
        menuRef.current &&
        target instanceof Node &&
        (target === menuRef.current || menuRef.current.contains(target))
      ) {
        return;
      }
      reposition();
    };

    const handleEscapeCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeMenu(true);
      }
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleEscapeCapture, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleEscapeCapture, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', reposition);
    };
  }, [closeMenu, maxMenuHeight, open, options.length]);

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (!open) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const target =
          selectedIndex >= 0 && !options[selectedIndex]?.disabled
            ? selectedIndex
            : findFirstEnabledIndex(options);
        openMenu(target);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const target =
          selectedIndex >= 0 && !options[selectedIndex]?.disabled
            ? selectedIndex
            : findLastEnabledIndex(options);
        openMenu(target);
      } else if (e.key === 'Home') {
        e.preventDefault();
        openMenu(findFirstEnabledIndex(options));
      } else if (e.key === 'End') {
        e.preventDefault();
        openMenu(findLastEnabledIndex(options));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        const next =
          activeIndex >= 0
            ? findNextEnabledIndex(options, activeIndex, 1)
            : findFirstEnabledIndex(options);
        setActiveIndex(next);
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const prev =
          activeIndex >= 0
            ? findNextEnabledIndex(options, activeIndex, -1)
            : findLastEnabledIndex(options);
        setActiveIndex(prev);
        break;
      }
      case 'Home': {
        e.preventDefault();
        setActiveIndex(findFirstEnabledIndex(options));
        break;
      }
      case 'End': {
        e.preventDefault();
        setActiveIndex(findLastEnabledIndex(options));
        break;
      }
      case 'Enter':
      case ' ': {
        e.preventDefault();
        if (activeIndex >= 0) {
          selectIndex(activeIndex);
        } else {
          closeMenu(true);
        }
        break;
      }
      case 'Escape': {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation?.();
        closeMenu(true);
        break;
      }
      case 'Tab': {
        closeMenu(false);
        break;
      }
      default:
        break;
    }
  };

  const triggerClasses = [
    'custom-select-trigger',
    `custom-select-trigger--${size}`,
    mono ? 'custom-select-trigger--mono' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const menuClasses = ['custom-select-menu', menuClassName ?? ''].filter(Boolean).join(' ');

  return (
    <>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? getOptionId(activeIndex) : undefined}
        aria-label={resolvedAriaLabel}
        aria-labelledby={resolvedAriaLabelledBy}
        aria-describedby={resolvedAriaDescribedBy}
        data-size={size}
        data-testid={dataTestId}
        className={triggerClasses}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        <span
          className={`custom-select-value${selectedOption ? '' : ' custom-select-value--placeholder'}`}
        >
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`custom-select-chevron${open ? ' custom-select-chevron--open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <ul
              ref={menuRef}
              id={listboxId}
              role="listbox"
              data-placement={position.placement}
              aria-label={resolvedAriaLabel}
              aria-labelledby={resolvedAriaLabelledBy}
              className={menuClasses}
              style={position.style}
            >
              {options.length === 0 ? (
                <li className="custom-select-empty" role="presentation">
                  {emptyText}
                </li>
              ) : (
                options.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIndex;
                  return (
                    <li
                      key={opt.value}
                      id={getOptionId(idx)}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled ? true : undefined}
                      data-selected={isSelected ? 'true' : undefined}
                      data-active={isActive ? 'true' : undefined}
                      className="custom-select-option"
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      onClick={() => selectIndex(idx)}
                    >
                      <span className="custom-select-option-body">
                        <span
                          className={`custom-select-option-label${mono ? ' custom-select-option-label--mono' : ''}`}
                        >
                          {opt.label}
                        </span>
                        {opt.description ? (
                          <span className="custom-select-option-desc">{opt.description}</span>
                        ) : null}
                      </span>
                      {isSelected ? (
                        <Check className="custom-select-option-check" aria-hidden="true" />
                      ) : null}
                    </li>
                  );
                })
              )}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}
