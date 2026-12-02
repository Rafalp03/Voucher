"""rola użytkownika: klient albo administrator

Revision ID: e4b81f0d2a97
Revises: c7d2e91f4a63
Create Date: 2026-11-30 13:00:00+00:00

Istniejące konta dostają rolę "customer". Administratora nadaje się poleceniem:
    docker compose exec api python -m app.manage set-role <e-mail> admin
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e4b81f0d2a97"
down_revision: str | None = "c7d2e91f4a63"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("role", sa.String(length=20), server_default="customer", nullable=False),
    )
    op.create_check_constraint(
        op.f("ck_users_role"), "users", "role IN ('customer', 'admin')"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.drop_column("users", "role")
