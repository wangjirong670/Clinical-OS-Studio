import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  REASONING_EFFORT_STEPS,
  ReasoningEffortCapsule,
  type ReasoningEffortValue,
} from '../ReasoningEffortCapsule';

describe('ReasoningEffortCapsule', () => {
  it('increases fill, particle density, and particle flow speed monotonically from off to high', () => {
    const durations: number[] = [];
    const counts: number[] = [];
    const fills: number[] = [];

    const { rerender } = render(
      <ReasoningEffortCapsule value="off" onChange={() => {}} />,
    );

    for (const step of REASONING_EFFORT_STEPS) {
      rerender(<ReasoningEffortCapsule value={step.value} onChange={() => {}} />);
      const slider = screen.getByRole('slider', { name: '思考强度' });
      expect(slider).toHaveAttribute('data-effort', step.key);
      fills.push(Number(slider.getAttribute('data-fill-percent')));
      counts.push(Number(slider.getAttribute('data-particle-count')));
      durations.push(Number(slider.getAttribute('data-flow-duration')));
    }

    // off -> default -> low -> medium -> high: fill & particle count strictly increase
    for (let i = 1; i < fills.length; i += 1) {
      expect(fills[i]!).toBeGreaterThan(fills[i - 1]!);
      expect(counts[i]!).toBeGreaterThan(counts[i - 1]!);
    }
    expect(counts[0]).toBe(0);
    expect(durations[0]).toBe(0);

    // default -> low -> medium -> high: flow duration strictly decreases (faster particle flow)
    for (let i = 2; i < durations.length; i += 1) {
      expect(durations[i]!).toBeLessThan(durations[i - 1]!);
    }
  });

  it('supports click, horizontal pointer drag, and keyboard navigation', () => {
    const changes: ReasoningEffortValue[] = [];
    const onChange = vi.fn((next: ReasoningEffortValue) => {
      changes.push(next);
    });

    const { rerender } = render(
      <ReasoningEffortCapsule value={null} onChange={onChange} />,
    );
    const slider = screen.getByRole('slider', { name: '思考强度' });

    // Click high button directly
    fireEvent.click(screen.getByRole('button', { name: '高' }));
    expect(changes.at(-1)).toBe('high');

    // Keyboard step left from high -> medium
    rerender(<ReasoningEffortCapsule value="high" onChange={onChange} />);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(changes.at(-1)).toBe('medium');

    // Pointer drag across track maps horizontal position to steps
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 26,
      right: 200,
      bottom: 26,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    rerender(<ReasoningEffortCapsule value="off" onChange={onChange} />);
    fireEvent(
      slider,
      new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 110 }),
    );
    expect(changes.at(-1)).toBe('low');

    rerender(<ReasoningEffortCapsule value="low" onChange={onChange} />);
    fireEvent(
      slider,
      new MouseEvent('pointermove', { bubbles: true, clientX: 190 }),
    );
    expect(changes.at(-1)).toBe('high');

    fireEvent(slider, new MouseEvent('pointerup', { bubbles: true }));
  });

  it('blocks interaction and stops particles when protocol ignores reasoning effort', () => {
    const onChange = vi.fn();
    render(
      <ReasoningEffortCapsule
        value="high"
        ignoredNotice="当前协议（Anthropic Messages）安全忽略思考强度"
        onChange={onChange}
      />,
    );

    const slider = screen.getByRole('slider', { name: '思考强度' });
    expect(slider).toHaveAttribute('aria-disabled', 'true');
    expect(slider).toHaveAttribute('data-particle-count', '0');
    expect(screen.getByText('思考 · 协议忽略')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(onChange).not.toHaveBeenCalled();
  });
});
