"""Who may do what in Company: admins shape everything, heads shape their own departments, spend shows only to those
who may see it, and a head's board covers their departments."""
from ee.modules.company import access as A
from ee.modules.company.board import lanes_for

DEPS = [{"id": "sales", "parent_id": None, "head_user_id": "u-head"},
        {"id": "sg", "parent_id": "sales", "head_user_id": None},
        {"id": "fin", "parent_id": None, "head_user_id": "u-cfo"},
        # A loop in stored data never traps the walk.
        {"id": "x", "parent_id": "y", "head_user_id": "u-loop"}, {"id": "y", "parent_id": "x", "head_user_id": None}]


def _head():
    return A.Access(user_id="u-head", view=True, heads=A.headed(DEPS, "u-head"))


def test_a_head_heads_every_department_inside_theirs():
    assert A.headed(DEPS, "u-head") == {"sales", "sg"}
    assert A.headed(DEPS, "u-loop") == {"x", "y"}
    assert A.headed(DEPS, "u-nobody") == frozenset()


def test_head_shapes_only_their_own_departments():
    head = _head()
    assert head.may_shape("sg") and not head.may_shape("fin") and not head.may_shape(None)
    # Moves within, in from nowhere and out to nowhere; never from or to someone else's department.
    assert head.may_move("sales", "sg") and head.may_move(None, "sales") and head.may_move("sg", None)
    assert not head.may_move("fin", "sales") and not head.may_move("sales", "fin") and not head.may_move(None, None)
    # Rename or change what it does; who heads it and where it sits stay an admin's.
    assert head.may_change_department("sales", {"name", "function"})
    assert not head.may_change_department("sales", {"head_user_id"}) and not head.may_change_department("sales", {"parent_id"})
    assert not head.may_change_department("fin", {"name"})


def test_admin_may_everything_member_nothing():
    admin = A.Access(user_id="u-admin", view=True, edit=True)
    member = A.Access(user_id="u-member", view=True)
    assert admin.may_move("fin", "sales") and admin.may_change_department("fin", {"head_user_id"}) and admin.may_shape(None)
    assert not member.may_move(None, "sales") and not member.may_shape("sales") and not member.may_change_department("sales", {"name"})


def test_spend_shows_to_billing_owner_accountable_and_head_only():
    agents = [{"id": "a1", "owner_user_id": "u-owner", "department_id": "sg", "job": {"accountable_user_id": "u-acc"},
               "spend": {"month_usd": 3.0}},
              {"id": "a2", "owner_user_id": "u-owner", "department_id": "fin", "job": None, "spend": {"month_usd": 9.0}}]
    chart = {"agents": agents}

    def seen(access):
        return {a["id"] for a in A.hide_spend(chart, access)["agents"] if a["spend"] is not None}

    assert seen(A.Access(user_id="u-x", billing=True)) == {"a1", "a2"}
    assert seen(A.Access(user_id="u-owner")) == {"a1", "a2"}
    assert seen(A.Access(user_id="u-acc")) == {"a1"}
    assert seen(_head()) == {"a1"}
    assert seen(A.Access(user_id="u-x", view=True)) == set()
    assert len(A.hide_spend(chart, A.Access(user_id="u-x"))["agents"]) == 2


def test_a_head_sees_their_departments_work_on_the_board():
    org = {"departments": DEPS,
           "people": [{"user_id": "u-rep", "name": "Rep", "department_id": "sg"}, {"user_id": "u-acct", "name": "Acct", "department_id": "fin"}],
           "agents": []}
    runs = [{"id": i, "title": i, "status": "running", "trigger": "chat", "person": p, "agent_id": None, "agent": None,
             "waits": None, "credits": None, "rating": None, "error": None, "created_at": None, "finished_at": None}
            for i, p in (("rep", "u-rep"), ("acct", "u-acct"))]
    seen = {r["id"] for r in lanes_for(org, runs, [], [], user_id="u-head", admin=False, heads={"sales", "sg"})["lanes"]["in_progress"]}
    assert seen == {"rep"}
    assert not lanes_for(org, runs, [], [], user_id="u-head", admin=False)["lanes"]["in_progress"]


def test_a_project_owner_leads_the_department_their_project_is():
    deps = [{"id": "ops", "parent_id": None, "head_user_id": None, "owner_ids": ["u-owner"]},
            {"id": "store", "parent_id": "ops", "head_user_id": None, "owner_ids": []}]
    assert A.headed(deps, "u-owner") == {"ops", "store"}


def test_a_lead_without_company_view_sees_only_their_departments():
    chart = {"departments": [{"id": "sales"}, {"id": "sg"}, {"id": "fin"}],
             "projects": [{"id": "p1", "department_id": "sales"}, {"id": "p2", "department_id": "fin"}, {"id": "p3", "department_id": None}],
             "people": [{"user_id": "a", "department_id": "sg"}, {"user_id": "b", "department_id": "fin"}, {"user_id": "c", "department_id": None}],
             "agents": [{"id": "x", "department_id": "sales"}, {"id": "y", "department_id": "fin"}, {"id": "z", "department_id": None}]}
    lead = A.scope_chart(chart, _head().__class__(user_id="u-head", heads=A.headed(DEPS, "u-head")))
    assert [d["id"] for d in lead["departments"]] == ["sales", "sg"]
    assert [p["id"] for p in lead["projects"]] == ["p1", "p3"]
    # People not in a department stay visible, so a lead can bring them in; nobody from finance.
    assert [p["user_id"] for p in lead["people"]] == ["a", "c"]
    assert [a["id"] for a in lead["agents"]] == ["x"]
    assert A.scope_chart(chart, A.Access(user_id="u-admin", view=True)) is chart
