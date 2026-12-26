"""Store Google Places answers so each search and place is only requested once.

Rollback: ``alembic downgrade 013_feedback_email`` drops both tables. Nothing
else refers to them; saved places keep their own address and coordinates.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "014_google_places_store"
down_revision: str | None = "013_feedback_email"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "place_searches",
        sa.Column("query_key", sa.String(200), primary_key=True),
        sa.Column("suggestions_json", postgresql.JSONB(), nullable=False),
        sa.Column("provider", sa.String(50), nullable=False),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "place_details",
        sa.Column("place_id", sa.String(255), primary_key=True),
        sa.Column("formatted_address", sa.Text(), nullable=False),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("provider", sa.String(50), nullable=False),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("place_details")
    op.drop_table("place_searches")
