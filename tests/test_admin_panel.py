"""Panel administratora (użytkownicy, zamówienia, kody), zmiana hasła i publiczna weryfikacja."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AdminAuditLog
from tests.helpers import PASSWORD, order_payload, register, register_admin

ADMIN = "/api/v1/admin"
ORDERS = "/api/v1/orders"
VERIFY = "/api/v1/voucher-codes"


@pytest.fixture
def admin(client: TestClient, db_session: Session) -> dict:
    return register_admin(client, db_session)


def _login(client: TestClient, email: str, password: str):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


def _audit(db_session: Session, action: str) -> list[AdminAuditLog]:
    return list(db_session.scalars(select(AdminAuditLog).where(AdminAuditLog.action == action)))


# ---------- Dostęp ----------


@pytest.mark.parametrize(
    ("method", "url", "body"),
    [
        ("get", f"{ADMIN}/users", None),
        ("post", f"{ADMIN}/users/anna@example.com/reset-password", {}),
        ("get", f"{ADMIN}/orders", None),
        ("patch", f"{ADMIN}/orders/VS-XXXXXXXXXX", {"status": "paid"}),
        ("post", f"{ADMIN}/voucher-codes/AAAA-AAAA-AAAA/redeem", {}),
    ],
)
def test_panel_requires_admin(client: TestClient, method: str, url: str, body):
    assert client.request(method, url, json=body).status_code == 401
    customer = register(client, "klient@example.com")
    assert client.request(method, url, json=body, headers=customer).status_code == 403


# ---------- Użytkownicy ----------


def test_list_users_with_order_stats(client: TestClient, admin: dict):
    anna = register(client, "anna@example.com")
    client.post(ORDERS, json=order_payload(), headers=anna)  # 400 zł
    client.post(ORDERS, json=order_payload(), headers=anna)

    response = client.get(f"{ADMIN}/users", headers=admin)

    assert response.status_code == 200
    users = {u["email"]: u for u in response.json()}
    assert users["anna@example.com"]["orderCount"] == 2
    assert users["anna@example.com"]["totalSpent"] == 800
    assert users["anna@example.com"]["role"] == "customer"
    assert users["anna@example.com"]["mustChangePassword"] is False
    assert users["admin@example.com"]["role"] == "admin"
    assert users["admin@example.com"]["orderCount"] == 0
    assert "createdAt" in users["anna@example.com"]


def test_reset_password_generates_temporary_password(
    client: TestClient, db_session: Session, admin: dict
):
    old_token = register(client, "anna@example.com")

    response = client.post(f"{ADMIN}/users/anna@example.com/reset-password", json={}, headers=admin)

    assert response.status_code == 200
    body = response.json()
    assert body["email"] == "anna@example.com"
    assert body["mustChangePassword"] is True
    temp = body["temporaryPassword"]
    assert len(temp) == 12
    # Reset wylogowuje użytkownika ze wszystkich urządzeń
    assert client.get("/api/v1/users/me", headers=old_token).status_code == 401
    # Stare hasło nie działa, tymczasowe działa i wymusza zmianę
    assert _login(client, "anna@example.com", PASSWORD).status_code == 401
    login = _login(client, "anna@example.com", temp)
    assert login.status_code == 200
    assert login.json()["user"]["mustChangePassword"] is True
    # W dzienniku jest wpis, ale bez hasła
    [entry] = _audit(db_session, "password_reset")
    assert entry.target_id == "anna@example.com"
    assert entry.details == {"generated": True}


def test_reset_password_with_given_password_and_user_id(client: TestClient, admin: dict):
    register(client, "anna@example.com")
    users = client.get(f"{ADMIN}/users", headers=admin).json()
    anna_id = next(u["id"] for u in users if u["email"] == "anna@example.com")

    response = client.post(
        f"{ADMIN}/users/{anna_id}/reset-password", json={"password": "Tymczas123"}, headers=admin
    )

    assert response.status_code == 200
    assert response.json()["temporaryPassword"] == "Tymczas123"
    assert _login(client, "anna@example.com", "Tymczas123").status_code == 200


def test_reset_password_errors(client: TestClient, admin: dict):
    register(client, "anna@example.com")
    url = f"{ADMIN}/users/anna@example.com/reset-password"

    weak = client.post(url, json={"password": "krotkie"}, headers=admin)
    unknown = client.post(f"{ADMIN}/users/nikt@example.com/reset-password", json={}, headers=admin)
    own = client.post(f"{ADMIN}/users/admin@example.com/reset-password", json={}, headers=admin)

    assert weak.status_code == 422
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "USER_NOT_FOUND"
    assert own.status_code == 422
    assert own.json()["code"] == "CANNOT_RESET_OWN_PASSWORD"


# ---------- Zmiana hasła ----------


def test_change_password_after_reset(client: TestClient, admin: dict):
    register(client, "anna@example.com")
    temp = client.post(
        f"{ADMIN}/users/anna@example.com/reset-password", json={}, headers=admin
    ).json()["temporaryPassword"]
    token = _login(client, "anna@example.com", temp).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    response = client.post(
        "/api/v1/auth/change-password",
        json={"currentPassword": temp, "newPassword": "NoweHaslo1"},
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json()["mustChangePassword"] is False
    # Bieżąca sesja działa dalej, nowe hasło działa przy logowaniu
    assert client.get("/api/v1/users/me", headers=headers).status_code == 200
    assert _login(client, "anna@example.com", "NoweHaslo1").status_code == 200
    assert _login(client, "anna@example.com", temp).status_code == 401


@pytest.mark.parametrize(
    ("current", "new", "code"),
    [
        ("zlehaslo1", "NoweHaslo1", "INVALID_PASSWORD"),
        (PASSWORD, PASSWORD, "SAME_PASSWORD"),
        (PASSWORD, "slabe", "VALIDATION_ERROR"),
    ],
)
def test_change_password_errors(client: TestClient, current: str, new: str, code: str):
    headers = register(client, "anna@example.com")

    response = client.post(
        "/api/v1/auth/change-password",
        json={"currentPassword": current, "newPassword": new},
        headers=headers,
    )

    assert response.status_code == 422
    assert response.json()["code"] == code


def test_change_password_requires_login(client: TestClient):
    response = client.post(
        "/api/v1/auth/change-password", json={"currentPassword": "a", "newPassword": "NoweHaslo1"}
    )

    assert response.status_code == 401


# ---------- Zamówienia ----------


def test_list_all_orders(client: TestClient, admin: dict):
    anna = register(client, "anna@example.com")
    own = client.post(ORDERS, json=order_payload(), headers=anna).json()
    guest = client.post(ORDERS, json=order_payload(customerName="Gość Gościnny")).json()

    response = client.get(f"{ADMIN}/orders", headers=admin)

    assert response.status_code == 200
    orders = {o["id"]: o for o in response.json()}
    assert orders[own["id"]]["userEmail"] == "anna@example.com"
    assert orders[guest["id"]]["userEmail"] is None
    assert orders[own["id"]]["validUntil"] == own["validUntil"]
    assert orders[own["id"]]["items"][0]["codes"][0]["status"] == "active"
    # Najnowsze pierwsze
    assert list(orders)[:2] == [guest["id"], own["id"]]


def test_order_status_change_cancels_and_restores_codes(
    client: TestClient, db_session: Session, admin: dict
):
    order = client.post(ORDERS, json=order_payload()).json()
    code = order["items"][0]["codes"][0]["code"]

    cancelled = client.patch(
        f"{ADMIN}/orders/{order['id']}", json={"status": "cancelled"}, headers=admin
    )
    while_cancelled = client.get(f"{VERIFY}/{code}").json()["status"]
    restored = client.patch(f"{ADMIN}/orders/{order['id']}", json={"status": "paid"}, headers=admin)

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["updatedAt"] is not None
    assert cancelled.json()["items"][0]["codes"][0]["status"] == "cancelled"
    assert while_cancelled == "cancelled"
    assert restored.json()["items"][0]["codes"][0]["status"] == "active"
    assert [e.details for e in _audit(db_session, "order_status")] == [
        {"from": "paid", "to": "cancelled"},
        {"from": "cancelled", "to": "paid"},
    ]


def test_order_status_errors(client: TestClient, admin: dict):
    order = client.post(ORDERS, json=order_payload()).json()

    unknown_status = client.patch(
        f"{ADMIN}/orders/{order['id']}", json={"status": "zgubione"}, headers=admin
    )
    unknown_order = client.patch(
        f"{ADMIN}/orders/VS-NIEMATAKIEGO", json={"status": "paid"}, headers=admin
    )

    assert unknown_status.status_code == 422
    assert unknown_order.status_code == 404
    assert unknown_order.json()["code"] == "ORDER_NOT_FOUND"


# ---------- Kody: realizacja przez admina i publiczna weryfikacja ----------


def test_admin_redeems_code_and_order_completes(
    client: TestClient, db_session: Session, admin: dict
):
    order = client.post(ORDERS, json=order_payload()).json()
    code = order["items"][0]["codes"][0]["code"]

    response = client.post(f"{ADMIN}/voucher-codes/{code.lower()}/redeem", json={}, headers=admin)
    again = client.post(f"{ADMIN}/voucher-codes/{code}/redeem", json={}, headers=admin)
    after = client.get(f"{ORDERS}/{order['id']}").json()

    assert response.status_code == 200
    body = response.json()
    assert body["code"] == code
    assert body["status"] == "used"
    assert body["orderId"] == order["id"]
    assert body["usedAt"] is not None
    assert again.status_code == 409
    assert again.json()["code"] == "VOUCHER_ALREADY_USED"
    # Jedyny kod zamówienia wykorzystany: zamówienie zrealizowane
    assert after["status"] == "completed"
    [entry] = _audit(db_session, "code_redeem")
    assert entry.details == {"orderId": order["id"]}


def test_redeem_unknown_code(client: TestClient, admin: dict):
    response = client.post(f"{ADMIN}/voucher-codes/AAAA-AAAA-AAAA/redeem", json={}, headers=admin)

    assert response.status_code == 404


def test_public_verify_masks_buyer(client: TestClient):
    order = client.post(ORDERS, json=order_payload(customerName="Anna Maria Nowak")).json()
    code = order["items"][0]["codes"][0]["code"]

    response = client.get(f"{VERIFY}/{code}")

    assert response.status_code == 200
    assert response.json() == {
        "code": code,
        "voucherId": "spa",
        "voucherName": "Dzień w SPA",
        "value": 400,
        "status": "active",
        "usedAt": None,
        "validUntil": order["validUntil"],
        "buyerName": "Anna N.",
    }


def test_public_verify_unknown_code(client: TestClient):
    assert client.get(f"{VERIFY}/AAAA-AAAA-AAAA").status_code == 404
    assert client.get(f"{VERIFY}/VS-AB2C-D3EF").status_code == 404
