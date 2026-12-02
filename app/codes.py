"""Losowe identyfikatory: numery zamówień i kody voucherów."""

import secrets

# Bez znaków łatwych do pomylenia (0/O, 1/I), bo kody są przepisywane ręcznie
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# Kod vouchera: 12 znaków w grupach po 4, np. "K7QM-2XPA-9HTD".
# 32^12 = 2^60 możliwości, więc kodu nie da się zgadnąć ani wylosować dwa razy
# (w razie kolizji zapis i tak odrzuci unikalny indeks w bazie).
CODE_GROUPS = 3
CODE_GROUP_LENGTH = 4
CODE_LENGTH = CODE_GROUPS * CODE_GROUP_LENGTH


def random_string(length: int) -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(length))


def _format_code(raw: str) -> str:
    return "-".join(
        raw[i : i + CODE_GROUP_LENGTH] for i in range(0, CODE_LENGTH, CODE_GROUP_LENGTH)
    )


def new_voucher_code() -> str:
    return _format_code(random_string(CODE_LENGTH))


def normalize_voucher_code(value: str) -> str | None:
    """Kod w postaci zapisanej w bazie albo None, jeśli wpisany kod jest niepoprawny.

    Partnerzy mogą podać kod małymi literami, bez myślników lub ze spacjami.
    """
    raw = "".join(ch for ch in value.upper() if ch not in "- ")
    if len(raw) != CODE_LENGTH or any(ch not in ALPHABET for ch in raw):
        return None
    return _format_code(raw)
