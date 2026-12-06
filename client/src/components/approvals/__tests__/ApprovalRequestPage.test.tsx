import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/utils/api', () => ({ fetchApi }));
vi.mock('@/components/layout/DashboardPageShell', () => ({
  DashboardPageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DashboardPageHeader: ({ title, description }: { title: string; description?: string }) => <header><h1>{title}</h1><p>{description}</p></header>,
}));

import { ApprovalRequestPage, type ApprovalRequest } from '../ApprovalRequestPage';

const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: 'r1', kind: 'agent_action', title: 'Refund a customer payment · 25,000', summary: 'Payments and refunds · 25,000.',
  requested_by: 'u-asker', status: 'pending', can_decide: true,
  payload: { area: 'payments', amount: 25000, task: 'Refund order 1042', arguments: { order_id: '1042', reason: 'damaged' } }, ...over,
});
const mount = (r: ApprovalRequest) => render(
  <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC"><ApprovalRequestPage request={r} /></NextIntlClientProvider>,
);

describe('Approval request page', () => {
  it('shows what is asked and lets the decider approve', async () => {
    fetchApi.mockResolvedValueOnce({ ...request(), status: 'approved' });
    mount(request());
    expect(screen.getByText('Refund order 1042')).toBeInTheDocument();
    expect(screen.getByText('25,000')).toBeInTheDocument();
    expect(screen.getByText('damaged')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('The work goes ahead.')).toBeInTheDocument();
    expect(fetchApi).toHaveBeenCalledWith('api/notifications/approval-requests/r1/decide', expect.objectContaining({ method: 'POST' }));
  });

  it('the person who asked only sees where it stands', () => {
    mount(request({ can_decide: false }));
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.getByText('Waiting for the people who decide.')).toBeInTheDocument();
  });
});
