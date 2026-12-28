"""A task fits the model that runs it: tools, instructions and the work so far, in English and Khmer."""

from __future__ import annotations

import json
import types
from unittest.mock import AsyncMock

import pytest

from ee.modules.ai.services import model_servers as MS
from ee.modules.ai.utils.token_estimate import clip, estimate_tokens
from src.core.tool_registry import load_registered_tools
from src.modules.agent import fit as F
from src.modules.agent import loop as L
from src.modules.agent.tools import PARTNER_TOOLS, RUNTIME_TOOLS
from src.modules.agent.tools import RUNTIME_TOOL_NAMES as ALL_RUNTIME

RUNTIME_TOOL_NAMES = ALL_RUNTIME - PARTNER_TOOLS  # as an ordinary task has them

KHMER = ("សូមពិនិត្យមើលរបាយការណ៍លក់ប្រចាំខែវិច្ឆិកា ហើយប្រាប់ខ្ញុំថាតើសាខាណាមានចំណូលធ្លាក់ចុះខ្លាំងជាងគេ "
         "និងមូលហេតុអ្វី។ ")
ENGLISH = "Check the November sales report and tell me which branch had the largest drop in revenue, and why. "


def core_schemas():
    # As an ordinary task sees them: the partner tools come only with a partner (agent_exchange).
    runtime = [t for t in RUNTIME_TOOLS if t["function"]["name"] not in PARTNER_TOOLS]
    return [s.to_function_schema() for s in load_registered_tools().list(surface="agent") if s.core] + runtime


def names(schemas):
    return [s["function"]["name"] for s in schemas]


def work(goal, rows=60, steps=8):
    """A goal, then steps that each called a tool and got a table back."""
    out = [{"role": "user", "content": goal}]
    for i in range(steps):
        out.append({"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {
            "name": "query_data", "arguments": json.dumps({"question": goal})}}]})
        out.append({"role": "tool", "tool_call_id": f"c{i}", "content": json.dumps(
            {"handle": f"result://{i + 1}", "rows": [{"សាខា": "ភ្នំពេញ", "revenue": 1200.5 + r} for r in range(rows)]},
            ensure_ascii=False)})
    return out


# ── Counting ─────────────────────────────────────────────────────────────────


@pytest.mark.parametrize("text,real", [  # counted with Gemma's tokenizer
    (ENGLISH * 1, 22), (json.dumps([{"branch": "Phnom Penh", "revenue": 12840.55, "month": "2026-11"}] * 5), 167),
    ("请检查十一月的销售报告，告诉我哪个分店的收入下降最多，以及原因。", 19)])
def test_the_count_is_close_in_prose_data_and_chinese(text, real):
    assert 0.8 * real <= estimate_tokens(text) <= 1.5 * real


def test_khmer_counts_denser_than_english_and_long_keys_denser_still():
    per_char = lambda t: estimate_tokens(t) / len(t)  # noqa: E731
    assert per_char(KHMER) > 2 * per_char(ENGLISH)
    assert per_char("kJhGfDsA" * 40) > 1.3 * per_char(ENGLISH)


def test_clip_keeps_the_beginning_and_the_end_within_the_size():
    text = "START " + KHMER * 40 + " END"
    cut = clip(text, 200)
    assert estimate_tokens(cut) <= 200 and cut.startswith("START") and cut.endswith("END")
    assert clip("short", 200) == "short"


# ── Room ─────────────────────────────────────────────────────────────────────


def test_a_large_or_unknown_model_keeps_the_standard_setup():
    tools = core_schemas()
    for profile in ({}, {"context": 200_000}, {"context": 128_000, "read_tokens_per_s": 900}):
        room = F.room_for(profile, tools)
        assert not room.small and room.answer == 4000
        assert F.choose_tools(tools, room, always=RUNTIME_TOOL_NAMES) == tools


def test_a_slow_reader_gets_less_to_read_even_with_a_large_window():
    tools = core_schemas()
    fast = F.room_for({"context": 32768, "read_tokens_per_s": 900}, tools)
    slow = F.room_for({"context": 32768, "read_tokens_per_s": 36}, tools)
    assert slow.read < fast.read
    assert slow.read / 36 < 240  # seconds, the first request
    assert slow.answer == 4000  # writing isn't reading: the window has room for a full answer
    assert slow.seconds(180) > 180


@pytest.mark.parametrize("window", [8192, 16384, 32768])
def test_every_first_request_fits_with_room_for_the_answer(window):
    tools = core_schemas()
    room = F.room_for({"context": window}, tools)
    chosen = F.choose_tools(tools, room, always=RUNTIME_TOOL_NAMES, closest=["search_documents", "slides_create"])
    assert RUNTIME_TOOL_NAMES <= set(names(chosen))
    assert {"query_data", "find_tools"} <= set(names(chosen))
    assert room.count(chosen) + room.system + room.answer < window
    assert [n for n in names(tools) if n in set(names(chosen))] == names(chosen)  # the order never changes


def test_a_shorter_schema_keeps_every_parameter_choice_and_requirement():
    def shape(node):
        if isinstance(node, dict):
            return {k: ({n: shape(s) for n, s in v.items()} if k == "properties" else shape(v)) for k, v in node.items()
                    if k in ("type", "enum", "required", "properties", "items")}
        return node

    tools = core_schemas()
    for sc in tools:
        short = F.short_schema(sc)
        assert shape(short["function"]["parameters"]) == shape(sc["function"]["parameters"]), sc["function"]["name"]
        assert short["function"]["description"]
    assert estimate_tokens([F.short_schema(s) for s in tools]) < 0.85 * estimate_tokens(tools)


def test_the_tool_just_found_is_offered_whatever_its_size():
    tools = core_schemas()
    room = F.room_for({"context": 8192}, tools)
    assert "slides_edit" in names(F.choose_tools(tools, room, always=RUNTIME_TOOL_NAMES, first=["slides_edit"]))


def test_a_task_starts_with_a_short_list_and_the_names_of_the_rest():
    tools = core_schemas()
    always = [n for n in names(tools) if n in RUNTIME_TOOL_NAMES]
    offered, more = F.start_with(tools, always=always, found=["slides_edit"], closest=["read_sheet", "create_alert"])
    assert estimate_tokens(offered) + estimate_tokens(more) < 0.4 * estimate_tokens(tools)
    assert {"query_data", "run_python", "find_tools", "slides_edit", "read_sheet"} <= set(names(offered))
    assert set(names(offered)) | set(more) == set(names(tools)) and not set(names(offered)) & set(more)
    assert offered[0] in tools  # described in full
    again, _ = F.start_with(tools, always=always, found=[], closest=["format_cells"])
    assert names(again)[:12] == names(offered)[:12]  # the same opening from task to task, for the prompt cache


def test_a_skill_limited_to_a_few_tools_keeps_them_all():
    few = core_schemas()[:5] + RUNTIME_TOOLS
    assert F.start_with(few, always=[], found=[], closest=[]) == (few, [])


# ── Instructions ─────────────────────────────────────────────────────────────


def test_background_goes_by_rank_and_the_order_stays():
    notes, room = F.Notes(), F.Room(window=8192, read=6000)
    notes.append("- data source: loans")
    notes.append("- company " + KHMER * 10, 1)
    notes.extend(["- brain " + ENGLISH * 20], 3)
    notes.append("- standing instructions")
    kept = notes.within(400, room)
    assert "brain" not in kept and "company" in kept
    assert kept.index("data source") < kept.index("company") < kept.index("standing instructions")
    assert notes.within(30, room).splitlines() == ["- data source: loans", "- standing instructions"]


def test_the_short_instructions_keep_the_safety_rules():
    def safety(text):
        return [ln for ln in text.split("Safety\n")[1].split("\n\n")[0].splitlines() if ln.startswith("- ")]

    assert set(safety(L._SYSTEM_CORE)) <= set(safety(L._SYSTEM_SMALL))
    assert estimate_tokens(L._SYSTEM_SMALL) < 0.5 * estimate_tokens(L._SYSTEM)
    L._SYSTEM_SMALL.format(user_name="a", org_name="b", plan_review="", voice="", today="", context="")


# ── The work so far ──────────────────────────────────────────────────────────


@pytest.mark.parametrize("goal", [ENGLISH, KHMER])
def test_older_results_are_shortened_and_the_saved_work_is_untouched(goal):
    messages = work(goal, rows=20)
    before = json.dumps(messages)
    room = F.Room(window=16384, read=12000)
    budget = room.count(messages) * 7 // 10
    sent = F.fit_messages(messages, room, budget)
    assert room.count(sent) <= budget and len(sent) == len(messages)
    assert sent[0]["content"] == goal and sent[-1] == messages[-1]
    assert "result://1" in sent[2]["content"]  # how to open it again
    assert json.dumps(messages) == before
    for m in sent:
        for tc in m.get("tool_calls") or []:
            assert json.loads(tc["function"]["arguments"])  # still the JSON a server accepts


def test_the_opening_stays_the_same_from_turn_to_turn():
    """The server goes on from what it has read only while the start of the request doesn't change."""
    messages, room = work(ENGLISH, rows=20), F.Room(window=16384, read=12000)
    budget = room.count(messages) * 7 // 10
    first = F.fit_messages(messages, room, budget)
    messages += work(ENGLISH, rows=2, steps=1)[1:]
    second = F.fit_messages(messages, room, budget)
    assert second[:len(first)] == first


def test_the_last_resort_fits_and_says_what_was_left_out():
    room = F.Room(window=8192, read=6000)
    sent = F.squeeze([{"role": "user", "content": KHMER * 300}], room, 2000)
    assert room.count(sent) <= 2000 and "left out" in sent[0]["content"]


def test_the_count_learns_from_the_server():
    room = F.Room(window=8192, read=6000)
    room.learn(1000, 1300)
    assert room.correction == 1.3
    room.learn(1300, 900)
    assert room.correction == 1.3  # never less careful


def test_khmer_work_is_not_folded_six_times_too_soon():
    assert L._chars([{"role": "user", "content": KHMER}]) < 2 * len(KHMER)


# ── What the model server reports ────────────────────────────────────────────


@pytest.mark.asyncio
async def test_the_deployments_own_model_is_measured_once(monkeypatch):
    from src.modules.local_models import checks

    base = "http://aicser-llm:8080/v1"
    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", base)
    monkeypatch.setattr(MS, "PROFILES", {})
    monkeypatch.setattr(MS, "_asked", {})
    monkeypatch.setattr(checks, "context_size", AsyncMock(return_value=32768))
    speed = AsyncMock(return_value=36.0)
    monkeypatch.setattr(checks, "reading_speed", speed)
    config = {"model": "openai/aicser-llm-v1.0-e4b", "api_base": base, "is_local": True}
    for _ in range(2):
        assert await MS.profile_for(config) == {"context": 32768, "read_tokens_per_s": 36.0}
    speed.assert_awaited_once()


def test_time_limits_the_deployment_scaled_are_not_scaled_twice(monkeypatch):
    base = "http://aicser-llm:8080/v1"
    monkeypatch.setattr(MS, "PROFILES", {("openai/m", base): {"tokens_per_s": 8.0}})
    params = {"model": "openai/m", "api_base": base, "timeout": 100, "messages": []}
    assert MS.apply(params)["timeout"] == 500
    monkeypatch.setenv("AISER_MODEL_RUNTIME_URL", base)
    monkeypatch.setenv("AISER_MODEL_RUNTIME_TIMEOUT_SCALE", "5")
    assert MS.apply(params)["timeout"] == 100


# ── Found and used tools, turn after turn ────────────────────────────────────


@pytest.mark.asyncio
@pytest.mark.parametrize("goal", [ENGLISH, KHMER])
async def test_a_long_task_fits_at_every_turn(monkeypatch, goal):
    """Thirty turns with large results and tools found on the way: every request fits, the goal always in it."""
    monkeypatch.setattr(L.W, "add_step", AsyncMock())
    llm = types.SimpleNamespace(generate_completion=AsyncMock(return_value={"content": "Notes: revenue 1,200.5"}))
    all_tools = {s["function"]["name"]: s for s in core_schemas()}
    schemas = core_schemas()
    window = 8192
    room = F.room_for({"context": window}, schemas)
    schemas[:] = F.choose_tools(schemas, room, always=RUNTIME_TOOL_NAMES)
    run = types.SimpleNamespace(id="r", context={"found_tools": []})
    system = "s" * 10 + ENGLISH * 60
    messages = [{"role": "user", "content": goal}]
    for turn in range(30):
        messages += work(goal, rows=60, steps=1)[1:]
        if turn % 5 == 0:
            name = ["slides_create", "docs_edit", "create_sheet", "deep_research", "format_cells", "create_alert"][turn // 5]
            if name not in names(schemas):
                schemas.append(all_tools[name])
            run.context["found_tools"].append(name)
        messages, sent = await L._fitted(run, llm, room, system, schemas, messages, "m")
        assert room.count(system) + room.count(schemas) + room.count(sent) + room.answer <= window
        assert sent[0]["content"] == goal
        assert RUNTIME_TOOL_NAMES <= set(names(schemas))
        if run.context["found_tools"]:
            assert run.context["found_tools"][-1] in names(schemas)
        offered = {tc["id"] for m in sent for tc in m.get("tool_calls") or []}
        assert {m["tool_call_id"] for m in sent if m["role"] == "tool"} <= offered  # no result without its call


def test_folded_notes_are_not_taken_for_the_persons_words():
    from src.modules.agent import reasoning as R
    from src.modules.agent.answer_check import NOTES_MARK, from_person

    messages = [{"role": "user", "content": KHMER}, {"role": "user", "content": f"{NOTES_MARK}\nRevenue fell 9,600."},
                {"role": "user", "content": "[Note from Aicser] Finish now."}]
    assert R.person_turns(messages) == [KHMER]
    assert [from_person(m) for m in messages] == [True, False, False]


def test_a_change_between_two_months_kept_as_rows_is_confirmed():
    from src.modules.agent.grounding import ground_answer

    rows = [{"branch": b, "month": m, "revenue": v} for b, pair in
            {"Phnom Penh": (48200, 47100), "Siem Reap": (31500, 21900)}.items() for m, v in zip(("2026-10", "2026-11"), pair)]
    said = ground_answer("ចំណូលសាខាសៀមរាបធ្លាក់ចុះ 9,600 (30.5%) ហើយ 7,777 មិនត្រឹមត្រូវ", [], [{"rows": rows}])
    assert said["unverified"] == ["7,777"]
