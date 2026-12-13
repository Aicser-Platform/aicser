/** @vitest-environment jsdom */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalModelsPanel } from './LocalModelsPanel';

vi.mock('next-intl', () => ({ useTranslations: () => (k: string, v?: Record<string, unknown>) => (v ? `${k} ${Object.values(v).join(' ')}` : k), useFormatter: () => ({ number: (n: number) => String(n) }) }));
const fetchApi = vi.fn();
vi.mock('@/utils/api', () => ({ fetchApi: (...a: unknown[]) => fetchApi(...a) }));

const ollama = { kind: 'ollama', name: 'Ollama', endpoint: 'http://h:11434', models: [{ id: 'qwen3:4b', size: 2.5e9 }] };
let here = true;
function answer(path: string) {
  if (path === 'local-models') return { this_machine: here, search: true };
  if (path === 'local-models/detect') return { servers: here ? [ollama] : [] };
  if (path === 'local-models/look') return ollama;
  if (path.startsWith('local-models/catalog')) return { models: [], machine: {}, restricted: false, can_download_file: false };
  if (path.startsWith('local-models/search/files')) return { options: [{ quant: 'Q4_K_M', size: 4e9 }, { quant: 'Q8_0', size: 8e9 }], parameters: 4e9, context: 1000, abilities: ['tools'], licence: 'apache-2.0' };
  if (path.startsWith('local-models/search')) return { models: [{ repo: 'a/B-GGUF', name: 'B', author: 'a', downloads: 5, licence: 'mit', abilities: [] }] };
  return { progress: null };
}

describe('LocalModelsPanel', () => {
  beforeEach(() => {
    here = true;
    fetchApi.mockReset();
    fetchApi.mockImplementation((p: string) => Promise.resolve(answer(p)));
  });

  it('uses the one server found without typing anything', async () => {
    const onSave = vi.fn();
    render(<LocalModelsPanel saved={undefined} saving={false} onSave={onSave} />);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'http://h:11434', kind: 'ollama', models: ['qwen3:4b'], model: 'qwen3:4b' }));
  });

  it('finds a model, downloads the size picked and names it exactly', async () => {
    render(<LocalModelsPanel saved={undefined} saving={false} onSave={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('find'), { target: { value: 'bee' } });
    fireEvent.click(await screen.findByRole('button', { name: /B/ }, { timeout: 3000 }));
    fireEvent.click(await screen.findByRole('button', { name: /download 4\.0 GB/ }));
    await waitFor(() => expect(fetchApi).toHaveBeenCalledWith('local-models/pull', expect.objectContaining({ body: JSON.stringify({ endpoint: 'http://h:11434', name: 'hf.co/a/B-GGUF:Q4_K_M' }) })));
  });

  it('an Ollama name typed in full can be downloaded as is', async () => {
    render(<LocalModelsPanel saved={undefined} saving={false} onSave={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('find'), { target: { value: 'qwen3:8b' } });
    expect(await screen.findByRole('button', { name: 'download_named qwen3:8b' })).toBeInTheDocument();
  });

  it('on hosted Aicser it points to the desktop app and does not look for servers', async () => {
    here = false;
    render(<LocalModelsPanel saved={undefined} saving={false} onSave={vi.fn()} />);
    expect(await screen.findByText('hosted_title')).toBeInTheDocument();
    await act(async () => undefined);
    expect(fetchApi.mock.calls.some(([p]) => p === 'local-models/detect')).toBe(false);
  });
  it('shows what the check found for a saved model and sends a gateway header with the save', async () => {
    const onSave = vi.fn();
    const saved = { endpoint: 'http://h:11434', kind: 'ollama' as const, models: ['qwen3:4b'], model: 'qwen3:4b',
      headers: { 'X-Gateway-Key': '' }, profiles: { 'qwen3:4b': { ok: true, context: 32768, speed: 'ok' as const, tools: false, vision: true } } };
    render(<LocalModelsPanel saved={saved} saving={false} onSave={onSave} />);
    expect(await screen.findByText(/reads 32768 · speed_ok · no_tools · sees_images/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('header_value'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ headers: { 'X-Gateway-Key': 'secret' }, ca_cert: null }));
  });
});
