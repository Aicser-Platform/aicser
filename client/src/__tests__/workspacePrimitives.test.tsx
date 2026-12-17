import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SelectionActionBar } from '@/components/workspace/SelectionActionBar';
import { WorkspaceToolbar } from '@/components/workspace/WorkspaceToolbar';
import { isEditableTarget } from '@/components/workspace/useQuickLookShortcuts';

describe('shared workspace primitives', () => {
  it('WorkspaceToolbar filters via pills and clears search on Escape', () => {
    const onSearchChange = vi.fn();
    const onPillChange = vi.fn();
    render(
      <WorkspaceToolbar
        search="revenue"
        onSearchChange={onSearchChange}
        searchPlaceholder="Search items"
        activePill="all"
        onPillChange={onPillChange}
        pills={[
          { key: 'all', label: 'All', count: 5 },
          { key: 'finance', label: 'Finance', count: 2 },
        ]}
      />,
    );
    const input = screen.getByPlaceholderText('Search items');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSearchChange).toHaveBeenCalledWith('');

    fireEvent.click(screen.getByRole('button', { name: /Finance/i }));
    expect(onPillChange).toHaveBeenCalledWith('finance');
  });

  it('SelectionActionBar hides when count is 0 and invokes Ask AI / Clear when active', () => {
    const onAskAi = vi.fn();
    const onClear = vi.fn();
    const { container, rerender } = render(
      <SelectionActionBar count={0} onAskAi={onAskAi} onClear={onClear} />,
    );
    expect(container.firstChild).toBeNull();

    rerender(<SelectionActionBar count={3} onAskAi={onAskAi} onClear={onClear} />);
    expect(screen.getByText('3 selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Ask AI/i }));
    expect(onAskAi).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('isEditableTarget ignores inputs and textareas for global shortcuts', () => {
    const input = document.createElement('input');
    const div = document.createElement('div');
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(div)).toBe(false);
  });
});
