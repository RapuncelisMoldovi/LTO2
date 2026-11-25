"""Временная копия для сверки пользователей. Боевой warehouse.db не открывается."""
import hashlib
import hmac
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session

KNOWN = {
    "Укажите имя для входа.",
    "Роль должна быть «учёт» или «просмотр».",
    "Пароль должен быть не короче 8 символов.",
    "Такое имя для входа уже есть.",
    "Недостаточно прав. Эта роль только для просмотра.",
}


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-users-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


def apply(file_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    role = command.get("seedRole") or command.get("userRole") or "учёт"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        clear_session()
        session_role = command.get("role")
        if session_role == ROLE_WRITE or session_role == ROLE_READ:
            set_session("klad", session_role)
        db.add_user(command.get("login") or "", command.get("password") or "", role)
        print("OK")
    except ValueError as exc:
        text = str(exc)
        print(text if text in KNOWN else "ERR")
    finally:
        db.close()
        clear_session()


def dump(file_path: str, out_path: str) -> None:
    conn = sqlite3.connect(file_path)
    try:
        conn.create_function(
            "py_lower",
            1,
            lambda value: "" if value is None else str(value).lower(),
        )
        rows = conn.execute(
            """
            SELECT login, login_key, role, telegram_id IS NULL AS telegram_empty
            FROM users
            ORDER BY py_lower(login)
            """
        ).fetchall()
    finally:
        conn.close()
    payload = [
        {
            "login": row[0],
            "loginKey": row[1],
            "role": row[2],
            "telegramEmpty": bool(row[3]),
        }
        for row in rows
    ]
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def check(file_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    login = str(command.get("login") or "")
    password = str(command.get("password") or "")
    conn = sqlite3.connect(file_path)
    try:
        row = conn.execute(
            "SELECT password_hash, salt FROM users WHERE login_key = ?",
            (login.strip().casefold(),),
        ).fetchone()
    finally:
        conn.close()
    if row is None:
        print("NO")
        return
    try:
        salt = bytes.fromhex(row[1])
    except ValueError:
        print("NO")
        return
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 200_000).hex()
    print("OK" if hmac.compare_digest(digest, row[0]) else "NO")


def main() -> None:
    mode = sys.argv[1]
    if mode == "baseline":
        baseline()
    elif mode == "apply":
        apply(sys.argv[2], sys.argv[3])
    elif mode == "dump":
        dump(sys.argv[2], sys.argv[3])
    elif mode == "check":
        check(sys.argv[2], sys.argv[3])
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
