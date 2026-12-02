"""Panel administratora (rola "admin"): oferta, użytkownicy, zamówienia, realizacja kodów.

Wszystkie endpointy wymagają tokenu zalogowanego administratora: bez logowania 401,
zwykły klient 403. Zmiany są zapisywane w dzienniku admin_audit_log.
"""

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Response
from sqlalchemy import case, exists, func, select
from sqlalchemy.orm import Session

from app.deps import CurrentAdmin, DbSession, get_current_admin
from app.errors import ApiError
from app.models import AdminAuditLog, Order, OrderItem, User, Voucher, VoucherTier
from app.schemas import (
    AdminOrderOut,
    AdminUserOut,
    AdminVoucherOut,
    OrderStatusIn,
    RedeemOut,
    ResetPasswordIn,
    ResetPasswordOut,
    VoucherCreateIn,
    VoucherIn,
)
from app.security import hash_password, temporary_password
from app.voucher_codes import redeem_code

router = APIRouter(
    prefix="/admin",
    tags=["Administrator"],
    dependencies=[Depends(get_current_admin)],
)

VOUCHER_NOT_FOUND = ApiError(404, "Nie znaleziono vouchera.", "VOUCHER_NOT_FOUND")


def _audit(
    db: Session,
    admin: User,
    action: str,
    target_type: str,
    target_id: str,
    details: dict[str, Any] | None = None,
) -> None:
    """Dodaje wpis do dziennika (zapisywany razem ze zmianą, w tej samej transakcji)."""
    db.add(
        AdminAuditLog(
            admin_id=admin.id,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details,
        )
    )


# ---------- Oferta (vouchery) ----------


def _get_voucher(db: Session, voucher_id: str) -> Voucher:
    voucher = db.get(Voucher, voucher_id)
    if voucher is None:
        raise VOUCHER_NOT_FOUND
    return voucher


def _apply(voucher: Voucher, data: VoucherIn) -> None:
    """Przepisuje dane z żądania do vouchera, łącznie z progami cenowymi.

    Progi dopasowujemy po wartości: istniejący próg zostaje (zmienia się tylko opis),
    więc pozycje koszyków z tą wartością nie znikają. Próg, którego nie ma w żądaniu,
    jest usuwany razem z pozycjami koszyków, które go wskazują. Historii zamówień
    to nie zmienia, bo pozycje zamówień przechowują kopię nazwy i ceny.
    """
    voucher.name = data.name
    voucher.category = data.category
    voucher.description = data.description
    voucher.image_url = data.image
    voucher.emoji = data.emoji
    voucher.gradient = data.gradient
    voucher.is_active = data.is_active
    voucher.sort_order = data.sort_order

    existing = {tier.value: tier for tier in voucher.tiers}
    wanted = {tier.value for tier in data.tiers}
    for tier in list(voucher.tiers):
        if tier.value not in wanted:
            voucher.tiers.remove(tier)
    for tier_in in data.tiers:
        tier = existing.get(tier_in.value)
        if tier is not None:
            tier.description = tier_in.description
        else:
            voucher.tiers.append(VoucherTier(value=tier_in.value, description=tier_in.description))


@router.get("/vouchers", response_model=list[AdminVoucherOut], tags=["Administrator: oferta"])
def list_vouchers(db: DbSession):
    """Wszystkie vouchery, także ukryte (isActive: false), w kolejności katalogu."""
    return db.scalars(select(Voucher).order_by(Voucher.sort_order, Voucher.id)).all()


@router.get(
    "/vouchers/{voucher_id}", response_model=AdminVoucherOut, tags=["Administrator: oferta"]
)
def get_voucher(voucher_id: str, db: DbSession):
    return _get_voucher(db, voucher_id)


@router.post(
    "/vouchers", response_model=AdminVoucherOut, status_code=201, tags=["Administrator: oferta"]
)
def create_voucher(data: VoucherCreateIn, db: DbSession, admin: CurrentAdmin):
    """Dodaje voucher do oferty razem z progami cenowymi."""
    if db.get(Voucher, data.id) is not None:
        raise ApiError(409, "Voucher o tym identyfikatorze już istnieje.", "VOUCHER_EXISTS")
    voucher = Voucher(id=data.id)
    _apply(voucher, data)
    db.add(voucher)
    _audit(db, admin, "voucher_create", "voucher", data.id)
    db.commit()
    db.refresh(voucher)  # created_at ustawia baza
    return voucher


@router.put(
    "/vouchers/{voucher_id}", response_model=AdminVoucherOut, tags=["Administrator: oferta"]
)
def update_voucher(voucher_id: str, data: VoucherIn, db: DbSession, admin: CurrentAdmin):
    """Zmienia voucher (wszystkie pola). Ukrycie vouchera: isActive: false."""
    voucher = _get_voucher(db, voucher_id)
    _apply(voucher, data)
    _audit(db, admin, "voucher_update", "voucher", voucher_id, {"isActive": data.is_active})
    db.commit()
    db.refresh(voucher)
    return voucher


@router.delete("/vouchers/{voucher_id}", status_code=204, tags=["Administrator: oferta"])
def delete_voucher(voucher_id: str, db: DbSession, admin: CurrentAdmin):
    """Usuwa voucher, którego nikt jeszcze nie kupił.

    Voucher z zamówieniami zostaje w bazie (wskazują go pozycje zamówień),
    więc zamiast usuwać, trzeba go ukryć (PUT z isActive: false).
    """
    voucher = _get_voucher(db, voucher_id)
    if db.scalar(select(exists().where(OrderItem.voucher_id == voucher_id))):
        raise ApiError(
            409,
            "Ten voucher był już kupowany, więc nie można go usunąć. Ukryj go (isActive: false).",
            "VOUCHER_HAS_ORDERS",
        )
    db.delete(voucher)
    _audit(db, admin, "voucher_delete", "voucher", voucher_id)
    db.commit()
    return Response(status_code=204)


# ---------- Użytkownicy ----------


@router.get("/users", response_model=list[AdminUserOut])
def list_users(db: DbSession):
    """Wszystkie konta (najnowsze pierwsze) z liczbą zamówień i sumą opłaconych zamówień."""
    paid = Order.status.in_(("paid", "completed"))
    stmt = (
        select(
            User,
            func.count(Order.id),
            func.coalesce(func.sum(case((paid, Order.total), else_=0)), 0),
        )
        .outerjoin(Order, Order.user_id == User.id)
        .group_by(User.id)
        .order_by(User.created_at.desc(), User.id.desc())
    )
    return [_user_out(user, count, spent) for user, count, spent in db.execute(stmt)]


def _user_out(user: User, order_count: int, total_spent) -> AdminUserOut:
    return AdminUserOut(
        id=user.id,
        name=user.name,
        email=user.email,
        role=user.role,
        must_change_password=user.must_change_password,
        created_at=user.created_at,
        order_count=order_count,
        total_spent=float(total_spent),
    )


def _find_user(db: Session, user_ref: str) -> User:
    """Konto po identyfikatorze liczbowym albo e-mailu (frontend przekazuje e-mail)."""
    if user_ref.isdigit():
        user = db.get(User, int(user_ref))
    else:
        user = db.scalar(select(User).where(User.email == user_ref.strip().lower()))
    if user is None:
        raise ApiError(404, "Nie znaleziono użytkownika.", "USER_NOT_FOUND")
    return user


@router.post("/users/{user_ref}/reset-password", response_model=ResetPasswordOut)
def reset_password(user_ref: str, data: ResetPasswordIn, db: DbSession, admin: CurrentAdmin):
    """Ustawia hasło tymczasowe (losowe albo podane) i wymusza jego zmianę przy logowaniu.

    user_ref to identyfikator liczbowy albo e-mail konta. Hasło jest zwracane jednorazowo,
    w bazie zapisywany jest tylko skrót. Reset wylogowuje użytkownika ze wszystkich urządzeń.
    """
    user = _find_user(db, user_ref)
    if user.id == admin.id:
        raise ApiError(
            422, "Własne hasło zmień w zakładce „Moje konto”.", "CANNOT_RESET_OWN_PASSWORD"
        )
    password = data.password or temporary_password()
    user.password_hash = hash_password(password)
    user.must_change_password = True
    user.token_version += 1
    _audit(db, admin, "password_reset", "user", user.email, {"generated": data.password is None})
    db.commit()
    return ResetPasswordOut(
        email=user.email, temporary_password=password, must_change_password=True
    )


# ---------- Zamówienia ----------


@router.get("/orders", response_model=list[AdminOrderOut])
def list_orders(db: DbSession):
    """Wszystkie zamówienia wszystkich użytkowników (najnowsze pierwsze).

    Filtrowanie i sortowanie wykonuje panel w przeglądarce.
    """
    stmt = select(Order).order_by(Order.created_at.desc(), Order.id.desc())
    return db.scalars(stmt).all()


@router.patch("/orders/{order_id}", response_model=AdminOrderOut)
def update_order_status(order_id: str, data: OrderStatusIn, db: DbSession, admin: CurrentAdmin):
    """Zmienia status zamówienia.

    Anulowanie lub zwrot (cancelled, refunded) unieważnia kody zamówienia,
    a powrót do "paid" przywraca je (wykorzystane kody pozostają wykorzystane).
    """
    order = db.get(Order, order_id)
    if order is None:
        raise ApiError(404, "Nie znaleziono zamówienia.", "ORDER_NOT_FOUND")
    if order.status != data.status:
        _audit(
            db, admin, "order_status", "order", order.id, {"from": order.status, "to": data.status}
        )
        order.status = data.status
        order.updated_at = datetime.now(UTC)
        db.commit()
    return order


# ---------- Kody voucherów ----------


@router.post("/voucher-codes/{code}/redeem", response_model=RedeemOut)
def redeem(code: str, db: DbSession, admin: CurrentAdmin):
    """Oznacza kod jako wykorzystany (realizacja u partnera, np. po zeskanowaniu QR).

    Gdy wszystkie kody zamówienia są wykorzystane, zamówienie dostaje status "completed".
    """
    voucher_code = redeem_code(db, code, used_by=f"admin:{admin.email}", commit=False)
    order_id = voucher_code.order_item.order_id
    _audit(db, admin, "code_redeem", "voucher_code", voucher_code.code, {"orderId": order_id})
    db.commit()
    return RedeemOut(
        code=voucher_code.code,
        status=voucher_code.current_status,
        used_at=voucher_code.used_at,
        order_id=order_id,
    )
