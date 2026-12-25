"""Add an optional reply email to session feedback.

Rollback: ``alembic downgrade 012_provider_cost_guards`` drops the column and any
emails in it; ratings and comments are untouched.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "013_feedback_email"
down_revision: str | None = "012_provider_cost_guards"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("session_feedback", sa.Column("email", sa.String(254), nullable=True))


def downgrade() -> None:
    op.drop_column("session_feedback", "email")
