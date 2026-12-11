import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchApi = vi.fn();
let handlers: { onTask: (t: unknown) => void; onStep: (s: unknown) => void } | null = null;

vi.mock('@/utils/api', () => ({ fetchApi: (...a: unknown[]) => fetchApi(...a) }));
vi.mock('@/lib/agent/taskStream', () => ({
  TASK_DONE_STATUSES: ['completed', 'failed', 'cancelled'],
  followTaskEvents: (_id: string, h: typeof handlers) => {
    handlers = h;
    return () => undefined;
  },
}));
vi.mock('@/components/ui/markdown/MarkdownRenderer', () => ({ default: ({ content }: { content: string }) => <div>{content}</div> }));

import { SurfaceAgentPanel } from '../SurfaceAgentPanel';

describe('Ask Aicser in an editor', () => {
  it('survives browsers whose scrollIntoView returns a promise', async () => {
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as typeof original;
    fetchApi.mockResolvedValue({ id: 't0', status: 'running' });
    try {
      const view = render(<SurfaceAgentPanel surface={{ kind: 'doc', id: 'd0' }} onChanged={() => undefined} onClose={() => undefined} />);
      fireEvent.change(screen.getByLabelText('Your request'), { target: { value: 'Hi' } });
      fireEvent.click(screen.getByLabelText('Send'));
      await waitFor(() => expect(fetchApi).toHaveBeenCalled());
      view.unmount();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  beforeEach(() => {
    fetchApi.mockReset();
    handlers = null;
  });

  it('asks about the open file with the selection, and shows the change when it lands', async () => {
    fetchApi.mockResolvedValue({ id: 't1', status: 'running' });
    const onChanged = vi.fn();
    const onBeforeRun = vi.fn().mockResolvedValue(undefined);
    render(
      <SurfaceAgentPanel
        surface={{ kind: 'doc', id: 'd1', title: 'Plan' }}
        getContext={() => ({ selection: 'Revenue grew' })}
        onBeforeRun={onBeforeRun}
        onChanged={onChanged}
        onClose={() => undefined}
      />
    );
    expect(screen.getByText('About your selection')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your request'), { target: { value: 'Add the Q3 numbers' } });
    fireEvent.click(screen.getByLabelText('Send'));
    await waitFor(() => expect(fetchApi).toHaveBeenCalled());
    expect(onBeforeRun).toHaveBeenCalled();
    const [path, init] = fetchApi.mock.calls[0];
    expect(path).toBe('api/agent/tasks');
    expect(JSON.parse(init.body)).toEqual({
      goal: 'Add the Q3 numbers',
      surface: { kind: 'doc', id: 'd1', title: 'Plan', selection: 'Revenue grew' },
    });
    await waitFor(() => expect(handlers).not.toBeNull());
    handlers!.onTask({ id: 't1', status: 'running', outputs: [{ title: 'Plan', summary: 'Added a Q3 section', undo: {} }] });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    handlers!.onTask({
      id: 't1',
      status: 'completed',
      result: { answer: 'Added the Q3 section.' },
      outputs: [{ title: 'Plan', summary: 'Added a Q3 section', undo: {} }],
    });
    expect(await screen.findByText('Added the Q3 section.')).toBeTruthy();
    expect(screen.getByText('Added a Q3 section')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Undo/ })).toBeTruthy();
  });

  it('sends pendingQuestion once per id and hides close button when onClose is omitted', async () => {
    fetchApi.mockResolvedValue({ id: 't2', status: 'running' });
    const { rerender } = render(
      <SurfaceAgentPanel
        surface={{ kind: 'notebook', id: 'n1' }}
        pendingQuestion={{ id: 101, text: 'Explain cell 2' }}
        onChanged={() => undefined}
      />
    );
    expect(screen.queryByLabelText('Close')).toBeNull();
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchApi.mock.calls[0][1].body).goal).toBe('Explain cell 2');

    // Re-rendering with the same id does not re-send; once finished, a new id does.
    rerender(
      <SurfaceAgentPanel
        surface={{ kind: 'notebook', id: 'n1' }}
        pendingQuestion={{ id: 101, text: 'Explain cell 2' }}
        onChanged={() => undefined}
      />
    );
    expect(fetchApi).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(handlers).not.toBeNull());
    handlers!.onTask({ id: 't2', status: 'completed', result: { answer: 'Explained.' } });

    rerender(
      <SurfaceAgentPanel
        surface={{ kind: 'notebook', id: 'n1' }}
        pendingQuestion={{ id: 102, text: 'Plot column A' }}
        onChanged={() => undefined}
      />
    );
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
  });
});
