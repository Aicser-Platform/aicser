"""Every link says where it came from; look-alike names are suggested, never merged."""

import pytest

from src.modules.ontology import linking as L
from src.modules.ontology import pointer_contract as P
from src.modules.ontology.repository import _stronger
from src.modules.ontology.service import provenance


def test_a_link_carries_its_method_confidence_and_time():
    p = provenance({"method": "inferred", "source": "document_reading"})
    assert p["method"] == "inferred" and p["confidence"] == 0.6 and p["at"]
    assert provenance(None)["method"] == "read" and provenance(None)["confidence"] == 1.0
    clean = P.sanitize_props({"method": "Person", "confidence": "1.7", "source": "weekly_review"})
    assert clean == {"method": "person", "confidence": 1.0, "source": "weekly_review"}
    with pytest.raises(P.PointerContractError):
        P.sanitize_props({"method": "guess"})


def test_a_surer_account_replaces_a_weaker_one():
    assert _stronger({"method": "person"}, {"method": "inferred", "confidence": 0.9})
    assert not _stronger({"method": "inferred", "confidence": 0.9}, {"method": "read"})
    assert _stronger({"method": "inferred", "confidence": 0.8}, {"method": "inferred", "confidence": 0.7})


def test_look_alike_names_meet_only_without_their_legal_form():
    assert L.loose_name("Acme Corp.") == L.loose_name("ACME Corporation") == "acme"
    assert L.loose_name("Acme Foods Ltd") != L.loose_name("Acme")
    assert P.MIN_RANKING_CONFIDENCE > 0.4  # a MAYBE_SAME suggestion never moves search results
