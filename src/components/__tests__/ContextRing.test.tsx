import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextRing } from '../ContextRing';

describe('ContextRing', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders session cumulative usage and average Prompt Cache hit rate inside popover', () => {
    render(
      <ContextRing
        usage={{
          inputTokens: 4000,
          outputTokens: 500,
          totalTokens: 4500,
          cacheReadTokens: 3200,
          cachedTokens: 3200,
          cacheWriteTokens: null,
        }}
        sessionUsage={{
          turns: 3,
          effectiveInputTokens: 12000,
          outputTokens: 1500,
          cacheReadTokens: 9000,
          cacheWriteTokens: 0,
          totalTokens: 13500,
          cacheHitPercent: 75,
        }}
        provider="openai-chat"
        contextWindowTokens={128000}
        onCompact={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /上下文水位/ }));

    const sessionBlock = screen.getByTestId('session-usage-summary');
    expect(within(sessionBlock).getByText('本会话累计（3 轮）')).toBeInTheDocument();
    expect(within(sessionBlock).getByText('总计 1.35万')).toBeInTheDocument();
    expect(within(sessionBlock).getByText('1.2万 / 1,500')).toBeInTheDocument();
    expect(within(sessionBlock).getByText('9,000（75%）')).toBeInTheDocument();
  });
});
