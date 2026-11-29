"""A row filter that another grant cancels is reported, so it never silently does nothing."""
from types import SimpleNamespace as G

from src.modules.data.services.data_source_access_service import overriding_grants


def test_an_open_project_grant_cancels_a_persons_row_filter():
    project = G(id="p", grantee_type="project", grantee_id="proj", permissions=["view", "query"], rls_policy_id=None)
    branch = G(id="b", grantee_type="user", grantee_id="u1", permissions=["query"], rls_policy_id="pol")
    assert overriding_grants([project, branch]) == {"b": ["p"]}


def test_a_project_grant_without_query_or_with_its_own_filter_cancels_nothing():
    view_only = G(id="p", grantee_type="project", grantee_id="proj", permissions=["view"], rls_policy_id=None)
    filtered = G(id="q", grantee_type="project", grantee_id="proj", permissions=["query"], rls_policy_id="pol2")
    branch = G(id="b", grantee_type="user", grantee_id="u1", permissions=["query"], rls_policy_id="pol")
    assert overriding_grants([view_only, filtered, branch]) == {}
