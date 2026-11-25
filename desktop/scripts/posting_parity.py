"""Временные копии для сверки проведения и нарядов. Боевой warehouse.db не открывается."""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session

UNIT = "Цех проведения"
DAY = "2024-06-01"


def make_item(db: DatabaseManager, name: str, code: str, item_type: str) -> int:
    item_id = int(db.add_item(name, code, "шт", item_type, category="лётное снаряжение"))
    return int(db.add_variant(item_id, "Без размера", code, item_type))


def post(db: DatabaseManager, basket: list, op_type: str, unit_id: int, doc_name: str, **kwargs) -> None:
    db.post_operation(basket, op_type, unit_id, doc_name, doc_date=DAY, **kwargs)


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-post-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_id = int(db.add_unit(UNIT))
        qty_main = make_item(db, "Приход общий", "4400000601", "qty")
        qty_short = make_item(db, "Короткий остаток", "4400000602", "qty")
        sn_main = make_item(db, "Серийный основной", "4400000603", "serial")
        make_item(db, "Серийный пустой", "4400000604", "serial")
        qty_mix = make_item(db, "Смешанная корзина", "4400000605", "qty")
        qty_order = make_item(db, "Нарядная выдача", "4400000606", "qty")
        qty_split = make_item(db, "Расход по долям", "4400000607", "qty")

        post(db, [{"variant_id": qty_main, "item_type": "qty", "qty": 5, "category": 1}], "IN", unit_id, "Д-ОСНОВА-1")
        post(db, [{"variant_id": qty_main, "item_type": "qty", "qty": 3, "category": 2}], "IN", unit_id, "Д-ОСНОВА-2")
        post(db, [{"variant_id": qty_short, "item_type": "qty", "qty": 1, "category": 1}], "IN", unit_id, "Д-МАЛО-П")
        post(
            db,
            [{"variant_id": sn_main, "item_type": "serial", "sn": "СН-ПАРА", "manufacture_year": 2019, "category": 1}],
            "IN",
            unit_id,
            "Д-ПАРА",
        )
        post(db, [{"variant_id": qty_mix, "item_type": "qty", "qty": 4, "category": 1}], "IN", unit_id, "Д-СМЕСЬ")
        post(db, [{"variant_id": qty_order, "item_type": "qty", "qty": 2, "category": 1}], "IN", unit_id, "Д-НАР-П")
        post(db, [{"variant_id": qty_split, "item_type": "qty", "qty": 5, "category": 1}], "IN", unit_id, "Д-ДОЛИ-1")
        post(db, [{"variant_id": qty_split, "item_type": "qty", "qty": 3, "category": 2}], "IN", unit_id, "Д-ДОЛИ-2")

        free_id = int(db.add_work_order("НР-СВОБ", unit_id, "свободный", "не реализован"))
        db.add_work_order_item(free_id, qty_main, 1)
        issue_id = int(db.add_work_order("НР-ВЫД", unit_id, "выдача", "не реализован"))
        db.add_work_order_item(issue_id, qty_order, 2)
        linked_id = int(db.add_work_order("НР-ЖУРН", unit_id, "журнал", "не реализован"))
        db.add_work_order_item(linked_id, qty_main, 1)
        post(
            db,
            [{"variant_id": qty_main, "item_type": "qty", "qty": 1, "category": 1}],
            "IN",
            unit_id,
            "Д-ЖУРН",
            work_order_id=linked_id,
        )
        db.add_work_order("НР-ПРАВ", unit_id, "правка", "не реализован")
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


def _open_keeping_journal_identity(db_path: str) -> DatabaseManager:
    conn = sqlite3.connect(db_path)
    try:
        saved = conn.execute("SELECT id, posting_id, doc_date FROM journal ORDER BY id").fetchall()
    finally:
        conn.close()
    db = DatabaseManager(db_path)
    for row_id, posting_id, doc_date in saved:
        db.conn.execute(
            "UPDATE journal SET posting_id = ?, doc_date = ? WHERE id = ?",
            (posting_id, doc_date, row_id),
        )
    db.conn.commit()
    return db


def _unit_id(db: DatabaseManager, name: str | None) -> int | None | str:
    if name is None or not str(name).strip():
        return None
    row = db.conn.execute("SELECT id FROM units WHERE name = ?", (str(name).strip(),)).fetchone()
    if not row:
        return "UNIT"
    return int(row["id"])


def _variant(db: DatabaseManager, full_code: str):
    return db.conn.execute(
        """
        SELECT v.id AS id, i.type AS item_type
        FROM variants v
        JOIN items i ON i.id = v.item_id
        WHERE v.full_code = ?
        ORDER BY v.id
        LIMIT 1
        """,
        (full_code,),
    ).fetchone()


def _order(db: DatabaseManager, order_no: str):
    return db.conn.execute(
        "SELECT id, status FROM work_orders WHERE order_no = ? ORDER BY id LIMIT 1",
        (order_no,),
    ).fetchone()


def _fail(error: Exception) -> str:
    if isinstance(error, ValueError):
        text = str(error)
        if "Недостаточно на складе" in text:
            return "SHORT"
        if "не найден на складе" in text:
            return "MISSING"
        if "Дата документа" in text:
            return "DATE"
        if "Недостаточно прав" in text:
            return "DENIED"
        return "ERROR"
    if isinstance(error, sqlite3.IntegrityError):
        text = str(error).lower()
        if "unique" in text:
            return "DUPLICATE"
        if "foreign key" in text:
            return "LINKED"
        return "ERROR"
    return "ERROR"


def apply_step(db: DatabaseManager, step: dict) -> str:
    db.conn.commit()
    op = step.get("op")
    try:
        if op == "post":
            doc_name = str(step.get("docName") or "").strip()
            if not doc_name:
                return "DOC"
            unit_id = _unit_id(db, step.get("unitName"))
            if unit_id == "UNIT" or unit_id is None:
                return "UNIT"
            raw_lines = step.get("lines") or []
            if len(raw_lines) == 0:
                return "EMPTY"
            basket = []
            for line in raw_lines:
                variant = _variant(db, line["fullCode"])
                if variant is None:
                    return "ERROR"
                if line.get("sn"):
                    basket.append(
                        {
                            "variant_id": int(variant["id"]),
                            "item_type": "serial",
                            "sn": line["sn"],
                            "manufacture_year": line.get("manufactureYear"),
                            "category": line.get("category", 1),
                        }
                    )
                else:
                    basket.append(
                        {
                            "variant_id": int(variant["id"]),
                            "item_type": "qty",
                            "qty": int(line["qty"]),
                            "category": line.get("category", 1),
                        }
                    )
            order_id = None
            if step.get("workOrderNo"):
                order = _order(db, step["workOrderNo"])
                if order is None:
                    return "ERROR"
                order_id = int(order["id"])
            db.conn.commit()
            db.post_operation(
                basket,
                step.get("opType") or "IN",
                int(unit_id),
                doc_name,
                work_order_id=order_id,
                doc_date=step.get("docDate") or "",
            )
            return "OK"
        if op == "addOrder":
            number = str(step.get("orderNo") or "").strip()
            if not number:
                return "ORDER"
            unit_id = _unit_id(db, step.get("unitName"))
            if unit_id == "UNIT":
                return "UNIT"
            db.conn.commit()
            db.add_work_order(number, unit_id, str(step.get("description") or ""), "не реализован")
            return "OK"
        if op == "updateOrder":
            number = str(step.get("nextNo") or "").strip()
            if not number:
                return "ORDER"
            order = _order(db, step["orderNo"])
            if order is None:
                return "ERROR"
            unit_id = _unit_id(db, step.get("unitName"))
            if unit_id == "UNIT":
                return "UNIT"
            db.conn.commit()
            db.update_work_order(
                int(order["id"]),
                number,
                unit_id,
                str(step.get("description") or ""),
                str(order["status"]),
            )
            return "OK"
        if op == "deleteOrder":
            order = _order(db, step["orderNo"])
            if order is None:
                return "ERROR"
            db.conn.commit()
            db.delete_work_order(int(order["id"]))
            return "OK"
        if op == "addItem":
            order = _order(db, step["orderNo"])
            variant = _variant(db, step["fullCode"])
            if order is None or variant is None:
                return "ERROR"
            db.conn.commit()
            db.add_work_order_item(int(order["id"]), int(variant["id"]), int(step["quantity"]))
            return "OK"
        if op == "updateItem":
            order = _order(db, step["orderNo"])
            variant = _variant(db, step["fullCode"])
            if order is None or variant is None:
                return "ERROR"
            item = db.conn.execute(
                "SELECT id FROM work_order_items WHERE work_order_id = ? AND variant_id = ?",
                (int(order["id"]), int(variant["id"])),
            ).fetchone()
            if item is None:
                return "ERROR"
            db.conn.commit()
            db.update_work_order_item_qty(int(item["id"]), int(step["quantity"]))
            return "OK"
        if op == "deleteItem":
            order = _order(db, step["orderNo"])
            variant = _variant(db, step["fullCode"])
            if order is None or variant is None:
                return "ERROR"
            item = db.conn.execute(
                "SELECT id FROM work_order_items WHERE work_order_id = ? AND variant_id = ?",
                (int(order["id"]), int(variant["id"])),
            ).fetchone()
            if item is None:
                return "ERROR"
            db.conn.commit()
            db.delete_work_order_item(int(item["id"]))
            return "OK"
    except (ValueError, sqlite3.IntegrityError) as error:
        return _fail(error)
    except Exception:
        return "ERROR"
    return "ERROR"


def apply_command(db: DatabaseManager, command: dict) -> str:
    role = command.get("role")
    clear_session()
    if role == "учёт":
        set_session("klad", ROLE_WRITE)
    elif role == "просмотр":
        set_session("view", ROLE_READ)
    try:
        for step in command.get("steps") or []:
            token = apply_step(db, step)
            if token != "OK":
                return token
        return "OK"
    finally:
        clear_session()


def dump(file_path: str, out_path: str) -> None:
    conn = sqlite3.connect(file_path)
    conn.row_factory = sqlite3.Row
    try:
        payload = {
            "journal": _journal(conn),
            "stock_qty": _rows(conn, "stock_qty", "variant_id, category"),
            "stock_serial": _rows(conn, "stock_serial", "variant_id, factory_sn"),
            "work_orders": _work_orders(conn),
            "work_order_items": _rows(conn, "work_order_items", "id"),
            "person_issues": _rows(conn, "person_issues", "id"),
            "audit": _audit(conn),
            "flags": _rows(conn, "_init_flags", "name"),
        }
    finally:
        conn.close()
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def _journal(conn: sqlite3.Connection) -> list:
    rows = conn.execute(
        """
        SELECT doc_date, op_type, variant_id, quantity, factory_sn, manufacture_year,
               qty_cat1, qty_cat2, unit_id, doc_name, work_order_id, posting_id
        FROM journal
        ORDER BY id
        """
    ).fetchall()
    groups: dict[str, int] = {}
    nxt = 1
    out = []
    for row in rows:
        posting = row["posting_id"]
        if posting not in groups:
            groups[posting] = nxt
            nxt += 1
        out.append(
            [
                row["doc_date"],
                row["op_type"],
                row["variant_id"],
                row["quantity"],
                row["factory_sn"],
                row["manufacture_year"],
                row["qty_cat1"],
                row["qty_cat2"],
                row["unit_id"],
                row["doc_name"],
                row["work_order_id"],
                groups[posting],
            ]
        )
    return out


def _work_orders(conn: sqlite3.Connection) -> list:
    columns = [row[1] for row in conn.execute("PRAGMA table_info(work_orders)")]
    columns = [name for name in columns if name != "created_at"]
    query = f"SELECT {', '.join(columns)} FROM work_orders ORDER BY id"
    return [list(row) for row in conn.execute(query)]


def _audit(conn: sqlite3.Connection) -> list:
    return [[row[0], row[1]] for row in conn.execute("SELECT action, entity_id FROM audit_log ORDER BY id")]


def _rows(conn: sqlite3.Connection, table: str, order: str) -> list:
    columns = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    query = f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}"
    return [list(row) for row in conn.execute(query)]


def apply_file(db_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    db = _open_keeping_journal_identity(db_path)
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
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
