"""A new task in a conversation is told what earlier tasks there made, so "change the slide" finds it."""

from src.modules.agent.service import MADE_ITEMS, made_lines, request_with_history

SLIDE = "4085f748-f0c1-4804-96b4-41562169ca9f"


def test_each_thing_once_with_its_id_and_changes_left_out():
    runs = [
        [{"kind": "slides", "title": "Cambodia at a glance", "href": f"/slides/{SLIDE}"}],
        [{"kind": "change", "href": f"/slides/{SLIDE}", "undo": {}},
         {"kind": "automation", "id": "a29004fb-c2c8-4b9d-89ad-8768572eda24", "href": "/agent?tab=schedules",
          "title": "Saturday stock check"}],
        [{"kind": "slides", "title": "Cambodia at a glance (v2)", "href": f"/slides/{SLIDE}"}],
    ]
    lines = made_lines(runs)
    assert len(lines) == 2
    assert lines[0].startswith("- automation “Saturday stock check”: id a29004fb")
    assert lines[1] == f"- slides “Cambodia at a glance (v2)”: id {SLIDE}, /slides/{SLIDE}"  # newest title, last


def test_only_the_latest_are_kept():
    runs = [[{"kind": "doc", "id": f"00000000-0000-0000-0000-{i:012d}", "title": f"d{i}"}] for i in range(30)]
    lines = made_lines(runs)
    assert len(lines) == MADE_ITEMS and "d29" in lines[-1]


def test_first_message():
    assert request_with_history("", "Make a slide") == "Make a slide"
    msg = request_with_history("Person: hi", "Make the title bigger", [f"- slides: id {SLIDE}"])
    assert msg.index("[Earlier in this conversation") < msg.index("[Made earlier") < msg.index("[The request]")
    assert SLIDE in msg
