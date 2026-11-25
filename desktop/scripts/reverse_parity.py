"""Временные копии для сверки отмены проводки. Боевой warehouse.db не открывается."""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session

LOAD_SQL = """
SELECT
    j.id AS id,
    j.variant_id AS variant_id,
    j.op_type AS op_type,
    i.type AS item_type,
    j.quantity AS quantity,
    j.factory_sn AS factory_sn,
    j.manufacture_year AS manufacture_year,
    j.qty_cat1 AS qty_cat1,
    j.qty_cat2 AS qty_cat2,
    j.work_order_id AS work_order_id
FROM journal j
JOIN variants v ON j.variant_id = v.id
JOIN items i ON i.id = v.item_id
"""
ORDER_SQL = "ORDER BY date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date)) DESC, j.id DESC"


def make_item(db: DatabaseManager, name: str, code: str, item_type: str) -> int:
    item_id = int(db.add_item(name, code, "шт", item_type, category="лётное снаряжение"))
    return int(db.add_variant(item_id, "Без размера", code, item_type))


def mark(db: DatabaseManager, posting_id: str, token: str) -> None:
    db.conn.execute("UPDATE journal SET posting_id = ? WHERE posting_id = ?", (token, posting_id))
    db.conn.commit()


def post(db: DatabaseManager, basket: list, op_type: str, unit_id: int, doc_name: str, token: str, **kwargs) -> None:
    posting_id = db.post_operation(basket, op_type, unit_id, doc_name, doc_date="2024-06-01", **kwargs)
    mark(db, posting_id, token)


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-rev-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_id = int(db.add_unit("Цех отмены"))
        qty_a = make_item(db, "Приход общий А", "4400000501", "qty")
        qty_b = make_item(db, "Приход общий Б", "4400000502", "qty")
        qty_split = make_item(db, "Расход с долями", "4400000503", "qty")
        qty_old = make_item(db, "Старый расход", "4400000504", "qty")
        qty_person = make_item(db, "Старый приход", "4400000505", "qty")
        sn_out = make_item(db, "Серийный расход", "4400000506", "serial")
        sn_cat2 = make_item(db, "Серийный б у", "4400000507", "serial")
        sn_in = make_item(db, "Серийный приход", "4400000508", "serial")
        sn_already = make_item(db, "Серийный повтор", "4400000509", "serial")
        qty_mix = make_item(db, "Смешанное количество", "4400000510", "qty")
        sn_mix = make_item(db, "Смешанный номер", "4400000511", "serial")
        qty_none = make_item(db, "Пустой остаток", "4400000512", "qty")
        qty_order = make_item(db, "Нарядная куртка", "4400000513", "qty")
        qty_old_a = make_item(db, "Строка без проводки", "4400000514", "qty")
        qty_old_b = make_item(db, "Сосед без проводки", "4400000515", "qty")

        post(db, [{"variant_id": qty_a, "item_type": "qty", "qty": 2, "category": 1}], "IN", unit_id, "Д-ОБЩ", "p-in-a")
        post(db, [{"variant_id": qty_b, "item_type": "qty", "qty": 4, "category": 1}], "IN", unit_id, "Д-ОБЩ", "p-in-b")
        post(db, [{"variant_id": qty_split, "item_type": "qty", "qty": 2, "category": 1}], "IN", unit_id, "Д-ДОЛИ-1", "p-split-in1")
        post(db, [{"variant_id": qty_split, "item_type": "qty", "qty": 2, "category": 2}], "IN", unit_id, "Д-ДОЛИ-2", "p-split-in2")
        post(db, [{"variant_id": qty_split, "item_type": "qty", "qty": 3}], "OUT", unit_id, "Д-ДОЛИ", "p-out-split")
        post(db, [{"variant_id": qty_old, "item_type": "qty", "qty": 5, "category": 1}], "IN", unit_id, "Д-СТАРЫЙ-П", "p-old-in")
        post(db, [{"variant_id": qty_old, "item_type": "qty", "qty": 3}], "OUT", unit_id, "Д-СТАРЫЙ", "p-out-old")
        db.conn.execute(
            "UPDATE journal SET qty_cat1 = NULL, qty_cat2 = NULL WHERE posting_id = ? AND op_type = 'OUT'",
            ("p-out-old",),
        )
        db.conn.commit()
        post(db, [{"variant_id": qty_person, "item_type": "qty", "qty": 2, "category": 2}], "IN", unit_id, "Д-ЛС", "p-in-person")
        db.conn.execute(
            "UPDATE journal SET qty_cat1 = NULL, qty_cat2 = NULL WHERE posting_id = ?",
            ("p-in-person",),
        )
        db.conn.commit()
        person_row = db.conn.execute(
            "SELECT id, variant_id FROM journal WHERE posting_id = ?",
            ("p-in-person",),
        ).fetchone()
        person_id = int(
            db.add_person(
                {
                    "last_name": "Сверка",
                    "first_name": "Отмена",
                    "supply_norm": "44",
                    "status": "active",
                }
            )
        )
        db.conn.execute(
            """
            INSERT INTO person_issues(
                person_id, variant_id, qty, factory_sn, issue_date, doc_name, op_type, journal_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (person_id, person_row["variant_id"], 2, None, "2024-06-01", "Д-ЛС", "RETURN", person_row["id"]),
        )
        db.conn.commit()
        post(
            db,
            [{"variant_id": sn_out, "item_type": "serial", "sn": "СН-ВЫД", "manufacture_year": 2020, "category": 1}],
            "IN",
            unit_id,
            "Д-СН-П",
            "p-sn-out-in",
        )
        post(db, [{"variant_id": sn_out, "item_type": "serial", "sn": "СН-ВЫД"}], "OUT", unit_id, "Д-СН", "p-sn-out")
        post(
            db,
            [{"variant_id": sn_cat2, "item_type": "serial", "sn": "СН-БУ", "manufacture_year": 2018, "category": 2}],
            "IN",
            unit_id,
            "Д-БУ-П",
            "p-sn-cat2-in",
        )
        post(db, [{"variant_id": sn_cat2, "item_type": "serial", "sn": "СН-БУ"}], "OUT", unit_id, "Д-БУ", "p-sn-cat2")
        post(
            db,
            [{"variant_id": sn_in, "item_type": "serial", "sn": "СН-ПРИХ", "manufacture_year": 2022, "category": 1}],
            "IN",
            unit_id,
            "Д-ПРИХ",
            "p-sn-in",
        )
        post(
            db,
            [{"variant_id": sn_already, "item_type": "serial", "sn": "СН-УЖЕ", "manufacture_year": 2019, "category": 1}],
            "IN",
            unit_id,
            "Д-УЖЕ-П",
            "p-sn-already-in",
        )
        post(db, [{"variant_id": sn_already, "item_type": "serial", "sn": "СН-УЖЕ"}], "OUT", unit_id, "Д-УЖЕ", "p-sn-already")
        db.conn.execute(
            "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
            (sn_already, "СН-УЖЕ", 2019, 1),
        )
        db.conn.commit()
        mix_posting = db.post_operation(
            [
                {"variant_id": qty_mix, "item_type": "qty", "qty": 1, "category": 1},
                {"variant_id": sn_mix, "item_type": "serial", "sn": "СН-НЕТ", "manufacture_year": 2021, "category": 1},
            ],
            "IN",
            unit_id,
            "Д-НЕТ",
            doc_date="2024-06-01",
        )
        mark(db, mix_posting, "p-sn-missing")
        db.conn.execute("DELETE FROM stock_serial WHERE variant_id = ? AND factory_sn = ?", (sn_mix, "СН-НЕТ"))
        db.conn.commit()
        post(db, [{"variant_id": qty_none, "item_type": "qty", "qty": 3, "category": 1}], "IN", unit_id, "Д-ПУСТО", "p-no-stock")
        db.conn.execute("DELETE FROM stock_qty WHERE variant_id = ?", (qty_none,))
        db.conn.commit()
        order_id = int(db.add_work_order("НР-ОТМ", unit_id, "", "не реализован"))
        db.add_work_order_item(order_id, qty_order, 2)
        post(db, [{"variant_id": qty_order, "item_type": "qty", "qty": 2, "category": 1}], "IN", unit_id, "Д-НАР-П", "p-wo-in")
        post(
            db,
            [{"variant_id": qty_order, "item_type": "qty", "qty": 2}],
            "OUT",
            unit_id,
            "Д-НАР",
            "p-wo",
            work_order_id=order_id,
        )
        post(db, [{"variant_id": qty_old_a, "item_type": "qty", "qty": 1, "category": 1}], "IN", unit_id, "Д-ПУСТО-1", "p-legacy-a")
        post(db, [{"variant_id": qty_old_b, "item_type": "qty", "qty": 1, "category": 1}], "IN", unit_id, "Д-ПУСТО-2", "p-legacy-b")
        db.conn.execute(
            "UPDATE journal SET posting_id = '' WHERE posting_id IN ('p-legacy-a', 'p-legacy-b')"
        )
        db.conn.commit()
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


def load_rows(db: DatabaseManager, posting_id: str | None, journal_id: int | None) -> list:
    if posting_id:
        return db.conn.execute(
            f"{LOAD_SQL} WHERE TRIM(COALESCE(j.posting_id, '')) = ? {ORDER_SQL}",
            (posting_id,),
        ).fetchall()
    if journal_id is None:
        return []
    return db.conn.execute(
        f"{LOAD_SQL} WHERE j.id = ? AND TRIM(COALESCE(j.posting_id, '')) = '' {ORDER_SQL}",
        (journal_id,),
    ).fetchall()


def apply_command(db: DatabaseManager, command: dict) -> str:
    role = command.get("role")
    clear_session()
    if role == "учёт":
        set_session("klad", ROLE_WRITE)
    elif role == "просмотр":
        set_session("view", ROLE_READ)
    posting_id = (command.get("postingId") or "").strip()
    journal_id = command.get("journalId")
    if not posting_id and journal_id is None and command.get("journalDoc"):
        found = db.conn.execute(
            """
            SELECT id FROM journal
            WHERE doc_name = ? AND TRIM(COALESCE(posting_id, '')) = ''
            ORDER BY id LIMIT 1
            """,
            (command["journalDoc"],),
        ).fetchone()
        journal_id = int(found["id"]) if found else None
    try:
        db.reverse_operation(load_rows(db, posting_id or None, journal_id))
    except ValueError as error:
        text = str(error)
        if "уже на складе" in text:
            return "ALREADY"
        if "не найден на складе" in text:
            return "MISSING"
        if text.startswith("Нет остатка категории"):
            return "NOSTOCK"
        if "Недостаточно прав" in text:
            return "DENIED"
        return "ERROR"
    finally:
        clear_session()
    return "OK"


def dump(file_path: str, out_path: str) -> None:
    conn = sqlite3.connect(file_path)
    try:
        payload = {
            "journal": _rows(conn, "journal"),
            "stock_qty": _rows(conn, "stock_qty", "variant_id, category"),
            "stock_serial": _rows(conn, "stock_serial"),
            "person_issues": _rows(conn, "person_issues"),
            "personnel": _rows(conn, "personnel"),
            "work_orders": _rows(conn, "work_orders"),
            "work_order_items": _rows(conn, "work_order_items"),
            "audit": _audit(conn),
            "flags": _rows(conn, "_init_flags", "name"),
        }
    finally:
        conn.close()
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def _audit(conn: sqlite3.Connection) -> list:
    return [[row[0], row[1]] for row in conn.execute("SELECT action, entity_id FROM audit_log ORDER BY id")]


def _rows(conn: sqlite3.Connection, table: str, order: str | None = None) -> list:
    columns = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    if order is None:
        order = "id" if "id" in columns else columns[0]
    query = f"SELECT {', '.join(columns)} FROM {table} ORDER BY {order}"
    return [list(row) for row in conn.execute(query)]


def _open_keeping_journal_identity(db_path: str) -> DatabaseManager:
    """Повторное открытие выдаёт posting_id старым строкам. Для сверки отмены возвращаем как было."""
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
