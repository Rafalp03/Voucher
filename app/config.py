from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    """Ustawienia aplikacji czytane ze zmiennych środowiskowych."""

    model_config = SettingsConfigDict(extra="ignore")

    postgres_user: str
    postgres_password: str
    postgres_db: str
    # Adres bazy widziany z kontenera API (w docker-compose: usługa "db")
    db_host: str = "db"
    db_port: int = 5432

    # Klucz do podpisywania tokenów logowania (JWT). Min. 32 znaki, w produkcji losowy.
    jwt_secret: str = Field(min_length=32)
    # Ważność tokenu logowania w minutach (domyślnie 24 h)
    jwt_expire_minutes: int = 60 * 24

    # Adresy frontendu, z których przeglądarka może wołać API (CORS), oddzielone przecinkami.
    # Domyślnie typowe porty serwerów deweloperskich: python -m http.server (8080),
    # Live Server w VS Code (5500), npx serve (3000).
    cors_origins: str = (
        "http://localhost:8080,http://127.0.0.1:8080,"
        "http://localhost:5500,http://127.0.0.1:5500,"
        "http://localhost:3000,http://127.0.0.1:3000"
    )

    # Tokeny usług (Grupy A, B, C) do endpointów wewnętrznych /internal, oddzielone przecinkami,
    # w formacie nazwa:token, np. "grupa-a:...,grupa-b:...". Każdy token min. 32 znaki.
    # Pusty = endpointy wewnętrzne odrzucają każde żądanie (401).
    service_tokens: str = ""

    # Ważność kodu vouchera w dniach, liczona od złożenia zamówienia
    voucher_validity_days: int = Field(default=365, ge=1)

    @field_validator("service_tokens")
    @classmethod
    def check_service_tokens(cls, value: str) -> str:
        # Sprawdzenie przy starcie API: błędny wpis w .env zatrzymuje aplikację
        # z czytelnym komunikatem, zamiast po cichu odrzucać żądania usług.
        _parse_service_tokens(value)
        return value

    @property
    def service_token_map(self) -> dict[str, str]:
        """Słownik token -> nazwa usługi."""
        return _parse_service_tokens(self.service_tokens)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]

    @property
    def database_url(self) -> URL:
        # URL.create sam koduje znaki specjalne w haśle (@, :, / itd.)
        return URL.create(
            "postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password,
            host=self.db_host,
            port=self.db_port,
            database=self.postgres_db,
        )


SERVICE_TOKEN_MIN_LENGTH = 32


def _parse_service_tokens(value: str) -> dict[str, str]:
    tokens: dict[str, str] = {}
    for entry in value.split(","):
        entry = entry.strip()
        if not entry:
            continue
        name, sep, token = (part.strip() for part in entry.partition(":"))
        if not sep or not name or len(name) > 50:
            raise ValueError("SERVICE_TOKENS: każdy wpis musi mieć postać nazwa:token.")
        if len(token) < SERVICE_TOKEN_MIN_LENGTH:
            raise ValueError(
                f"SERVICE_TOKENS: token usługi {name!r} musi mieć min. "
                f"{SERVICE_TOKEN_MIN_LENGTH} znaki."
            )
        if token in tokens or name in tokens.values():
            raise ValueError(f"SERVICE_TOKENS: powtórzona usługa lub token ({name!r}).")
        tokens[token] = name
    return tokens


@lru_cache
def get_settings() -> Settings:
    return Settings()
