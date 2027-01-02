"""Ways to sign in to one account, and bringing a second account into it.

**Ways in.** An account is reached by its own sign-in (a password, or Email/Google through Supabase, or the
organization's identity provider), plus Telegram, passkeys, and any account brought into it. Nothing that is the
last way in can be removed, so a person never locks themselves (or, for an admin, a member) out.

**Bringing in another account (merge).** Both sides are proven by ordinary sign-in, with every rule that comes with
it (two-step, passkeys, the organization's policy):

1. Signed in to the account they keep, the person asks for a *merge ticket* (10 minutes, once, signed with a key of
   its own so it never passes as a session).
2. They sign in with the other account and confirm with that ticket. Its items, memberships, passkeys and Telegram
   move to the kept account in one transaction; the other account is switched off and marked ``merged_into``.
3. Signing in the old way afterwards leads to the kept account (``follow_merged``). Unlinking it gives that sign-in
   its own, now empty, account again.

History (audit trails, past sign-ins, reset codes) stays with the old account. A row that can't move because the
kept account already has its twin is dropped for memberships, renamed for named things, otherwise left where it is.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

import jwt
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from src.modules.user.models import User

MERGE_TTL_S = 10 * 60
_KIND = "account_merge"
_USED = "acct-merge:used:"

# Records of what happened, and security material bound to the old account: never moved.
HISTORY = frozenset({
    "audit_logs", "llm_audit_log", "notebook_audit_events", "workbook_audit_events", "ai_decision_log",
    "platform_events", "platform_lineage_events", "feed_events", "onboarding_friction_logs",
    "password_reset_tokens", "two_factor_pending_logins", "scim_tokens", "scim_user_links", "users",
})
# When the kept account already has the same row (a seat, a role, a reaction), the old one is simply dropped.
MEMBERSHIP = frozenset({
    "organization_seats", "user_roles", "chat_members", "chat_reactions", "catalog_follows",
    "feed_comment_reactions", "feed_interactions", "identity_group_members", "office_user_marks",
    "telegram_recaps", "telegram_private_scan", "watched_folders",
})
_NAMED = ("name", "title")
_USERISH = re.compile(
    r"(^|_)(user|owner|author|creator|actor|member|assignee|person|sender|recipient|referrer|referred|steward|"
    r"manager|head|lead)(_user)?(_ids?)?$|_by$|_by_user_id$|user_id$|^(to|from)_user$"
)
_NOT_PEOPLE = frozenset({"provider_user_id"})


class MergeError(ValueError):
    pass


class LastWayIn(ValueError):
    pass


LAST_WAY = "This is your only way to sign in. Add another way first."


def _key() -> bytes:
    from src.core.config import settings

    return hmac.new(str(settings.SECRET_KEY).encode(), b"aicser-account-merge-v1", hashlib.sha256).digest()


# ── ways in ──────────────────────────────────────────────────────────────────────────────────────────────────────

def _own_way(user: User) -> Optional[str]:
    provider = str(user.provider or "ce").lower()
    if provider in ("ce", "local"):
        return "password" if user.hashed_password else None
    if provider in ("supabase", "supbase"):
        return "email_or_google"
    if provider == "telegram":
        return None  # its Telegram link is the way in, counted below
    return "organization"


def _label(user: User) -> str:
    if user.email:
        return str(user.email)
    if user.telegram_username:
        return f"@{user.telegram_username}"
    return str(user.username or "")


async def _passkeys(db: AsyncSession, user_id: str) -> int:
    try:
        async with db.begin_nested():
            return int((await db.execute(text("SELECT count(*) FROM user_passkeys WHERE user_id = :u"),
                                         {"u": uuid.UUID(str(user_id))})).scalar() or 0)
    except DBAPIError:
        return 0


async def _linked(db: AsyncSession, user_id: str) -> List[User]:
    rows = await db.execute(
        select(User).where(User.status == "merged", User.settings["merged_into"].astext == str(user_id))
    )
    return list(rows.scalars().all())


async def ways_in(db: AsyncSession, user: User) -> Dict[str, Any]:
    """Every way into this account, and whether each may be removed (never the last one)."""
    ways: List[Dict[str, Any]] = []
    own = _own_way(user)
    if own:
        ways.append({"kind": own, "label": _label(user), "removable": False})
    for other in await _linked(db, str(user.id)):
        ways.append({"kind": "linked", "id": str(other.id), "method": _own_way(other) or "telegram",
                     "label": _label(other), "since": (other.settings or {}).get("merged_at")})
    tg = bool(user.telegram_chat_id) and user.telegram_status in ("connected", "pending")
    if tg:
        ways.append({"kind": "telegram", "label": f"@{user.telegram_username}" if user.telegram_username else "",
                     "waiting": user.telegram_status == "pending"})
    keys = await _passkeys(db, str(user.id))
    usable = sum(1 for w in ways if not w.get("waiting")) + keys
    for w in ways:
        if w["kind"] in ("linked", "telegram"):
            w["removable"] = usable - (0 if w.get("waiting") else 1) >= 1
    return {"ways": ways, "passkeys": keys, "passkey_removable": usable - 1 >= 1, "count": usable}


async def ensure_not_last(db: AsyncSession, user: User, kind: str) -> None:
    """Refuse to drop ``kind`` (telegram, passkey, linked) when it is the last way in."""
    info = await ways_in(db, user)
    if kind == "telegram" and not any(w["kind"] == "telegram" and not w.get("waiting") for w in info["ways"]):
        return
    if info["count"] <= 1:
        raise LastWayIn(LAST_WAY)


async def unlink_telegram(db: AsyncSession, user: User) -> None:
    await ensure_not_last(db, user, "telegram")
    user.telegram_chat_id = None
    user.telegram_username = None
    user.telegram_status = "disconnected"
    await db.commit()


async def unlink_account(db: AsyncSession, user: User, linked_id: str) -> bool:
    """The linked sign-in gets its own (empty) account again; this account keeps everything that moved."""
    try:
        key = uuid.UUID(str(linked_id))
    except ValueError:
        return False
    other = (await db.execute(select(User).where(User.id == key).with_for_update())).scalar_one_or_none()
    if not other or other.status != "merged" or (other.settings or {}).get("merged_into") != str(user.id):
        return False
    await ensure_not_last(db, user, "linked")
    prefs = dict(other.settings or {})
    prefs.pop("merged_into", None)
    prefs["unlinked_from"] = str(user.id)
    prefs["unlinked_at"] = int(time.time())
    other.settings = prefs
    flag_modified(other, "settings")
    other.status = "active"
    other.is_active = True
    await db.commit()
    return True


async def follow_merged(db: AsyncSession, user: Optional[User]) -> Optional[User]:
    """An account brought into another one signs in to that one."""
    seen = 0
    while user is not None and user.status == "merged" and seen < 3:
        into = (user.settings or {}).get("merged_into")
        try:
            key = uuid.UUID(str(into))
        except (TypeError, ValueError):
            return user
        nxt = (await db.execute(select(User).where(User.id == key))).scalar_one_or_none()
        if nxt is None:
            return user
        user, seen = nxt, seen + 1
    return user


# ── merge tickets ────────────────────────────────────────────────────────────────────────────────────────────────

def start(keep_id: str) -> str:
    now = int(time.time())
    return jwt.encode({"kind": _KIND, "keep": str(keep_id), "iat": now, "exp": now + MERGE_TTL_S,
                       "jti": uuid.uuid4().hex}, _key(), algorithm="HS256")


def read(ticket: str) -> Dict[str, Any]:
    try:
        claims = jwt.decode(ticket or "", _key(), algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise MergeError("This link has expired. Start again from the account you keep.") from exc
    if claims.get("kind") != _KIND or not claims.get("keep"):
        raise MergeError("This link has expired. Start again from the account you keep.")
    return claims


def _used(jti: str) -> bool:
    try:
        from src.core.cache import cache

        return bool(cache is not None and cache.get(f"{_USED}{jti}"))
    except Exception:  # noqa: BLE001 - the transaction still refuses a second merge
        return False


def _spend(jti: str) -> None:
    try:
        from src.core.cache import cache

        if cache is not None:
            cache.set(f"{_USED}{jti}", "1", ttl=MERGE_TTL_S + 60)
    except Exception:  # noqa: BLE001
        pass


# ── what moves ───────────────────────────────────────────────────────────────────────────────────────────────────

async def _columns(db: AsyncSession) -> List[Tuple[str, str, str]]:
    fks = await db.execute(text(
        "SELECT cl.relname, a.attname FROM pg_constraint co "
        "JOIN pg_class cl ON cl.oid = co.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace "
        "JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = ANY(co.conkey) "
        "WHERE co.contype = 'f' AND co.confrelid = 'users'::regclass AND n.nspname = current_schema()"
    ))
    linked = {(t, c) for t, c in fks.all()}
    cols = await db.execute(text(
        "SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c "
        "JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
        "WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE' "
        "AND c.data_type IN ('uuid', 'text', 'character varying')"
    ))
    out = []
    for table, column, kind in cols.all():
        if table in HISTORY or column in _NOT_PEOPLE or column == "id":
            continue
        if (table, column) in linked or _USERISH.search(column):
            out.append((table, column, kind))
    return sorted(out)


def _pairs(source: User, target: User) -> List[Tuple[uuid.UUID, uuid.UUID]]:
    pairs = [(source.id, target.id)]
    if source.user_id and source.user_id != source.id:
        pairs.append((source.user_id, target.user_id or target.id))
    return pairs


def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _value(kind: str, v: uuid.UUID) -> Any:
    return v if kind == "uuid" else str(v)


async def _count(db: AsyncSession, table: str, column: str, kind: str, frm: uuid.UUID) -> int:
    try:
        async with db.begin_nested():
            return int((await db.execute(text(f"SELECT count(*) FROM {_q(table)} WHERE {_q(column)} = :f"),
                                         {"f": _value(kind, frm)})).scalar() or 0)
    except DBAPIError:
        return 0


async def _has_column(db: AsyncSession, table: str, column: str) -> bool:
    return bool((await db.execute(text(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() "
        "AND table_name = :t AND column_name = :c"), {"t": table, "c": column})).first())


async def _move(db: AsyncSession, table: str, column: str, kind: str, frm: uuid.UUID, to: uuid.UUID) -> Dict[str, int]:
    tally = {"moved": 0, "dropped": 0, "renamed": 0, "kept": 0}
    if not await _count(db, table, column, kind, frm):
        return tally
    t, c = _q(table), _q(column)
    params = {"f": _value(kind, frm), "t": _value(kind, to)}
    try:
        async with db.begin_nested():
            res = await db.execute(text(f"UPDATE {t} SET {c} = :t WHERE {c} = :f"), params)
            tally["moved"] = int(res.rowcount or 0)
            return tally
    except DBAPIError:
        pass
    named = None
    for n in _NAMED:
        if await _has_column(db, table, n):
            named = n
            break
    rows = (await db.execute(text(f"SELECT ctid::text FROM {t} WHERE {c} = :f"), {"f": params["f"]})).scalars().all()
    for ctid in rows:
        one = {**params, "r": ctid}
        try:
            async with db.begin_nested():
                await db.execute(text(f"UPDATE {t} SET {c} = :t WHERE ctid = CAST(CAST(:r AS text) AS tid)"), one)
            tally["moved"] += 1
            continue
        except DBAPIError:
            pass
        if table in MEMBERSHIP:
            try:
                async with db.begin_nested():
                    await db.execute(text(f"DELETE FROM {t} WHERE ctid = CAST(CAST(:r AS text) AS tid)"), one)
                tally["dropped"] += 1
                continue
            except DBAPIError:
                pass
        if named:
            n = _q(named)
            done = False
            for i in range(2, 7):
                try:
                    async with db.begin_nested():
                        await db.execute(text(
                            f"UPDATE {t} SET {c} = :t, {n} = {n} || :s WHERE ctid = CAST(CAST(:r AS text) AS tid)"),
                            {**one, "s": f" ({i})"})
                    done = True
                    break
                except DBAPIError:
                    continue
            if done:
                tally["renamed"] += 1
                continue
        tally["kept"] += 1
    return tally


async def _refuse(db: AsyncSession, source: Optional[User], target: Optional[User]) -> None:
    from src.shared.security_policy import account_off

    if target is None or account_off(target.is_active, target.status):
        raise MergeError("The account you keep isn't available. Start again from it.")
    if source is None:
        raise MergeError("Please sign in again.")
    if source.id == target.id:
        raise MergeError("This is the account you keep. Sign in with the other one.")
    if source.status == "merged" or account_off(source.is_active, source.status):
        raise MergeError("This account can't be brought in.")
    try:
        async with db.begin_nested():
            scim = (await db.execute(text("SELECT 1 FROM scim_user_links WHERE user_id = :u LIMIT 1"),
                                     {"u": source.id})).first()
    except DBAPIError:
        scim = None
    if scim:
        raise MergeError("Your organization manages this account. Ask your administrator.")


async def _pair(db: AsyncSession, claims: Dict[str, Any], source_id: str, lock: bool = False):
    q_t = select(User).where(User.id == uuid.UUID(str(claims["keep"])))
    q_s = select(User).where(User.id == uuid.UUID(str(source_id)))
    if lock:
        q_t, q_s = q_t.with_for_update(), q_s.with_for_update()
    target = (await db.execute(q_t)).scalar_one_or_none()
    source = (await db.execute(q_s)).scalar_one_or_none()
    return source, target


def _telegram_plan(source: User, target: User) -> Optional[str]:
    if not source.telegram_chat_id or source.telegram_status not in ("connected", "pending"):
        return None
    return "released" if target.telegram_chat_id else "moved"


async def _workspaces(db: AsyncSession, user_ids: List[uuid.UUID]) -> int:
    try:
        async with db.begin_nested():
            return int((await db.execute(text(
                "SELECT count(DISTINCT organization_id) FROM ("
                " SELECT organization_id FROM organization_seats WHERE user_id = ANY(:u)"
                " UNION SELECT organization_id FROM user_roles WHERE user_id = ANY(:u)) w"
                " WHERE organization_id IS NOT NULL"), {"u": user_ids})).scalar() or 0)
    except DBAPIError:
        return 0


async def preview(db: AsyncSession, ticket: str, source_id: str) -> Dict[str, Any]:
    claims = read(ticket)
    if _used(claims["jti"]):
        raise MergeError("This link was already used.")
    source, target = await _pair(db, claims, source_id)
    await _refuse(db, source, target)
    assert source is not None and target is not None
    items = 0
    for table, column, kind in await _columns(db):
        for frm, _ in _pairs(source, target):
            items += await _count(db, table, column, kind, frm)
    return {
        "keep": _label(target),
        "bring": _label(source),
        "workspaces": await _workspaces(db, [p[0] for p in _pairs(source, target)]),
        "items": items,
        "passkeys": await _passkeys(db, str(source.id)),
        "telegram": _telegram_plan(source, target),
        "two_step": bool(source.totp_enabled),
    }


async def merge(db: AsyncSession, ticket: str, source_id: str) -> Dict[str, Any]:
    """Bring the signed-in account (source) into the one that asked for the ticket, in one transaction."""
    claims = read(ticket)
    if _used(claims["jti"]):
        raise MergeError("This link was already used.")
    await db.execute(text("SET LOCAL lock_timeout = '5s'"))
    await db.execute(text("SET LOCAL statement_timeout = '120s'"))
    source, target = await _pair(db, claims, source_id, lock=True)
    await _refuse(db, source, target)
    assert source is not None and target is not None
    tally = {"moved": 0, "dropped": 0, "renamed": 0, "kept": 0}
    columns = await _columns(db)
    for frm, to in _pairs(source, target):
        for table, column, kind in columns:
            for k, v in (await _move(db, table, column, kind, frm, to)).items():
                tally[k] += v

    telegram = _telegram_plan(source, target)
    if telegram:
        chat, name, state = source.telegram_chat_id, source.telegram_username, source.telegram_status
        source.telegram_chat_id = None
        source.telegram_username = None
        source.telegram_status = "disconnected"
        await db.flush()
        if telegram == "moved":
            target.telegram_chat_id, target.telegram_username, target.telegram_status = chat, name, state
    if source.phone_number and not target.phone_number:
        target.phone_number = source.phone_number

    prefs = dict(source.settings or {})
    prefs["merged_into"] = str(target.id)
    prefs["merged_at"] = int(time.time())
    source.settings = prefs
    flag_modified(source, "settings")
    source.status = "merged"
    source.is_active = False
    await db.commit()
    _spend(claims["jti"])

    from src.modules.authentication.service import revoke_all_sessions_for_user
    from src.shared.security_policy import forget

    revoke_all_sessions_for_user(str(source.id))
    forget()
    return {"keep": _label(target), "telegram": telegram, **tally,
            "source_id": str(source.id), "target_id": str(target.id)}
