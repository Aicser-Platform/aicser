// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';
import idMessages from '@/messages/id.json';
import { DisabledVisualPlaceholder } from '../DisabledVisualPlaceholder';

describe('DisabledVisualPlaceholder', () => {
  it('renders status role and English message', () => {
    render(
      <NextIntlClientProvider locale="en" messages={{ plugins: enMessages.plugins }}>
        <DisabledVisualPlaceholder chartType="sankey" label="Sankey" />
      </NextIntlClientProvider>,
    );

    const status = screen.getByRole('status');
    expect(status).toBeInTheDocument();
    expect(screen.getByText('Sankey visual is not active')).toBeInTheDocument();
  });

  it('renders Indonesian message when locale is id', () => {
    render(
      <NextIntlClientProvider locale="id" messages={{ plugins: idMessages.plugins }}>
        <DisabledVisualPlaceholder chartType="sankey" />
      </NextIntlClientProvider>,
    );

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Visual Sankey tidak aktif')).toBeInTheDocument();
  });
});
