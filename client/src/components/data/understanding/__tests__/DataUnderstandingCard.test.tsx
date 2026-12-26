import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';

const fetchApi = vi.fn();
vi.mock('@/utils/api', () => ({ fetchApi: (...a: unknown[]) => fetchApi(...a) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import { DataUnderstandingCard } from '../DataUnderstandingCard';

const ready = {
  understanding: {
    status: 'ready',
    finished_at: '2026-12-26T00:00:00Z',
    found: { tables: 3, columns: 21 },
    joins: [
      { id: 'j1', from: 'orders.customer_id', to: 'customers.id', match_rate: 0.98, active: true },
      { id: 'j2', from: 'orders.code', to: 'codes.code', match_rate: 0.2, kept_off: true, active: false },
    ],
    model: { metrics: 4, dimensions: 3 },
    personal: ['email', 'phone'],
    personal_count: 2,
    descriptions: { 'orders.amount': 'Order value.', 'orders.status': 'Where the order is.' },
    checks: [{ table: 'customers', check: 'unique', column: 'id', params: {} }],
    changes: null,
  },
  can_edit: true,
};

function show(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <QueryClientProvider client={qc}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

describe('What Aicser understood', () => {
  beforeEach(() => fetchApi.mockReset());

  it('shows joins with how well they match, the starter model, personal data and suggestions', async () => {
    fetchApi.mockResolvedValue(ready);
    show(<DataUnderstandingCard dataSourceId="ds1" onOpenMetrics={() => undefined} />);
    expect(await screen.findByText('3 tables · 21 columns', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText(/98% of keys match/)).toBeTruthy();
    expect(screen.getByText(/stays off until you turn it on/)).toBeTruthy();
    expect(screen.getByText(/4 metrics and 3 dimensions drafted/)).toBeTruthy();
    expect(screen.getByText(/2 columns hold personal data/)).toBeTruthy();
    expect(screen.getByText('email, phone')).toBeTruthy();
    expect(screen.getByText(/id never repeats/)).toBeTruthy();
  });

  it('accepts every suggested description at once', async () => {
    fetchApi.mockImplementation((path: string) =>
      Promise.resolve(String(path).endsWith('/accept') ? { accepted: 2, understanding: {} } : ready));
    show(<DataUnderstandingCard dataSourceId="ds1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Accept all' }, { timeout: 5000 }));
    await waitFor(() => expect(fetchApi.mock.calls.some(([p]) => String(p).endsWith('/accept'))).toBe(true));
    const [, init] = fetchApi.mock.calls.find(([p]) => String(p).endsWith('/accept'))!;
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ descriptions: ['*'] });
  });

  it('waits for the first pass right after connecting', async () => {
    fetchApi.mockResolvedValue({ understanding: {}, can_edit: true });
    show(<DataUnderstandingCard dataSourceId="ds1" justAdded />);
    expect(await screen.findByText(/Reading the tables/, undefined, { timeout: 5000 })).toBeTruthy();
  });
});
