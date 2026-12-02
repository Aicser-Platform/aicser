import { buildApiRequest } from '@/utils/api';

/** Statuses after which a task's event stream ends. */
export const TASK_DONE_STATUSES = ['completed', 'failed', 'cancelled'];

/**
 * Follows an Agent task's server-sent events (`step` and `task`), reconnecting until the task
 * ends or waits for the person. One implementation for the Agent page and the editors' Ask AI.
 * Returns a function that stops following.
 */
export function followTaskEvents<Task extends { status: string }, Step extends { seq?: number }>(
  id: string,
  handlers: { onStep: (s: Step) => void; onTask: (t: Task) => void; onError?: (e: unknown) => void },
): () => void {
  let stopped = false;
  let after = 0;
  let controller: AbortController | null = null;

  const once = async (): Promise<Task | null> => {
    controller = new AbortController();
    const { url, headers } = await buildApiRequest(`api/agent/tasks/${encodeURIComponent(id)}/events?after=${after}`, {});
    const res = await fetch(url, { headers, credentials: 'include', signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`Agent events failed (${res.status})`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let last: Task | null = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const event = /^event: (\w+)/m.exec(chunk)?.[1];
        const data = /^data: (.*)$/m.exec(chunk)?.[1];
        if (!event || !data) continue;
        const parsed = JSON.parse(data);
        if (event === 'step') {
          after = Math.max(after, parsed.seq || 0);
          handlers.onStep(parsed as Step);
        } else if (event === 'task') {
          last = parsed as Task;
          handlers.onTask(last);
        }
      }
    }
    return last;
  };

  void (async () => {
    while (!stopped) {
      try {
        const last = await once();
        if (stopped || (last && (TASK_DONE_STATUSES.includes(last.status) || last.status === 'waiting_approval'))) return;
      } catch (e) {
        if (stopped) return;
        handlers.onError?.(e);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  })();

  return () => {
    stopped = true;
    controller?.abort();
  };
}
