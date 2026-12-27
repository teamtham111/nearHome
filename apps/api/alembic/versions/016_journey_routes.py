"""Keep the route of a saved place's trip beside its time, for the map on the comparison page.

Rollback: ``alembic downgrade 015_amenity_datasets`` drops the column. Trips
keep their times and only lose the route.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "016_journey_routes"
down_revision: str | None = "015_amenity_datasets"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("journey_estimates", "journey_route_cache")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("route_json", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    for table in TABLES:
        op.drop_column(table, "route_json")
