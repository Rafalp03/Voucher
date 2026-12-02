"""Publiczna weryfikacja kodu vouchera (strona otwierana po zeskanowaniu kodu QR z biletu).

Kody mają 60 bitów losowości (app/codes.py), więc nie da się ich odgadnąć,
mimo że endpoint nie wymaga logowania.
"""

from fastapi import APIRouter

from app.deps import DbSession
from app.schemas import PublicCodeOut
from app.voucher_codes import find_code, mask_name

router = APIRouter(prefix="/voucher-codes", tags=["Kody voucherów"])


@router.get("/{code}", response_model=PublicCodeOut)
def verify_public(code: str, db: DbSession):
    """Status kodu: active, used, expired, cancelled (lub created dla nieopłaconego zamówienia).

    Zwraca tylko dane potrzebne przy realizacji; nazwisko kupującego jest skrócone do inicjału.
    """
    voucher_code = find_code(db, code)
    item = voucher_code.order_item
    return PublicCodeOut(
        code=voucher_code.code,
        voucher_id=item.voucher_id,
        voucher_name=item.voucher_name,
        value=item.unit_value,
        status=voucher_code.current_status,
        used_at=voucher_code.used_at,
        valid_until=voucher_code.expires_at,
        buyer_name=mask_name(item.order.customer_name),
    )
