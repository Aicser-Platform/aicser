"""merge plugin_office and company_view_admins

Revision ID: 1a55b9a9dc64
Revises: 2026_11_14_merge_plugin_office, 2026_12_24_company_view_admins
Create Date: 2026-12-02 16:26:34.130910

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '1a55b9a9dc64'
down_revision: Union[str, None] = ('2026_11_14_merge_plugin_office', '2026_12_24_company_view_admins')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass