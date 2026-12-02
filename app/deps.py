"""Zależności FastAPI wspólne dla endpointów: użytkownik, administrator, usługa i koszyk."""

import re
from typing import Annotated, Any

from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.db import get_db
from app.errors import ApiError
from app.models import RevokedToken, User
from app.security import decode_access_token, find_service

DbSession = Annotated[Session, Depends(get_db)]

# auto_error=False: brak nagłówka Authorization nie jest błędem (zakupy jako gość)
_bearer = HTTPBearer(auto_error=False)


def get_token_payload(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> dict[str, Any] | None:
    """Zawartość ważnego, nieunieważnionego tokenu albo None."""
    if credentials is None:
        return None
    payload = decode_access_token(credentials.credentials)
    if payload is None or db.get(RevokedToken, payload["jti"]) is not None:
        return None
    return payload


def get_optional_user(
    db: DbSession,
    payload: Annotated[dict[str, Any] | None, Depends(get_token_payload)],
) -> User | None:
    """Zalogowany użytkownik albo None (gość lub nieważny token).

    Token z inną wersją niż User.token_version (np. wydany przed resetem hasła
    przez administratora) jest traktowany jak nieważny.
    """
    if payload is None:
        return None
    try:
        user = db.get(User, int(payload["sub"]))
    except ValueError:
        return None
    if user is None or payload.get("ver", 0) != user.token_version:
        return None
    return user


def get_current_user(user: Annotated[User | None, Depends(get_optional_user)]) -> User:
    """Wymaga zalogowania (endpointy oznaczone w docs/API.md kłódką)."""
    if user is None:
        raise ApiError(401, "Wymagane logowanie.", "UNAUTHORIZED")
    return user


OptionalUser = Annotated[User | None, Depends(get_optional_user)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def get_current_admin(user: CurrentUser) -> User:
    """Wymaga zalogowanego administratora: 401 bez logowania, 403 dla zwykłego klienta.

    Rola jest czytana z bazy przy każdym żądaniu, więc jej odebranie działa od razu,
    także dla już wydanych tokenów.
    """
    if user.role != "admin":
        raise ApiError(403, "Brak uprawnień administratora.", "FORBIDDEN")
    return user


CurrentAdmin = Annotated[User, Depends(get_current_admin)]


# Osobny schemat, żeby w Swaggerze token usługi wpisywało się oddzielnie od tokenu klienta
_service_bearer = HTTPBearer(
    auto_error=False,
    scheme_name="TokenUslugi",
    description="Token usługi (Grupy A, B, C) z SERVICE_TOKENS, do endpointów /internal.",
)


def get_current_service(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_service_bearer)],
) -> str:
    """Wymaga tokenu usługi (endpointy wewnętrzne). Zwraca nazwę usługi, np. "grupa-a".

    401: brak tokenu lub token nieznany. 403: poprawny token klienta sklepu,
    który nie ma uprawnień do endpointów wewnętrznych.
    """
    if credentials is None:
        raise ApiError(401, "Wymagany token usługi.", "UNAUTHORIZED")
    service = find_service(credentials.credentials)
    if service is not None:
        return service
    if get_token_payload(db, credentials) is not None:
        raise ApiError(403, "Brak uprawnień do endpointów wewnętrznych.", "FORBIDDEN")
    raise ApiError(401, "Nieprawidłowy token usługi.", "INVALID_TOKEN")


CurrentService = Annotated[str, Depends(get_current_service)]


# Identyfikator koszyka generuje frontend (UUID) i wysyła w nagłówku X-Cart-Id
_CART_ID_RE = re.compile(r"^[A-Za-z0-9-]{16,64}$")


def get_cart_id(x_cart_id: Annotated[str | None, Header()] = None) -> str | None:
    if x_cart_id is None:
        return None
    if not _CART_ID_RE.match(x_cart_id):
        raise ApiError(400, "Nieprawidłowy identyfikator koszyka.", "INVALID_CART_ID")
    return x_cart_id


def require_cart_id(cart_id: Annotated[str | None, Depends(get_cart_id)]) -> str:
    if cart_id is None:
        raise ApiError(400, "Brak identyfikatora koszyka (nagłówek X-Cart-Id).", "CART_ID_REQUIRED")
    return cart_id


OptionalCartId = Annotated[str | None, Depends(get_cart_id)]
CartId = Annotated[str, Depends(require_cart_id)]
