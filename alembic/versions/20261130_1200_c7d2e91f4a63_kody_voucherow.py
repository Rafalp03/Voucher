"""kody voucherów: jeden unikalny kod na każdą kupioną sztukę

Revision ID: c7d2e91f4a63
Revises: 8a4e6d2c1b55
Create Date: 2026-11-30 12:00:00+00:00

Zamówienia złożone przed tą migracją nie dostają kodów (pole "codes" jest dla nich puste).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7d2e91f4a63"
down_revision: str | None = "8a4e6d2c1b55"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "voucher_codes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(length=14), nullable=False),
        sa.Column("order_item_id", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=20), server_default="created", nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("redeemed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("redeemed_by", sa.String(length=50), nullable=True),
        sa.CheckConstraint(
            "status IN ('created', 'active', 'redeemed', 'cancelled')",
            name=op.f("ck_voucher_codes_status"),
        ),
        sa.CheckConstraint(
            "(status = 'redeemed') = (redeemed_at IS NOT NULL AND redeemed_by IS NOT NULL)",
            name=op.f("ck_voucher_codes_redeemed_consistent"),
        ),
        sa.ForeignKeyConstraint(
            ["order_item_id"],
            ["order_items.id"],
            name=op.f("fk_voucher_codes_order_item_id_order_items"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_voucher_codes")),
        sa.UniqueConstraint("code", name=op.f("uq_voucher_codes_code")),
    )
    op.create_index(
        op.f("ix_voucher_codes_order_item_id"), "voucher_codes", ["order_item_id"], unique=False
    )


def downgrade() -> None:
    op.drop_table("voucher_codes")
