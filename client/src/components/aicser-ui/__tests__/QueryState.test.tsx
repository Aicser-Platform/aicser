import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/utils/api', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    detail: unknown;
    constructor(status: number, detail: unknown, message = 'ApiError') {
      super(message);
      this.status = status;
      this.detail = detail;
    }
  },
  fetchApi: vi.fn(),
  API_BASE_URL: 'http://localhost:8000',
}));

const messages: Record<string, string> = {
  'common.loading': 'Memuat...',
  'common.load_failed': 'Gagal memuat',
  'common.retry': 'Coba lagi',
  'data_platform.api_err_server_generic': '{label}: Terjadi kesalahan pada server.',
  'data_platform.api_err_unknown': '{label}: Permintaan gagal.',
};

vi.mock('next-intl', () => ({
  useTranslations: (ns?: string) => {
    const fn = (key: string, values?: Record<string, string | number>) => {
      const full = ns ? `${ns}.${key}` : key;
      let text = messages[full] ?? full;
      if (values) {
        for (const [k, v] of Object.entries(values)) {
          text = text.replace(`{${k}}`, String(v));
        }
      }
      return text;
    };
    fn.has = (key: string) => `${ns ? `${ns}.` : ''}${key}` in messages;
    return fn;
  },
}));

import { QueryState } from '../page';

describe('QueryState', () => {
  it('renders translated loading label', () => {
    render(
      <QueryState query={{ isLoading: true, error: null, refetch: vi.fn() }}>
        <div>content</div>
      </QueryState>,
    );
    expect(screen.getByText('Memuat...')).toBeTruthy();
  });

  it('hides raw internal error messages and renders translated retry button', () => {
    const refetch = vi.fn();
    render(
      <QueryState
        query={{
          isLoading: false,
          error: new Error('Traceback (most recent call last): SELECT * FROM secret_table'),
          refetch,
        }}
      >
        <div>content</div>
      </QueryState>,
    );

    expect(screen.queryByText(/Traceback/i)).toBeNull();
    expect(screen.queryByText(/SELECT \*/i)).toBeNull();
    expect(screen.getByText('Gagal memuat: Permintaan gagal.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
