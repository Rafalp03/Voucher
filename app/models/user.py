from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, String, false, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

# customer - klient sklepu, admin - zarządza ofertą (endpointy /admin)
USER_ROLES = ("customer", "admin")


class User(Base):
    """Konto klienta sklepu. Hasło przechowujemy wyłącznie jako skrót (Argon2)."""

    __tablename__ = "users"
    __table_args__ = (CheckConstraint(f"role IN {USER_ROLES}", name="role"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    # Rolę nadaje się poleceniem: python -m app.manage set-role <e-mail> admin
    role: Mapped[str] = mapped_column(String(20), server_default="customer")
    # Ustawiane przy resecie hasła przez administratora: użytkownik musi ustawić własne
    must_change_password: Mapped[bool] = mapped_column(server_default=false())
    # Wersja zapisywana w tokenie (claim "ver"). Zwiększenie unieważnia wszystkie
    # wydane tokeny konta, np. po resecie hasła przez administratora.
    token_version: Mapped[int] = mapped_column(server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RevokedToken(Base):
    """Tokeny unieważnione przy wylogowaniu (identyfikator jti z JWT).

    Wpisy po dacie wygaśnięcia tokenu są zbędne i usuwane przy kolejnym wylogowaniu.
    """

    __tablename__ = "revoked_tokens"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
