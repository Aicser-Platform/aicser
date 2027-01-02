import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DONE_FOR_MS,
  clearFinishedWork,
  resetBackgroundWork,
  startWork,
  trackWork,
  useBackgroundWork,
} from './backgroundWork';

describe('backgroundWork', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetBackgroundWork();
  });
  afterEach(() => vi.useRealTimers());

  it('lists a job while it works, then done for a short while', () => {
    const { result } = renderHook(() => useBackgroundWork());
    let work!: ReturnType<typeof startWork>;
    act(() => {
      work = startWork('Copying…');
      work.progress(0.5);
    });
    expect(result.current).toMatchObject([{ label: 'Copying…', state: 'working', progress: 0.5 }]);
    act(() => work.done('Made it.'));
    expect(result.current).toMatchObject([{ state: 'done', note: 'Made it.' }]);
    act(() => vi.advanceTimersByTime(DONE_FOR_MS));
    expect(result.current).toEqual([]);
  });

  it('keeps a failed job, with its reason and Try again, until cleared', async () => {
    const job = vi.fn().mockRejectedValueOnce(new Error('raw detail')).mockResolvedValueOnce('Sent.');
    const { result } = renderHook(() => useBackgroundWork());
    await act(() => trackWork('Sending…', job, "Couldn't send it."));
    expect(result.current).toMatchObject([{ state: 'failed', note: "Couldn't send it." }]);
    // The raw error text never reaches the list.
    expect(JSON.stringify(result.current)).not.toContain('raw detail');
    act(() => vi.advanceTimersByTime(DONE_FOR_MS * 2));
    expect(result.current).toHaveLength(1);
    await act(async () => {
      result.current[0]?.retry?.();
      await Promise.resolve();
    });
    expect(job).toHaveBeenCalledTimes(2);
    act(() => clearFinishedWork());
    expect(result.current).toEqual([]);
  });

  it('a cancelled job leaves no trace, and later calls do nothing', () => {
    const { result } = renderHook(() => useBackgroundWork());
    act(() => {
      const work = startWork('Exporting…');
      work.cancel();
      work.done('late');
    });
    expect(result.current).toEqual([]);
  });
});
