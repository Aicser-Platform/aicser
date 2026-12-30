import { describe, expect, it } from 'vitest';
import { isFilledStatWidget, shouldShowWidgetHeader } from './widgetCardHelpers';

describe('shouldShowWidgetHeader', () => {
  it('hides header for divider widgets', () => {
    expect(shouldShowWidgetHeader({ chartType: 'divider' })).toBe(false);
  });

  it('shows header for chart widgets even without title', () => {
    expect(shouldShowWidgetHeader({ chartType: 'bar', title: '' })).toBe(true);
  });

  it('never shows card header for text — title renders inside TextWidget', () => {
    expect(shouldShowWidgetHeader({ chartType: 'text', title: '' })).toBe(false);
    expect(shouldShowWidgetHeader({ chartType: 'text', title: 'Notes' })).toBe(false);
    expect(shouldShowWidgetHeader({ chartType: 'text', title: 'Notes' }, { isDesigner: false })).toBe(false);
  });

  it('never adds a header to a KPI that writes its own title', () => {
    expect(
      shouldShowWidgetHeader({ chartType: 'stat', title: 'Revenue', chartOptions: { layout: 'executive' } }),
    ).toBe(false);
    expect(
      shouldShowWidgetHeader({ chartType: 'stat', title: 'Revenue', chartOptions: { layout: 'tile' } }),
    ).toBe(false);
    expect(
      shouldShowWidgetHeader({ chartType: 'stat', title: 'Revenue', chartOptions: { layout: 'default' } }),
    ).toBe(true);
  });

  it('in the Chart Designer shows the title only on a KPI, where it is part of the card', () => {
    const designer = { isDesigner: true };
    expect(shouldShowWidgetHeader({ chartType: 'bar', title: 'Sales' }, designer)).toBe(false);
    expect(shouldShowWidgetHeader({ chartType: 'stat', title: 'Overdue Loans' }, designer)).toBe(true);
    expect(
      shouldShowWidgetHeader({ chartType: 'stat', title: 'Overdue Loans', chartOptions: { layout: 'tile' } }, designer),
    ).toBe(false); // the tile layout writes its own title
  });
});

describe('isFilledStatWidget', () => {
  it('is true only for KPI layouts that paint their own surface', () => {
    expect(isFilledStatWidget({ chartType: 'stat', chartOptions: { layout: 'executive' } })).toBe(true);
    expect(isFilledStatWidget({ chartType: 'stat', chartOptions: { layout: 'tile' } })).toBe(true);
    expect(isFilledStatWidget({ chartType: 'stat', chartOptions: { layout: 'default' } })).toBe(false);
    expect(isFilledStatWidget({ chartType: 'stat' })).toBe(false);
    expect(isFilledStatWidget({ chartType: 'bar', chartOptions: { layout: 'executive' } })).toBe(false);
  });
});
