'use client';

import { useTranslations } from 'next-intl';
import { ApprovalCard } from '@/components/approvals/ApprovalCard';
import { AicserAvatar } from '@/components/ui/AicserAvatar';

import { ArrowUp, Check, Loader2, RotateCcw, Square, TextSelect, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Textarea } from '@/components/aicser-ui/textarea';
import MarkdownRenderer from '@/components/ui/markdown/MarkdownRenderer';
import { followTaskEvents, TASK_DONE_STATUSES } from '@/lib/agent/taskStream';
import { cn } from '@/lib/ui/utils';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

/** What the panel needs of an Agent task (server: ee/modules/agent). */
type Output = { title: string; summary?: string | null; undo?: unknown; undone?: boolean; href?: string | null };
type Task = {
  id: string;
  goal?: string;
  status: string;
  draft?: string | null;
  error?: string | null;
  running_step?: { tool: string } | null;
  pending?: {
    type: 'approval' | 'question' | 'plan';
    description?: string | null;
    question?: string | null;
    options?: string[];
    /** Flagged content (secret, card, personal): the description then says why it asks. */
    sensitive?: string[];
    preview?: { title?: string; changes?: { field: string; before?: unknown; after?: unknown }[] } | null;
  } | null;
  result?: { answer?: string; follow_ups?: { label: string; goal: string }[] } | null;
  outputs?: Output[];
};
type Step = { seq?: number; kind?: string; tool?: string | null; summary?: string | null; status?: string };
type Turn = { question: string; task: Task | null; steps: Step[] };

export type SurfaceKind = 'doc' | 'slides' | 'sheet' | 'notebook' | 'dashboard' | 'recipe' | 'semantic' | 'catalog';

export interface SurfaceAgentPanelProps {
  surface: { kind: SurfaceKind; id: string; title?: string };
  /** What the person is looking at right now: the selected words or cells, and where. `background` is what
   * the whole page holds (e.g. a model's metrics); it goes in the selection's place when nothing is selected. */
  getContext?: () => { selection?: string; where?: string; background?: string };
  /** Saves the person's own edits first, so the agent works on what they see. */
  onBeforeRun?: () => Promise<void>;
  /** The agent changed the file: show the new version. */
  onChanged: () => void | Promise<void>;
  /** True while Aicser is working on the file, so the editor can show its cursor. */
  onPresence?: (active: boolean) => void;
  onClose?: () => void;
  /** Words for the empty panel ("Ask about this document or have it rewritten…"). */
  placeholder?: string;
  /** A request to start with, sent once when the panel opens (e.g. "write the report" from the Docs list). */
  autoAsk?: string;
  /** An inline question (⌘J) queued from the editor; keyed by id so repeat questions fire cleanly. */
  pendingQuestion?: { id: number; text: string } | null;
}

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const message = (e: unknown) => (plainError(e));

/** A tool name as words ("docs_edit" → "Docs edit"); the agent's own step summaries are preferred. */
const toolWords = (name: string) => {
  const w = name.replace(/_/g, ' ').trim();
  return w ? w[0].toUpperCase() + w.slice(1) : '';
};

/**
 * Ask AI inside an editor: the Agent working on the open file. Each request is a task that reads the
 * file and the data, changes the file through its tools (saved as versions), and reports back here;
 * the editor reloads the file when it changed, and every change has an Undo.
 */
export function SurfaceAgentPanel({ surface, getContext, onBeforeRun, onChanged, onClose, placeholder, autoAsk, pendingQuestion, onPresence }: SurfaceAgentPanelProps) {
  const uiText = useUiText();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [starting, setStarting] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const seenOutputs = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const live = turns.at(-1)?.task;
  const running = !!live && !TASK_DONE_STATUSES.includes(live.status) && live.status !== 'waiting_approval';
  const presenceRef = useRef(onPresence);
  presenceRef.current = onPresence;
  useEffect(() => {
    presenceRef.current?.(running || starting);
  }, [running, starting]);
  useEffect(() => () => presenceRef.current?.(false), []);
  const selection = getContext?.().selection?.trim();

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    // Braces: scrollIntoView returns a Promise in newer browsers, and an effect may only return a cleanup.
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [turns]);

  const patchLast = useCallback((fn: (t: Turn) => Turn) => setTurns((all) => (all.length ? [...all.slice(0, -1), fn(all[all.length - 1])] : all)), []);

  const follow = useCallback(
    (id: string) => {
      stopRef.current?.();
      stopRef.current = followTaskEvents<Task, Step>(id, {
        onStep: (s) => patchLast((t) => (t.steps.some((p) => p.seq === s.seq) ? t : { ...t, steps: [...t.steps, s] })),
        onTask: (next) => {
          patchLast((t) => ({ ...t, task: { ...(t.task ?? next), ...next } }));
          const outs = (next.outputs ?? []).length;
          // A new change landed, or the task finished: show the file as it is now.
          if (outs > seenOutputs.current || (TASK_DONE_STATUSES.includes(next.status) && outs > 0)) {
            seenOutputs.current = outs;
            void onChanged();
          }
        },
        onError: () => undefined,
      });
    },
    [onChanged, patchLast]
  );

  const ask = async (goal: string) => {
    const question = goal.trim();
    if (!question || starting || running) return;
    setStarting(true);
    setText('');
    setTurns((all) => [...all, { question, task: null, steps: [] }]);
    try {
      await onBeforeRun?.();
      const { background, ...ctx } = getContext?.() ?? {};
      if (!ctx.selection?.trim() && background?.trim()) ctx.selection = background;
      const task = await fetchApi<Task>(
        'api/agent/tasks',
        json({ goal: question, surface: { ...surface, ...ctx } })
      );
      seenOutputs.current = 0;
      patchLast((t) => ({ ...t, task }));
      follow(task.id);
    } catch (e) {
      patchLast((t) => ({ ...t, task: { id: '', status: 'failed', error: message(e) } }));
    } finally {
      setStarting(false);
    }
  };

  const act = async (path: string, body: unknown = {}) => {
    if (!live?.id) return;
    try {
      const next = await fetchApi<Task>(`api/agent/tasks/${encodeURIComponent(live.id)}/${path}`, json(body));
      patchLast((t) => ({ ...t, task: { ...(t.task ?? next), ...next } }));
      if (!TASK_DONE_STATUSES.includes(next.status)) follow(next.id);
      return next;
    } catch (e) {
      toast.error(message(e));
      return undefined;
    }
  };

  const undo = async (turn: Turn, index: number) => {
    if (!turn.task?.id) return;
    try {
      const next = await fetchApi<Task>(`api/agent/tasks/${encodeURIComponent(turn.task.id)}/outputs/${index}/undo`, json({}));
      setTurns((all) => all.map((t) => (t === turn ? { ...t, task: { ...(t.task ?? next), ...next } } : t)));
      await onChanged();
      toast.success(uiText("Change undone."));
    } catch (e) {
      toast.error(message(e));
    }
  };

  // The file's own thread (kept on the server, so on any device): earlier questions and answers show again, and a
  // task still running is followed. New questions join the same thread, so each one sees the turns before it.
  useEffect(() => {
    let gone = false;
    void fetchApi<{ tasks?: Task[] }>(
      `api/agent/surface-thread?kind=${encodeURIComponent(surface.kind)}&id=${encodeURIComponent(surface.id)}`
    )
      .then((res) => {
        if (gone) return;
        const past = (res?.tasks ?? []).filter((t) => t.goal);
        setTurns((now) => (now.length ? now : past.map((t) => ({ question: String(t.goal), task: t, steps: [] }))));
        const last = past.at(-1);
        if (last && !TASK_DONE_STATUSES.includes(last.status) && last.status !== 'waiting_approval') follow(last.id);
      })
      .catch(() => undefined); // no thread yet, or offline: the panel starts empty, as before
    return () => {
      gone = true;
    };
    // follow is stable for a panel; reload only when the open file changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface.kind, surface.id]);

  // Each new request handed in (from the Docs list, or "Refresh with Aicser") is sent once.
  const autoAsked = useRef<string | null>(null);
  useEffect(() => {
    if (!autoAsk || autoAsked.current === autoAsk) return;
    autoAsked.current = autoAsk;
    void ask(autoAsk);
    // ask reads the latest state when it runs; this fires once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAsk]);

  // Inline ⌘J question from the editor: sent once per unique id.
  const askedQuestionId = useRef<number | null>(null);
  useEffect(() => {
    if (!pendingQuestion || askedQuestionId.current === pendingQuestion.id) return;
    askedQuestionId.current = pendingQuestion.id;
    void ask(pendingQuestion.text);
    // ask reads the latest state when it runs; this fires once per question id
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuestion]);

  return (
    <aside className="flex h-full w-full flex-col border-l bg-background" aria-label={uiText("Ask Aicser")}>
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="m-0 flex items-center gap-2 text-sm font-semibold">
          <AicserAvatar size={22} active={running} /> <UiText s="Ask Aicser" />
        </h2>
        {onClose ? (
          <Button size="icon-sm" variant="ghost" aria-label={uiText("Close")} onClick={onClose}>
            <X />
          </Button>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {!turns.length ? (
          <p className="m-0 text-sm text-muted-foreground">
            {placeholder ?? 'Ask about this file, or ask for a change. Aicser reads it and your data, makes the change, and you can undo it.'}
          </p>
        ) : null}
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          {turns.map((turn, i) => (
            <TurnView
              key={i}
              turn={turn}
              last={i === turns.length - 1}
              onUndo={(index) => void undo(turn, index)}
              onApprove={(allow) => void act('approve', { allow })}
              onAnswer={(answer) => void act('answer', { text: answer })}
              onFollowUp={(goal) => void ask(goal)}
            />
          ))}
        </ol>
        <div ref={endRef} />
      </div>

      <form
        className="flex flex-col gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text);
        }}
      >
        {selection ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <TextSelect className="size-3.5" aria-hidden="true" /> <UiText s="About your selection" />
          </span>
        ) : null}
        <div className="relative">
          <Textarea
            aria-label={uiText("Your request")}
            placeholder={running ? 'Working…' : 'Ask or describe a change'}
            className="min-h-16 resize-none pr-11"
            value={text}
            disabled={starting}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void ask(text);
              }
            }}
          />
          {running ? (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="absolute right-2 bottom-2"
              aria-label={uiText("Stop")}
              onClick={() => void act('cancel')}
            >
              <Square />
            </Button>
          ) : (
            <Button type="submit" size="icon-sm" className="absolute right-2 bottom-2" aria-label={uiText("Send")} disabled={!text.trim() || starting}>
              {starting ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            </Button>
          )}
        </div>
      </form>
    </aside>
  );
}

function TurnView({
  turn,
  last,
  onUndo,
  onApprove,
  onAnswer,
  onFollowUp,
}: {
  turn: Turn;
  last: boolean;
  onUndo: (index: number) => void;
  onApprove: (allow: boolean) => void;
  onAnswer: (text: string) => void;
  onFollowUp: (goal: string) => void;
}) {
  const t = turn.task;
  const done = t ? TASK_DONE_STATUSES.includes(t.status) : false;
  const working = !t || (!done && t.status !== 'waiting_approval');
  const lastStep = [...turn.steps].reverse().find((s) => s.summary || s.tool);
  const activity = t?.running_step?.tool ? toolWords(t.running_step.tool) : lastStep?.summary || (lastStep?.tool ? toolWords(lastStep.tool) : 'Starting');
  const answer = t?.result?.answer || (working ? t?.draft : null);
  return (
    <li className="flex flex-col gap-2">
      <p className="m-0 self-end rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">{turn.question}</p>
      {working ? (
        <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> {activity}
        </p>
      ) : null}
      {answer ? (
        <div className="text-sm">
          <MarkdownRenderer content={answer} />
        </div>
      ) : null}
      {t?.status === 'failed' ? <p className="m-0 text-sm text-destructive">{t.error || 'That did not work. Try again.'}</p> : null}
      {t?.status === 'waiting_approval' && t.pending ? (
        <Pending pending={t.pending} onApprove={onApprove} onAnswer={onAnswer} />
      ) : null}
      {(t?.outputs ?? []).length ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {(t?.outputs ?? []).map((o, i) => (
            <li key={i} className={cn('flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs', o.undone && 'opacity-60')}>
              <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{o.summary || o.title}</span>
              {o.undo && !o.undone ? (
                <Button size="xs" variant="ghost" onClick={() => onUndo(i)}>
                  <RotateCcw /> <UiText s="Undo" />
                </Button>
              ) : o.undone ? (
                <span className="text-muted-foreground"><UiText s="Undone" /></span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {last && done && t?.result?.follow_ups?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {t.result.follow_ups.slice(0, 3).map((f) => (
            <Button key={f.goal} size="xs" variant="outline" className="h-auto py-1 whitespace-normal text-left" onClick={() => onFollowUp(f.goal)}>
              {f.label}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function Pending({
  pending,
  onApprove,
  onAnswer,
}: {
  pending: NonNullable<Task['pending']>;
  onApprove: (allow: boolean) => void;
  onAnswer: (text: string) => void;
}) {
  const uiText = useUiText();
  const [reply, setReply] = useState('');
  const tApproval = useTranslations('approval_card');
  if (pending.type === 'question') {
    return (
      <div className="flex flex-col gap-2 rounded-md border p-2 text-sm">
        <p className="m-0">{pending.question}</p>
        {pending.options?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {pending.options.map((o) => (
              <Button key={o} size="xs" variant="outline" onClick={() => onAnswer(o)}>
                {o}
              </Button>
            ))}
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.trim()) onAnswer(reply.trim());
            }}
          >
            <Textarea aria-label={uiText("Your answer")} className="min-h-9" value={reply} onChange={(e) => setReply(e.target.value)} />
            <Button type="submit" size="sm" disabled={!reply.trim()}>
              <UiText s="Send" />
            </Button>
          </form>
        )}
      </div>
    );
  }
  // What will change, in the change's own words; the tool's description is for the model, not the person.
  const changes = (pending.preview?.changes ?? []).map((c) => c.field).filter((f) => f && !/^(words|slides)$/.test(f)).slice(0, 6);
  const reason = pending.sensitive?.length ? pending.description : null;
  return (
    <ApprovalCard
      title={pending.preview?.title || tApproval('default_title')}
      who="Aicser"
      risky={Boolean(reason)}
      riskReason={reason}
      onAllow={() => onApprove(true)}
      onDecline={() => onApprove(false)}
    >
      {changes.length ? (
        <ul className="m-0 list-disc pl-5 text-muted-foreground">
          {changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      ) : null}
    </ApprovalCard>
  );
}
