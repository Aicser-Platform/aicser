import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const init = vi.fn(() => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }));
vi.mock('@/components/charts/echartsHost', () => ({ echarts: { init: (...args: unknown[]) => init(...(args as [])) } }));

import ChartRenderer from '../ChartRenderer';

const lastTheme = () => (init.mock.calls.at(-1) as unknown[] | undefined)?.[1];

describe('embedded ChartRenderer theme', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    init.mockClear();
  });

  it('follows the page theme and redraws when it changes', async () => {
    render(<ChartRenderer value="{}" />);
    expect(lastTheme()).toBeUndefined();
    await act(async () => {
      document.documentElement.setAttribute('data-theme', 'dark');
      await Promise.resolve();
    });
    expect(lastTheme()).toBe('dark');
  });

  it('the theme set on the embed link wins over the page', () => {
    document.documentElement.setAttribute('data-theme', 'dark');
    render(<ChartRenderer value="{}" theme="light" />);
    expect(lastTheme()).toBeUndefined();
    document.documentElement.setAttribute('data-theme', 'light');
    render(<ChartRenderer value="{}" theme="dark" />);
    expect(lastTheme()).toBe('dark');
  });
});
