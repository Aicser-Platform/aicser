"""What a short link gives away, and what it refuses."""

from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.share_links import service as S


def test_a_slug_is_short_and_random():
    slugs = {S.new_slug() for _ in range(200)}
    assert len(slugs) == 200 and all(len(s) == 10 and s.isalnum() for s in slugs)


def test_a_public_snapshot_keeps_the_numbers_and_drops_how_they_were_fetched():
    out = S.public_snapshot({
        "provenance": {"dashboardId": "d"},
        "visuals": {"widgets": [{"id": "w", "chartData": {"x": [1]}, "chartQuery": {"sql": "SELECT secret"}, "dataSourceId": "ds"}]},
    })
    assert out["provenance"] == {}
    assert out["visuals"]["widgets"] == [{"id": "w", "chartData": {"x": [1]}}]


def test_a_widget_with_no_data_stays_out_and_empty_rows_close():
    out = S.public_snapshot({"visuals": {
        "widgets": [{"id": "a", "chartData": {"x": [1]}, "layout": {"y": 20, "h": 4}},
                    {"id": "gone", "chartType": "stat"},
                    {"id": "b", "chartData": {"x": [2]}, "layout": {"y": 30, "h": 4}},
                    {"id": "note", "chartType": "text"}],
        "layout": [{"i": "a", "y": 20, "h": 4}, {"i": "gone", "y": 24, "h": 6}, {"i": "b", "y": 30, "h": 4},
                   {"i": "note", "y": 22, "h": 2}],
    }})
    assert [w["id"] for w in out["visuals"]["widgets"]] == ["a", "b", "note"]
    assert {i["i"]: i["y"] for i in out["visuals"]["layout"]} == {"a": 0, "b": 4, "note": 2}
    assert out["visuals"]["widgets"][1]["layout"]["y"] == 4


def test_a_live_link_has_no_host_to_get_wrong():
    assert S.same_site_path("http://localhost:3000/embed/chart/1?token=t") == "/embed/chart/1?token=t"
    assert S.same_site_path(None) is None


class Db:
    def __init__(self, link):
        self.link = link

    async def execute(self, *_a, **_k):
        link = self.link

        class R:
            def scalars(self):
                return self

            def first(self):
                return link

        return R()

    async def commit(self):
        return None

    async def refresh(self, _):
        return None


def link(**extra):
    base = dict(id="l", status="active", access="public", organization_id=None, expires_at=None, allowed_domains=[],
                password_hash=None, live_data=False, kind="chart", title="T", snapshot={"visuals": {"widgets": []}},
                snapshot_at=S._now(), view_count=0)
    return SimpleNamespace(**{**base, **extra})


async def open_(row, **kwargs):
    return await S.open_link(Db(row), "abc", password=kwargs.get("password"), parent_origin=kwargs.get("origin", ""),
                             viewer=kwargs.get("viewer"))


@pytest.mark.asyncio
@pytest.mark.parametrize("row,code", [
    (None, 404),
    (link(status="off"), 404),
    (link(status="pending"), 403),
    (link(expires_at=S._now() - timedelta(days=1)), 410),
    (link(access="organization"), 401),
])
async def test_refused_links(row, code):
    with pytest.raises(HTTPException) as err:
        await open_(row)
    assert err.value.status_code == code


@pytest.mark.asyncio
async def test_public_links_stop_when_outside_sharing_is_off(monkeypatch):
    async def off(db, org):
        raise HTTPException(status_code=403, detail="off")

    monkeypatch.setattr(S.policy, "require_outside_sharing", off)
    with pytest.raises(HTTPException):
        await open_(link())


@pytest.mark.asyncio
async def test_a_password_is_needed_and_checked():
    row = link(password_hash=S._passwords.hash("open sesame"))
    with pytest.raises(HTTPException) as err:
        await open_(row)
    assert err.value.detail == "password_required"
    with pytest.raises(HTTPException) as err:
        await open_(row, password="nope")
    assert err.value.detail == "wrong_password"
    assert "snapshot" in await open_(row, password="open sesame")


@pytest.mark.asyncio
async def test_saved_data_opens_without_running_a_query(monkeypatch):
    async def must_not_run(*_a, **_k):
        raise AssertionError("queried")

    monkeypatch.setattr(S, "_build_snapshot", must_not_run)
    out = await open_(link())
    assert out["snapshot"] == {"visuals": {"widgets": [], "layout": []}, "provenance": {}}
    assert out["cta"]["action"] == "create_chart"


def test_session_snapshot_redacts_internal_notes_sql_and_secrets():
    redacted = S.public_snapshot(
        {
            "goal": "Analyze Q4 revenue",
            "summary": "Revenue rose 14% YoY.",
            "messages": [
                {"role": "user", "content": "Compare Q4 revenue by region"},
                {"role": "user", "content": "[Note from Aicser] Fix the table tie-out"},
                {"role": "tool", "content": '{"sql": "SELECT * FROM secrets"}'},
                {"role": "assistant", "content": "Q4 revenue was $4.2M (+14% YoY)."},
            ],
            "artifacts": [
                {"title": "Q4 Chart", "chartType": "bar", "sql": "SELECT secret", "api_key": "sk-123"},
            ],
        },
        kind="session",
    )
    assert redacted["kind"] == "session"
    assert len(redacted["messages"]) == 2
    assert redacted["messages"][0]["role"] == "user"
    assert redacted["messages"][1]["role"] == "assistant"
    assert redacted["artifacts"] == [{"title": "Q4 Chart", "chartType": "bar"}]


def test_universal_kinds_referral_code_and_to_dict_metadata():
    import uuid

    uid = uuid.uuid4()
    code1 = S.referral_code_for_user(uid)
    code2 = S.referral_code_for_user(uid)
    assert code1 == code2 and code1.startswith("r_") and len(code1) == 12
    assert str(uid) not in code1

    row = link(
        id=uuid.uuid4(),
        slug="abc1234567",
        kind="session",
        resource_id=uuid.uuid4(),
        created_by=uid,
        title="Q4 CFO Session",
        access="public",
        discoverable=True,
        referral_code=code1,
        last_viewed_at=None,
    )
    d = S.to_dict(row)
    assert d["kind"] == "session"
    assert d["discoverable"] is True
    assert d["referral_code"] == code1
    assert d["share_path"] == f"/s/abc1234567?ref={code1}"
    assert 'src="/s/abc1234567?embed=1"' in d["embed_html"]
    assert d["cta"]["action"] == "try_session"


@pytest.mark.asyncio
async def test_referral_signup_blocks_self_referral_and_attributes_friend(monkeypatch):
    import uuid

    async def just_signed_up(_db, _uid):
        return S._now()

    monkeypatch.setattr(S, "_signed_up_at", just_signed_up)

    referrer_id = uuid.uuid4()
    friend_id = uuid.uuid4()
    code = S.referral_code_for_user(referrer_id)
    shared = link(slug="xyz9876543", kind="skill", created_by=referrer_id, referral_code=code)

    class RefDb:
        def __init__(self, responses):
            self._responses = list(responses)
            self.added = []

        async def execute(self, *_a, **_k):
            val = self._responses.pop(0)

            class R:
                def scalars(self):
                    return self

                def first(self):
                    return val

            return R()

        def add(self, obj):
            self.added.append(obj)

        async def commit(self):
            return None

    # Self-referral is refused.
    res_self = await S.record_referral_signup(RefDb([None, shared]), referral_code=code, referred_user_id=str(referrer_id))
    assert res_self == {"attributed": False, "reason": "self_referral_not_allowed"}

    # Friend signup is attributed with reward credits.
    db_friend = RefDb([None, shared])
    res_friend = await S.record_referral_signup(db_friend, referral_code=code, referred_user_id=str(friend_id))
    assert res_friend["attributed"] is True
    assert res_friend["already_recorded"] is False
    assert res_friend["reward_credits"] == S.REFERRAL_REWARD_CREDITS
    assert len(db_friend.added) == 1 and db_friend.added[0].source_kind == "skill"


class _RefDb:
    """Answers queries in order; ``fail_commit`` raises as a concurrent claim for the same person would."""

    def __init__(self, responses, fail_commit=False):
        self._responses = list(responses)
        self.added = []
        self.fail_commit = fail_commit
        self.rolled_back = False

    async def execute(self, *_a, **_k):
        val = self._responses.pop(0)

        class R:
            def scalars(self):
                return self

            def first(self):
                return val

        return R()

    def add(self, obj):
        self.added.append(obj)

    async def commit(self):
        if self.fail_commit:
            from sqlalchemy.exc import IntegrityError

            raise IntegrityError("INSERT", {}, Exception("duplicate key referred_user_id"))

    async def rollback(self):
        self.rolled_back = True


def _signed_up(monkeypatch, when):
    async def at(_db, _uid):
        return when

    monkeypatch.setattr(S, "_signed_up_at", at)


@pytest.mark.asyncio
async def test_referral_claim_only_for_new_accounts(monkeypatch):
    import uuid

    referrer = uuid.uuid4()
    code = S.referral_code_for_user(referrer)
    shared = link(slug="xyz9876543", kind="skill", created_by=referrer, referral_code=code)
    _signed_up(monkeypatch, S._now() - S.REFERRAL_CLAIM_WINDOW - timedelta(days=1))
    db = _RefDb([None, shared])
    res = await S.record_referral_signup(db, referral_code=code, referred_user_id=str(uuid.uuid4()))
    assert res == {"attributed": False, "reason": "claim_window_closed"}
    assert db.added == []


@pytest.mark.asyncio
async def test_referral_claim_needs_the_links_own_code(monkeypatch):
    import uuid

    referrer = uuid.uuid4()
    shared = link(slug="xyz9876543", kind="skill", created_by=referrer, referral_code=S.referral_code_for_user(referrer))
    _signed_up(monkeypatch, S._now())
    # A made-up code with a real link's slug used to be credited to that link's creator.
    db = _RefDb([None, shared])
    res = await S.record_referral_signup(db, referral_code="r_madeup0000", referred_user_id=str(uuid.uuid4()),
                                         source_slug="xyz9876543")
    assert res == {"attributed": False, "reason": "unknown_code"}
    assert db.added == []
    # No link carries the code.
    res = await S.record_referral_signup(_RefDb([None, None]), referral_code="r_madeup0000",
                                         referred_user_id=str(uuid.uuid4()))
    assert res == {"attributed": False, "reason": "unknown_code"}
    # The link's own code with its slug is credited.
    db = _RefDb([None, shared])
    res = await S.record_referral_signup(db, referral_code=shared.referral_code, referred_user_id=str(uuid.uuid4()),
                                         source_slug="xyz9876543")
    assert res["attributed"] is True and len(db.added) == 1


@pytest.mark.asyncio
async def test_concurrent_referral_claims_keep_the_first(monkeypatch):
    import uuid

    referrer = uuid.uuid4()
    code = S.referral_code_for_user(referrer)
    shared = link(slug="xyz9876543", kind="skill", created_by=referrer, referral_code=code)
    first = SimpleNamespace(referral_code=code, status="signed_up")
    _signed_up(monkeypatch, S._now())
    db = _RefDb([None, shared, first], fail_commit=True)
    res = await S.record_referral_signup(db, referral_code=code, referred_user_id=str(uuid.uuid4()))
    assert db.rolled_back
    assert res == {"attributed": True, "already_recorded": True, "referral_code": code, "status": "signed_up"}


@pytest.mark.asyncio
async def test_password_guesses_are_capped_per_link_across_addresses(monkeypatch):
    monkeypatch.setattr(S, "_redis", lambda: None)
    monkeypatch.setattr(S, "_PASSWORD_FAILS", {})
    slug = "capme12345"
    for i in range(S.PASSWORD_MAX_ATTEMPTS_PER_LINK):
        ip = f"198.51.100.{i}"
        await S._check_password_rate_limit(ip, slug)
        await S._record_password_failure(ip, slug)
    with pytest.raises(HTTPException) as err:
        await S._check_password_rate_limit("198.51.100.250", slug)
    assert err.value.status_code == 429
    # The right password from one address doesn't reset the link's count.
    await S._clear_password_failures("198.51.100.1", slug)
    with pytest.raises(HTTPException):
        await S._check_password_rate_limit("198.51.100.251", slug)


def test_the_password_limiter_forgets_old_entries(monkeypatch):
    monkeypatch.setattr(S, "_PASSWORD_FAILS_MAX_KEYS", 3)
    now = S._now().timestamp()
    monkeypatch.setattr(S, "_PASSWORD_FAILS", {"old": [now - S.PASSWORD_WINDOW_SECONDS - 1], "a": [now - 5],
                                                 "b": [now - 1]})
    S._prune_local(now)
    assert set(S._PASSWORD_FAILS) == {"a", "b"}
    S._PASSWORD_FAILS["c"] = [now]
    S._prune_local(now)
    assert set(S._PASSWORD_FAILS) == {"b", "c"}


def test_a_forwarded_address_from_the_internet_is_not_trusted():
    from starlette.requests import Request

    from src.core.middleware import client_ip

    def req(peer, xff):
        return Request({"type": "http", "headers": [(b"x-forwarded-for", xff.encode())], "client": (peer, 1234)})

    assert client_ip(req("8.8.8.8", "1.2.3.4")) == "8.8.8.8"
    assert client_ip(req("10.0.0.2", "1.2.3.4, 8.8.4.4")) == "8.8.4.4"


class _SaveDb:
    def __init__(self, existing):
        self.existing = existing

    async def execute(self, *_a, **_k):
        existing = self.existing

        class R:
            def scalars(self):
                return self

            def first(self):
                return existing

        return R()


def _save_kwargs(**extra):
    import uuid

    base = dict(kind="dashboard", resource_id=str(uuid.uuid4()), org_id=None, user_id=str(uuid.uuid4()),
                title="Hijacked", access="public", live_data=False, expires_in_days=None, password=None,
                clear_password=False, allowed_domains=["evil.example"])
    return {**base, **extra}


@pytest.mark.asyncio
async def test_someone_elses_link_cannot_be_changed(monkeypatch):
    import uuid

    org = str(uuid.uuid4())
    theirs = link(created_by=uuid.uuid4(), organization_id=uuid.UUID(org), title="Mine")

    async def approvers(_db, _org):
        return []

    monkeypatch.setattr(S.policy, "approvers", approvers)
    with pytest.raises(HTTPException) as err:
        await S.save(_SaveDb(theirs), **_save_kwargs(org_id=org))
    assert err.value.status_code == 403
    assert theirs.title == "Mine" and theirs.access == "public" and theirs.allowed_domains == []


@pytest.mark.asyncio
async def test_an_approver_of_another_organization_cannot_change_a_link(monkeypatch):
    import uuid

    me = str(uuid.uuid4())
    theirs = link(created_by=uuid.uuid4(), organization_id=uuid.uuid4(), title="Mine")

    async def approvers(_db, _org):
        return [me]

    monkeypatch.setattr(S.policy, "approvers", approvers)
    with pytest.raises(HTTPException) as err:
        await S.save(_SaveDb(theirs), **_save_kwargs(org_id=str(uuid.uuid4()), user_id=me))
    assert err.value.status_code == 403
    assert theirs.title == "Mine"


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["session", "skill", "app"])
async def test_enterprise_kinds_are_refused_without_the_enterprise_edition(monkeypatch, kind):
    import uuid

    from src.core import edition
    from src.modules.share_links import router as R

    monkeypatch.setattr(edition, "is_ee_enabled", lambda: False)
    with pytest.raises(HTTPException) as err:
        await R._may_share(None, kind, str(uuid.uuid4()), str(uuid.uuid4()), {})
    assert err.value.status_code == 404


def _fake_ee(monkeypatch, **modules):
    import sys
    import types

    from src.core import edition
    from src.modules.share_links import router as R

    monkeypatch.setattr(edition, "is_ee_enabled", lambda: True)

    async def org_of(_uid, _db):
        return "org-1"

    monkeypatch.setattr(R, "get_user_organization_id", org_of)
    for name, attrs in modules.items():
        mod = types.ModuleType(name)
        for k, v in attrs.items():
            setattr(mod, k, v)
        monkeypatch.setitem(sys.modules, name, mod)
        parent, _, child = name.rpartition(".")
        if parent not in sys.modules:  # not imported in this edition: a stand-in package, removed afterwards
            package = types.ModuleType(parent)
            package.__path__ = []
            monkeypatch.setitem(sys.modules, parent, package)
        monkeypatch.setattr(sys.modules[parent], child, mod, raising=False)
    return R


class _GetDb:
    def __init__(self, row):
        self.row = row

    async def get(self, *_a):
        return self.row


@pytest.mark.asyncio
async def test_a_missing_session_cannot_be_shared(monkeypatch):
    import uuid

    R = _fake_ee(monkeypatch, **{"src.modules.agent.models": {"AgentRun": object, "AgentSkill": object}})
    with pytest.raises(HTTPException) as err:
        await R._may_share(_GetDb(None), "session", str(uuid.uuid4()), str(uuid.uuid4()), {})
    assert err.value.status_code == 404


@pytest.mark.asyncio
async def test_only_an_apps_admins_may_share_it(monkeypatch):
    import uuid

    class AppForbidden(Exception):
        pass

    seen = {}

    async def actor_for(user_id, email, org, **kw):
        return SimpleNamespace(user_id=user_id)

    def require(access, actor, needed):
        seen["needed"] = needed
        if access.get("members", {}).get(actor.user_id) != "admin":
            raise AppForbidden("no")
        return "admin"

    def with_owner(access, owner):
        return {"members": {**(access or {}).get("members", {}), **({owner: "admin"} if owner else {})}}

    R = _fake_ee(monkeypatch, **{
        "src.modules.apps.policy": {"AppForbidden": AppForbidden, "actor_for": actor_for, "require": require,
                                    "with_owner": with_owner},
        "src.modules.apps.models": {"AppDefinition": object},
    })
    owner = str(uuid.uuid4())
    app = SimpleNamespace(organization_id="org-1", deleted_at=None, project_id=None, created_by=owner, access={})
    with pytest.raises(HTTPException) as err:
        await R._may_share(_GetDb(app), "app", str(uuid.uuid4()), str(uuid.uuid4()), {})
    assert err.value.status_code == 403 and seen["needed"] == "admin"
    await R._may_share(_GetDb(app), "app", str(uuid.uuid4()), owner, {})
    # Another organization's app is "not found".
    with pytest.raises(HTTPException) as err:
        await R._may_share(_GetDb(SimpleNamespace(**{**vars(app), "organization_id": "org-2"})), "app",
                           str(uuid.uuid4()), owner, {})
    assert err.value.status_code == 404


@pytest.mark.asyncio
async def test_office_files_follow_the_files_own_sharing(monkeypatch):
    import uuid

    from src.modules.office_files import router as office_router
    from src.modules.share_links import router as R

    calls = []

    async def load(_db, file_id, caller, *, write):
        calls.append((file_id, caller.user_id, write))
        raise HTTPException(status_code=404, detail="File not found")

    monkeypatch.setattr(office_router, "load", load)
    fid, uid = str(uuid.uuid4()), str(uuid.uuid4())
    with pytest.raises(HTTPException) as err:
        await R._may_share(None, "doc", fid, uid, {})
    assert err.value.status_code == 404
    assert calls == [(fid, uid, True)]


def test_share_links_tool_policy_decides_every_route():
    from src.modules.share_links.router import router
    from src.modules.share_links.tool_policy import ROUTES

    route_names = {f"share_links.{r.name}" for r in router.routes if getattr(r, "name", None)}
    assert route_names <= set(ROUTES.keys())
