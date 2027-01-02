"""Forms beyond plain questions: signature and barcode questions, grid sections, quiz scoring, more languages,
one answer per person."""

import os

import pytest

os.environ.setdefault("AISER_EDITION", "enterprise")
spec_mod = pytest.importorskip("src.modules.apps.spec")
from src.modules.apps import forms  # noqa: E402
from src.modules.apps.records import AppError  # noqa: E402

LIKERT = ["Disagree", "Neutral", "Agree"]
SPEC = {"name": "Training", "entities": [{"name": "answers", "title_field": "name", "fields": [
    {"name": "name", "type": "text", "required": True},
    {"name": "badge", "type": "text"},
    {"name": "signed", "type": "file"},
    {"name": "clear", "type": "choice", "choices": LIKERT},
    {"name": "useful", "type": "choice", "choices": LIKERT},
    {"name": "level", "type": "choice", "choices": ["Basic", "Advanced"]},
    {"name": "capital", "type": "choice", "choices": ["Phnom Penh", "Siem Reap"]},
    {"name": "safe", "type": "boolean"},
    {"name": "sum", "type": "integer"},
    {"name": "score", "type": "integer"},
]}]}
ASKED = ["name", "badge", "signed", "clear", "useful", "level", "capital", "safe", "sum"]


def entity():
    return spec_mod.parse(SPEC).entity("answers")


def check(**cfg):
    return forms.check_config(entity(), {"fields": ASKED, **cfg})


def test_signature_goes_in_a_file_field_and_a_scanned_code_in_a_text_field():
    cfg = check(questions={"signed": {"display": "signature"}, "badge": {"display": "barcode"}})
    assert cfg["questions"]["signed"]["display"] == "signature" and cfg["questions"]["badge"]["display"] == "barcode"
    with pytest.raises(AppError):
        check(questions={"name": {"display": "signature"}})
    with pytest.raises(AppError):
        check(questions={"signed": {"display": "barcode"}})


def test_a_grid_section_holds_choice_questions_with_the_same_choices():
    cfg = check(sections=[{"title": "How was it", "fields": ["clear", "useful"], "grid": True}])
    assert cfg["sections"][0]["grid"] is True
    with pytest.raises(AppError):
        check(sections=[{"title": "", "fields": ["clear", "level"], "grid": True}])
    with pytest.raises(AppError):
        check(sections=[{"title": "", "fields": ["clear", "safe"], "grid": True}])


def test_quiz_scores_only_visible_questions_and_keeps_the_score_where_asked():
    quiz = {"answers": {"capital": "Phnom Penh", "safe": True, "sum": 4}, "points": {"sum": 2}, "score_field": "score"}
    cfg = check(quiz=quiz, rules=[{"field": "sum", "when": {"field": "level", "op": "eq", "value": "Advanced"}}])
    assert cfg["quiz"]["score_field"] == "score" and cfg["quiz"]["points"] == {"capital": 1, "safe": 1, "sum": 2}

    class V:
        config = cfg

    assert forms.score(V, {"capital": "Phnom Penh", "safe": "true", "level": "Basic", "sum": 4}) == (2, 2)
    assert forms.score(V, {"capital": "Siem Reap", "safe": False, "level": "Advanced", "sum": "4"}) == (2, 4)
    with pytest.raises(AppError):  # the right answer must be one of the choices
        check(quiz={"answers": {"capital": "Battambang"}})
    with pytest.raises(AppError):  # the score can't overwrite a question
        check(quiz={"answers": {"capital": "Phnom Penh"}, "score_field": "sum"})


def test_more_languages_keep_only_known_questions_and_choices():
    cfg = check(translations={"km": {"title": "ការបណ្តុះបណ្តាល", "questions": {"name": {"label": "ឈ្មោះ"}, "nope": {"label": "x"}},
                                     "choices": {"capital": {"Phnom Penh": "ភ្នំពេញ", "Paris": "ប៉ារីស"}}}})
    km = cfg["translations"]["km"]
    assert km["questions"] == {"name": {"label": "ឈ្មោះ"}} and km["choices"] == {"capital": {"Phnom Penh": "ភ្នំពេញ"}}
    with pytest.raises(AppError):
        check(translations={"Khmer!": {"title": "x"}})


def test_the_public_form_says_what_it_offers_without_giving_the_answers_away():
    cfg = check(once=True, editable=True, quiz={"answers": {"capital": "Phnom Penh"}})

    class App:
        name = "Training"

    class V:
        config = cfg
        name = "Quiz"

    shape = forms.public_shape(App, V, entity())
    assert shape["once"] and shape["editable"] and shape["quiz"] is True
    assert "Phnom Penh" not in str({k: v for k, v in shape.items() if k != "fields"})


HOUSEHOLD = {"name": "Survey", "entities": [
    {"name": "households", "title_field": "village", "fields": [{"name": "village", "type": "text", "required": True}]},
    {"name": "members", "title_field": "name", "fields": [
        {"name": "household", "type": "relation", "relation": "households", "required": True},
        {"name": "name", "type": "text", "required": True},
        {"name": "age", "type": "integer"},
        {"name": "photo", "type": "file"},
    ]},
]}


def test_a_repeating_group_fills_a_linked_table_with_rows_it_can_keep():
    spec = spec_mod.parse(HOUSEHOLD)
    e = spec.entity("households")
    repeat = {"entity": "members", "link": "household", "fields": ["name", "age"], "title": "Member", "min": 1, "max": 3}
    cfg = forms.check_config(e, {"fields": ["village"], "repeats": [repeat]}, spec)
    assert cfg["repeats"] == [repeat]
    for bad in ({**repeat, "fields": ["age"]},             # members need a name
                {**repeat, "fields": ["name", "photo"]},   # no files in a repeated row
                {**repeat, "link": "name"},                # the link points back to this table
                {**repeat, "min": 4}):                     # least more than most
        with pytest.raises(AppError):
            forms.check_config(e, {"fields": ["village"], "repeats": [bad]}, spec)
    with pytest.raises(AppError):  # rows can't be changed later
        forms.check_config(e, {"fields": ["village"], "repeats": [repeat], "editable": True}, spec)

    class V:
        config = cfg

    rows = forms.repeat_rows(V, {"members": [{"name": "Sok", "age": 30, "household": "x", "extra": 1}, {"name": "", "age": None}]})
    assert rows == [("members", "household", [{"name": "Sok", "age": 30}])]
    with pytest.raises(AppError):
        forms.repeat_rows(V, {"members": []})
    with pytest.raises(AppError):
        forms.repeat_rows(V, {"members": [{"name": str(i)} for i in range(4)]})


def test_shuffled_choices_only_for_choice_questions():
    cfg = check(questions={"level": {"shuffle": True}, "name": {"shuffle": True}})
    assert cfg["questions"]["level"]["shuffle"] is True and "shuffle" not in cfg["questions"]["name"]
