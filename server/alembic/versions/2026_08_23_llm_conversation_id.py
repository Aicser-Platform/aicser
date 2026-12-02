"""Add conversation_id to llm_audit_log and llm_request_summary for per-conversation cost attribution."""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect
from sqlalchemy.dialects import postgresql

revision: str = "2026_08_23_llm_conv_id"
down_revision: Union[str, Sequence[str], None] = "2026_08_20_column_security"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# llm_audit_log, llm_request_summary and conversation are created by the EE
# branch (f11a9f2c63b1). On a CE-only database they do not exist, so skip.
_TABLES = ("llm_audit_log", "llm_request_summary")


def _tables() -> set[str]:
    return set(inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    return {c["name"] for c in inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    tables = _tables()
    if "conversation" not in tables:
        return
    for table in _TABLES:
        if table not in tables or "conversation_id" in _columns(table):
            continue
        op.add_column(
            table,
            sa.Column("conversation_id", postgresql.UUID(as_uuid=True), nullable=True),
        )
        op.create_index(f"ix_{table}_conversation_id", table, ["conversation_id"])
        op.create_foreign_key(
            f"fk_{table}_conversation_id",
            table,
            "conversation",
            ["conversation_id"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    tables = _tables()
    for table in reversed(_TABLES):
        if table not in tables or "conversation_id" not in _columns(table):
            continue
        op.drop_constraint(f"fk_{table}_conversation_id", table, type_="foreignkey")
        op.drop_index(f"ix_{table}_conversation_id", table_name=table)
        op.drop_column(table, "conversation_id")
