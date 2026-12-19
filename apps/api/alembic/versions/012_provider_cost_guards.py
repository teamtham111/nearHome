"""Add provider usage counters, a saved-place journey cache and Smart Paste reuse.

Rollback: ``alembic downgrade 011_block_location_benchmarks`` drops the two new
tables and the nullable ``extraction_attempts.cleaned_content_hash`` column;
existing listing, enrichment and benchmark data are untouched.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "012_provider_cost_guards"
down_revision: str | None = "011_block_location_benchmarks"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "provider_usage",
        sa.Column("provider", sa.String(60), primary_key=True),
        sa.Column("period", sa.String(10), primary_key=True),
        sa.Column("used", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("refused", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )

    op.create_table(
        "journey_route_cache",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("origin_key", sa.String(40), nullable=False),
        sa.Column("destination_key", sa.String(40), nullable=False),
        sa.Column("mode", sa.String(30), nullable=False),
        sa.Column("day_type", sa.String(30), nullable=False),
        sa.Column("departure_time_local", sa.Time(), nullable=False),
        sa.Column("duration_seconds", sa.Integer()),
        sa.Column("provider", sa.String(50), nullable=False),
        sa.Column("provider_status", sa.String(100)),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "origin_key",
            "destination_key",
            "mode",
            "day_type",
            "departure_time_local",
            name="uq_journey_route_cache_trip",
        ),
    )

    op.add_column("extraction_attempts", sa.Column("cleaned_content_hash", sa.String(64), nullable=True))
    op.create_index("ix_extraction_attempts_cleaned_content_hash", "extraction_attempts", ["cleaned_content_hash"])


def downgrade() -> None:
    op.drop_index("ix_extraction_attempts_cleaned_content_hash", table_name="extraction_attempts")
    op.drop_column("extraction_attempts", "cleaned_content_hash")
    op.drop_table("journey_route_cache")
    op.drop_table("provider_usage")
