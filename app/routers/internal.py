"""Endpointy wewnętrzne dla systemów Grup A, B i C (wymagają tokenu usługi).

Partner sprawdza kod vouchera podany przez klienta i oznacza go jako wykorzystany.
"""

from fastapi import APIRouter

from app.deps import CurrentService, DbSession
from app.models import VoucherCode
from app.schemas import VoucherCodeOut
from app.voucher_codes import find_code, redeem_code

router = APIRouter(prefix="/internal/vouchers", tags=["Wewnętrzne (Grupy A, B, C)"])


def _to_out(voucher_code: VoucherCode) -> VoucherCodeOut:
    item = voucher_code.order_item
    status = voucher_code.current_status
    return VoucherCodeOut(
        code=voucher_code.code,
        valid=status == "active",
        status=status,
        voucher_id=item.voucher_id,
        voucher_name=item.voucher_name,
        value=item.unit_value,
        expires_at=voucher_code.expires_at,
        used_at=voucher_code.used_at,
        used_by=voucher_code.used_by,
    )


@router.get("/{code}", response_model=VoucherCodeOut)
def verify_code(code: str, db: DbSession, service: CurrentService):
    """Sprawdza kod vouchera: czego dotyczy, jaką ma wartość i czy można go zrealizować."""
    return _to_out(find_code(db, code))


@router.post("/{code}/redeem", response_model=VoucherCodeOut)
def redeem(code: str, db: DbSession, service: CurrentService):
    """Oznacza voucher jako wykorzystany (active -> used).

    Voucher realizuje się jednorazowo, za całą wartość. Kod, który nie jest aktywny,
    zwraca 409 z kodem błędu opisującym przyczynę.
    """
    return _to_out(redeem_code(db, code, used_by=service))
