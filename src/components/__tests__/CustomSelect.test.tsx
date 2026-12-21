import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomSelect, type CustomSelectOption } from '../CustomSelect';

const BASE_OPTIONS: CustomSelectOption[] = [
  { value: 'openai-chat', label: 'OpenAI 兼容对话', description: 'Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses', description: 'Responses API' },
  { value: 'disabled-proto', label: '已停用协议', disabled: true },
  { value: 'anthropic-messages', label: 'Anthropic Messages', description: 'Claude 原生' },
];

function ControlledSelect(props: {
  initial?: string;
  options?: CustomSelectOption[];
  disabled?: boolean;
  onChangeSpy?: (val: string) => void;
}) {
  const [val, setVal] = useState(props.initial ?? 'openai-chat');
  return (
    <div>
      <label htmlFor="proto-select">接口类型</label>
      <CustomSelect
        id="proto-select"
        value={val}
        options={props.options ?? BASE_OPTIONS}
        disabled={props.disabled}
        onChange={(next) => {
          setVal(next);
          props.onChangeSpy?.(next);
        }}
      />
      <button type="button">外部按钮</button>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CustomSelect', () => {
  it('supports label htmlFor association, portal rendering, and click selection', () => {
    const onChangeSpy = vi.fn();
    render(<ControlledSelect onChangeSpy={onChangeSpy} />);

    const trigger = screen.getByLabelText('接口类型');
    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('OpenAI 兼容对话');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const listbox = screen.getByRole('listbox');
    expect(listbox.parentElement).toBe(document.body);
    expect(trigger.getAttribute('aria-controls')).toBe(listbox.id);

    const targetOption = screen.getByRole('option', { name: /Anthropic Messages/ });
    expect(targetOption.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(targetOption);

    expect(onChangeSpy).toHaveBeenCalledWith('anthropic-messages');
    expect(trigger.textContent).toContain('Anthropic Messages');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('supports full keyboard navigation (ArrowDown/ArrowUp/Home/End/Enter/Space/Escape) skipping disabled items', () => {
    const onChangeSpy = vi.fn();
    render(<ControlledSelect onChangeSpy={onChangeSpy} />);

    const trigger = screen.getByLabelText('接口类型');
    trigger.focus();

    // Open with ArrowDown
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // Move to openai-responses
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    // Skip disabled-proto -> anthropic-messages
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const activeId = trigger.getAttribute('aria-activedescendant');
    expect(activeId).toBeTruthy();
    expect(document.getElementById(activeId!)?.textContent).toContain('Anthropic Messages');

    // Select with Enter
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChangeSpy).toHaveBeenCalledWith('anthropic-messages');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    // Open with Space, jump Home, select with Space
    fireEvent.keyDown(trigger, { key: ' ' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(trigger, { key: 'Home' });
    fireEvent.keyDown(trigger, { key: ' ' });
    expect(onChangeSpy).toHaveBeenLastCalledWith('openai-chat');
    expect(document.activeElement).toBe(trigger);

    // Open with ArrowUp, navigate End, Escape closes without bubbling to window/parent modal handlers
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(trigger, { key: 'End' });
    const windowEscapeListener = vi.fn();
    window.addEventListener('keydown', windowEscapeListener);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    window.removeEventListener('keydown', windowEscapeListener);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(windowEscapeListener).not.toHaveBeenCalled();
  });

  it('blocks selection of disabled options and ignores interaction when component is disabled', () => {
    const onChangeSpy = vi.fn();
    const { rerender } = render(<ControlledSelect onChangeSpy={onChangeSpy} />);

    const trigger = screen.getByLabelText('接口类型') as HTMLButtonElement;
    fireEvent.click(trigger);
    const disabledOpt = screen.getByRole('option', { name: '已停用协议' });
    expect(disabledOpt.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(disabledOpt);

    expect(onChangeSpy).not.toHaveBeenCalled();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    rerender(<ControlledSelect disabled onChangeSpy={onChangeSpy} />);
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes on outside click and does not close when scrolling inside the menu itself', () => {
    render(<ControlledSelect />);
    const trigger = screen.getByLabelText('接口类型');

    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    expect(listbox).toBeTruthy();

    // Internal menu scroll must not close
    fireEvent.scroll(listbox);
    expect(screen.getByRole('listbox')).toBeTruthy();

    // Clicking outside closes the menu
    fireEvent.mouseDown(screen.getByRole('button', { name: '外部按钮' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('flips upward (data-placement="top") when viewport space below is insufficient', () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });

    render(<ControlledSelect />);
    const trigger = screen.getByLabelText('接口类型');
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      top: 540,
      bottom: 576,
      left: 100,
      right: 320,
      width: 220,
      height: 36,
      x: 100,
      y: 540,
      toJSON: () => ({}),
    });

    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    expect(listbox.getAttribute('data-placement')).toBe('top');
    expect(listbox.style.bottom).toBeTruthy();

    Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
  });
});
