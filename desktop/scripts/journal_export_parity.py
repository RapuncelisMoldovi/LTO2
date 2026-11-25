"""Сверка выгрузки журнала в Excel. Боевой warehouse.db не открывается."""
import json
import sqlite3
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import JOURNAL_EXPORT_ROW_LIMIT, ROLE_WRITE, DatabaseManager, clear_session, set_session

HEADERS = [
    "Дата",
    "Операция",
    "Документ",
    "Наряд",
    "Название",
    "Размер",
    "Кол-во",
    "Год выпуска",
    "Подразделение",
]


def _finish(db: DatabaseManager, file_path: Path) -> None:
    db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.close()
    clear_session()
    print(file_path)


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-journal-xlsx-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_a = int(db.add_unit("Цех-А"))
        unit_b = int(db.add_unit("Цех-Б"))
        item_qty = int(db.add_item("Куртка выгрузки", "4400000901", "шт", "qty", category="лётное снаряжение"))
        variant_qty = int(db.add_variant(item_qty, "Без размера", "4400000901", "qty"))
        item_serial = int(db.add_item("Шлем выгрузки", "4400000902", "шт", "serial", category="лётное снаряжение"))
        variant_serial = int(db.add_variant(item_serial, "Без размера", "4400000902", "serial"))
        order_id = int(db.add_work_order("НР-1", unit_a, "", "не реализован"))
        db.post_operation(
            [{"variant_id": variant_qty, "item_type": "qty", "qty": 4, "category": 1}],
            "IN",
            unit_a,
            "Д-1",
            work_order_id=order_id,
            doc_date="2024-06-01",
        )
        db.post_operation(
            [{"variant_id": variant_qty, "item_type": "qty", "qty": 1, "category": 1}],
            "OUT",
            unit_b,
            "Д-3",
            doc_date="2024-06-03",
        )
        db.post_operation(
            [{"variant_id": variant_qty, "item_type": "qty", "qty": 1, "category": 1}],
            "OUT",
            unit_a,
            "Д-старый",
            doc_date="2023-01-15",
        )
        db.conn.execute(
            """
            INSERT INTO journal (
                date, op_type, variant_id, quantity, factory_sn, manufacture_year,
                unit_id, doc_name, posting_id, doc_date
            ) VALUES (?, 'OUT', ?, NULL, 'СН-1', 2019, ?, '=1+1', 'p-serial', '2024-06-02')
            """,
            ("2024-06-02 12:00:00", variant_serial, unit_a),
        )
        db.conn.commit()
    finally:
        _finish(db, file_path)


def baseline_limit() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-journal-limit-"))
    file_path = folder / "limit.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        unit_id = int(db.add_unit("Цех-лимит"))
        item_id = int(db.add_item("Строка лимита", "4400000903", "шт", "qty", category="лётное снаряжение"))
        variant_id = int(db.add_variant(item_id, "Без размера", "4400000903", "qty"))
        start = date(2020, 1, 1)
        rows = []
        for index in range(JOURNAL_EXPORT_ROW_LIMIT + 1):
            day = (start + timedelta(days=index)).isoformat()
            rows.append((f"{day} 08:00:00", "IN", variant_id, 1, unit_id, f"D{index}", "batch", day, 1, 0))
        db.conn.executemany(
            """
            INSERT INTO journal (
                date, op_type, variant_id, quantity, unit_id, doc_name, posting_id, doc_date, qty_cat1, qty_cat2
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )
        db.conn.commit()
    finally:
        _finish(db, file_path)


def _text(value) -> str:
    return "" if value is None else str(value)


def _expected(file_path: str, command: dict) -> list[list]:
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        date_from = command.get("dateFrom") or None
        date_to = command.get("dateTo") or None
        unit_id = command.get("unitId")
        rows = db.get_journal_view(
            limit=JOURNAL_EXPORT_ROW_LIMIT,
            date_from=date_from,
            date_to=date_to,
            unit_id=unit_id,
        )
        grid = [HEADERS]
        for row in rows:
            doc = _text(row["doc_date"]).strip()
            day = doc[:10] if doc else _text(row["date"])[:10]
            quantity = row["quantity"]
            if quantity is None:
                quantity = 1 if row["factory_sn"] else 0
            year = "" if row["manufacture_year"] is None else int(row["manufacture_year"])
            grid.append(
                [
                    day,
                    "Приход" if row["op_type"] == "IN" else "Выдача",
                    row["doc_name"] or "",
                    (row["work_order_no"] or "").strip(),
                    row["item_name"] or "",
                    row["size_name"] or "",
                    int(quantity),
                    year,
                    row["unit_name"] or "",
                ]
            )
        return grid
    finally:
        db.close()
        clear_session()


def _cell(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def compare(file_path: str, book_path: str, command_path: str) -> None:
    import openpyxl

    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    expected = _expected(file_path, command)
    book = openpyxl.load_workbook(book_path, data_only=False)
    sheet = book.active
    if sheet.title != "Журнал операций":
        print("SHEET")
        raise SystemExit(1)
    actual = []
    saw_text_formula = False
    for cells in sheet.iter_rows(min_col=1, max_col=len(HEADERS)):
        if all(cell.value is None for cell in cells):
            continue
        line = []
        for cell in cells:
            if cell.data_type == "f":
                print("FORMULA")
                raise SystemExit(1)
            value = _cell(cell.value)
            if isinstance(value, str) and value.startswith("="):
                saw_text_formula = cell.data_type in ("s", "inlineStr")
            line.append(value)
        actual.append(line)
    if len(actual) != len(expected):
        print(f"ROWS {len(actual)} {len(expected)}")
        raise SystemExit(1)
    for index, (left, right) in enumerate(zip(actual, expected)):
        if list(left) != list(right):
            print(f"ROW {index + 1}")
            raise SystemExit(1)
    if any(isinstance(cell, str) and cell.startswith("=") for row in expected for cell in row) and not saw_text_formula:
        print("FORMULA")
        raise SystemExit(1)
    print("OK")


def main() -> None:
    mode = sys.argv[1]
    if mode == "baseline":
        baseline()
    elif mode == "baseline-limit":
        baseline_limit()
    elif mode == "compare":
        compare(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
