"""merge plugin_office and company_groups

Revision ID: 997a97f7d0fb
Revises: 1a55b9a9dc64, 2027_01_01_company_groups
Create Date: 2026-12-17 18:50:55.271423

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '997a97f7d0fb'
down_revision: Union[str, None] = ('1a55b9a9dc64', '2027_01_01_company_groups')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass