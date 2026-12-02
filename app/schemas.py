"""Schematy żądań i odpowiedzi API (Pydantic).

Pola w JSON są w camelCase (np. customerName), zgodnie z docs/API.md frontendu.
W Pythonie używamy snake_case, a konwersję robi alias_generator.
"""

import re
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

# Ta sama reguła co na froncie (js/utils.js, funkcja isEmail)
EMAIL_RE = re.compile(r"^\S+@\S+\.\S+$")
MAX_QTY = 20

Qty = Annotated[int, Field(ge=1, le=MAX_QTY)]
Price = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


def normalize_email(value: str) -> str:
    value = value.strip().lower()
    if len(value) > 255 or not EMAIL_RE.match(value):
        raise ValueError("Podaj poprawny e-mail.")
    return value


# ---------- Vouchery ----------


class TierOut(CamelModel):
    value: float
    description: str


class VoucherOut(CamelModel):
    id: str
    name: str
    category: str
    description: str
    image: str | None = Field(validation_alias="image_url")
    emoji: str | None
    gradient: str | None
    tiers: list[TierOut]


# ---------- Zarządzanie ofertą (administrator) ----------

# Identyfikator vouchera to slug widoczny w adresie strony, np. "spa", "lot-balonem"
SLUG_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
# Pola image, emoji i gradient trafiają do HTML-a frontendu, więc dopuszczamy tylko
# bezpieczne wartości: ścieżkę względną (img/spa.jpg) albo adres https
IMAGE_RE = re.compile(r"^(https://[^\s\"'<>\\]+|[A-Za-z0-9_-][A-Za-z0-9_./-]*)$")
GRADIENT_RE = re.compile(r"^#[0-9a-fA-F]{3,8},#[0-9a-fA-F]{3,8}$")
MAX_TIERS = 20


def _text(value: str, max_length: int, message: str) -> str:
    value = value.strip()
    if not 1 <= len(value) <= max_length:
        raise ValueError(message)
    return value


def _optional(value: str | None) -> str | None:
    """Pusty napis traktujemy jak brak wartości."""
    if value is None:
        return None
    return value.strip() or None


class TierIn(CamelModel):
    value: Price
    description: str

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _text(value, 2000, "Podaj opis progu cenowego (max 2000 znaków).")


class VoucherIn(CamelModel):
    """Dane vouchera przy edycji (PUT). Progi cenowe zastępują dotychczasowe."""

    name: str
    category: str
    description: str
    image: str | None = None
    emoji: str | None = None
    gradient: str | None = None
    is_active: bool = True
    sort_order: int = Field(default=0, ge=-100_000, le=100_000)
    tiers: list[TierIn] = Field(min_length=1, max_length=MAX_TIERS)

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return _text(value, 150, "Podaj nazwę vouchera (max 150 znaków).")

    @field_validator("category")
    @classmethod
    def check_category(cls, value: str) -> str:
        return _text(value, 50, "Podaj kategorię (max 50 znaków).")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _text(value, 5000, "Podaj opis vouchera (max 5000 znaków).")

    @field_validator("image")
    @classmethod
    def check_image(cls, value: str | None) -> str | None:
        value = _optional(value)
        if value is not None and (len(value) > 255 or not IMAGE_RE.match(value)):
            raise ValueError("Zdjęcie: podaj ścieżkę (np. img/spa.jpg) albo adres https.")
        return value

    @field_validator("emoji")
    @classmethod
    def check_emoji(cls, value: str | None) -> str | None:
        value = _optional(value)
        if value is not None and (len(value) > 16 or any(ch in "<>&\"'" for ch in value)):
            raise ValueError("Emoji: max 16 znaków, bez znaków HTML.")
        return value

    @field_validator("gradient")
    @classmethod
    def check_gradient(cls, value: str | None) -> str | None:
        value = _optional(value)
        if value is not None and not GRADIENT_RE.match(value):
            raise ValueError("Gradient: dwa kolory w zapisie szesnastkowym, np. #ffafbd,#ffc3a0.")
        return value

    @field_validator("tiers")
    @classmethod
    def check_tiers(cls, value: list[TierIn]) -> list[TierIn]:
        values = [t.value for t in value]
        if len(set(values)) != len(values):
            raise ValueError("Wartości progów cenowych nie mogą się powtarzać.")
        return sorted(value, key=lambda t: t.value)


class VoucherCreateIn(VoucherIn):
    id: str

    @field_validator("id")
    @classmethod
    def check_id(cls, value: str) -> str:
        value = value.strip()
        if len(value) > 50 or not SLUG_RE.match(value):
            raise ValueError(
                "Identyfikator: małe litery, cyfry i myślniki (np. lot-balonem), max 50 znaków."
            )
        return value


class AdminVoucherOut(VoucherOut):
    """Voucher z polami widocznymi tylko dla administratora."""

    is_active: bool
    sort_order: int
    created_at: datetime


# ---------- Użytkownicy i logowanie ----------


def check_password_strength(value: str) -> str:
    """Reguła haseł, ta sama co w formularzach frontendu (utils.js, isStrongPassword)."""
    if (
        not 8 <= len(value) <= 128
        or not re.search(r"[a-zA-Z]", value)
        or not re.search(r"\d", value)
    ):
        raise ValueError("Hasło: min. 8 znaków, w tym litera i cyfra.")
    return value


class RegisterIn(CamelModel):
    name: str
    email: str
    password: str

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        value = value.strip()
        if not 2 <= len(value) <= 100:
            raise ValueError("Podaj imię (min. 2 znaki).")
        return value

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return normalize_email(value)

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        return check_password_strength(value)


class LoginIn(CamelModel):
    email: str = Field(max_length=255)
    password: str = Field(max_length=128)

    @field_validator("email")
    @classmethod
    def lower_email(cls, value: str) -> str:
        return value.strip().lower()


class UserOut(CamelModel):
    id: int
    name: str
    email: str
    role: Literal["customer", "admin"]
    # True po resecie hasła przez administratora: frontend wymusza zmianę hasła
    must_change_password: bool


class UserMeOut(UserOut):
    created_at: datetime


class ChangePasswordIn(CamelModel):
    current_password: str = Field(max_length=128)
    new_password: str

    @field_validator("new_password")
    @classmethod
    def check_new_password(cls, value: str) -> str:
        return check_password_strength(value)


class AuthOut(CamelModel):
    token: str
    user: UserOut


# ---------- Koszyk ----------


class CartItemIn(CamelModel):
    voucher_id: str = Field(max_length=50)
    value: Price
    qty: Qty = 1


class CartQtyIn(CamelModel):
    # Ilość < 1 usuwa pozycję, ilość > 20 jest przycinana do 20
    qty: int


class CartItemOut(CamelModel):
    voucher_id: str
    value: float
    qty: int


# ---------- Zamówienia ----------


class OrderIn(CamelModel):
    customer_name: str
    email: str
    payment_method: Literal["card", "blik"]
    items: list[CartItemIn] = Field(min_length=1, max_length=50)

    @field_validator("customer_name")
    @classmethod
    def check_customer_name(cls, value: str) -> str:
        value = value.strip()
        if not 1 <= len(value) <= 150:
            raise ValueError("Podaj imię i nazwisko.")
        return value

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return normalize_email(value)


# Status kodu w API (VoucherCode.current_status)
CodeStatus = Literal["created", "active", "used", "expired", "cancelled"]


class OrderCodeOut(CamelModel):
    """Kod vouchera widziany przez klienta (bez danych o tym, kto go zrealizował)."""

    code: str
    status: CodeStatus = Field(validation_alias="current_status")
    used_at: datetime | None
    expires_at: datetime


class OrderItemOut(CamelModel):
    voucher_id: str
    name: str = Field(validation_alias="voucher_name")
    value: float = Field(validation_alias="unit_value")
    qty: int
    codes: list[OrderCodeOut]


class OrderOut(CamelModel):
    id: str
    customer_name: str
    email: str
    payment_method: str
    status: str
    items: list[OrderItemOut]
    total: float
    created_at: datetime
    updated_at: datetime | None
    # Data ważności voucherów (None dla zamówień sprzed wprowadzenia kodów)
    valid_until: datetime | None


# ---------- Publiczna weryfikacja kodu ----------


class PublicCodeOut(CamelModel):
    """Wynik weryfikacji kodu (strona po zeskanowaniu QR). Kupujący jest zamaskowany."""

    code: str
    voucher_id: str
    voucher_name: str
    value: float
    status: CodeStatus
    used_at: datetime | None
    valid_until: datetime
    buyer_name: str


# ---------- Panel administratora ----------


class AdminUserOut(UserMeOut):
    order_count: int
    # Suma opłaconych i zrealizowanych zamówień
    total_spent: float


class ResetPasswordIn(CamelModel):
    # Brak hasła = serwer generuje losowe hasło tymczasowe
    password: str | None = None

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str | None) -> str | None:
        return None if value is None else check_password_strength(value)


class ResetPasswordOut(CamelModel):
    email: str
    # Pokazywane administratorowi jednorazowo; w bazie jest tylko skrót
    temporary_password: str
    must_change_password: bool


class AdminOrderOut(OrderOut):
    # E-mail konta, z którego złożono zamówienie (None: zakup jako gość)
    user_email: str | None


OrderStatus = Literal["pending", "paid", "completed", "cancelled", "refunded"]


class OrderStatusIn(CamelModel):
    status: OrderStatus


class RedeemOut(CamelModel):
    code: str
    status: CodeStatus
    used_at: datetime
    order_id: str


# ---------- Endpointy wewnętrzne (Grupy A, B, C) ----------


class VoucherCodeOut(CamelModel):
    """Kod vouchera widziany przez usługę partnera."""

    code: str
    # True tylko dla statusu "active": kod można teraz zrealizować
    valid: bool
    status: CodeStatus
    voucher_id: str
    voucher_name: str
    value: float
    expires_at: datetime
    used_at: datetime | None
    used_by: str | None
