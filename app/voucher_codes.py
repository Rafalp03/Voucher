"""Wyszukiwanie i realizacja kodów voucherów.

Wspólne dla endpointów wewnętrznych (Grupy A, B, C), panelu administratora
i publicznej weryfikacji kodu.
"""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.codes import normalize_voucher_code
from app.errors import ApiError
from app.models import VoucherCode

CODE_NOT_FOUND = ApiError(404, "Nie znaleziono vouchera o tym kodzie.", "VOUCHER_NOT_FOUND")

# Dlaczego kodu nie można zrealizować, zależnie od jego statusu
_NOT_REDEEMABLE = {
    "created": ApiError(
        409, "Voucher nie jest jeszcze aktywny (zamówienie nieopłacone).", "VOUCHER_NOT_ACTIVE"
    ),
    "used": ApiError(409, "Voucher został już wykorzystany.", "VOUCHER_ALREADY_USED"),
    "expired": ApiError(409, "Voucher stracił ważność.", "VOUCHER_EXPIRED"),
    "cancelled": ApiError(
        409, "Voucher jest nieważny (anulowany lub zamówienie zwrócone).", "VOUCHER_CANCELLED"
    ),
}


def find_code(db: Session, code: str, *, for_update: bool = False) -> VoucherCode:
    """Kod vouchera albo 404. Wielkość liter, spacje i myślniki nie mają znaczenia."""
    normalized = normalize_voucher_code(code)
    if normalized is None:
        raise CODE_NOT_FOUND
    stmt = select(VoucherCode).where(VoucherCode.code == normalized)
    if for_update:
        # Blokada wiersza: dwie równoczesne realizacje tego samego kodu wykonają się
        # po kolei, więc druga zobaczy już status "used".
        stmt = stmt.with_for_update()
    voucher_code = db.scalar(stmt)
    if voucher_code is None:
        raise CODE_NOT_FOUND
    return voucher_code


def redeem_code(db: Session, code: str, used_by: str, *, commit: bool = True) -> VoucherCode:
    """Oznacza kod jako wykorzystany i zapisuje zmianę (commit=False: zapis robi wywołujący).

    Gdy wykorzystane są już wszystkie kody zamówienia, zamówienie dostaje status "completed".
    Kod, którego nie można zrealizować, zwraca 409 z kodem błędu opisującym przyczynę.
    """
    voucher_code = find_code(db, code, for_update=True)
    status = voucher_code.current_status
    if status != "active":
        raise _NOT_REDEEMABLE[status]
    now = datetime.now(UTC)
    voucher_code.status = "used"
    voucher_code.used_at = now
    voucher_code.used_by = used_by

    order = voucher_code.order_item.order
    all_codes = [c for item in order.items for c in item.codes]
    if order.status == "paid" and all(c.status == "used" for c in all_codes):
        order.status = "completed"
        order.updated_at = now
    if commit:
        db.commit()
    return voucher_code


def mask_name(name: str) -> str:
    """Imię i inicjał nazwiska, np. "Anna Nowak" -> "Anna N."."""
    first, *rest = name.split()
    return f"{first} {rest[-1][0]}." if rest else first
