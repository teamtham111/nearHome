"""Store the nearby amenities data, newest build served.

Rollback: ``alembic downgrade 014_google_places_store`` drops the table, and
the web app goes back to the OpenStreetMap file it ships with.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "015_amenity_datasets"
down_revision: str | None = "014_google_places_store"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "amenity_datasets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("payload_gz", sa.LargeBinary(), nullable=False),
        sa.Column("place_count", sa.Integer(), nullable=False),
        sa.Column("block_count", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("amenity_datasets")
