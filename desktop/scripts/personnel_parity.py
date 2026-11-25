"""Временные копии для сверки личного состава. Боевой warehouse.db не открывается."""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session

UNIT = "Цех состава"
DAY = "2024-06-01"
KEYS = {"p1": "П1", "p2": "П2", "p3": "П3"}
REQUIRED = (
    ("rank", "Воинское звание"),
    ("lastName", "Фамилия"),
    ("firstName", "Имя"),
    ("patronymic", "Отчество"),
    ("subdivision", "Подразделение"),
    ("orderEnroll", "Приказ о зачислении"),
)


def make_item(db: DatabaseManager, name: str, code: str, item_type: str) -> int:
    item_id = int(db.add_item(name, code, "шт", item_type, category="лётное снаряжение"))
    return int(db.add_variant(item_id, "Без размера", code, item_type))


def add_human(db: DatabaseManager, last_name: str, subdivision: str) -> int:
    return int(
        db.add_person(
            {
                "rank": "р",
                "last_name": last_name,
                "first_name": "Н",
                "patronymic": "О",
                "subdivision": subdivision,
                "supply_norm": "44",
                "order_enroll": "1",
            }
        )
    )


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-person-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_id = int(db.add_unit(UNIT))
        qty_split = make_item(db, "Доли выдачи", "4400000701", "qty")
        qty_hold = make_item(db, "Остаток на руках", "4400000702", "qty")
        sn_item = make_item(db, "Серийный человек", "4400000703", "serial")
        sn_stock = make_item(db, "Серийный склад", "4400000704", "serial")
        qty_short = make_item(db, "Мало на складе", "4400000705", "qty")
        qty_order = make_item(db, "Наряд человеку", "4400000706", "qty")
        db.post_operation(
            [{"variant_id": qty_split, "item_type": "qty", "qty": 5, "category": 1}],
            "IN", unit_id, "Д-Д1", doc_date=DAY,
        )
        db.post_operation(
            [{"variant_id": qty_split, "item_type": "qty", "qty": 3, "category": 2}],
            "IN", unit_id, "Д-Д2", doc_date=DAY,
        )
        db.post_operation(
            [{"variant_id": qty_hold, "item_type": "qty", "qty": 10, "category": 1}],
            "IN", unit_id, "Д-Р", doc_date=DAY,
        )
        db.post_operation(
            [{"variant_id": qty_short, "item_type": "qty", "qty": 1, "category": 1}],
            "IN", unit_id, "Д-М", doc_date=DAY,
        )
        db.post_operation(
            [{"variant_id": qty_order, "item_type": "qty", "qty": 2, "category": 1}],
            "IN", unit_id, "Д-Н", doc_date=DAY,
        )
        db.post_operation(
            [
                {"variant_id": sn_item, "item_type": "serial", "sn": "СН-ГОД", "manufacture_year": 2019, "category": 1},
                {"variant_id": sn_item, "item_type": "serial", "sn": "СН-СКЛ", "manufacture_year": 2018, "category": 1},
            ],
            "IN", unit_id, "Д-С", doc_date=DAY,
        )
        db.post_operation(
            [{"variant_id": sn_stock, "item_type": "serial", "sn": "СН-НОВ", "manufacture_year": 2021, "category": 1}],
            "IN", unit_id, "Д-НВ", doc_date=DAY,
        )
        person = add_human(db, "П1", UNIT)
        add_human(db, "П2", UNIT)
        add_human(db, "П3", "Вне списка")
        db.issue_to_person(
            person,
            [{"variant_id": qty_hold, "item_type": "qty", "qty": 5}],
            "Д-РУК",
            unit_id,
            doc_date=DAY,
        )
        db.issue_to_person(
            person,
            [
                {"variant_id": sn_item, "item_type": "serial", "sn": "СН-ГОД"},
                {"variant_id": sn_item, "item_type": "serial", "sn": "СН-СКЛ"},
            ],
            "Д-СН",
            unit_id,
            doc_date=DAY,
        )
        db.conn.execute(
            "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
            (sn_item, "СН-СКЛ", 2018, 1),
        )
        db.conn.commit()
        order_id = int(db.add_work_order("НР-ЛС", unit_id, "", "не реализован"))
        db.add_work_order_item(order_id, qty_order, 2)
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


def _person_id(db: DatabaseManager, key: str) -> int | None:
    name = KEYS.get(key or "")
    if not name:
        return None
    row = db.conn.execute(
        "SELECT id FROM personnel WHERE last_name = ? ORDER BY id LIMIT 1",
        (name,),
    ).fetchone()
    return int(row["id"]) if row else None


def _variant(db: DatabaseManager, full_code: str):
    return db.conn.execute(
        """
        SELECT v.id AS id, i.type AS item_type
        FROM variants v JOIN items i ON i.id = v.item_id
        WHERE v.full_code = ?
        ORDER BY v.id LIMIT 1
        """,
        (full_code,),
    ).fetchone()


def _unit_id(db: DatabaseManager, name: str | None) -> int | None:
    if name is None or not str(name).strip():
        return None
    row = db.conn.execute("SELECT id FROM units WHERE name = ?", (str(name).strip(),)).fetchone()
    return int(row["id"]) if row else None


def _card_unit(db: DatabaseManager, person_id: int) -> int | None | str:
    person = db.get_person(person_id)
    if person is None:
        return "UNIT"
    subdiv = (person["subdivision"] or "").strip()
    if not subdiv:
        return None
    unit_id = db.find_unit_id(subdiv)
    if unit_id is None:
        return "UNIT"
    return unit_id


def _basket(db: DatabaseManager, lines: list, *, with_year: bool) -> list | str:
    basket = []
    for line in lines:
        variant = _variant(db, line["fullCode"])
        if variant is None:
            return "ERROR"
        if line.get("sn"):
            pos = {"variant_id": int(variant["id"]), "item_type": "serial", "sn": line["sn"]}
            if with_year:
                pos["manufacture_year"] = db.get_last_serial_year(int(variant["id"]), line["sn"])
            basket.append(pos)
        else:
            basket.append(
                {"variant_id": int(variant["id"]), "item_type": "qty", "qty": int(line["qty"])}
            )
    return basket


def _person_payload(raw: dict) -> dict:
    return {
        "rank": raw.get("rank") or "",
        "last_name": raw.get("lastName") or "",
        "first_name": raw.get("firstName") or "",
        "patronymic": raw.get("patronymic") or "",
        "subdivision": raw.get("subdivision") or "",
        "supply_norm": raw.get("supplyNorm") or "",
        "order_enroll": raw.get("orderEnroll") or "",
        "order_exclude": raw.get("orderExclude") or "",
        "certificate": raw.get("certificate") or "",
        "height": raw.get("height"),
        "neck": raw.get("neck"),
        "chest": raw.get("chest"),
        "headwear": raw.get("headwear") or "",
        "footwear": raw.get("footwear") or "",
        "clothing_size": raw.get("clothingSize") or "",
    }


def _fail(error: Exception) -> str:
    if isinstance(error, ValueError):
        text = str(error)
        if "Недостаточно на складе" in text:
            return "SHORT"
        if "не найден на складе" in text:
            return "MISSING"
        if "числится меньше" in text:
            return "OVER"
        if "не числится" in text:
            return "NOTHELD"
        if "несколько раз" in text:
            return "DUP"
        if "уже на складе" in text:
            return "ONSTOCK"
        if "Дата документа" in text:
            return "DATE"
        if "Недостаточно прав" in text:
            return "DENIED"
        if "На руках есть имущество" in text:
            return "ARCHIVE"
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
        if op == "add":
            person = step.get("person") or {}
            if any(not str(person.get(key) or "").strip() for key, _title in REQUIRED):
                return "REQUIRED"
            db.conn.commit()
            db.add_person(_person_payload(person))
            return "OK"
        if op == "update":
            person_id = _person_id(db, step.get("personKey"))
            person = step.get("person") or {}
            if person_id is None:
                return "ERROR"
            if any(not str(person.get(key) or "").strip() for key, _title in REQUIRED):
                return "REQUIRED"
            db.conn.commit()
            db.update_person(person_id, _person_payload(person))
            return "OK"
        if op == "status":
            person_id = _person_id(db, step.get("personKey"))
            if person_id is None:
                return "ERROR"
            db.conn.commit()
            db.set_person_status(person_id, step.get("status") or "", step.get("orderExclude"))
            return "OK"
        if op == "archive":
            person_id = _person_id(db, step.get("personKey"))
            if person_id is None:
                return "ERROR"
            db.conn.commit()
            db.delete_person(person_id)
            return "OK"
        if op in ("issue", "issueCard", "return", "post"):
            doc_name = str(step.get("docName") or "").strip()
            lines = step.get("lines") or []
            if op == "issueCard":
                person_id = _person_id(db, step.get("personKey"))
                if person_id is None:
                    return "ERROR"
                if not doc_name:
                    return "DOC"
                if len(lines) == 0:
                    return "EMPTY"
                unit_id = _card_unit(db, person_id)
                if unit_id == "UNIT":
                    return "UNIT"
            elif op == "return":
                person_id = _person_id(db, step.get("personKey"))
                if person_id is None:
                    return "ERROR"
                if not doc_name:
                    return "DOC"
                if len(lines) == 0:
                    return "PICK"
                unit_id = _card_unit(db, person_id)
                if unit_id == "UNIT":
                    return "UNIT"
            elif op == "issue":
                person_id = _person_id(db, step.get("personKey"))
                if person_id is None:
                    return "ERROR"
                if not doc_name:
                    return "DOC"
                if len(lines) == 0:
                    return "EMPTY"
                unit_id = _unit_id(db, step.get("unitName"))
            else:
                person_id = None
                if not doc_name:
                    return "DOC"
                if len(lines) == 0:
                    return "EMPTY"
                unit_id = _unit_id(db, step.get("unitName"))
                if unit_id is None:
                    return "UNIT"
            basket = _basket(db, lines, with_year=op == "return")
            if isinstance(basket, str):
                return basket
            order_id = None
            if step.get("workOrderNo"):
                order = db.conn.execute(
                    "SELECT id FROM work_orders WHERE order_no = ? ORDER BY id LIMIT 1",
                    (step["workOrderNo"],),
                ).fetchone()
                if order is None:
                    return "ERROR"
                order_id = int(order["id"])
            db.conn.commit()
            if op == "post":
                db.post_operation(basket, "OUT", int(unit_id), doc_name, doc_date=step.get("docDate") or "")
            elif op == "return":
                db.return_from_person(person_id, basket, doc_name, unit_id, doc_date=step.get("docDate") or "")
            else:
                db.issue_to_person(
                    person_id,
                    basket,
                    doc_name,
                    unit_id,
                    doc_date=step.get("docDate") or "",
                    work_order_id=order_id,
                )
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
            "work_orders": _without(conn, "work_orders", "created_at"),
            "work_order_items": _rows(conn, "work_order_items", "id"),
            "personnel": _without(conn, "personnel", "created_at"),
            "person_issues": _issues(conn),
            "units": _rows(conn, "units", "id"),
            "audit": [[row[0], row[1]] for row in conn.execute("SELECT action, entity_id FROM audit_log ORDER BY id")],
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
        FROM journal ORDER BY id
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


def _issues(conn: sqlite3.Connection) -> list:
    rows = conn.execute(
        """
        SELECT person_id, variant_id, qty, factory_sn, doc_name, op_type, journal_id, issue_date
        FROM person_issues ORDER BY id
        """
    ).fetchall()
    return [
        [
            row["person_id"],
            row["variant_id"],
            row["qty"],
            row["factory_sn"],
            row["doc_name"],
            row["op_type"],
            row["journal_id"],
            (row["issue_date"] or "")[:10],
        ]
        for row in rows
    ]


def _without(conn: sqlite3.Connection, table: str, skip: str) -> list:
    columns = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    columns = [name for name in columns if name != skip]
    query = f"SELECT {', '.join(columns)} FROM {table} ORDER BY id"
    return [list(row) for row in conn.execute(query)]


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
