"""Сверка импорта серийных остатков из Excel. Боевой warehouse.db не открывается."""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session
from import_stock_from_excel import import_stock_rows, read_excel

DOC = "Импорт остатков"
SERIAL = "1000000001"
QTY = "1000000002"


def save_book(path: Path, rows: list) -> None:
    book = Workbook()
    sheet = book.active
    for row in rows:
        sheet.append(row)
    book.save(path)


def prepare() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-stock-imp-"))
    db_path = folder / "base.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(db_path))
    try:
        unit_id = db.add_unit("Цех")
        serial_id = db.add_item("Куртка", SERIAL, "шт", "serial", "лётное снаряжение")
        db.add_variant(serial_id, "без размера", SERIAL, "serial")
        qty_id = db.add_item("Ведро", QTY, "шт", "qty", "лётное снаряжение")
        db.add_variant(qty_id, "без размера", QTY, "qty")
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    (folder / "meta.json").write_text(
        json.dumps({"unitId": unit_id, "docName": DOC}, ensure_ascii=False),
        encoding="utf-8",
    )
    header = ["Номенклатурный номер", "Наименование", "Ед. изм.", "Заводской номер", "Год выпуска"]
    save_book(
        folder / "stock.xlsx",
        [
            header,
            [SERIAL, "Другое имя", "шт", "SN-1", 2024],
            [SERIAL, "Куртка", "шт", "", 2024],
            [QTY, "Ведро", "шт", "SN-2", 2024],
            ["0000000000", "Нет в справочнике", "шт", "SN-3", 2024],
            [SERIAL, "Куртка", "шт", "SN-1", 2024],
            [SERIAL, "Куртка", "шт", "SN-4", None],
            ["", "Без номера", "шт", "SN-X", 2024],
            [SERIAL, "Куртка", "шт", "SN-5", 2020],
        ],
    )
    save_book(folder / "header.xlsx", [header])
    Workbook().save(folder / "empty.xlsx")
    (folder / "bad.bin").write_bytes(b"not-xlsx")
    print(folder)


def projection(path: Path):
    conn = sqlite3.connect(path)
    try:
        serials = conn.execute(
            """
            SELECT v.full_code, s.factory_sn, s.manufacture_year, s.category
            FROM stock_serial s
            JOIN variants v ON v.id = s.variant_id
            ORDER BY v.full_code, s.factory_sn
            """
        ).fetchall()
        journal = conn.execute(
            """
            SELECT j.op_type, j.doc_name, j.doc_date, j.factory_sn, j.manufacture_year,
                   j.quantity, j.qty_cat1, j.qty_cat2, j.unit_id
            FROM journal j
            WHERE j.factory_sn IS NOT NULL AND TRIM(j.factory_sn) != ''
            ORDER BY j.factory_sn, j.id
            """
        ).fetchall()
    finally:
        conn.close()
    return serials, journal


def same(left, right) -> bool:
    if len(left) != len(right):
        print(f"ROW {min(len(left), len(right)) + 1}")
        return False
    for index, pair in enumerate(zip(left, right)):
        if pair[0] != pair[1]:
            print(f"ROW {index + 1}")
            return False
    return True


def screen_message(accepted: int, skipped: int, read_errors: list[str], messages: list[str], empty: bool) -> str:
    if empty:
        head = "Нет строк для импорта."
        if not read_errors:
            return head
        return head + "\n" + "\n".join(read_errors[:12])
    lines = [f"Принято {accepted}, пропущено {skipped}."]
    extra = list(read_errors) + list(messages)
    lines.extend(extra[:12])
    if len(extra) > 12:
        lines.append("Остальные строки смотрите в журнале приложения.")
    return "\n".join(lines)


def apply_books(source: Path, books: list[Path], unit_id: int, doc_name: str):
    folder = Path(tempfile.mkdtemp(prefix="lto-stock-py-"))
    target = folder / "py.db"
    shutil.copy(source, target)
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(target))
    try:
        last = (0, 0, [], [], True)
        for book in books:
            rows, read_errors = read_excel(book, skip_header=True)
            if not rows:
                last = (0, 0, [str(item) for item in read_errors], [], True)
                continue
            accepted, skipped, messages = import_stock_rows(db, rows, unit_id=unit_id, doc_name=doc_name)
            last = (accepted, skipped, [str(item) for item in read_errors], [str(item) for item in messages], False)
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    return target, last


def compare() -> int:
    source = Path(sys.argv[2])
    node = Path(sys.argv[3])
    report_path = Path(sys.argv[4])
    meta = json.loads((source.parent / "meta.json").read_text(encoding="utf-8"))
    books = [Path(item) for item in sys.argv[5:]]
    target, last = apply_books(source, books, int(meta["unitId"]), str(meta["docName"]))
    try:
        accepted, skipped, read_errors, messages, empty = last
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if report.get("accepted") != accepted or report.get("skipped") != skipped or bool(report.get("empty")) != empty:
            print("COUNT")
            return 1
        got_read = report.get("readErrors") or []
        got_messages = report.get("messages") or []
        if got_read != read_errors:
            print(f"ERROR {min(len(got_read), len(read_errors)) + 1}")
            return 1
        if got_messages != messages:
            print(f"WARN {min(len(got_messages), len(messages)) + 1}")
            return 1
        if report.get("message") != screen_message(accepted, skipped, read_errors, messages, empty):
            print("MSG")
            return 1
        left = projection(node)
        right = projection(target)
        if not same(left[0], right[0]) or not same(left[1], right[1]):
            return 1
    finally:
        shutil.rmtree(target.parent, ignore_errors=True)
    print("OK")
    return 0


def unchanged() -> int:
    left = projection(Path(sys.argv[3]))
    right = projection(Path(sys.argv[2]))
    if same(left[0], right[0]) and same(left[1], right[1]):
        print("OK")
        return 0
    return 1


def main() -> int:
    command = sys.argv[1]
    if command == "prepare":
        prepare()
        return 0
    if command == "compare":
        return compare()
    if command == "unchanged":
        return unchanged()
    print("FAIL")
    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception:
        print("FAIL")
        raise SystemExit(1)
