"""Polecenia administracyjne uruchamiane w kontenerze API.

    docker compose exec api python -m app.manage set-role anna@example.com admin
    docker compose exec api python -m app.manage set-role anna@example.com customer
    docker compose exec api python -m app.manage list-admins

Konto musi już istnieć (rejestracja w sklepie). Nowa rola działa od razu,
bez ponownego logowania.
"""

import argparse
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.models import User
from app.models.user import USER_ROLES


def set_role(db: Session, email: str, role: str) -> User:
    """Ustawia rolę konta. ValueError, gdy rola jest nieznana albo konto nie istnieje."""
    if role not in USER_ROLES:
        raise ValueError(f"Nieznana rola {role!r}. Dostępne: {', '.join(USER_ROLES)}.")
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if user is None:
        raise ValueError(f"Nie ma konta z e-mailem {email!r}. Najpierw zarejestruj je w sklepie.")
    user.role = role
    db.commit()
    return user


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.manage", description=__doc__.split("\n")[0]
    )
    commands = parser.add_subparsers(dest="command", required=True)
    set_role_cmd = commands.add_parser("set-role", help="nadaje rolę kontu (admin lub customer)")
    set_role_cmd.add_argument("email")
    set_role_cmd.add_argument("role", choices=USER_ROLES)
    commands.add_parser("list-admins", help="wypisuje konta administratorów")
    args = parser.parse_args(argv)

    with SessionLocal() as db:
        if args.command == "set-role":
            try:
                user = set_role(db, args.email, args.role)
            except ValueError as exc:
                print(exc, file=sys.stderr)
                return 1
            print(f"{user.email}: rola {user.role}")
        else:
            admins = db.scalars(select(User).where(User.role == "admin").order_by(User.id))
            for user in admins:
                print(f"{user.id}\t{user.email}\t{user.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
