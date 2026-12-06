"""Blind deck comparison: position never decides, and a side wins only when it wins both looks."""

import io

import pytest

C = pytest.importorskip("ee.modules.agent.evals.compare_decks")


def verdict(winner, **crit):
    return {"winner": winner, "criteria": {c: crit.get(c, winner) for c in C.CRITERIA}, "why": ""}


def test_a_side_wins_only_when_it_wins_both_looks():
    # first look: before was A; swapped look: after was A
    assert C.combine(verdict("B"), verdict("A"))["winner"] == "after"
    assert C.combine(verdict("A"), verdict("B"))["winner"] == "before"
    assert C.combine(verdict("A"), verdict("A"))["winner"] == "tie"  # the judge just liked position A
    assert C.combine(verdict("tie"), verdict("A"))["winner"] == "tie"
    mixed = C.combine(verdict("B", story="A"), verdict("A", story="B"))
    assert mixed["criteria"]["layout"] == "after" and mixed["criteria"]["story"] == "before"


def test_replies_are_read_safely():
    assert C.parse('noise {"winner": "B", "criteria": {"layout": "A"}, "why": "cleaner"} more')["criteria"]["layout"] == "A"
    bad = C.parse("not json")
    assert bad["winner"] == "tie" and set(bad["criteria"].values()) == {"tie"}
    assert C.parse('{"winner": "C"}')["winner"] == "tie"


def test_only_decks_both_runs_made_are_paired():
    before = [{"id": "deliver-board-deck", "deliverable": {"kind": "deck", "id": "d1"}},
              {"id": "deliver-policy", "deliverable": {"kind": "document", "id": "x"}}, {"id": "other"}]
    assert C.decks_of(before) == {"deliver-board-deck": "d1"}


def test_contact_sheet_puts_every_slide_in_one_picture():
    from PIL import Image

    def jpeg(color):
        buf = io.BytesIO()
        Image.new("RGB", (960, 540), color).save(buf, "JPEG")
        return buf.getvalue()

    sheet = Image.open(io.BytesIO(C.contact_sheet([jpeg("red"), None, jpeg("blue"), jpeg("green"), jpeg("white")])))
    assert sheet.size == (3 * 488 + 8, 2 * 278 + 8)
    assert C.contact_sheet([None]) is None
