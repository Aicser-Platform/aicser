'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, Ellipsis, MessageSquare, RotateCcw, Send } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Avatar, AvatarFallback } from '@/components/aicser-ui/avatar';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify as message } from '@/lib/ui/notify';
import { useFormatter, useTranslations } from 'next-intl';
import { useAuthStore } from '@/stores/useAuthStore';
import { MentionInput, MentionText, fromBody, toBody } from '@/components/mentions/MentionInput';
import { useDashboardComments } from '../hooks/useDashboardComments';
import type { DashboardComment, DashboardCommentThread } from '../utils/collaborationTypes';
import { friendlyError } from '@/utils/friendlyError';

const MAX_BODY = 4000;
const UNDO_MS = 6000;

type Props = {
  dashboardId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedWidgetId?: string | null;
  /** Title of a widget on this dashboard, to label threads attached to it. */
  widgetTitle?: (widgetId: string) => string | undefined;
  /** Dashboard editors may remove anyone's comment (the server checks this too). */
  canModerate?: boolean;
  /** Called after a new top-level comment is saved (e.g. to mirror it to the linked feed post). */
  onCommentPosted?: (body: string, widgetId: string | null) => void;
  /** Toolbar trigger sits in the dashboard header (scrolls with chrome). */
  variant?: 'toolbar' | 'floating';
  /** Another resource with the same comments API (e.g. '/api/notebooks'); default dashboards. */
  apiRoot?: string;
  /** Wording for what threads attach to, when it isn't a dashboard widget (e.g. a notebook cell). */
  anchorTerms?: { attach: (name: string) => string; on: string; only: string; selected: string };
  /** Match the host toolbar's button size. */
  triggerSize?: 'small' | 'middle';
};

type Filter = 'open' | 'resolved';

export function DashboardCollabCommentsPanel({
  dashboardId,
  open,
  onOpenChange,
  selectedWidgetId,
  widgetTitle,
  canModerate = false,
  onCommentPosted,
  variant = 'toolbar',
  apiRoot,
  anchorTerms,
  triggerSize = 'small',
}: Props) {
  const t = useTranslations('dashboards');
  const format = useFormatter();
  const selfId = useAuthStore((s) => s.user?.id ?? null);
  const { threads, loading, error, openCount, reload, add, edit, setResolved, remove } = useDashboardComments(
    dashboardId,
    true,
    apiRoot
  );

  const [filter, setFilter] = useState<Filter>('open');
  const [onlyWidget, setOnlyWidget] = useState(true);
  const [draft, setDraft] = useState('');
  const [attachToWidget, setAttachToWidget] = useState(true);
  // Which action is saving: 'new', 'edit', or a thread id (reply / resolve).
  const [busy, setBusy] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  // Deletes wait a few seconds with Undo (instead of a confirmation dialog) before reaching the server.
  const [pendingDelete, setPendingDelete] = useState<Set<string>>(new Set());
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // People picked with @ in any box here (name -> user id), and whether the @ list is open.
  const people = useRef<Record<string, string>>({});
  const picking = useRef(false);
  const enterSends = (e: React.KeyboardEvent, send: () => void) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (picking.current) {
      picking.current = false; // this Enter picks a person from the list
      return;
    }
    e.preventDefault();
    send();
  };
  const startEdit = (c: DashboardComment) => {
    const { text, people: found } = fromBody(c.body);
    Object.assign(people.current, found);
    setEditing({ id: c.id, body: text });
  };

  useEffect(() => {
    if (open) void reload(); // catch up on anything missed while closed without a live socket
  }, [open, reload]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  const fail = (e: unknown) => message.error(friendlyError(e, t('collab_comments_error')));

  const visible = useMemo(() => {
    const scoped = selectedWidgetId && onlyWidget ? threads.filter((c) => c.widget_id === selectedWidgetId) : threads;
    return scoped
      .map((c) => ({ ...c, replies: c.replies.filter((r) => !pendingDelete.has(r.id)) }))
      .filter((c) => !pendingDelete.has(c.id) && (filter === 'resolved' ? !!c.resolved_at : !c.resolved_at));
  }, [threads, selectedWidgetId, onlyWidget, filter, pendingDelete]);

  const resolvedCount = threads.filter((c) => c.resolved_at && !c.deleted).length;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    const body = toBody(draft.trim(), people.current);
    if (!body) return;
    const widgetId = selectedWidgetId && attachToWidget ? selectedWidgetId : null;
    if (await run('new', () => add(body, { widgetId }))) {
      setDraft('');
      setFilter('open');
      onCommentPosted?.(body, widgetId);
    }
  };

  const submitReply = async (threadId: string) => {
    const body = toBody(replyDraft.trim(), people.current);
    if (!body) return;
    if (await run(threadId, () => add(body, { parentId: threadId }))) {
      setReplyDraft('');
      setReplyTo(null);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    const body = toBody(editing.body.trim(), people.current);
    if (!body) return;
    if (await run('edit', () => edit(editing.id, body))) setEditing(null);
  };

  const scheduleDelete = (id: string) => {
    setPendingDelete((prev) => new Set(prev).add(id));
    const undo = () => {
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setPendingDelete((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      message.destroy(`comment-deleted-${id}`);
    };
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        remove(id)
          .catch(fail)
          .finally(() =>
            setPendingDelete((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            })
          );
      }, UNDO_MS)
    );
    message.open({
      key: `comment-deleted-${id}`,
      type: 'info',
      duration: UNDO_MS / 1000,
      content: (
        <span>
          {t('collab_comments_deleted')}{' '}
          <button type="button" className="underline" onClick={undo}>
            {t('collab_comments_undo')}
          </button>
        </span>
      ),
    });
  };

  const when = (c: DashboardComment) => (c.created_at ? format.relativeTime(new Date(c.created_at)) : '');

  const renderComment = (c: DashboardComment, thread: DashboardCommentThread, isReply: boolean) => {
    const mine = !!selfId && c.author.id === selfId;
    const name = c.author.name || t('collab_comments_anonymous');
    if (c.deleted) {
      return (
        <p className="dashboard-comment-deleted m-0 text-sm italic text-muted-foreground">
          {t('collab_comments_removed')}
        </p>
      );
    }
    const menuItems = [
      ...(mine ? [{ key: 'edit', label: t('collab_comments_edit') }] : []),
      ...(mine || canModerate ? [{ key: 'delete', label: t('collab_comments_delete'), danger: true }] : []),
    ];
    return (
      <div className={`dashboard-comment${isReply ? ' dashboard-comment--reply' : ''}`}>
        <Avatar size={isReply ? 'sm' : 'default'} className="dashboard-comment-avatar">
          <AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="dashboard-comment-main">
          <div className="dashboard-comment-meta">
            <span className="dashboard-comment-author font-medium">
              {name}
            </span>
            <span className="dashboard-comment-time text-muted-foreground">
              {when(c)}
              {c.edited_at ? ` · ${t('collab_comments_edited')}` : ''}
            </span>
            {menuItems.length ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="dashboard-comment-more"
                    aria-label={t('collab_comments_more')}
                  >
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {mine ? (
                    <DropdownMenuItem onSelect={() => startEdit(c)}>{t('collab_comments_edit')}</DropdownMenuItem>
                  ) : null}
                  {mine || canModerate ? (
                    <DropdownMenuItem variant="destructive" onSelect={() => scheduleDelete(c.id)}>
                      {t('collab_comments_delete')}
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
          {editing?.id === c.id ? (
            <div className="dashboard-comment-editor">
              <MentionInput
                people={people}
                autoSize={{ minRows: 2, maxRows: 8 }}
                maxLength={MAX_BODY}
                value={editing.body}
                autoFocus
                onSearch={() => {
                  picking.current = true;
                }}
                onSelect={() => {
                  picking.current = false;
                }}
                onChange={(text) => setEditing({ id: c.id, body: text })}
                onKeyDown={(e) => enterSends(e, () => void saveEdit())}
              />
              <div className="dashboard-comment-actions">
                <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                  {t('collab_comments_cancel')}
                </Button>
                <Button
                  size="sm"
                  disabled={busy === 'edit' || !editing.body.trim()}
                  onClick={() => void saveEdit()}
                >
                  {busy === 'edit' ? <Spinner /> : null}
                  {t('collab_comments_save')}
                </Button>
              </div>
            </div>
          ) : (
            <p className="dashboard-comment-body m-0">
              <MentionText body={c.body} />
            </p>
          )}
          {!isReply && thread.widget_id && !(selectedWidgetId && onlyWidget) ? (
            <Badge variant="outline" className="dashboard-comment-widget">
              {widgetTitle?.(thread.widget_id) || anchorTerms?.on || t('collab_comments_on_widget')}
            </Badge>
          ) : null}
        </div>
      </div>
    );
  };

  const trigger = (
    <span className="relative inline-flex">
      <Button
        variant="outline"
        size={triggerSize === 'middle' ? 'default' : 'sm'}
        className={`dashboard-collab-comments-trigger no-print no-export${
          variant === 'toolbar' ? ' dashboard-collab-comments-trigger--toolbar' : ''
        }`}
        onClick={() => onOpenChange(true)}
        aria-label={t('collab_comments_open')}
      >
        <MessageSquare />
      </Button>
      {openCount > 0 ? (
        <Badge className="absolute -top-1 -right-1 px-1">{openCount}</Badge>
      ) : null}
    </span>
  );

  return (
    <AicserUi>
      {variant === 'floating' ? (
        <div className="dashboard-collab-comments-anchor no-print no-export">{trigger}</div>
      ) : (
        trigger
      )}

      <Sheet open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
        <SheetContent
          side="right"
          className="dashboard-collab-comments-drawer no-print flex w-[380px] flex-col gap-3 sm:max-w-[380px]"
        >
          <SheetHeader>
            <SheetTitle>{t('collab_comments_title')}</SheetTitle>
          </SheetHeader>
        <div className="dashboard-comments-toolbar">
          <Segmented<Filter>
            size="sm"
            label={t('collab_comments_title')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'open', label: `${t('collab_comments_filter_open')} (${openCount})` },
              { value: 'resolved', label: `${t('collab_comments_filter_resolved')} (${resolvedCount})` },
            ]}
          />
          {selectedWidgetId ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={onlyWidget} onCheckedChange={(c) => setOnlyWidget(c === true)} />
              {anchorTerms?.only ?? t('collab_comments_only_widget')}
            </label>
          ) : null}
        </div>

        {error ? <Alert variant="warning" title={t('collab_comments_load_failed')} /> : null}

        <div className="dashboard-comments-list">
          {loading && threads.length === 0 ? (
            <Spinner />
          ) : visible.length === 0 ? (
            <Empty
              title={filter === 'resolved' ? t('collab_comments_empty_resolved') : t('collab_comments_empty')}
            />
          ) : (
            visible.map((thread) => (
              <div
                key={thread.id}
                className={`dashboard-comment-thread${thread.resolved_at ? ' dashboard-comment-thread--resolved' : ''}${
                  thread.widget_id && thread.widget_id === selectedWidgetId ? ' dashboard-comment-thread--selected' : ''
                }`}
              >
                {renderComment(thread, thread, false)}
                {thread.replies.map((r) => (
                  <React.Fragment key={r.id}>{renderComment(r, thread, true)}</React.Fragment>
                ))}
                {replyTo === thread.id ? (
                  <div className="dashboard-comment-editor dashboard-comment--reply">
                    <MentionInput
                      people={people}
                      autoSize={{ minRows: 1, maxRows: 6 }}
                      maxLength={MAX_BODY}
                      value={replyDraft}
                      autoFocus
                      placeholder={t('collab_comments_reply_placeholder')}
                      onSearch={() => {
                        picking.current = true;
                      }}
                      onSelect={() => {
                        picking.current = false;
                      }}
                      onChange={setReplyDraft}
                      onKeyDown={(e) => enterSends(e, () => void submitReply(thread.id))}
                    />
                    <div className="dashboard-comment-actions">
                      <Button size="sm" variant="outline" onClick={() => setReplyTo(null)}>
                        {t('collab_comments_cancel')}
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy === thread.id || !replyDraft.trim()}
                        onClick={() => void submitReply(thread.id)}
                      >
                        {busy === thread.id ? <Spinner /> : null}
                        {t('collab_comments_reply')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="dashboard-comment-thread-actions">
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => {
                        setReplyTo(thread.id);
                        setReplyDraft('');
                      }}
                    >
                      {t('collab_comments_reply')}
                    </Button>
                    {!thread.deleted ? (
                      <Button
                        variant="link"
                        size="sm"
                        disabled={busy === thread.id}
                        onClick={() => void run(thread.id, () => setResolved(thread.id, !thread.resolved_at))}
                      >
                        {busy === thread.id ? <Spinner /> : thread.resolved_at ? <RotateCcw /> : <CheckCircle />}
                        {thread.resolved_at ? t('collab_comments_reopen') : t('collab_comments_resolve')}
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <div className="dashboard-comments-composer">
          {selectedWidgetId ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={attachToWidget} onCheckedChange={(c) => setAttachToWidget(c === true)} />
              {anchorTerms
                ? anchorTerms.attach(widgetTitle?.(selectedWidgetId) || anchorTerms.selected)
                : t('collab_comments_attach_widget', {
                    widget: widgetTitle?.(selectedWidgetId) || t('collab_comments_selected_widget'),
                  })}
            </label>
          ) : null}
          <MentionInput
            people={people}
            autoSize={{ minRows: 2, maxRows: 8 }}
            maxLength={MAX_BODY}
            value={draft}
            onChange={setDraft}
            placeholder={t('collab_comments_placeholder')}
            onSearch={() => {
              picking.current = true;
            }}
            onSelect={() => {
              picking.current = false;
            }}
            onKeyDown={(e) => enterSends(e, () => void submit())}
          />
          <Button
            className="w-full"
            disabled={busy === 'new' || !draft.trim()}
            onClick={() => void submit()}
          >
            {busy === 'new' ? <Spinner /> : <Send />}
            {t('collab_comments_send')}
          </Button>
        </div>
        </SheetContent>
      </Sheet>
    </AicserUi>
  );
}

export default DashboardCollabCommentsPanel;
