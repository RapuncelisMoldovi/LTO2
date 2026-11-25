"""Временные копии для сверки подразделений, норм и части. Боевой warehouse.db не открывается."""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import (
    ROLE_READ,
    ROLE_WRITE,
    DatabaseManager,
    clear_session,
    normalize_climate,
    normalize_supply_norm,
    set_session,
)

EMPTY_NAME = "Наименование не может быть пустым."


def make_item(db: DatabaseManager, name: str, code: str) -> tuple[int, int]:
    item_id = int(db.add_item(name, code, "шт", "qty", category="лётное снаряжение"))
    variant_id = int(db.add_variant(item_id, "Без размера", code, "qty"))
    return item_id, variant_id


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-dir-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        item_id, variant_id = make_item(db, "Куртка нормы", "4400000401")
        unit_id = int(db.add_unit("Цех журнала"))
        db.post_operation(
            [{"variant_id": variant_id, "item_type": "qty", "qty": 1, "category": 1}],
            "IN",
            unit_id,
            "Приход цеха",
            doc_date="2024-06-01",
        )
        db.set_supply_norm("45", item_id, "умеренный", 2, 3)
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


def apply_command(db: DatabaseManager, command: dict) -> str:
    role = command.get("role")
    clear_session()
    if role == "учёт":
        set_session("klad", ROLE_WRITE)
    elif role == "просмотр":
        set_session("view", ROLE_READ)
    try:
        for step in command["steps"]:
            op = step["op"]
            if op == "addUnit":
                name = step.get("name") or ""
                if not str(name).strip():
                    raise ValueError(EMPTY_NAME)
                db.add_unit(name)
            elif op == "deleteUnit":
                unit_id = db.find_unit_id(step["name"])
                if unit_id is None:
                    raise ValueError("Подразделение не найдено.")
                db.delete_unit(unit_id)
            elif op == "setNorm":
                db.set_supply_norm(
                    step["supplyNorm"],
                    _item_id(db, step["baseCode"]),
                    step["climate"],
                    int(step["quantity"]),
                    step.get("wearYears"),
                )
            elif op == "deleteNorm":
                db.delete_supply_norm(_norm_id(db, step["baseCode"], step["supplyNorm"], step["climate"]))
            elif op == "savePart":
                db.set_setting("unit_number", str(step.get("unitNumber") or "").strip())
                db.set_setting("unit_climate", normalize_climate(step.get("climate")))
            else:
                return "ERROR"
    except ValueError as error:
        text = str(error)
        if text == EMPTY_NAME:
            return "EMPTY"
        if "системное" in text:
            return "PROTECTED"
        if "Недостаточно прав" in text:
            return "DENIED"
        return "ERROR"
    except sqlite3.IntegrityError as error:
        text = str(error).lower()
        if "unique" in text:
            return "DUPLICATE"
        return "USED"
    finally:
        clear_session()
    return "OK"


def _item_id(db: DatabaseManager, base_code: str) -> int:
    row = db.conn.execute(
        "SELECT id FROM items WHERE base_code = ? AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 1",
        (base_code,),
    ).fetchone()
    if row is None:
        raise ValueError("missing item")
    return int(row["id"])


def _norm_id(db: DatabaseManager, base_code: str, supply_norm: str, climate: str) -> int:
    row = db.conn.execute(
        """
        SELECT sn.id AS id
        FROM supply_norms sn
        JOIN items i ON i.id = sn.item_id
        WHERE i.base_code = ? AND sn.supply_norm = ? AND sn.climate = ?
        ORDER BY sn.id LIMIT 1
        """,
        (base_code, normalize_supply_norm(supply_norm), normalize_climate(climate)),
    ).fetchone()
    if row is None:
        raise ValueError("missing norm")
    return int(row["id"])


def dump(file_path: str, out_path: str) -> None:
    conn = sqlite3.connect(file_path)
    try:
        payload = {
            "units": _rows(conn, "units"),
            "items": _rows(conn, "items"),
            "supply_norms": _rows(conn, "supply_norms"),
            "app_settings": _rows(conn, "app_settings", "key"),
            "journal": _rows(conn, "journal"),
            "work_orders": _rows(conn, "work_orders"),
            "audit": _audit(conn),
            "flags": _rows(conn, "_init_flags", "name"),
        }
    finally:
        conn.close()
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def _audit(conn: sqlite3.Connection) -> list:
    return [
        [row[0], row[1]]
        for row in conn.execute("SELECT action, entity_id FROM audit_log ORDER BY id")
    ]


def _rows(conn: sqlite3.Connection, table: str, order: str | None = None) -> list:
    columns = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    if order is None:
        order = "id" if "id" in columns else columns[0]
    query = f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}"
    return [list(row) for row in conn.execute(query)]


def _open_without_extra_unit_id(db_path: str) -> DatabaseManager:
    """Повторное открытие тратит номер AUTOINCREMENT на уже существующий склад. Возвращаем его."""
    conn = sqlite3.connect(db_path)
    try:
        before = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'units'").fetchone()
        count = conn.execute("SELECT COUNT(*) FROM units").fetchone()[0]
    finally:
        conn.close()
    db = DatabaseManager(db_path)
    after = db.conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'units'").fetchone()
    after_count = db.conn.execute("SELECT COUNT(*) FROM units").fetchone()[0]
    if before and after and after_count == count and int(after[0]) == int(before[0]) + 1:
        db.conn.execute("UPDATE sqlite_sequence SET seq = ? WHERE name = 'units'", (int(before[0]),))
        db.conn.commit()
    return db


def apply_file(db_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    db = _open_without_extra_unit_id(db_path)
    try:
        token = apply_command(db, command)
    finally:
        db.close()
    print(token)


def main() -> None:
    mode = sys.argv[1]
    if mode == "baseline":
        baseline()
    elif mode == "apply":
        apply_file(sys.argv[2], sys.argv[3])
    elif mode == "dump":
        dump(sys.argv[2], sys.argv[3])
    elif mode == "copy":
        source = Path(sys.argv[2])
        target = Path(sys.argv[3])
        shutil.copy2(source, target)
        print(target)
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
