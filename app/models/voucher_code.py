from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

if TYPE_CHECKING:
    from app.models.order import OrderItem

# Statusy zapisywane w bazie:
#   active    - nie wykorzystany
#   used      - wykorzystany u partnera albo oznaczony przez administratora
#   cancelled - anulowany pojedynczo (anulowanie całego zamówienia nie zmienia kodów)
CODE_STATUSES = ("active", "used", "cancelled")


class VoucherCode(Base):
    """Kod jednej sztuki kupionego vouchera. Pozycja zamówienia z qty=3 ma 3 kody."""

    __tablename__ = "voucher_codes"
    __table_args__ = (
        CheckConstraint(f"status IN {CODE_STATUSES}", name="status"),
        # Data i autor realizacji są ustawione dokładnie wtedy, gdy kod jest wykorzystany
        CheckConstraint(
            "(status = 'used') = (used_at IS NOT NULL AND used_by IS NOT NULL)",
            name="used_consistent",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(14), unique=True)  # np. "K7QM-2XPA-9HTD"
    order_item_id: Mapped[int] = mapped_column(
        ForeignKey("order_items.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(20), server_default="active")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Kto zrealizował kod: nazwa usługi z SERVICE_TOKENS (np. "grupa-a")
    # albo administrator ("admin:anna@example.com")
    used_by: Mapped[str | None] = mapped_column(String(255))

    order_item: Mapped["OrderItem"] = relationship(back_populates="codes")

    @property
    def current_status(self) -> str:
        """Status widziany w API, z uwzględnieniem zamówienia i daty ważności.

        cancelled - zamówienie anulowane lub zwrócone albo kod anulowany
        used      - wykorzystany
        created   - zamówienie jeszcze nieopłacone
        expired   - po dacie ważności
        active    - można zrealizować
        Kolejność sprawdzania jest taka sama jak we frontendzie (views/tickets.js).
        """
        from app.models.order import VOID_ORDER_STATUSES

        order_status = self.order_item.order.status
        if order_status in VOID_ORDER_STATUSES or self.status == "cancelled":
            return "cancelled"
        if self.status == "used":
            return "used"
        if order_status == "pending":
            return "created"
        if self.expires_at <= datetime.now(UTC):
            return "expired"
        return "active"
