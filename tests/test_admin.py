import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.manage import set_role
from tests.helpers import CART_HEADERS, order_payload, register, register_admin

URL = "/api/v1/admin/vouchers"
PUBLIC = "/api/v1/vouchers"
ORDERS = "/api/v1/orders"


def voucher_payload(**overrides) -> dict:
    payload = {
        "id": "lot-balonem",
        "name": "Lot balonem",
        "category": "Przygoda",
        "description": "Godzinny lot balonem nad Mazurami.",
        "image": "img/balon.jpg",
        "emoji": "🎈",
        "gradient": "#a1c4fd,#c2e9fb",
        "isActive": True,
        "sortOrder": 5,
        "tiers": [
            {"value": 900, "description": "Lot dla dwojga z szampanem."},
            {"value": 500, "description": "Lot dla jednej osoby."},
        ],
    }
    return payload | overrides


@pytest.fixture
def admin(client: TestClient, db_session: Session) -> dict:
    return register_admin(client, db_session)


# ---------- Dostęp: 401 / 403 ----------

ENDPOINTS = [
    ("get", URL, None),
    ("get", f"{URL}/spa", None),
    ("post", URL, voucher_payload()),
    ("put", f"{URL}/spa", voucher_payload()),
    ("delete", f"{URL}/spa", None),
]


@pytest.mark.parametrize(("method", "url", "body"), ENDPOINTS)
def test_admin_endpoints_require_login(client: TestClient, method: str, url: str, body):
    response = client.request(method, url, json=body)

    assert response.status_code == 401
    assert response.json()["code"] == "UNAUTHORIZED"


@pytest.mark.parametrize(("method", "url", "body"), ENDPOINTS)
def test_customer_is_forbidden(client: TestClient, method: str, url: str, body):
    customer = register(client)

    response = client.request(method, url, json=body, headers=customer)

    assert response.status_code == 403
    assert response.json() == {"message": "Brak uprawnień administratora.", "code": "FORBIDDEN"}


def test_revoked_admin_role_takes_effect_immediately(
    client: TestClient, db_session: Session, admin: dict
):
    assert client.get(URL, headers=admin).status_code == 200

    set_role(db_session, "admin@example.com", "customer")

    assert client.get(URL, headers=admin).status_code == 403


def test_role_is_returned_with_user(client: TestClient, admin: dict):
    customer = register(client, "jan@example.com", name="Jan")

    assert client.get("/api/v1/users/me", headers=admin).json()["role"] == "admin"
    assert client.get("/api/v1/users/me", headers=customer).json()["role"] == "customer"


def test_set_role_rejects_unknown_account_and_role(db_session: Session):
    with pytest.raises(ValueError, match="Nie ma konta"):
        set_role(db_session, "nikt@example.com", "admin")
    with pytest.raises(ValueError, match="Nieznana rola"):
        set_role(db_session, "nikt@example.com", "superadmin")


# ---------- Odczyt ----------


def test_admin_list_includes_hidden_vouchers(client: TestClient, admin: dict):
    client.put(f"{URL}/kino", json=voucher_payload(isActive=False), headers=admin)

    response = client.get(URL, headers=admin)

    assert response.status_code == 200
    vouchers = {v["id"]: v for v in response.json()}
    assert vouchers["kino"]["isActive"] is False
    assert vouchers["spa"]["isActive"] is True
    assert {"sortOrder", "createdAt"} <= set(vouchers["spa"])


# ---------- Dodawanie ----------


def test_create_voucher_appears_in_public_catalog(client: TestClient, admin: dict):
    response = client.post(URL, json=voucher_payload(), headers=admin)

    assert response.status_code == 201
    created = response.json()
    assert created["id"] == "lot-balonem"
    # Progi są zwracane rosnąco, niezależnie od kolejności w żądaniu
    assert [t["value"] for t in created["tiers"]] == [500, 900]
    public = client.get(f"{PUBLIC}/lot-balonem").json()
    assert public["name"] == "Lot balonem"
    assert public["image"] == "img/balon.jpg"
    # Nowy voucher można od razu kupić
    cart = client.post(
        "/api/v1/cart/items", json={"voucherId": "lot-balonem", "value": 500}, headers=CART_HEADERS
    )
    assert cart.status_code == 200


def test_create_with_existing_id_returns_409(client: TestClient, admin: dict):
    response = client.post(URL, json=voucher_payload(id="spa"), headers=admin)

    assert response.status_code == 409
    assert response.json()["code"] == "VOUCHER_EXISTS"


def test_empty_optional_fields_are_stored_as_null(client: TestClient, admin: dict):
    response = client.post(
        URL, json=voucher_payload(image="", emoji="  ", gradient=None), headers=admin
    )

    assert response.status_code == 201
    body = response.json()
    assert (body["image"], body["emoji"], body["gradient"]) == (None, None, None)


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"id": "Lot Balonem"}, "Identyfikator"),
        ({"id": "lot--balonem"}, "Identyfikator"),
        ({"name": "  "}, "nazwę"),
        ({"tiers": []}, None),
        (
            {"tiers": [{"value": 100, "description": "a"}, {"value": 100, "description": "b"}]},
            "powtarzać",
        ),
        ({"tiers": [{"value": 0, "description": "a"}]}, None),
        # Wartości, które mogłyby wstrzyknąć HTML/JS na stronę sklepu
        ({"image": 'x" onload="alert(1)'}, "Zdjęcie"),
        ({"image": "javascript:alert(1)"}, "Zdjęcie"),
        ({"image": "//zly-serwer.example/x.jpg"}, "Zdjęcie"),
        ({"gradient": "red);background:url(https://zly.example)"}, "Gradient"),
        ({"emoji": "<img src=x>"}, "Emoji"),
    ],
)
def test_create_validation(client: TestClient, admin: dict, overrides: dict, message: str | None):
    response = client.post(URL, json=voucher_payload(**overrides), headers=admin)

    assert response.status_code == 422
    assert response.json()["code"] == "VALIDATION_ERROR"
    if message:
        assert message in response.json()["message"]


def test_create_accepts_https_image(client: TestClient, admin: dict):
    image = "https://cdn.example.com/vouchery/balon.jpg"

    response = client.post(URL, json=voucher_payload(image=image), headers=admin)

    assert response.status_code == 201
    assert response.json()["image"] == image


# ---------- Edycja ----------


def test_update_changes_fields_and_syncs_tiers(client: TestClient, admin: dict):
    # W koszykach są progi 150 (zostanie) i 250 (zostanie usunięty)
    client.post("/api/v1/cart/items", json={"voucherId": "spa", "value": 150}, headers=CART_HEADERS)
    client.post("/api/v1/cart/items", json={"voucherId": "spa", "value": 250}, headers=CART_HEADERS)
    payload = voucher_payload(
        name="Dzień w SPA Premium",
        tiers=[
            {"value": 150, "description": "Nowy opis progu 150."},
            {"value": 600, "description": "Nowy próg."},
        ],
    )
    del payload["id"]

    response = client.put(f"{URL}/spa", json=payload, headers=admin)

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == "spa"
    assert body["name"] == "Dzień w SPA Premium"
    assert [(t["value"], t["description"]) for t in body["tiers"]] == [
        (150, "Nowy opis progu 150."),
        (600, "Nowy próg."),
    ]
    assert client.get(f"{PUBLIC}/spa").json()["name"] == "Dzień w SPA Premium"
    # Pozycja z zachowanym progiem została w koszyku, z usuniętym zniknęła
    cart = client.get("/api/v1/cart", headers=CART_HEADERS).json()
    assert cart == [{"voucherId": "spa", "value": 150, "qty": 1}]


def test_update_does_not_change_order_history(client: TestClient, admin: dict):
    order = client.post(ORDERS, json=order_payload()).json()
    payload = voucher_payload(name="Nowa nazwa", tiers=[{"value": 999, "description": "x"}])

    client.put(f"{URL}/spa", json=payload, headers=admin)

    item = client.get(f"{ORDERS}/{order['id']}").json()["items"][0]
    assert (item["name"], item["value"]) == ("Dzień w SPA", 400)


def test_hidden_voucher_is_not_sold(client: TestClient, admin: dict):
    response = client.put(f"{URL}/kino", json=voucher_payload(isActive=False), headers=admin)

    assert response.status_code == 200
    assert "kino" not in [v["id"] for v in client.get(PUBLIC).json()]
    assert client.get(f"{PUBLIC}/kino").status_code == 404
    cart = client.post(
        "/api/v1/cart/items", json={"voucherId": "kino", "value": 50}, headers=CART_HEADERS
    )
    assert cart.status_code == 422
    # Administrator nadal go widzi
    assert client.get(f"{URL}/kino", headers=admin).json()["isActive"] is False


def test_update_unknown_voucher_returns_404(client: TestClient, admin: dict):
    response = client.put(f"{URL}/nie-ma", json=voucher_payload(), headers=admin)

    assert response.status_code == 404
    assert response.json()["code"] == "VOUCHER_NOT_FOUND"


# ---------- Usuwanie ----------


def test_delete_voucher_without_orders(client: TestClient, admin: dict):
    client.post(URL, json=voucher_payload(), headers=admin)
    client.post(
        "/api/v1/cart/items", json={"voucherId": "lot-balonem", "value": 500}, headers=CART_HEADERS
    )

    response = client.delete(f"{URL}/lot-balonem", headers=admin)

    assert response.status_code == 204
    assert client.get(f"{URL}/lot-balonem", headers=admin).status_code == 404
    assert client.get("/api/v1/cart", headers=CART_HEADERS).json() == []


def test_delete_voucher_with_orders_returns_409(client: TestClient, admin: dict):
    client.post(ORDERS, json=order_payload())

    response = client.delete(f"{URL}/spa", headers=admin)

    assert response.status_code == 409
    assert response.json()["code"] == "VOUCHER_HAS_ORDERS"
    assert client.get(f"{PUBLIC}/spa").status_code == 200
