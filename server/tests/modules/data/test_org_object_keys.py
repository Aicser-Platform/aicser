"""Canonical multi-tenant object key layout."""

import pytest

from src.modules.data.utils.org_object_keys import (
    app_file_key,
    assert_key_in_org,
    org_id_from_key,
    org_root_prefix,
)


def test_org_and_app_prefixes():
    assert org_root_prefix("o1") == "orgs/o1/"
    key = app_file_key("o1", "a1", "Invoice.pdf")
    assert key.startswith("orgs/o1/apps/a1/files/")
    assert key.endswith(".pdf") or "Invoice" in key or "invoice" in key.lower() or "_" in key
    assert org_id_from_key(key) == "o1"


def test_assert_key_blocks_cross_tenant():
    assert_key_in_org("o1", "orgs/o1/apps/a/files/x")
    with pytest.raises(PermissionError):
        assert_key_in_org("o1", "orgs/o2/apps/a/files/x")
    # Legacy keys without an org prefix remain readable.
    assert_key_in_org("o1", "user_files/old")
