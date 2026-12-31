'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { Check, MessageSquare, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Textarea } from '@/components/aicser-ui/textarea';
import { commentRanges } from '@/lib/docs/commentMark';
import { cn } from '@/lib/ui/utils';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

export type DocComment = {
  id: string;
  parent_id: string | null;
  body: string;
  quote: string | null;
  author: string;
  mine: boolean;
  resolved: boolean;
  created_at: string | null;
};

const json = (method: string, body?: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const msg = (e: unknown) => (plainError(e));
const ASK_AICSER = /(^|\s)@aicser\b/i;

/** A new thread waiting for its first comment: the words it is about. */
export type DraftThread = { id: string; quote: string; from: number; to: number } | null;

/**
 * Comments down the side, like Word and Google Docs: one thread per marked passage, oldest first by place
 * in the document, replies, Resolve. "@Aicser" in a comment hands the passage and request to Ask Aicser.
 */
export function CommentsPanel({
  editor,
  documentId,
  canEdit,
  draft,
  onDraftDone,
  focusId,
  onAskAicser,
  onClose,
}: Readonly<{
  editor: Editor;
  documentId: string;
  canEdit: boolean;
  draft: DraftThread;
  onDraftDone: () => void;
  focusId?: string | null;
  onAskAicser?: (request: string, quote: string | null) => void;
  onClose: () => void;
}>) {
  const uiText = useUiText();
  const qc = useQueryClient();
  const key = ['doc-comments', documentId];
  const comments = useQuery({
    queryKey: key,
    queryFn: () => fetchApi<{ items: DocComment[] }>(`api/office-files/${encodeURIComponent(documentId)}/comments`).then((r) => r.items),
    refetchInterval: 30_000,
  });
  const [showResolved, setShowResolved] = useState(false);
  const [active, setActive] = useState<string | null>(focusId ?? null);
  useEffect(() => {
    if (focusId) setActive(focusId);
  }, [focusId]);

  const add = useMutation({
    mutationFn: (b: { id?: string; body: string; quote?: string | null; parent_id?: string | null }) =>
      fetchApi<DocComment>(`api/office-files/${encodeURIComponent(documentId)}/comments`, json('POST', b)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => toast.error(`Couldn't add the comment: ${msg(e)}`),
  });
  const patch = useMutation({
    mutationFn: ({ id, ...b }: { id: string; resolved?: boolean; body?: string }) =>
      fetchApi<DocComment>(`api/office-files/${encodeURIComponent(documentId)}/comments/${encodeURIComponent(id)}`, json('PATCH', b)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => toast.error(msg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => fetchApi(`api/office-files/${encodeURIComponent(documentId)}/comments/${encodeURIComponent(id)}`, json('DELETE')),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
    onError: (e) => toast.error(msg(e)),
  });

  // Threads in document order (where their words are), then any whose words are gone.
  const threads = useMemo(() => {
    const all = comments.data ?? [];
    const ranges = commentRanges(editor.state.doc as never);
    const roots = all.filter((c) => !c.parent_id);
    const order = (c: DocComment) => ranges.get(c.id)?.[0] ?? Number.MAX_SAFE_INTEGER;
    return roots
      .sort((a, b) => order(a) - order(b))
      .map((root) => ({ root, replies: all.filter((c) => c.parent_id === root.id), anchored: ranges.has(root.id) }));
    // ranges follow the document; comments.data changes when threads do
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments.data, editor.state.doc]);

  const select = (id: string) => {
    setActive(id);
    const range = commentRanges(editor.state.doc as never).get(id);
    if (range) {
      editor.chain().setTextSelection({ from: range[0], to: range[1] }).scrollIntoView().run();
    }
  };

  const unmark = (id: string) => {
    const range = commentRanges(editor.state.doc as never).get(id);
    if (range && canEdit) editor.chain().setTextSelection({ from: range[0], to: range[1] }).unsetMark('comment').run();
  };

  const startThread = async (text: string) => {
    if (!draft) return;
    const body = text.trim();
    const made = await add.mutateAsync({ id: draft.id, body, quote: draft.quote });
    if (canEdit) {
      editor.chain().setTextSelection({ from: draft.from, to: draft.to }).setMark('comment', { commentId: made.id }).run();
    }
    onDraftDone();
    setActive(made.id);
    if (ASK_AICSER.test(body)) onAskAicser?.(body.replace(ASK_AICSER, ' ').trim(), draft.quote);
  };

  const open = threads.filter((t) => !t.root.resolved);
  const resolved = threads.filter((t) => t.root.resolved);

  return (
    <aside className="flex h-full w-full flex-col border-l bg-background" aria-label={uiText("Comments")}>
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="m-0 flex items-center gap-2 text-sm font-semibold">
          <MessageSquare className="size-4" aria-hidden="true" /> <UiText s="Comments" />
        </h2>
        <Button size="icon-sm" variant="ghost" aria-label={uiText("Close comments")} onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {draft ? (
          <Composer
            quote={draft.quote}
            placeholder={uiText("Comment, or @Aicser to ask for a change")}
            busy={add.isPending}
            onCancel={onDraftDone}
            onSubmit={(t) => void startThread(t)}
          />
        ) : null}
        {!open.length && !draft ? (
          <p className="m-0 text-sm text-muted-foreground">
            <UiText s="Select words and press Comment to start a thread. Write @Aicser in a comment to have Aicser act on it." />
          </p>
        ) : null}
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {open.map((t) => (
            <Thread
              key={t.root.id}
              root={t.root}
              replies={t.replies}
              anchored={t.anchored}
              active={active === t.root.id}
              canResolve={t.root.mine || canEdit}
              onSelect={() => select(t.root.id)}
              onReply={(text) => {
                void add.mutateAsync({ body: text, parent_id: t.root.id }).then(() => {
                  if (ASK_AICSER.test(text)) onAskAicser?.(text.replace(ASK_AICSER, ' ').trim(), t.root.quote);
                });
              }}
              onResolve={() => {
                patch.mutate({ id: t.root.id, resolved: true });
                unmark(t.root.id);
              }}
              onDelete={(id) => {
                remove.mutate(id);
                if (id === t.root.id) unmark(id);
              }}
            />
          ))}
        </ul>
        {resolved.length ? (
          <div className="mt-4">
            <Button size="xs" variant="ghost" onClick={() => setShowResolved((v) => !v)}>
              {showResolved ? 'Hide' : 'Show'} resolved ({resolved.length})
            </Button>
            {showResolved ? (
              <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0 opacity-70">
                {resolved.map((t) => (
                  <li key={t.root.id} className="rounded-md border p-2 text-xs">
                    {t.root.quote ? <p className="m-0 mb-1 truncate italic text-muted-foreground">“{t.root.quote}”</p> : null}
                    <p className="m-0">
                      <strong>{t.root.author}</strong>: {t.root.body}
                    </p>
                    <Button size="xs" variant="link" className="px-0" onClick={() => patch.mutate({ id: t.root.id, resolved: false })}>
                      <UiText s="Reopen" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function Composer({
  quote,
  placeholder,
  busy,
  onCancel,
  onSubmit,
}: Readonly<{ quote?: string | null; placeholder: string; busy?: boolean; onCancel?: () => void; onSubmit: (text: string) => void }>) {
  const uiText = useUiText();
  const [text, setText] = useState('');
  const send = () => {
    if (!text.trim()) return;
    onSubmit(text.trim());
    setText('');
  };
  return (
    <div className="mb-3 flex flex-col gap-2 rounded-md border p-2">
      {quote ? <p className="m-0 truncate text-xs italic text-muted-foreground">“{quote}”</p> : null}
      <Textarea
        autoFocus={!!onCancel}
        aria-label={uiText("Comment")}
        placeholder={placeholder}
        className="min-h-16 text-sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
        }}
      />
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button size="xs" variant="ghost" onClick={onCancel}>
            <UiText s="Cancel" />
          </Button>
        ) : null}
        <Button size="xs" onClick={send} disabled={!text.trim() || busy}>
          <UiText s="Comment" />
        </Button>
      </div>
    </div>
  );
}

function Thread({
  root,
  replies,
  anchored,
  active,
  canResolve,
  onSelect,
  onReply,
  onResolve,
  onDelete,
}: Readonly<{
  root: DocComment;
  replies: DocComment[];
  anchored: boolean;
  active: boolean;
  canResolve: boolean;
  onSelect: () => void;
  onReply: (text: string) => void;
  onResolve: () => void;
  onDelete: (id: string) => void;
}>) {
  const uiText = useUiText();
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  return (
    <li
      className={cn('rounded-md border bg-card p-2 text-sm transition-colors', active && 'border-primary ring-1 ring-primary')}
      onClick={onSelect}
    >
      {root.quote ? (
        <p className={cn('m-0 mb-1 truncate text-xs italic text-muted-foreground', !anchored && 'line-through')} title={anchored ? undefined : 'These words were changed or removed'}>
          “{root.quote}”
        </p>
      ) : null}
      {[root, ...replies].map((c) => (
        <div key={c.id} className="group mb-1.5">
          <p className="m-0 flex items-center gap-2 text-xs text-muted-foreground">
            <strong className="text-foreground">{c.author}</strong> {when(c.created_at)}
            {c.mine ? (
              <button
                type="button"
                aria-label={uiText("Delete comment")}
                className="ml-auto cursor-pointer border-0 bg-transparent p-0 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(c.id);
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            ) : null}
          </p>
          <p className="m-0 whitespace-pre-wrap">{c.body}</p>
        </div>
      ))}
      {active ? (
        <div onClick={(e) => e.stopPropagation()}>
          <Composer placeholder={uiText("Reply")} onSubmit={onReply} />
          {canResolve ? (
            <Button size="xs" variant="outline" onClick={onResolve}>
              <Check /> <UiText s="Resolve" />
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
