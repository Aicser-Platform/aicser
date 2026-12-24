import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { OfficeEmptyState } from '../OfficeEmptyState';

describe('OfficeEmptyState', () => {
  it.each(['doc', 'sheet', 'slides'] as const)(
    'renders unified empty state card with import-then-new button order for %s',
    (fileType) => {
      const onImport = vi.fn();
      const onNew = vi.fn();

      const { container } = render(
        <OfficeEmptyState
          fileType={fileType}
          title={`No ${fileType} yet`}
          description="Create one or drop a file here"
          importLabel="Open file"
          newLabel="New item"
          onImport={onImport}
          onNew={onNew}
          dropHint="Drop file here"
        />,
      );

      expect(container.querySelector('[data-slot="empty"]')).not.toBeNull();
      expect(screen.getByText(`No ${fileType} yet`)).toBeTruthy();
      expect(screen.getByText('Drop file here')).toBeTruthy();

      const buttons = screen.getAllByRole('button');
      expect(buttons[0].textContent).toContain('Open file');
      expect(buttons[1].textContent).toContain('New item');

      fireEvent.click(buttons[0]);
      expect(onImport).toHaveBeenCalledTimes(1);

      fireEvent.click(buttons[1]);
      expect(onNew).toHaveBeenCalledTimes(1);
    },
  );
});
