"""SQL the editor's assistant writes: identifiers are counted, and a file of several tables keeps their names."""

import pytest

from ee.modules.ai.decisions.column_guard import count_summed_identifiers
from ee.modules.ai.services.langgraph_orchestrator import (
    LangGraphMultiAgentOrchestrator,
)

LOANS = {
    "name": "T03_AGRMT",
    "columns": [
        {"name": "AGR_ID", "type": "BIGINT"},
        {"name": "ORIG_AMT", "type": "DOUBLE"},
    ],
}
PARTY = {"name": "T04_PARTY", "columns": [{"name": "AGR_ID", "type": "BIGINT"}]}
ASKED = 'SELECT SUM("AGR_ID") AS sum_agr_id FROM "T03_AGRMT"'


@pytest.mark.parametrize(
    "schema", [{"tables": [LOANS]}, {"schema": {"tables": [LOANS, PARTY]}}]
)
def test_sum_of_a_loan_number_becomes_a_count_with_a_note(schema):
    state = {"data_source_schema": schema, "data_source_type": "file"}
    assert "COUNT(DISTINCT" in count_summed_identifiers(state, ASKED)
    assert "counted instead of added up" in state["delegation_context"]["data_notes"][0]


def test_an_amount_is_still_added_up():
    state = {"data_source_schema": {"tables": [LOANS]}}
    sql = "SELECT SUM(ORIG_AMT) FROM T03_AGRMT"
    assert (
        count_summed_identifiers(state, sql) == sql
        and "delegation_context" not in state
    )


def test_only_a_single_table_file_is_called_data():
    rewrite = LangGraphMultiAgentOrchestrator._rewrite_file_table_names
    assert (
        rewrite(None, ASKED, {"type": "file", "schema": {"tables": [LOANS, PARTY]}})
        == ASKED
    )
    assert 'FROM "data"' in rewrite(
        None, ASKED, {"type": "file", "schema": {"tables": [LOANS]}}
    )
