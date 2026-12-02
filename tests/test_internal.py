import re
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.codes import normalize_voucher_code
from app.config import Settings
from app.models import Order, VoucherCode
from tests.helpers import SERVICE_HEADERS, SERVICE_NAME, order_payload, register

ORDERS = "/api/v1/orders"
URL = "/api/v1/internal/vouchers"
CODE_RE = re.compile(r"^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$")


def _buy(client: TestClient, qty: int = 1) -> list[str]:
    """Składa zamówienie na voucher SPA za 400 zł i zwraca kody."""
    payload = order_payload(items=[{"voucherId": "spa", "value": 400, "qty": qty}])
    order = client.post(ORDERS, json=payload).json()
    return [c["code"] for c in order["items"][0]["codes"]]


def _set(db_session: Session, code: str, **fields) -> None:
    voucher_code = db_session.scalar(select(VoucherCode).where(VoucherCode.code == code))
    for name, value in fields.items():
        setattr(voucher_code, name, value)
    db_session.flush()


def _set_order_status(db_session: Session, code: str, status: str) -> None:
    order = db_session.scalar(
        select(Order).join(Order.items).join(VoucherCode).where(VoucherCode.code == code)
    )
    order.status = status
    db_session.flush()


# ---------- Kody w zamówieniu ----------


def test_order_gets_one_active_code_per_unit(client: TestClient):
    payload = order_payload(
        items=[
            {"voucherId": "spa", "value": 400, "qty": 2},
            {"voucherId": "kino", "value": 50, "qty": 1},
        ]
    )

    order = client.post(ORDERS, json=payload).json()

    codes = [c for item in order["items"] for c in item["codes"]]
    assert [len(item["codes"]) for item in order["items"]] == [2, 1]
    assert all(CODE_RE.match(c["code"]) for c in codes)
    assert len({c["code"] for c in codes}) == 3
    assert all(c["status"] == "active" for c in codes)
    expires_at = datetime.fromisoformat(codes[0]["expiresAt"])
    created_at = datetime.fromisoformat(order["createdAt"])
    assert expires_at - created_at == timedelta(days=365)


def test_codes_are_visible_in_order_details(client: TestClient):
    owner = register(client)
    created = client.post(ORDERS, json=order_payload(), headers=owner).json()

    details = client.get(f"{ORDERS}/{created['id']}", headers=owner).json()
    history = client.get(ORDERS, headers=owner).json()

    assert details["items"][0]["codes"] == created["items"][0]["codes"]
    assert history[0]["items"][0]["codes"] == created["items"][0]["codes"]


# ---------- Dostęp: 401 / 403 ----------


def test_internal_endpoints_require_service_token(client: TestClient):
    code = _buy(client)[0]

    no_token = client.get(f"{URL}/{code}")
    bad_token = client.get(f"{URL}/{code}", headers={"Authorization": "Bearer zly-token"})
    no_token_redeem = client.post(f"{URL}/{code}/redeem")

    assert no_token.status_code == 401
    assert no_token.json()["code"] == "UNAUTHORIZED"
    assert bad_token.status_code == 401
    assert bad_token.json()["code"] == "INVALID_TOKEN"
    assert no_token_redeem.status_code == 401


def test_customer_token_is_forbidden_on_internal_endpoints(client: TestClient):
    code = _buy(client)[0]
    customer = register(client)

    verify = client.get(f"{URL}/{code}", headers=customer)
    redeem = client.post(f"{URL}/{code}/redeem", headers=customer)

    assert verify.status_code == 403
    assert verify.json()["code"] == "FORBIDDEN"
    assert redeem.status_code == 403


# ---------- Weryfikacja ----------


def test_verify_active_code(client: TestClient):
    code = _buy(client)[0]

    response = client.get(f"{URL}/{code}", headers=SERVICE_HEADERS)

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == code
    assert body["valid"] is True
    assert body["status"] == "active"
    assert body["voucherId"] == "spa"
    assert body["voucherName"] == "Dzień w SPA"
    assert body["value"] == 400
    assert body["usedAt"] is None
    assert body["usedBy"] is None


def test_verify_accepts_code_typed_without_dashes_and_lowercase(client: TestClient):
    code = _buy(client)[0]
    typed = code.replace("-", "").lower()

    response = client.get(f"{URL}/{typed}", headers=SERVICE_HEADERS)

    assert response.status_code == 200
    assert response.json()["code"] == code


@pytest.mark.parametrize("code", ["AAAA-AAAA-AAAA", "nie-ma-takiego", "0000-0000-0000"])
def test_verify_unknown_code(client: TestClient, code: str):
    response = client.get(f"{URL}/{code}", headers=SERVICE_HEADERS)

    assert response.status_code == 404
    assert response.json()["code"] == "VOUCHER_NOT_FOUND"


# ---------- Realizacja ----------


def test_redeem_marks_code_as_used_once(client: TestClient):
    first, second = _buy(client, qty=2)

    response = client.post(f"{URL}/{first}/redeem", headers=SERVICE_HEADERS)
    again = client.post(f"{URL}/{first}/redeem", headers=SERVICE_HEADERS)
    after = client.get(f"{URL}/{first}", headers=SERVICE_HEADERS).json()
    other = client.get(f"{URL}/{second}", headers=SERVICE_HEADERS).json()

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "used"
    assert body["valid"] is False
    assert body["usedBy"] == SERVICE_NAME
    assert body["usedAt"] is not None
    assert again.status_code == 409
    assert again.json()["code"] == "VOUCHER_ALREADY_USED"
    assert after["status"] == "used"
    # Druga sztuka z tej samej pozycji zamówienia pozostaje aktywna
    assert other["status"] == "active"


def test_customer_sees_used_status_in_order(client: TestClient):
    order = client.post(ORDERS, json=order_payload()).json()
    code = order["items"][0]["codes"][0]["code"]

    client.post(f"{URL}/{code}/redeem", headers=SERVICE_HEADERS)
    details = client.get(f"{ORDERS}/{order['id']}").json()

    code_out = details["items"][0]["codes"][0]
    assert code_out["status"] == "used"
    assert code_out["usedAt"] is not None
    assert "usedBy" not in code_out


def test_redeeming_last_code_completes_order(client: TestClient):
    payload = order_payload(items=[{"voucherId": "spa", "value": 400, "qty": 2}])
    order = client.post(ORDERS, json=payload).json()
    first, second = (c["code"] for c in order["items"][0]["codes"])

    client.post(f"{URL}/{first}/redeem", headers=SERVICE_HEADERS)
    after_first = client.get(f"{ORDERS}/{order['id']}").json()
    client.post(f"{URL}/{second}/redeem", headers=SERVICE_HEADERS)
    after_second = client.get(f"{ORDERS}/{order['id']}").json()

    assert after_first["status"] == "paid"
    assert after_first["updatedAt"] is None
    assert after_second["status"] == "completed"
    assert after_second["updatedAt"] is not None


def test_expired_code_cannot_be_redeemed(client: TestClient, db_session: Session):
    code = _buy(client)[0]
    _set(db_session, code, expires_at=datetime.now(UTC) - timedelta(minutes=1))

    verify = client.get(f"{URL}/{code}", headers=SERVICE_HEADERS).json()
    redeem = client.post(f"{URL}/{code}/redeem", headers=SERVICE_HEADERS)

    assert verify["status"] == "expired"
    assert verify["valid"] is False
    assert redeem.status_code == 409
    assert redeem.json()["code"] == "VOUCHER_EXPIRED"


def test_cancelled_code_cannot_be_redeemed(client: TestClient, db_session: Session):
    code = _buy(client)[0]
    _set(db_session, code, status="cancelled")

    verify = client.get(f"{URL}/{code}", headers=SERVICE_HEADERS).json()
    redeem = client.post(f"{URL}/{code}/redeem", headers=SERVICE_HEADERS)

    assert verify["status"] == "cancelled"
    assert redeem.status_code == 409
    assert redeem.json()["code"] == "VOUCHER_CANCELLED"


@pytest.mark.parametrize(
    ("order_status", "code_status", "error_code"),
    [
        ("cancelled", "cancelled", "VOUCHER_CANCELLED"),
        ("refunded", "cancelled", "VOUCHER_CANCELLED"),
        ("pending", "created", "VOUCHER_NOT_ACTIVE"),
    ],
)
def test_code_status_follows_order_status(
    client: TestClient, db_session: Session, order_status: str, code_status: str, error_code: str
):
    code = _buy(client)[0]
    _set_order_status(db_session, code, order_status)

    verify = client.get(f"{URL}/{code}", headers=SERVICE_HEADERS).json()
    redeem = client.post(f"{URL}/{code}/redeem", headers=SERVICE_HEADERS)

    assert verify["status"] == code_status
    assert verify["valid"] is False
    assert redeem.status_code == 409
    assert redeem.json()["code"] == error_code


# ---------- Pomocnicze ----------


def test_normalize_voucher_code():
    assert normalize_voucher_code(" k7qm 2xpa-9htd ") == "K7QM-2XPA-9HTD"
    assert normalize_voucher_code("K7QM-2XPA-9HT") is None  # za krótki
    assert normalize_voucher_code("K7QM-2XPA-9HT0") is None  # 0 nie występuje w kodach


@pytest.mark.parametrize(
    "value",
    [
        "grupa-a",  # brak tokenu
        "grupa-a:krotki-token",  # token za krótki
        ":" + "x" * 32,  # brak nazwy
        f"grupa-a:{'x' * 32},grupa-b:{'x' * 32}",  # ten sam token dwa razy
    ],
)
def test_invalid_service_tokens_setting_is_rejected(value: str):
    with pytest.raises(ValidationError):
        Settings(service_tokens=value)


def test_service_tokens_setting_is_parsed():
    settings = Settings(service_tokens=f" grupa-a:{'a' * 32} , grupa-b:{'b' * 40},")

    assert settings.service_token_map == {"a" * 32: "grupa-a", "b" * 40: "grupa-b"}
