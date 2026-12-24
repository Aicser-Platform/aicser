import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/utils/api', () => ({
  fetchApi: vi.fn(),
  API_BASE_URL: 'http://localhost:8000',
}));
vi.mock('../../widgets/WidgetPreview', () => ({
  WidgetPreview: () => <div data-testid="chart" />,
}));
vi.mock('@/plugins/usePlugins', () => ({
  useActivePlugins: () => ({ data: undefined }),
}));

import { DashboardWidgetCell } from '../DashboardWidgetCell';
import { WidgetQuickBar } from '../WidgetQuickBar';
import type { WidgetInstance } from '../../stores/useDashboardStore';

const emptyWidget = {
  id: 'w-empty',
  title: 'KPI',
  chartType: 'stat',
  chartQuery: {},
} as unknown as WidgetInstance;

describe('DashboardWidgetCell empty state and WidgetQuickBar structure', () => {
  it('renders .widget-state with [data-slot="empty"] when widget has no data source', () => {
    const { container } = render(
      <DashboardWidgetCell widget={emptyWidget} runtimeFilters={[]} readOnly={false} />,
    );

    const stateEl = container.querySelector('.widget-center.widget-state');
    expect(stateEl).not.toBeNull();
    expect(stateEl?.querySelector('[data-slot="empty"]')).not.toBeNull();
    expect(screen.getByText('widget_error_not_connected_title')).toBeTruthy();
  });

  it('places .widget-quickbar inside .aicser-ui as a descendant of [data-widget-id]', () => {
    const { container } = render(
      <div data-widget-id="w-empty">
        <WidgetQuickBar
          widget={emptyWidget}
          onUpdate={vi.fn()}
          onDuplicate={vi.fn()}
          onDelete={vi.fn()}
        />
      </div>,
    );

    const widgetHost = container.querySelector('[data-widget-id="w-empty"]');
    const quickBar = widgetHost?.querySelector('.aicser-ui > .widget-quickbar');
    expect(quickBar).not.toBeNull();
  });
});
