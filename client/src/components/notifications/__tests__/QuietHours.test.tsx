import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';

const calls: { path: string; init?: RequestInit }[] = [];
let state = { quiet_hours: [21, 7], muted: [] as string[], mutable: ['digest', 'routine'], timezone: 'Asia/Phnom_Penh' };
vi.mock('@/utils/api', () => ({
  fetchApi: vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (init?.method === 'PUT') state = { ...state, ...JSON.parse(String(init.body)) };
    return state;
  }),
}));

import { QuietHours } from '../QuietHours';

describe('Quiet hours and kinds of note', () => {
  it('turns quiet hours off and mutes one kind, each saved as it changes', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC"><QuietHours /></NextIntlClientProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Asia/Phnom Penh')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Morning summary of my work' }));
    await waitFor(() => expect(state.muted).toEqual(['digest']));
    fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
    await waitFor(() => expect(state.quiet_hours).toEqual([0, 0]));
    expect(screen.queryByLabelText('Quiet from')).toBeNull();
    expect(calls.every((c) => c.path === 'users/settings/notifications/attention')).toBe(true);
  });
});
