"""Временные копии для сверки номенклатуры. Боевой warehouse.db не открывается."""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session


def make_item(db: DatabaseManager, name: str, code: str) -> tuple[int, int]:
    item_id = int(db.add_item(name, code, "шт", "qty", category="лётное снаряжение"))
    variant_id = int(db.add_variant(item_id, "Без размера", code, "qty"))
    return item_id, variant_id


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-nom-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_id = int(db.add_unit("Цех сверки"))
        _plain_id, plain_variant = make_item(db, "Пустая куртка", "4400000201")
        order_id = int(db.add_work_order("НР-1", unit_id, "", "не реализован"))
        db.add_work_order_item(order_id, plain_variant, 1)
        _stock_id, stock_variant = make_item(db, "Складская куртка", "4400000202")
        db.post_operation(
            [{"variant_id": stock_variant, "item_type": "qty", "qty": 2, "category": 1}],
            "IN",
            unit_id,
            "Приход остатка",
            doc_date="2024-06-01",
        )
        _hist_id, hist_variant = make_item(db, "Журнальная куртка", "4400000203")
        db.post_operation(
            [{"variant_id": hist_variant, "item_type": "qty", "qty": 1, "category": 1}],
            "IN",
            unit_id,
            "Приход журнала",
            doc_date="2024-06-01",
        )
        db.post_operation(
            [{"variant_id": hist_variant, "item_type": "qty", "qty": 1}],
            "OUT",
            unit_id,
            "Расход журнала",
            doc_date="2024-06-02",
        )
        row_id, _row_base = make_item(db, "Ряд размеров", "4400000204")
        sized = int(db.add_variant(row_id, "48", "4400000248", "qty"))
        db.post_operation(
            [{"variant_id": sized, "item_type": "qty", "qty": 1, "category": 1}],
            "IN",
            unit_id,
            "Приход размера",
            doc_date="2024-06-01",
        )
        db.post_operation(
            [{"variant_id": sized, "item_type": "qty", "qty": 1}],
            "OUT",
            unit_id,
            "Расход размера",
            doc_date="2024-06-02",
        )
        make_item(db, "Занятый номер", "4400000205")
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
            if op == "createItem":
                item_id = int(
                    db.add_item(
                        step["name"],
                        step["baseCode"],
                        step["uom"],
                        step["itemType"],
                        category=step["category"],
                    )
                )
                db.add_variant(item_id, "Без размера", step["baseCode"], step["itemType"])
            elif op == "updateItem":
                item_id = _item_id(db, step["baseCode"])
                db.update_item(
                    item_id,
                    step["name"],
                    step["baseCode"],
                    step["uom"],
                    step["itemType"],
                    category=step["category"],
                )
            elif op == "updateVariant":
                variant_id = _variant_id(db, step["fullCode"])
                db.update_variant(variant_id, step["sizeName"], step["nextFullCode"])
            elif op == "addVariant":
                item_id = _item_id(db, step["baseCode"])
                item_type = db.get_item(item_id)["type"]
                db.add_variant(item_id, step["sizeName"], step["fullCode"], item_type)
            elif op == "deleteItem":
                db.delete_item(_item_id(db, step["baseCode"]))
            elif op == "deleteVariant":
                db.delete_variant(_variant_id(db, step["fullCode"]))
            else:
                return "ERROR"
    except ValueError as error:
        text = str(error)
        if "остаток" in text:
            return "STOCK"
        if "Недостаточно прав" in text:
            return "DENIED"
        return "ERROR"
    except sqlite3.IntegrityError:
        return "DUPLICATE"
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


def _variant_id(db: DatabaseManager, full_code: str) -> int:
    row = db.conn.execute(
        "SELECT id FROM variants WHERE full_code = ? AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 1",
        (full_code,),
    ).fetchone()
    if row is None:
        raise ValueError("missing variant")
    return int(row["id"])


def dump(file_path: str, out_path: str) -> None:
    conn = sqlite3.connect(file_path)
    try:
        payload = {
            "items": _rows(conn, "items"),
            "variants": _rows(conn, "variants"),
            "journal": _rows(conn, "journal"),
            "person_issues": _rows(conn, "person_issues"),
            "stock_qty": _rows(conn, "stock_qty", "variant_id, category"),
            "stock_serial": _rows(conn, "stock_serial"),
            "work_order_items": _rows(conn, "work_order_items"),
            "audit": _rows(conn, "audit_log", "id", skip=("ts", "actor")),
            "flags": _rows(conn, "_init_flags", "name"),
        }
    finally:
        conn.close()
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def _rows(conn: sqlite3.Connection, table: str, order: str | None = None, skip: tuple[str, ...] = ()) -> list:
    columns = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    columns = [name for name in columns if name not in skip]
    if order is None:
        order = "id" if "id" in columns else columns[0]
    query = f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}"
    return [list(row) for row in conn.execute(query)]


def apply_file(db_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    db = DatabaseManager(db_path)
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
