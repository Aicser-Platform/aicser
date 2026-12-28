"""Join the Telegram migrations (tasks, safety, drafts, recaps) with the Drive, partner and assistant ones.

Revision ID: 2027_02_12_merge_tg_drive
Revises: 2027_02_05_telegram_draft_edit, 2027_02_11_one_domain_kind
"""

revision = "2027_02_12_merge_tg_drive"
down_revision = ("2027_02_05_telegram_draft_edit", "2027_02_11_one_domain_kind")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
