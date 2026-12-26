"""Starter questions read the way people talk: no raw column names, yes/no columns never ranked like categories."""

from ee.modules.ai.utils.plain_names import column_words, flag_subject
from ee.modules.ai.utils.question_discovery import QuestionDiscoveryService


def test_column_words_and_flags():
    assert column_words("principal_amount") == "principal amount"
    assert column_words("npl_flag") == "NPL flag"
    assert column_words("amount_usd") == "amount (USD)"
    assert flag_subject("npl_flag") == "NPL"
    assert flag_subject("is_paid") == "paid"
    assert flag_subject("loans.has_collateral") == "collateral"
    assert flag_subject("branch_name") == "" and flag_subject("flagship_store") == ""


def test_a_yes_no_column_gets_a_with_or_without_question():
    schema = {"tables": [{"name": "loans", "row_count": 1000, "columns": [
        {"name": "principal_amount", "type": "DOUBLE"},
        {"name": "npl_flag", "type": "BOOLEAN"},
        {"name": "branch_name", "type": "VARCHAR"},
        {"name": "disbursement_date", "type": "DATE"},
    ]}]}
    out = QuestionDiscoveryService().generate_suggestions(schema, limit=8, mode="descriptive")
    text = " | ".join(out)
    assert "npl flag" not in text.lower() and "npl_flag" not in text
    assert any("NPL and the rest" in q for q in out)
    assert any("branch name" in q for q in out)
