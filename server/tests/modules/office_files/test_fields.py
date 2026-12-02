"""Fields in a document: people, dates, named values, and places to sign."""

import pytest

from src.modules.office_files import fields as F
from src.modules.office_files.markdown_doc import inline_markdown, markdown_to_doc, node_text
from src.modules.office_files.seals import STATEMENTS, accept_statement, payload_for, sign_payload, verified, with_field
from src.modules.office_files.signing import DISCLOSURES, TERMS, accept_disclosure, clean_party, plain_text


def doc(*inline):
    return {"content": {"type": "doc", "content": [{"type": "paragraph", "content": list(inline)}]}}


def field(**attrs):
    return {"type": "smartField", "attrs": {"kind": "signature", "id": "sig-000001", "label": "Client", "mark": "sign", **attrs}}


def test_a_place_to_sign_has_to_be_in_the_document_and_ask_for_that_mark():
    body = doc({"type": "text", "text": "Signed: "}, field())
    assert F.accept_field(body, "sig-000001", "sign") == "sig-000001"
    assert F.accept_field(body, None, "stamp") is None
    for bad in (("sig-999999", "sign"), ("sig-000001", "stamp")):
        with pytest.raises(ValueError):
            F.accept_field(body, *bad)


def test_the_place_is_part_of_what_is_sealed():
    base = payload_for("f", 1, "h", "sign", "u", "s", "t")
    assert with_field(base, None) == base  # signatures made before keep their seal
    sealed = with_field(base, "sig-000001")
    assert verified(sealed, sign_payload(sealed)) and not verified(with_field(base, "sig-000002"), sign_payload(sealed))


def test_fields_survive_a_round_trip_through_markdown():
    md = "Between [[variable:Client name|ACME Ltd]] and **us**, on [[date:2026-11-25]].\n\nBy [[person:u1|Dara]]: [[signature:sig-000001|Director|stamp]]"
    made = markdown_to_doc(md)
    kinds = [n["attrs"]["kind"] for n in F.walk(made) if n.get("type") == "smartField"]
    assert kinds == ["variable", "date", "person", "signature"]
    again = "\n\n".join(inline_markdown(p.get("content") or []) for p in made["content"])
    assert again == md
    assert node_text(made).count("ACME Ltd") == 1
    assert F.signature_fields({"content": made}) == [{"id": "sig-000001", "mark": "stamp", "label": "Director", "email": ""}]


@pytest.mark.parametrize("text", ["[[date:soon]]", "[[signature:../x|A]]", "[[unknown:x]]", "`[[variable:a|b]]`", "[[variable:]]"])
def test_what_is_not_a_field_stays_text(text):
    assert not [n for n in F.walk(markdown_to_doc(text)) if n.get("type") == "smartField"]


def test_a_guest_reads_the_document_without_other_peoples_addresses():
    body = doc(field(email="dara@example.com"), {"type": "smartField", "attrs": {"kind": "person", "label": "Dara", "value": "user-1"}})
    seen = str(F.for_guest(body))
    assert "example.com" not in seen and "user-1" not in seen and "Dara" in seen
    assert "example.com" in str(body)  # the stored one is unchanged
    assert plain_text(body) == "[Client]@Dara"


def test_the_terms_people_see_are_the_ones_accepted_and_earlier_ones_still_are():
    assert all(accept_disclosure(t) == t for t in TERMS) and len(DISCLOSURES) == 6
    assert len(STATEMENTS) == 6
    for s in STATEMENTS:
        assert accept_statement(s) == s
    assert max(len(t) for t in DISCLOSURES) <= 2000
    with pytest.raises(ValueError):
        accept_statement("I agree to something else.")


def test_a_party_may_have_a_place():
    ok = {"name": "Dara", "email": "d@x.co", "mark": "sign"}
    assert clean_party({**ok, "field_id": "sig-000001"})["field_id"] == "sig-000001"
    assert clean_party({**ok, "field_id": "../../x"})["field_id"] is None


def test_suggestions_are_undecided_and_removed_text_is_not_what_it_says():
    body = doc({"type": "text", "text": "Price "}, {"type": "text", "text": "ten", "marks": [{"type": "deletion", "attrs": {"id": "a"}}]},
               {"type": "text", "text": "twelve", "marks": [{"type": "insertion", "attrs": {"id": "b"}}]})
    assert F.undecided(body) and not F.undecided(doc({"type": "text", "text": "x", "marks": [{"type": "bold"}]}))
    assert plain_text(body) == "Price twelve"
    assert inline_markdown(body["content"]["content"][0]["content"]) == "Price twelve"
