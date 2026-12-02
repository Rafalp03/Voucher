"""panel administratora: reset hasła, statusy zamówień, realizacja kodów, dziennik zmian

Revision ID: f1a3c5e7b902
Revises: e4b81f0d2a97
Create Date: 2026-12-02 10:00:00+00:00

- users: must_change_password (wymuszona zmiana hasła po resecie przez administratora),
  token_version (zwiększana przy resecie hasła, unieważnia wszystkie wydane tokeny konta)
- orders: status "completed" (wszystkie kody wykorzystane), updated_at (ostatnia zmiana statusu)
- voucher_codes: status "redeemed" -> "used", kolumny redeemed_at/redeemed_by -> used_at/used_by.
  Statusy "created" i "expired" nie są już zapisywane: API wylicza je ze statusu zamówienia
  i daty ważności, tak jak "cancelled" dla anulowanego lub zwróconego zamówienia.
- admin_audit_log: kto i kiedy zresetował hasło, zmienił status zamówienia, zrealizował kod
  albo zmienił ofertę
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f1a3c5e7b902"
down_revision: str | None = "e4b81f0d2a97"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "must_change_password", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )
    op.add_column(
        "users", sa.Column("token_version", sa.Integer(), server_default="0", nullable=False)
    )

    op.add_column("orders", sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
    op.drop_constraint(op.f("ck_orders_status"), "orders", type_="check")
    op.create_check_constraint(
        op.f("ck_orders_status"),
        "orders",
        "status IN ('pending', 'paid', 'completed', 'cancelled', 'refunded')",
    )

    op.drop_constraint(op.f("ck_voucher_codes_status"), "voucher_codes", type_="check")
    op.drop_constraint(op.f("ck_voucher_codes_redeemed_consistent"), "voucher_codes", type_="check")
    op.alter_column("voucher_codes", "redeemed_at", new_column_name="used_at")
    op.alter_column(
        "voucher_codes",
        "redeemed_by",
        new_column_name="used_by",
        type_=sa.String(length=255),
        existing_type=sa.String(length=50),
    )
    op.execute("UPDATE voucher_codes SET status = 'used' WHERE status = 'redeemed'")
    op.execute("UPDATE voucher_codes SET status = 'active' WHERE status = 'created'")
    op.alter_column("voucher_codes", "status", server_default="active")
    op.create_check_constraint(
        op.f("ck_voucher_codes_status"),
        "voucher_codes",
        "status IN ('active', 'used', 'cancelled')",
    )
    op.create_check_constraint(
        op.f("ck_voucher_codes_used_consistent"),
        "voucher_codes",
        "(status = 'used') = (used_at IS NOT NULL AND used_by IS NOT NULL)",
    )

    op.create_table(
        "admin_audit_log",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("admin_id", sa.Integer(), nullable=True),
        sa.Column("action", sa.String(length=40), nullable=False),
        sa.Column("target_type", sa.String(length=20), nullable=False),
        sa.Column("target_id", sa.String(length=255), nullable=False),
        sa.Column("details", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["admin_id"],
            ["users.id"],
            name=op.f("fk_admin_audit_log_admin_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_admin_audit_log")),
    )
    op.create_index(
        op.f("ix_admin_audit_log_created_at"), "admin_audit_log", ["created_at"], unique=False
    )


def downgrade() -> None:
    op.drop_table("admin_audit_log")

    op.drop_constraint(op.f("ck_voucher_codes_used_consistent"), "voucher_codes", type_="check")
    op.drop_constraint(op.f("ck_voucher_codes_status"), "voucher_codes", type_="check")
    op.execute("UPDATE voucher_codes SET status = 'redeemed' WHERE status = 'used'")
    op.alter_column("voucher_codes", "status", server_default="created")
    op.execute("UPDATE voucher_codes SET used_by = left(used_by, 50)")
    op.alter_column(
        "voucher_codes",
        "used_by",
        new_column_name="redeemed_by",
        type_=sa.String(length=50),
        existing_type=sa.String(length=255),
    )
    op.alter_column("voucher_codes", "used_at", new_column_name="redeemed_at")
    op.create_check_constraint(
        op.f("ck_voucher_codes_status"),
        "voucher_codes",
        "status IN ('created', 'active', 'redeemed', 'cancelled')",
    )
    op.create_check_constraint(
        op.f("ck_voucher_codes_redeemed_consistent"),
        "voucher_codes",
        "(status = 'redeemed') = (redeemed_at IS NOT NULL AND redeemed_by IS NOT NULL)",
    )

    op.drop_constraint(op.f("ck_orders_status"), "orders", type_="check")
    op.execute("UPDATE orders SET status = 'paid' WHERE status = 'completed'")
    op.create_check_constraint(
        op.f("ck_orders_status"),
        "orders",
        "status IN ('pending', 'paid', 'cancelled', 'refunded')",
    )
    op.drop_column("orders", "updated_at")

    op.drop_column("users", "token_version")
    op.drop_column("users", "must_change_password")
