import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import UniversalDataSourceModal from '@/components/data/UniversalDataSourceModal/UniversalDataSourceModal';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/utils/api', async (original) => ({ ...(await original<object>()), fetchApi }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
}));

const uploads = () =>
  fetchApi.mock.calls.filter(([url]) => url === '/api/data/upload').map(([, init]) => init.body as FormData);

beforeEach(() => fetchApi.mockReset());

it('uploads several files as one data source each, and keeps the one that failed', async () => {
  fetchApi.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url !== '/api/data/upload') return {};
    const name = String((init?.body as FormData).get('name'));
    if (name === 'T06_DISPUTE') throw new Error('empty file');
    return { success: true, data_source: { id: name, name, type: 'file' } };
  });
  const added: string[] = [];
  const listen = (e: Event) => added.push((e as CustomEvent).detail.id);
  window.addEventListener('datasource-created', listen);
  const onClose = vi.fn();
  render(<UniversalDataSourceModal isOpen onClose={onClose} onDataSourceCreated={vi.fn()} />);
  const files = ['T01_BORROWER.csv', 'T06_DISPUTE.csv', 'T10_CODES.csv'].map((n) => new File(['a\n1\n'], n));
  fireEvent.drop(await screen.findByText('quick_connect_label'), { dataTransfer: { files, types: ['Files'] } });
  await screen.findByText('files_each_source 3');
  fireEvent.click(screen.getByRole('button', { name: /btn_save/ }));

  await waitFor(() => expect(added).toEqual(['T01_BORROWER', 'T10_CODES']));
  expect(uploads().map((b) => [b.get('name'), (b.get('file') as File).name])).toEqual([
    ['T01_BORROWER', 'T01_BORROWER.csv'],
    ['T06_DISPUTE', 'T06_DISPUTE.csv'],
    ['T10_CODES', 'T10_CODES.csv'],
  ]);
  expect(onClose).not.toHaveBeenCalled(); // the failed file is still there to try again
  window.removeEventListener('datasource-created', listen);
});
