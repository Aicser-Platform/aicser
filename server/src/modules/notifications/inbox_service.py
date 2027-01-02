"""
Assemble the header Activity inbox for AISER:

- **Team**: pending org invitations
- **Alert**: alert rule firings (threshold / SQL monitors)
- **AI**: failed or low-quality LLM steps for this user (llm_audit_log)
- **Feed**: mentions/comments/reactions/shares/follows/approvals on the user's Feed
  activity (feed_notifications table) — previously tracked only by the Feed page's
  own bell icon, invisible from the header inbox everything else surfaces through.
- **Comment**: new dashboard comments by others — on dashboards the user created, or in
  threads the user is part of.
- **Activity** (data): failed pipeline runs and runs whose quality checks flagged them
  (far fewer rows than usual), and cleaning recipes AI agents drafted for a person to review.
- **Activity** (adoption): contextual setup nudges from real usage (data sources, chat, monitors,
  dashboards) — dismiss keys stored in user_settings alongside other preferences.
- **Catalog**: open quality incidents on assets the user follows or was handed, tasks assigned to
  them, and new messages on assets they follow.
- **AI** (agent): Aicser Agent tasks waiting for this person's approval or answer, and tasks that
  finished in the last day.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

import sqlalchemy as sa
from sqlalchemy.ext.asyncio import AsyncSession

from src.modules.alerts.alert_rules_service import AlertRulesService
from src.modules.invitations.service import InvitationService
from src.modules.notifications.inbox_state import notification_priority, ts_sort_value
from src.modules.notifications.schemas import NotificationAction, NotificationItem

logger = logging.getLogger(__name__)

MAX_INBOX_ITEMS = 32
MAX_ACTIVITY_TIPS = 4
ALERT_EVENT_LIMIT = 10
AI_AUDIT_LIMIT = 8
FEED_NOTIFICATION_LIMIT = 10
COMMENT_NOTIFICATION_LIMIT = 10
COMMENT_LOOKBACK_DAYS = 14


def _iso(dt: Any) -> Optional[str]:
    if dt is None:
        return None
    if isinstance(dt, datetime):
        return dt.isoformat()
    return str(dt)


def _truncate(text: Optional[str], n: int = 220) -> str:
    if not text:
        return ""
    t = str(text).strip()
    return t if len(t) <= n else t[: n - 1] + "…"


def _classify_ai_error(error_code: Optional[str], error_message: Optional[str]) -> str:
    """Maps a raw LLM/provider failure to a short, actionable message with zero
    technical detail — no exception class names, internal hostnames, raw HTML
    error pages, or Python object reprs. The activity inbox is user-facing,
    not a server log; error_message here can be up to 2000 chars of whatever
    the provider's SDK raised (litellm.NotFoundError with an HTML body,
    "Cannot connect to host ollama:11434", etc.) and none of that belongs in
    front of an end user. Classification is allowlist-based against litellm's
    stable exception-name contract and our own known error_code values, so
    anything unrecognized falls back to a generic message instead of ever
    forwarding the raw string — this can't leak a new/unclassified error
    shape the way a truncate-and-display approach would."""
    text = f"{error_code or ''} {error_message or ''}".lower()

    if "circuitbreaker" in text or "circuit breaker" in text:
        return "The AI service is temporarily overloaded — please try again in a few minutes."
    if any(k in text for k in ("authenticationerror", "invalid subscription key", "invalid api key", "unauthorized")):
        return "The AI service's credentials need attention — ask an admin to check the AI provider settings."
    if "notfounderror" in text or ("deployment" in text and "not found" in text):
        return "The AI service isn't fully configured — ask an admin to check the AI provider settings."
    if any(k in text for k in ("apiconnectionerror", "cannot connect", "connection refused", "connection error")):
        return "Couldn't reach the AI service — please try again shortly."
    if error_code == "rate_limit" or "rate limit" in text or " 429" in text:
        return "The AI service is busy right now — please try again in a moment."
    if error_code == "timeout" or "timeout" in text or "timed out" in text:
        return "That request took too long — try a simpler question or a narrower time range."
    return "AI step failed — retry with a simpler question or check your data source."


async def invitation_notifications(db: AsyncSession, email: str) -> list[NotificationItem]:
    if not email or not str(email).strip():
        return []
    try:
        raw = await InvitationService.list_pending_invitations_for_email(db, email)
    except Exception as e:
        logger.warning("inbox invitations failed: %s", e)
        return []
    items: list[NotificationItem] = []
    for row in raw:
        org = row.get("organization_name") or "Organization"
        role = row.get("role_display_name") or "member"
        items.append(
            NotificationItem(
                id=f"invitation-{row['id']}",
                kind="invitation",
                title=f"Team · Invite to {org}",
                message=_truncate(f"You're invited as {role}. Open Team settings to accept."),
                severity="info",
                created_at=_iso(row.get("invited_at")),
                href="/settings?tab=team",
                actions=[
                    NotificationAction(label="Open Team", href="/settings?tab=team"),
                ],
            )
        )
    return items


async def data_alert_notifications(db: AsyncSession, org_id: str) -> list[NotificationItem]:
    if not org_id:
        return []
    try:
        svc = AlertRulesService(db)
        events = await svc.list_events(org_id, limit=ALERT_EVENT_LIMIT)
    except Exception as e:
        logger.debug("inbox alerts skipped: %s", e)
        return []
    items: list[NotificationItem] = []
    for ev in events:
        st = (ev.get("status") or "").lower()
        if st not in ("firing", "acknowledged"):
            continue
        msg = (ev.get("message") or "").strip() or "Threshold or rule condition matched."
        event_id = str(ev.get("id") or "")
        actions: list[NotificationAction] = [
            NotificationAction(label="View events", href="/alerts?tab=events"),
        ]
        if st == "firing" and event_id:
            actions.append(
                NotificationAction(
                    label="Acknowledge",
                    inline="ack_alert",
                    target_id=event_id,
                )
            )
        items.append(
            NotificationItem(
                id=f"alert-{event_id}" if event_id else f"alert-unknown-{len(items)}",
                kind="alert",
                title=f"Monitor · {ev.get('rule_name') or 'Rule'}",
                message=_truncate(msg),
                severity="critical" if st == "firing" else "warning",
                created_at=_iso(ev.get("triggered_at")),
                href="/alerts?tab=events",
                actions=actions,
            )
        )
    return items


async def ai_pipeline_notifications(db: AsyncSession, org_id: str, user_id: str) -> list[NotificationItem]:
    """
    Recent LLM audit rows for this user in this org where the step failed or finished without valid output.
    Scoped to user_id to keep the inbox personal and low-noise.
    One row per request_id (latest failure) to avoid stacking duplicate nodes from the same chat turn.
    """
    if not org_id or not user_id:
        return []
    try:
        result = await db.execute(
            sa.text(
                """
                SELECT id::text AS id, request_id, node_name, model, error_code, error_message,
                       success, outcome, valid_output, is_final, created_at
                FROM llm_audit_log
                WHERE organization_id = :org_id
                  AND user_id = :user_id
                  AND (
                    success IS FALSE
                    OR LOWER(COALESCE(outcome, '')) = 'error'
                    OR (COALESCE(is_final, FALSE) = TRUE AND COALESCE(valid_output, FALSE) = FALSE)
                  )
                ORDER BY created_at DESC
                LIMIT :limit
                """
            ),
            {"org_id": org_id, "user_id": user_id, "limit": AI_AUDIT_LIMIT * 3},
        )
        rows = result.mappings().all()
    except Exception as e:
        logger.debug("inbox llm_audit_log skipped (table or query): %s", e)
        return []

    # Two passes: classify each row first, then collapse adjacent rows that
    # produced the SAME classified message (e.g. the circuit breaker tripping
    # across several chat turns in a row) into one entry with a count —
    # without this, a single recurring provider outage floods the inbox with
    # near-duplicate rows differing only by timestamp, which reads as noise,
    # not signal. Grouping is on the classified message, not raw error_code/
    # error_message, so two different raw errors that both mean "can't reach
    # the AI service" still collapse together.
    classified: list[dict[str, Any]] = []
    seen_request: set[str] = set()
    for r in rows:
        rid = str(r.get("request_id") or "").strip()
        if rid and rid in seen_request:
            continue
        if rid:
            seen_request.add(rid)
        if len(classified) >= AI_AUDIT_LIMIT * 3:
            break

        if r.get("error_message") or r.get("error_code"):
            err = _classify_ai_error(r.get("error_code"), r.get("error_message"))
        elif r.get("success") is False or str(r.get("outcome") or "").lower() == "error":
            err = "AI step failed — retry with a simpler question or check your data source."
        else:
            err = "No usable chart or insight from this step — adjust context or try again."

        success = r.get("success")
        outcome = str(r.get("outcome") or "").lower()
        severity = "critical" if success is False or outcome == "error" else "warning"
        classified.append(
            {"id": r.get("id"), "message": err, "severity": severity, "created_at": r.get("created_at")}
        )

    items: list[NotificationItem] = []
    i = 0
    while i < len(classified) and len(items) < AI_AUDIT_LIMIT:
        group = [classified[i]]
        j = i + 1
        while j < len(classified) and classified[j]["message"] == classified[i]["message"]:
            group.append(classified[j])
            j += 1
        i = j

        latest = group[0]
        count = len(group)
        # Neither node_name (an internal LangGraph node id — "nl2sql",
        # "diagnostic_dimension_selector", "supervisor", ...) nor model (which
        # LLM/provider the org has configured, self-hosted Ollama included)
        # belongs in front of an end user — both are implementation/infra
        # detail, not something a title needs to convey. "AI Engine" alone,
        # consistent with the "Explore · Ask the AI Engine" tip below, is
        # exactly as actionable without exposing either.
        title = "AI Engine" if count == 1 else f"AI Engine · {count} recent failures"

        items.append(
            NotificationItem(
                id=f"ai-{latest['id']}",
                kind="ai",
                title=title,
                message=latest["message"],
                severity=latest["severity"],
                created_at=_iso(latest["created_at"]),
                href="/chat",
                actions=[
                    NotificationAction(label="Retry in chat", href="/chat"),
                    NotificationAction(label="Check data", href="/data"),
                ],
            )
        )
    return items


_CREDIT_WARNING_THRESHOLD = 0.8
_CREDIT_CRITICAL_THRESHOLD = 0.95


async def credit_usage_notifications(db: AsyncSession, org_id: str) -> list[NotificationItem]:
    """Early warning before an org hits its hard AI-credit cap. The existing
    check_ai_credit_limit (ee/modules/pricing/usage_tracker.py) only ever
    blocks AT 100% — a customer currently finds out they're capped by hitting
    a wall mid-workflow, with no advance notice. Computed fresh on every
    inbox load rather than a stored "already warned" flag, so it's always
    accurate and needs no extra state/cleanup."""
    if not org_id:
        return []
    try:
        from datetime import datetime, timezone
        from sqlalchemy import select, and_
        from src.modules.pricing.usage_tracker import _get_effective_plan_limits
        from src.modules.billing.models import OrganizationUsage

        _plan_slug, limits = await _get_effective_plan_limits(org_id, db)
        credit_limit = limits.get("ai_credits_limit", 0)
        if not credit_limit or credit_limit == -1:
            return []  # unlimited plan — nothing to warn about

        period_start = datetime.now(timezone.utc).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        stmt = select(OrganizationUsage).where(
            and_(
                OrganizationUsage.organization_id == org_id,
                OrganizationUsage.metric == "ai_credits",
                OrganizationUsage.period_start == period_start,
            )
        )
        result = await db.execute(stmt)
        usage = result.scalar_one_or_none()
        current_used = usage.used if usage else 0
        if credit_limit <= 0:
            return []
        ratio = current_used / credit_limit
        if ratio < _CREDIT_WARNING_THRESHOLD:
            return []

        pct = int(ratio * 100)
        severity = "critical" if ratio >= _CREDIT_CRITICAL_THRESHOLD else "warning"
        title = "AI Credits · Nearly exhausted" if severity == "critical" else "AI Credits · Approaching limit"
        message = (
            f"Your organization has used {current_used} of {credit_limit} AI credits this month ({pct}%). "
            + ("AI requests will be blocked once the limit is reached." if severity == "critical"
               else "Consider upgrading before you hit the limit.")
        )
        return [
            NotificationItem(
                id=f"credit-usage-{org_id}-{period_start.date().isoformat()}",
                kind="alert",
                title=title,
                message=message,
                severity=severity,
                created_at=None,
                href="/settings?tab=billing-subscription",
                actions=[NotificationAction(label="View plan", href="/settings?tab=billing-subscription")],
            )
        ]
    except Exception as e:
        logger.debug("inbox credit-usage warning skipped: %s", e)
        return []


_FEED_NOTIFICATION_COPY = {
    "mention": lambda actor: f"{actor} mentioned you in a post",
    "comment": lambda actor: f"{actor} commented on your post",
    "reaction": lambda actor: f"{actor} reacted to your post",
    "share": lambda actor: f"{actor} shared your post",
    "follow": lambda actor: f"{actor} started following you",
    "publish": lambda actor: "Your post was published",
}


def _share_link_copy(actor: str, metadata: dict) -> tuple[str, str]:
    title = metadata.get("title") or "A shared link"
    state = metadata.get("state")
    if state == "approved":
        return "Link approved", f"{actor} approved {title}. It's live now."
    if state == "declined":
        note = metadata.get("note")
        return "Link declined", f"{actor} declined {title}: {note}" if note else f"{actor} declined {title}."
    return "Approval needed", f"{actor} wants to share {title} outside the organization."


def _ai_agent_copy(actor: str, metadata: dict) -> tuple[str, str]:
    title = metadata.get("title") or "An agent"
    state = metadata.get("state")
    if state == "approved":
        return "Agent approved", f"{actor} approved {title}. It's live now."
    if state == "declined":
        note = metadata.get("note")
        return "Agent declined", f"{actor} declined {title}: {note}" if note else f"{actor} declined {title}."
    return "Approval needed", f"{actor} wants to publish the agent {title}."


def _feed_approval_copy(actor: str, metadata: Optional[dict]) -> tuple[str, str]:
    """Approval is the one feed-notification type whose meaning depends on
    metadata.status (pending/approved/rejected), not just its type string —
    see service_actions.py's three _create_notification(type="approval", ...)
    call sites (submit-for-review, approve, reject)."""
    if (metadata or {}).get("kind") == "share_link":
        return _share_link_copy(actor, metadata or {})
    if (metadata or {}).get("kind") == "ai_agent":
        return _ai_agent_copy(actor, metadata or {})
    if (metadata or {}).get("kind") == "drive_link":
        title = (metadata or {}).get("title") or "an export"
        state = (metadata or {}).get("state")
        if state == "approved":
            return "Drive · Download link approved", f"{actor} approved download links for {title}."
        if state == "declined":
            return "Drive · Download link declined", f"{actor} declined download links for {title}."
        return "Drive · Approval needed", f"{actor} asked to share {title} with a download link."
    if (metadata or {}).get("kind") == "document_signing":
        title = (metadata or {}).get("title") or "a document"
        return "Document · Your signature", f"{actor} asked you to sign {title}."
    status = str((metadata or {}).get("status") or "").lower()
    if status == "approved":
        return "Feed · Approved", "Your post was approved and published."
    if status == "rejected":
        reason = (metadata or {}).get("reason")
        return "Feed · Changes requested", f"Your post needs changes: {reason}" if reason else "Your post was not approved."
    return "Feed · Approval needed", f"{actor} submitted a post for your approval"


async def feed_notifications(db: AsyncSession, user_payload: Optional[dict]) -> list[NotificationItem]:
    """Mentions/comments/reactions/shares/follows/approvals on the user's Feed
    activity — surfaces the same feed_notifications rows the Feed page's own
    bell already shows, so collaboration doesn't require a separate place to
    check for it."""
    if not user_payload:
        return []
    try:
        from src.modules.feed.service import FeedService

        result = await FeedService(db).get_notifications(
            user_payload=user_payload, limit=FEED_NOTIFICATION_LIMIT, offset=0, unread_only=True
        )
    except Exception as e:
        logger.debug("inbox feed notifications skipped: %s", e)
        return []

    try:
        waiting = await _approvals_still_waiting(db, [n for n in result.items if n.type == "approval"])
    except Exception as e:
        logger.debug("inbox approval check skipped: %s", e)
        waiting = set()
    items: list[NotificationItem] = []
    for n in result.items:
        actor_name = (n.actor.name if n.actor else None) or "Someone"
        href = f"/feed/{n.postId}" if n.postId else "/feed"
        is_link = (n.metadata or {}).get("kind") in ("share_link", "ai_agent", "document_signing", "drive_link")
        if is_link:
            href = (n.metadata or {}).get("href") or href
        meta = n.metadata or {}
        if n.type == "notice":  # a plain notice (budget, limit): its own words and link
            href = meta.get("href") or "/my-work"
            items.append(NotificationItem(
                id=f"feed-{n.id}", kind="feed", title=str(meta.get("title") or "Notice"),
                message=_truncate(str(meta.get("message") or "")), severity="warning", created_at=n.createdAt, href=href,
                actions=[NotificationAction(label="Open", href=href)], needs_me=False, ref=None))
            continue
        if n.type == "approval":
            title, message = _feed_approval_copy(actor_name, n.metadata)
        else:
            copy_fn = _FEED_NOTIFICATION_COPY.get(n.type)
            title = f"Feed · {n.type.capitalize()}"
            message = copy_fn(actor_name) if copy_fn else f"{actor_name} interacted with your post"
        items.append(
            NotificationItem(
                id=f"feed-{n.id}",
                kind="feed",
                title=title,
                message=_truncate(message),
                severity="info",
                created_at=n.createdAt,
                href=href,
                actions=[NotificationAction(label="Review" if is_link else "Open in Feed", href=href)],
                # A request someone still has to decide waits for this person, like any other approval.
                needs_me=n.id in waiting,
                ref={"type": "publish_approval"} if n.id in waiting else None,
            )
        )
    return items


async def _approvals_still_waiting(db: AsyncSession, notices: list) -> set:
    """Which approval requests are still undecided: a link, an AI agent or a feed post still pending.
    Once someone approves or declines, the request is information, not work."""
    links, agents, posts, drive_links = {}, {}, {}, {}
    for n in notices:
        meta = n.metadata or {}
        kind = meta.get("kind")
        if kind == "share_link" and meta.get("state") == "waiting" and meta.get("link_id"):
            links.setdefault(str(meta["link_id"]), []).append(n.id)
        elif kind == "drive_link" and meta.get("state") == "waiting" and meta.get("link_id"):
            drive_links.setdefault(str(meta["link_id"]), []).append(n.id)
        elif kind == "ai_agent" and meta.get("state") == "waiting" and meta.get("agent_id"):
            agents.setdefault(str(meta["agent_id"]), []).append(n.id)
        elif not kind and str(meta.get("status") or "pending").lower() == "pending" and getattr(n, "postId", None):
            posts.setdefault(str(n.postId), []).append(n.id)
    waiting: set = set()
    for table, ids in (("share_links", links), ("embed_assistants", agents), ("feed_posts", posts)):
        if not ids:
            continue
        # Community Edition has no embed_assistants: check before asking, so the session stays usable.
        if not (await db.execute(sa.text("SELECT to_regclass(:t)"), {"t": table})).scalar():
            continue
        rows = await db.execute(
            sa.text(f"SELECT CAST(id AS text) FROM {table} WHERE CAST(id AS text) = ANY(:ids) AND status = 'pending'"),
            {"ids": list(ids)},
        )
        for (row_id,) in rows.fetchall():
            waiting.update(ids.get(row_id, []))
    # Enterprise drives keep a download link's request on the export itself.
    if drive_links and (await db.execute(sa.text("SELECT to_regclass('drive_links')"))).scalar():
        rows = await db.execute(sa.text(
            "SELECT CAST(id AS text) FROM drive_links WHERE CAST(id AS text) = ANY(:ids) "
            "AND state -> 'public' ->> 'status' = 'pending' AND deleted_at IS NULL"), {"ids": list(drive_links)})
        for (row_id,) in rows.fetchall():
            waiting.update(drive_links.get(row_id, []))
    return waiting


async def agent_task_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Agent tasks that wait for this person, and tasks of theirs that finished in the last day."""
    if not user_id:
        return []
    try:
        rows = (await db.execute(
            sa.text(
                """
                SELECT id::text AS id, goal, status, pending, error, created_at, finished_at
                FROM agent_runs
                WHERE user_id::text = :user_id
                  AND (status = 'waiting_approval'
                       OR (status IN ('completed', 'failed') AND finished_at > now() - interval '1 day'
                           -- an AI talk's turns are read in its thread; the talk itself is listed (talk_notifications)
                           AND coalesce(trigger, '') <> 'talk'))
                ORDER BY COALESCE(finished_at, created_at) DESC
                LIMIT 20
                """
            ),
            {"user_id": str(user_id)},
        )).mappings().all()
    except Exception as e:
        logger.debug("inbox agent_runs skipped (table or query): %s", e)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        goal = _truncate(r["goal"], 120)
        href = f"/my-work?tab=tasks&task={r['id']}"
        if r["status"] == "waiting_approval":
            pending = r["pending"] or {}
            asks = pending.get("type") == "question"
            tool = (pending.get("tool_call") or {}).get("name") or "an action"
            items.append(NotificationItem(
                id=f"agent-wait-{r['id']}", kind="ai", severity="warning",
                title="Agent has a question" if asks else "Agent needs your approval",
                message=_truncate(pending.get("question"), 220) if asks else f"{goal} — wants to run {tool}",
                created_at=_iso(r["created_at"]), href=href,
                actions=[NotificationAction(label="Answer" if asks else "Review", href=href)],
            ))
        else:
            failed = r["status"] == "failed"
            items.append(NotificationItem(
                id=f"agent-done-{r['id']}", kind="ai", severity="error" if failed else "info",
                title="Agent task stopped" if failed else "Agent task finished",
                message=_truncate(r["error"], 220) if failed else goal,
                created_at=_iso(r["finished_at"]), href=href,
            ))
    return items


_ASSIGNMENT_TITLES = {"proposed": "Assignment to accept", "review": "Assignment to review", "blocked": "Assignment stopped",
                      "open": "Assignment for you", "doing": "Assignment for you"}


async def assignment_notifications(org_id: str, user_id: str) -> list[NotificationItem]:
    """Company assignments waiting for this person: proposals and results to decide, stopped work, their own to do."""
    try:
        from src.modules.company.assignments import waiting_for
    except ImportError:  # Community: no company layer
        return []
    try:
        rows = await waiting_for(str(org_id), str(user_id))
    except Exception as exc:  # noqa: BLE001 - the rest of the inbox still shows
        logger.debug("assignments not read: %s", exc)
        return []
    items = []
    for r in rows:
        href = "/my-work?tab=work"
        conflict = (r.get("conflict") or {}).get("constraint")
        items.append(NotificationItem(
            id=f"assignment-{r['id']}-{r['status']}", kind="ai", severity="warning" if conflict or r["status"] == "blocked" else "info",
            title=_ASSIGNMENT_TITLES.get(r["status"], "Assignment"),
            message=_truncate(r["title"] + (f" — may break: {conflict}" if conflict else ""), 220),
            created_at=r.get("created_at"), href=href, needs_me=True, due_at=r.get("due"),
            actions=[NotificationAction(label="Open", href=href)], ref={"type": "assignment", "id": r["id"]}))
    return items


CATALOG_LOOKBACK_DAYS = 14
CATALOG_LIMIT = 10


async def seat_request_notifications(db: AsyncSession, org_id: str, user_id: str) -> list[NotificationItem]:
    """Light members asking for an AI seat, for the people who can give them one."""
    from fastapi import HTTPException

    from src.modules.pricing.feature_gate import require_billing_permission

    try:
        rows = (await db.execute(sa.text(
            "SELECT s.user_id, s.ai_requested_at, u.email, u.first_name FROM organization_seats s "
            "JOIN users u ON u.id = s.user_id "
            "WHERE s.organization_id = CAST(:o AS uuid) AND s.ai_requested_at IS NOT NULL "
            "ORDER BY s.ai_requested_at DESC LIMIT 10"), {"o": str(org_id)})).mappings().all()
    except Exception as exc:  # noqa: BLE001 - Community has no seats
        await db.rollback()
        logger.debug("Seat requests not read: %s", exc)
        return []
    if not rows:
        return []
    try:
        await require_billing_permission(user_id, org_id, db, manage=True)
    except HTTPException:
        return []
    href = "/settings?tab=billing-subscription&subtab=seats"
    return [NotificationItem(
        id=f"seat-request-{r['user_id']}", kind="activity", severity="info",
        title="AI seat requested", message=f"{r['first_name'] or r['email']} asked for an AI seat",
        created_at=_iso(r["ai_requested_at"]), href=href,
        actions=[NotificationAction(label="Review", href=href)],
    ) for r in rows]


def _catalog_href(kind: str, ref: str, tab: str) -> str:
    from urllib.parse import quote

    return f"/catalog?asset={quote(f'{kind}:{ref}', safe='')}&tab={tab}"


async def catalog_notifications(db: AsyncSession, org_id: str, user_id: str) -> list[NotificationItem]:
    """Catalog work for this person: open incidents on assets they follow or were handed, open tasks
    assigned to them, and new messages by others on assets they follow (EE tables; none in CE)."""
    p = {"org": str(org_id), "uid": str(user_id), "days": CATALOG_LOOKBACK_DAYS, "lim": CATALOG_LIMIT}
    try:
        async with db.begin_nested():
            incidents = (await db.execute(sa.text("""
                SELECT i.id, i.asset_kind, i.asset_ref, i.title, i.severity, i.last_seen, i.occurrences, i.cause, i.status
                FROM catalog_incidents i
                WHERE i.organization_id = CAST(:org AS uuid) AND i.status <> 'resolved'
                  AND (CAST(i.assignee_user_id AS text) = :uid OR EXISTS (
                    SELECT 1 FROM catalog_follows f WHERE f.organization_id = i.organization_id
                      AND f.asset_kind = i.asset_kind AND f.asset_ref = i.asset_ref AND CAST(f.user_id AS text) = :uid))
                ORDER BY i.last_seen DESC LIMIT :lim""" ), p)).mappings().all()
            threads = (await db.execute(sa.text("""
                SELECT t.id, t.asset_kind, t.asset_ref, t.kind, t.body, t.created_at, t.column_name,
                       CAST(t.assignee_user_id AS text) AS assignee, t.status,
                       COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.username, 'Someone') AS author
                FROM catalog_threads t LEFT JOIN users u ON u.id = t.author_id
                WHERE t.organization_id = CAST(:org AS uuid) AND t.deleted_at IS NULL AND CAST(t.author_id AS text) <> :uid
                  AND ((t.kind = 'task' AND t.status = 'open' AND CAST(t.assignee_user_id AS text) = :uid)
                    OR (t.created_at > now() - make_interval(days => :days) AND EXISTS (
                      SELECT 1 FROM catalog_follows f WHERE f.organization_id = t.organization_id
                        AND f.asset_kind = t.asset_kind AND f.asset_ref = t.asset_ref AND CAST(f.user_id AS text) = :uid)))
                ORDER BY t.created_at DESC LIMIT :lim"""), p)).mappings().all()
    except Exception as exc:
        logger.debug("catalog notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in incidents:
        on_table = r["cause"] in ("quality_test", "contract")
        # Incidents on tables open the table's quality tab; any other (a pipeline, a scheduled run, a model…) opens
        # the incident itself, where it can be investigated.
        href = _catalog_href(r["asset_kind"], r["asset_ref"], "quality") if on_table else f"/my-work?tab=incidents&incident={r['id']}"
        repeats = f" ({r['occurrences']} times)" if (r["occurrences"] or 1) > 1 else ""
        state = {"diagnosed": "Diagnosed: a fix may be waiting for you", "needs_person": "Needs you: the fix didn't hold",
                 "investigating": "Being investigated", "fixing": "A fix is being applied"}.get(r["status"])
        items.append(NotificationItem(
            id=f"catalog-incident-{r['id']}", kind="activity", title=r["title"],
            message=f"{state or ('Open quality incident' if on_table else 'Open incident')}{repeats}.",
            severity="error" if r["severity"] == "fail" else "warning",
            created_at=_iso(r["last_seen"]), href=href,
            actions=[NotificationAction(label="Open in Catalog" if on_table else "Open incident", href=href)],
        ))
    for r in threads:
        href = _catalog_href(r["asset_kind"], r["asset_ref"], "activity")
        task_for_me = r["kind"] == "task" and r["assignee"] == str(user_id) and r["status"] == "open"
        title = f"{r['author']} gave you a task" if task_for_me else f"{r['author']} wrote on an asset you follow"
        items.append(NotificationItem(
            id=f"catalog-thread-{r['id']}", kind="comment", title=title, message=_truncate(r["body"], 160),
            severity="warning" if task_for_me else "info", created_at=_iso(r["created_at"]), href=href,
            actions=[NotificationAction(label="Open in Catalog", href=href)],
        ))
    return items


async def _scalar_count(db: AsyncSession, sql: str, params: dict) -> int:
    try:
        r = await db.execute(sa.text(sql), params)
        row = r.fetchone()
        if row is None:
            return 0
        v = row[0]
        return int(v) if v is not None else 0
    except Exception as e:
        logger.debug("inbox count query skipped: %s", e)
        return 0


async def engagement_notifications(
    db: AsyncSession,
    org_id: str,
    user_id: str,
    dismissed: set[str],
) -> list[NotificationItem]:
    """
    Contextual adoption items (no mock data): nudges when org/user metrics suggest a next best step.
    Dismiss keys persist in user_settings (activity_inbox_dismissed_tips).
    """
    oid, uid = str(org_id), str(user_id)
    items: list[NotificationItem] = []

    n_ds = await _scalar_count(
        db,
        """
        SELECT COUNT(*)::int FROM data_sources ds
        INNER JOIN projects p ON p.id = ds.project_id
        WHERE CAST(p.organization_id AS text) = :org_id
          AND COALESCE(ds.is_active, true) = true
        """,
        {"org_id": oid},
    )

    if "connect_data" not in dismissed and n_ds == 0:
        items.append(
            NotificationItem(
                id="activity-connect_data",
                kind="activity",
                title="Get started · Connect your data",
                message=(
                    "Add a database, warehouse, or file—so AICSER can run "
                    "NL analytics and charts on your real metrics."
                ),
                severity="info",
                created_at=None,
                href="/data?openDataSource=1",
                dismiss_key="connect_data",
                actions=[NotificationAction(label="Add data source", href="/data?openDataSource=1")],
            )
        )

    n_conv = await _scalar_count(
        db,
        """
        SELECT COUNT(*)::int FROM conversation c
        WHERE CAST(c.user_id AS text) = :user_id
          AND COALESCE(c.is_deleted, false) = false
        """,
        {"user_id": uid},
    )

    if "try_chat" not in dismissed and n_ds > 0 and n_conv == 0:
        items.append(
            NotificationItem(
                id="activity-try_chat",
                kind="activity",
                title="Explore · Ask the AI Engine",
                message=(
                    "Try a question in natural language—similar to Copilot for data—to get charts, "
                    "SQL, and explanations grounded in your connected sources."
                ),
                severity="info",
                created_at=None,
                href="/chat",
                dismiss_key="try_chat",
                actions=[NotificationAction(label="Open AI Engine", href="/chat")],
            )
        )

    n_rules = await _scalar_count(
        db,
        "SELECT COUNT(*)::int FROM alert_rules WHERE org_id = :org_id",
        {"org_id": oid},
    )

    if "data_monitors" not in dismissed and n_ds > 0 and n_rules == 0:
        items.append(
            NotificationItem(
                id="activity-data_monitors",
                kind="activity",
                title="Monitor · Watch key metrics",
                message=(
                    "Create a data monitor to be notified when a metric crosses a threshold—comparable "
                    "to data alerts in Power BI or subscriptions in Tableau."
                ),
                severity="info",
                created_at=None,
                href="/alerts",
                dismiss_key="data_monitors",
                actions=[NotificationAction(label="Set up monitors", href="/alerts")],
            )
        )

    n_dash = await _scalar_count(
        db,
        """
        SELECT COUNT(*)::int FROM dashboards d
        INNER JOIN projects p ON p.id = d.project_id
        WHERE CAST(p.organization_id AS text) = :org_id
        """,
        {"org_id": oid},
    )

    if "publish_dashboard" not in dismissed and n_ds > 0 and n_dash == 0:
        items.append(
            NotificationItem(
                id="activity-publish_dashboard",
                kind="activity",
                title="Share · Publish a dashboard",
                message=(
                    "Save insights to Dashboard Studio so teammates can explore live views—like "
                    "publishing a workbook for your org."
                ),
                severity="info",
                created_at=None,
                href="/dashboards",
                dismiss_key="publish_dashboard",
                actions=[NotificationAction(label="Open dashboards", href="/dashboards")],
            )
        )

    return items[:MAX_ACTIVITY_TIPS]


async def chat_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Unread messages that name the person, and unread direct messages (Enterprise channels), one row per
    conversation with the latest message. Read straight from the messages: nothing is copied."""
    try:
        async with db.begin_nested():
            if not (await db.execute(sa.text("SELECT to_regclass('chat_messages')"))).scalar():
                return []
            rows = (await db.execute(sa.text("""
                SELECT DISTINCT ON (c.id) c.id AS channel_id, c.kind, c.name, x.id AS message_id, x.body, x.kind AS message_kind, x.meta->>'agent_name' AS agent_name,
                       x.thread_root_id, x.mentions ? CAST(:ut AS text) AS named,
                       x.created_at, coalesce(nullif(trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')), ''),
                       u.username, split_part(u.email, '@', 1)) AS author
                FROM chat_members m
                JOIN chat_channels c ON c.id = m.channel_id AND c.archived_at IS NULL
                JOIN chat_messages x ON x.channel_id = c.id AND x.seq > m.last_read_seq AND x.deleted_at IS NULL
                LEFT JOIN users u ON u.id = x.author_id
                WHERE m.user_id = CAST(:u AS uuid) AND m.notify <> 'none' AND x.kind <> 'system'
                  AND (x.author_id IS DISTINCT FROM CAST(:u AS uuid) OR x.kind = 'ai')
                  AND x.created_at > now() - interval '14 days'
                  AND (c.kind <> 'channel' OR x.mentions ? CAST(:ut AS text) OR x.mentions ? 'channel'
                       OR (x.kind = 'ai' AND x.meta->>'asked_by' = CAST(:ut AS text))
                       OR (x.thread_root_id IS NOT NULL AND EXISTS (
                           SELECT 1 FROM chat_messages p WHERE (p.id = x.thread_root_id OR p.thread_root_id = x.thread_root_id)
                             AND p.author_id = CAST(:u AS uuid) AND p.deleted_at IS NULL)))
                ORDER BY c.id, x.created_at DESC LIMIT 30"""), {"u": str(user_id), "ut": str(user_id)})).mappings().all()
    except Exception as exc:  # noqa: BLE001
        logger.debug("chat notifications unavailable: %s", exc)
        return []
    import re as _re

    items: list[NotificationItem] = []
    for r in rows:
        who = (r["agent_name"] or "Aicser") if r["message_kind"] == "ai" else (r["author"] or "Someone")
        body = _re.sub(r"<@([0-9a-fA-F-]{36}|channel|aicser)>", lambda g: "@" + ("Aicser" if g.group(1) == "aicser" else
                       "channel" if g.group(1) == "channel" else "you" if g.group(1) == str(user_id) else "someone"), r["body"] or "")
        if r["kind"] != "channel":
            title = f"{who} sent you a message"
        elif r["thread_root_id"] and not r["named"]:
            title = f"{who} replied in a thread in #{r['name']}"
        else:
            title = f"{who} mentioned you in #{r['name']}" if r["named"] else f"{who} in #{r['name']}"
        items.append(NotificationItem(id=f"chat-{r['message_id']}", kind="comment", title=title, message=_truncate(body),
                                      created_at=_iso(r["created_at"]),
                                      href=f"/chat/channels/{r['channel_id']}?m={r['message_id']}"
                                           + (f"&t={r['thread_root_id']}" if r["thread_root_id"] else "")))
    return items


async def talk_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """AI talks this person started that ended in the last day (channels/talks.py). A turn waiting for their OK is
    an agent task waiting (agent_task_notifications), with its buttons in the thread too."""
    try:
        async with db.begin_nested():
            if not (await db.execute(sa.text("SELECT to_regclass('ai_talks')"))).scalar():
                return []
            rows = (await db.execute(sa.text("""
                SELECT t.id, t.channel_id, t.root_message_id, t.goal, t.state, t.turns, t.updated_at,
                       (SELECT string_agg(a.name, ' and ' ORDER BY a.name) FROM embed_assistants a
                        WHERE a.id::text IN (SELECT jsonb_array_elements_text(t.agent_ids))) AS names
                FROM ai_talks t
                WHERE t.started_by = CAST(:u AS uuid) AND t.state IN ('done', 'failed')
                  AND t.updated_at > now() - interval '1 day'
                ORDER BY t.updated_at DESC LIMIT 10"""), {"u": str(user_id)})).mappings().all()
    except Exception as exc:  # noqa: BLE001
        logger.debug("talk notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        failed = r["state"] == "failed"
        href = f"/chat/channels/{r['channel_id']}?m={r['root_message_id']}&t={r['root_message_id']}"
        items.append(NotificationItem(
            id=f"talk-{r['id']}-{r['state']}", kind="ai", severity="warning" if failed else "info",
            title=(f"{r['names'] or 'The assistants'} couldn't finish their talk" if failed
                   else f"{r['names'] or 'The assistants'} finished their talk"),
            message=_truncate(r["goal"], 220), created_at=_iso(r["updated_at"]), href=href,
            actions=[NotificationAction(label="Read", href=href)]))
    return items


async def comment_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """New comments by other people on dashboards this user created, or in threads they
    started or replied to. Failures return nothing rather than emptying the whole inbox."""
    try:
        async with db.begin_nested():  # a failure here must not abort the other builders' transaction
            rows = (await db.execute(sa.text(
                """
                SELECT c.id, c.dashboard_id, c.parent_id, c.author_name, c.body, c.created_at,
                       d.name AS dashboard_name, d.created_by
                FROM dashboard_comments c
                JOIN dashboards d ON d.id = c.dashboard_id
                WHERE COALESCE(c.is_deleted, false) = false
                  AND CAST(c.author_id AS text) <> :uid
                  AND c.created_at > now() - make_interval(days => :days)
                  AND (
                    CAST(d.created_by AS text) = :uid
                    OR position(:mention in lower(c.body)) > 0
                    OR EXISTS (
                      SELECT 1 FROM dashboard_comments mine
                      WHERE CAST(mine.author_id AS text) = :uid
                        AND COALESCE(mine.is_deleted, false) = false
                        AND (mine.id = COALESCE(c.parent_id, c.id) OR mine.parent_id = COALESCE(c.parent_id, c.id))
                    )
                  )
                ORDER BY c.created_at DESC
                LIMIT :lim
                """
            ), {"uid": str(user_id), "mention": f"(user:{str(user_id).lower()})", "days": COMMENT_LOOKBACK_DAYS,
                "lim": COMMENT_NOTIFICATION_LIMIT})).mappings().all()
    except Exception as exc:
        logger.debug("comment notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        who = r["author_name"] or "Someone"
        board = r["dashboard_name"] or "a dashboard"
        from src.modules.dashboards.comments import plain

        mentioned = f"(user:{str(user_id).lower()})" in str(r["body"] or "").lower()
        if mentioned and str(r.get("created_by") or "") != str(user_id):
            from src.modules.dashboards.comments import authorize

            try:  # a mention never shows a dashboard the person can't open
                await authorize(db, str(user_id), r["dashboard_id"])
            except Exception:  # noqa: BLE001
                continue
        verb = "mentioned you on" if mentioned else "replied on" if r["parent_id"] else "commented on"
        href = f"/dashboards?id={r['dashboard_id']}&comments=open"
        items.append(NotificationItem(
            id=f"comment-{r['id']}",
            kind="comment",
            title=f"{who} {verb} {board}",
            message=_truncate(plain(r["body"]), 160),
            severity="info",
            created_at=_iso(r["created_at"]),
            href=href,
            actions=[NotificationAction(label="Open comments", href=href)],
        ))
    return items


async def app_work_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Approvals, mentions and reminders waiting for this person in Apps (Enterprise; Community has none)."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT w.id, w.app_id, w.entity, w.record_id, w.kind, w.title, w.detail, w.created_at, w.due_at, a.name AS app
                FROM app_work_items w JOIN app_definitions a ON a.id = w.app_id
                WHERE w.status = 'open' AND a.deleted_at IS NULL
                  AND (CAST(w.assignee_user_id AS text) = :uid
                       OR w.assignee_email = (SELECT lower(email) FROM users WHERE CAST(id AS text) = :uid))
                ORDER BY w.created_at DESC LIMIT 30
                """
            ), {"uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("app work notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        href = f"/apps?app={r['app_id']}&entity={r['entity']}&record={r['record_id']}"
        label = {"approval": "Review", "mention": "Open", "reminder": "Open"}.get(r["kind"], "Open")
        items.append(NotificationItem(
            needs_me=True, due_at=_iso(r["due_at"]), ref={"type": r["kind"], "id": str(r["id"])},
            id=f"appwork-{r['id']}",
            kind="comment" if r["kind"] == "mention" else "activity",
            title=f"{r['title']} · {r['app']}",
            message=_truncate(r["detail"] or "", 160),
            severity="warning" if r["kind"] == "approval" else "info",
            created_at=_iso(r["created_at"]),
            href=href,
            actions=[NotificationAction(label=label, href=href)],
        ))
    return items


async def workflow_approval_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Workflow steps waiting for this person's approval (Enterprise; Community has none)."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT a.id, a.workflow_id, a.run_id, a.title, a.detail, a.created_at, a.due_at, w.name AS workflow
                FROM agent_workflow_approvals a JOIN agent_workflows w ON w.id = a.workflow_id
                WHERE a.status = 'open' AND w.deleted_at IS NULL AND CAST(a.assignee_id AS text) = :uid
                ORDER BY a.created_at DESC LIMIT 30
                """
            ), {"uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("workflow approvals unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        href = f"/agent/workflows/{r['workflow_id']}?run={r['run_id']}"
        items.append(NotificationItem(
            needs_me=True, due_at=_iso(r["due_at"]), ref={"type": "workflow_approval", "id": str(r["id"])},
            id=f"wfapproval-{r['id']}", kind="activity",
            title=f"{r['title']} · {r['workflow']}",
            message=_truncate(r["detail"] or "", 160),
            severity="warning", created_at=_iso(r["created_at"]), href=href,
            actions=[NotificationAction(label="Review", href=href)],
        ))
    return items


async def customer_message_notifications(db: AsyncSession, org_id: Optional[str], user_id: str) -> list[NotificationItem]:
    """Customers waiting for a person, and messages an agent wrote to a customer waiting for approval, on the WhatsApp,
    Telegram, Messenger and Instagram accounts this person looks after (every account, for an owner or admin). The
    same items Channels › Customers shows; answered there, approved here or there (Enterprise; Community has none)."""
    if not org_id:
        return []
    try:
        async with db.begin_nested():
            mine = """a.organization_id::text = :o AND a.deleted_at IS NULL AND (a.created_by::text = :u
                      OR (a.settings->'people') ? :u
                      OR EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id::text = :u
                                 AND ur.organization_id::text = :o AND ur.is_active AND NOT ur.is_deleted
                                 AND lower(r.name) IN ('owner', 'admin')))"""
            waiting = (await db.execute(sa.text(
                "SELECT h.id::text AS id, h.thread_id::text AS thread_id, h.question, h.created_at, c.name, c.phone, a.provider "
                "FROM msg_handovers h JOIN msg_threads t ON t.id = h.thread_id JOIN msg_contacts c ON c.id = t.contact_id "
                f"JOIN msg_accounts a ON a.id = t.account_id WHERE h.status = 'waiting' AND {mine} "
                "ORDER BY h.created_at LIMIT 30"), {"o": str(org_id), "u": str(user_id)})).mappings().all()
            pending = (await db.execute(sa.text(
                "SELECT m.id, m.thread_id::text AS thread_id, m.body, m.created_at, c.name, c.phone, a.provider "
                "FROM msg_messages m JOIN msg_threads t ON t.id = m.thread_id JOIN msg_contacts c ON c.id = t.contact_id "
                f"JOIN msg_accounts a ON a.id = t.account_id WHERE m.status = 'pending' AND {mine} "
                "ORDER BY m.created_at LIMIT 30"), {"o": str(org_id), "u": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("customer conversations unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in waiting:
        href = f"/chat/channels/customers?thread={r['thread_id']}"
        who = r["name"] or r["phone"] or "A customer"
        items.append(NotificationItem(
            needs_me=True, ref={"type": "customer_question", "id": r["id"], "thread_id": r["thread_id"]},
            id=f"customer-q-{r['id']}", kind="activity", title=f"{who} is waiting for an answer ({str(r['provider']).title()})",
            message=_truncate(r["question"] or "", 160), severity="warning", created_at=_iso(r["created_at"]), href=href,
            actions=[NotificationAction(label="Answer", href=href)],
        ))
    for r in pending:
        href = f"/chat/channels/customers?thread={r['thread_id']}"
        who = r["name"] or r["phone"] or "a customer"
        items.append(NotificationItem(
            needs_me=True, ref={"type": "customer_message", "id": str(r["id"]), "thread_id": r["thread_id"]},
            id=f"customer-m-{r['id']}", kind="activity", title=f"An agent wants to message {who}",
            message=_truncate(r["body"] or "", 160), severity="warning", created_at=_iso(r["created_at"]), href=href,
            actions=[NotificationAction(label="Review", href=href)],
        ))
    return items


async def approval_request_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Permanent approval requests waiting for this person (first: changes an outside AI client asked for)."""
    from src.modules.notifications import approval_requests

    try:
        async with db.begin_nested():
            rows = await approval_requests.waiting_for(db, user_id)
    except Exception as exc:
        logger.debug("approval requests unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        client = (r["payload"] or {}).get("client") if r["kind"] == "mcp_change" else None
        href = r["href"] or "/my-work"
        items.append(NotificationItem(
            needs_me=True, ref={"type": "approval_request", "id": r["id"]}, id=f"approval-{r['id']}", kind="activity",
            title=f"{client or 'Outside AI'} · Approval needed" if r["kind"] == "mcp_change" else "Approval needed",
            message=_truncate(r["title"] or "", 160), severity="warning",
            created_at=_iso(datetime.fromtimestamp(r["created_at"], tz=timezone.utc)) if r["created_at"] else None,
            due_at=_iso(datetime.fromtimestamp(r["expires_at"], tz=timezone.utc)) if r["expires_at"] else None,
            href=href, actions=[NotificationAction(label="Review", href=href)],
        ))
    return items


async def file_review_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Forms read from files this person uploaded that wait for them to check (low confidence, a failed check)."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT e.id, e.confidence, e.created_at, f.id AS file_id, f.name, t.name AS template
                FROM file_extractions e JOIN workspace_files f ON f.id = e.file_id
                JOIN extraction_templates t ON t.id = e.template_id
                WHERE e.status = 'needs_review' AND COALESCE(f.is_deleted, false) = false AND CAST(f.user_id AS text) = :uid
                ORDER BY e.created_at DESC LIMIT 20
                """
            ), {"uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("file review notifications unavailable: %s", exc)
        return []
    return [NotificationItem(
        id=f"file-review-{r['id']}", kind="ai", severity="warning", needs_me=True, ref={"type": "file_review", "id": str(r["id"])},
        title=f"Check what was read from {r['name']}",
        message=f"{r['template']}: some values need a look before they're saved.",
        created_at=_iso(r["created_at"]), href=f"/drive?file={r['file_id']}",
        actions=[NotificationAction(label="Review", href=f"/drive?file={r['file_id']}")],
    ) for r in rows]


async def goal_review_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Workflow goals this person set up whose 30-day review has come: look at before vs now and decide."""
    try:
        async with db.begin_nested():
            if not (await db.execute(sa.text("SELECT to_regclass('app_goals')"))).scalar():
                return []
            rows = (await db.execute(sa.text(
                """
                SELECT g.id, g.name, g.app_id, g.review_on, a.name AS app FROM app_goals g
                JOIN app_definitions a ON a.id = g.app_id AND a.deleted_at IS NULL
                WHERE g.deleted_at IS NULL AND CAST(g.created_by AS text) = :uid AND g.review_on <= CURRENT_DATE
                ORDER BY g.review_on LIMIT 20
                """
            ), {"uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("goal reviews unavailable: %s", exc)
        return []
    return [NotificationItem(
        id=f"goal-review-{r['id']}", kind="ai", severity="info", needs_me=True, ref={"type": "goal_review", "id": str(r["id"])},
        title=f"30-day check: {r['name']}",
        message=f"{r['app']}: see how it moved against the baseline, then keep going or change course.",
        created_at=_iso(r["review_on"]), href=f"/apps?app={r['app_id']}&goals=1",
        actions=[NotificationAction(label="Review", href=f"/apps?app={r['app_id']}&goals=1")],
    ) for r in rows]


async def notebook_run_notifications(db: AsyncSession, user_id: str) -> list[NotificationItem]:
    """Scheduled notebook runs of this user's notebooks, per each schedule's "notify" setting
    (failures by default). Enterprise tables; on Community the query finds nothing."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT r.id, r.notebook_id, r.status, r.error, r.finished_at, n.title
                FROM notebook_runs r
                JOIN notebooks n ON n.id = r.notebook_id
                JOIN notebook_schedules s ON s.notebook_id = r.notebook_id
                WHERE CAST(r.owner_id AS text) = :uid
                  AND r.trigger = 'schedule'
                  AND r.status IN ('ok', 'failed')
                  AND r.finished_at > now() - make_interval(days => 7)
                  AND (s.notify = 'always' OR (s.notify = 'failure' AND r.status = 'failed'))
                ORDER BY r.finished_at DESC
                LIMIT 20
                """
            ), {"uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("notebook run notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        failed = r["status"] == "failed"
        href = f"/notebooks/{r['notebook_id']}?run={r['id']}"
        items.append(NotificationItem(
            id=f"notebook-run-{r['id']}",
            kind="activity",
            title=f"Scheduled run of {r['title'] or 'a notebook'} {'failed' if failed else 'finished'}",
            message=_truncate(r["error"], 160) if failed else "Open the notebook to see this run's results.",
            severity="error" if failed else "info",
            created_at=_iso(r["finished_at"]),
            href=href,
            actions=[NotificationAction(label="Open results", href=href)],
        ))
    return items


_QUALITY_COPY = {
    "no_rows": ("{name} brought no rows", "The last run wrote 0 rows; the run before wrote {previous}."),
    "volume_drop": ("{name} brought far fewer rows", "{current} rows this run, {previous} last time."),
}

_BREACH_COPY = {
    "missing_column": "column {column} is missing",
    "type_changed": "{column} changed from {expected} to {actual}",
    "too_few_rows": "{actual} rows, fewer than the {expected} promised",
    "stale": "last refreshed {actual} hours ago (promised every {expected})",
    "no_data": "there is no current version of the table",
}


def _contract_message(check: dict) -> str:
    """'orders: column amount is missing; 12 rows, fewer than the 100 promised'."""
    parts = [_BREACH_COPY.get(b.get("code"), "a promise is not met").format(**{"column": "?", "expected": "?", "actual": "?", **b})
             for b in (check.get("breaches") or [])[:3]]
    table = check.get("table") or "The table"
    return f"{table}: " + "; ".join(parts) if parts else f"{table} no longer meets its contract."


async def pipeline_run_notifications(db: AsyncSession, org_id: str) -> list[NotificationItem]:
    """Failed pipeline runs and runs flagged by quality checks in the last week (Enterprise)."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT j.id, j.pipeline_id, j.status, j.error_message, j.finished_at,
                       j.checkpoint -> 'quality' -> 'checks' AS checks, p.name
                FROM data_ingestion_jobs j
                JOIN data_pipelines p ON p.id = j.pipeline_id
                WHERE CAST(p.organization_id AS text) = :org
                  AND j.finished_at > now() - make_interval(days => 7)
                  AND (j.status = 'failed' OR jsonb_array_length(COALESCE(j.checkpoint -> 'quality' -> 'checks', '[]'::jsonb)) > 0)
                ORDER BY j.finished_at DESC
                LIMIT 10
                """
            ), {"org": str(org_id)})).mappings().all()
    except Exception as exc:
        logger.debug("pipeline run notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        href = f"/pipelines/{r['pipeline_id']}"
        name = r["name"] or "A pipeline"
        if r["status"] == "failed":
            title, message, severity = f"{name} failed", _truncate(r["error_message"], 160) or "Open the pipeline to see why.", "error"
        else:
            checks = r["checks"] or [{}]
            # A broken contract outranks a volume change: something downstream relies on it.
            check = next((c for c in checks if c.get("code") == "contract_breach"), checks[0])
            if check.get("code") == "contract_breach":
                title, message = f"{name} broke a data contract", _truncate(_contract_message(check), 160)
                severity = "error" if check.get("on_breach") == "block" else "warning"
            else:
                title_t, message_t = _QUALITY_COPY.get(check.get("code"), ("{name} needs a look", "A quality check flagged this run."))
                title = title_t.format(name=name)
                message = message_t.format(previous=check.get("previous", "?"), current=check.get("current", "?"))
                severity = "warning"
        items.append(NotificationItem(
            id=f"pipeline-run-{r['id']}", kind="activity", title=title, message=message, severity=severity,
            created_at=_iso(r["finished_at"]), href=href, actions=[NotificationAction(label="Open pipeline", href=href)],
        ))
    return items


async def review_notifications(db: AsyncSession, org_id: Optional[str], user_id: str) -> list[NotificationItem]:
    """Recipes AI agents drafted for this person's organization, waiting for a person to publish."""
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT id, name, created_at FROM prep_recipes
                WHERE COALESCE(is_deleted, false) = false AND status = 'draft' AND version = 0
                  AND output ->> 'drafted_by' = 'agent'
                  AND (CAST(organization_id AS text) = :org OR (:org = '' AND CAST(user_id AS text) = :uid))
                ORDER BY created_at DESC LIMIT 10
                """
            ), {"org": str(org_id or ""), "uid": str(user_id)})).mappings().all()
    except Exception as exc:
        logger.debug("review notifications unavailable: %s", exc)
        return []
    return [
        NotificationItem(
            id=f"recipe-review-{r['id']}", kind="ai", title=f"Review the recipe “{r['name']}”",
            message="An AI agent drafted these cleaning steps. Check them in Prepare and publish if they're right.",
            severity="info", created_at=_iso(r["created_at"]), href=f"/prepare/{r['id']}",
            actions=[NotificationAction(label="Review", href=f"/prepare/{r['id']}")],
        )
        for r in rows
    ]


DECISION_CLOSED_STATUSES = ("resolved", "closed", "approved", "rejected", "dismissed", "done")


async def decision_review_notifications(db: AsyncSession, org_id: Optional[str]) -> list[NotificationItem]:
    """Decision cases in this organization that wait for a person's review (Decision OS, EE)."""
    if not org_id:
        return []
    try:
        async with db.begin_nested():
            rows = (await db.execute(sa.text(
                """
                SELECT id::text AS id, title, conversation_id, confidence_score, updated_at
                FROM decision_cases
                WHERE hitl_required = true AND CAST(tenant_id AS text) = :org
                  AND lower(status) NOT IN :closed
                ORDER BY updated_at DESC LIMIT 10
                """
            ).bindparams(sa.bindparam("closed", expanding=True)),
                {"org": str(org_id), "closed": list(DECISION_CLOSED_STATUSES)})).mappings().all()
    except Exception as exc:
        logger.debug("decision review notifications unavailable: %s", exc)
        return []
    items: list[NotificationItem] = []
    for r in rows:
        href = f"/chat?conversation={r['conversation_id']}" if r["conversation_id"] else "/ai-decisions"
        confidence = r["confidence_score"]
        items.append(NotificationItem(
            id=f"decision-review-{r['id']}", kind="ai", severity="warning",
            title="Decision awaiting your review",
            message=_truncate(r["title"] or "A decision needs a person's sign-off.", 200)
            + (f" · {round(float(confidence) * 100)}% confidence" if confidence is not None else ""),
            created_at=_iso(r["updated_at"]), href=href,
            actions=[NotificationAction(label="Review", href=href)],
        ))
    return items


NEEDS_ME_PREFIXES = ("appwork-", "file-review-", "goal-review-", "agent-wait-", "recipe-review-", "decision-review-", "invitation-",
                     "seat-request-")


async def build_inbox(
    db: AsyncSession,
    *,
    org_id: Optional[str],
    user_id: str,
    email: str,
    dismissed_tips: set[str],
    prefs: dict[str, bool],
    user_payload: Optional[dict] = None,
) -> list[NotificationItem]:
    """
    Assemble inbox rows. Only `push_notifications` is user-controlled (Settings + General tab);
    when off, the feed is empty. When on, all categories (team, monitors, AI, feed, tips) are included.
    """
    if not prefs.get("push_notifications", True):
        return []

    chunks: list[NotificationItem] = []
    chunks.extend(await invitation_notifications(db, email))
    chunks.extend(await feed_notifications(db, user_payload))
    chunks.extend(await comment_notifications(db, user_id))
    chunks.extend(await chat_notifications(db, user_id))
    chunks.extend(await talk_notifications(db, user_id))
    chunks.extend(await app_work_notifications(db, user_id))
    chunks.extend(await workflow_approval_notifications(db, user_id))
    chunks.extend(await approval_request_notifications(db, user_id))
    chunks.extend(await customer_message_notifications(db, org_id, user_id))
    chunks.extend(await file_review_notifications(db, user_id))
    chunks.extend(await goal_review_notifications(db, user_id))
    chunks.extend(await notebook_run_notifications(db, user_id))
    chunks.extend(await review_notifications(db, org_id, user_id))
    chunks.extend(await agent_task_notifications(db, user_id))
    if org_id:
        chunks.extend(await assignment_notifications(org_id, user_id))
        chunks.extend(await engagement_notifications(db, org_id, user_id, dismissed_tips))
        chunks.extend(await data_alert_notifications(db, org_id))
        chunks.extend(await pipeline_run_notifications(db, org_id))
        chunks.extend(await ai_pipeline_notifications(db, org_id, user_id))
        chunks.extend(await credit_usage_notifications(db, org_id))
        chunks.extend(await decision_review_notifications(db, org_id))
        chunks.extend(await catalog_notifications(db, org_id, user_id))
        chunks.extend(await seat_request_notifications(db, org_id, user_id))

    # Only engagement (adoption tip) items carried a dismiss_key - alerts,
    # invitations, AI, and feed rows had no way to be dismissed at all, only
    # an implicit "read" once activity_inbox_last_viewed_at moved past their
    # created_at. Every item already has a stable, unique `id` (see each
    # builder above), so it doubles as a dismiss key for free - this makes
    # "Dismiss" available on every row, backed by the same
    # activity_inbox_dismissed_tips store already used for tips, without a
    # new table. Dismissing an alert only hides it from this list; it does
    # NOT acknowledge the underlying alert rule (see the separate
    # "Acknowledge" inline action) - same as archiving an email doesn't
    # resolve what it was about.
    for c in chunks:
        if not c.dismiss_key:
            c.dismiss_key = c.id
    chunks = [c for c in chunks if c.dismiss_key not in dismissed_tips]
    # Items that wait for the person (the "Needs me" tab of My work); the rest are for their information.
    for c in chunks:
        if c.id.startswith(NEEDS_ME_PREFIXES) or (c.id.startswith("catalog-thread-") and c.severity == "warning"):
            c.needs_me = True

    # What waits for the person first: a full list never drops something they must act on for something only to read.
    chunks.sort(
        key=lambda it: (not it.needs_me, notification_priority(it), -ts_sort_value(it.created_at)),
    )
    return chunks[:MAX_INBOX_ITEMS]
