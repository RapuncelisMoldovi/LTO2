"""Сверка импорта номенклатуры из Excel. Боевой warehouse.db не открывается."""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session

FLIGHT = "лётное снаряжение"
PARACHUTE = "парашютно-десантное"
MARK = "не удалось добавить изделие \u2014 "


def text_cell(sheet, row: int, column: int, value: str):
    cell = sheet.cell(row, column, value)
    if value.startswith("="):
        cell.data_type = "s"
    return cell


def save_flight(path: Path) -> None:
    book = Workbook()
    sheet = book.active
    sheet.append(["Наименование", "Размер", "Н/Н", "Ед. изм.", "Тип"])
    sheet.append(["Якорь", "Без размера", "4400000702", "шт", "sn"])
    sheet.append(["Ботинки", "н/н (базовый)", "4400000701", "шт", None])
    sheet.append(["Ботинки", "48", "4400000748", "шт", "sn"])
    sheet.append(["Ботинки", "50", "4400000750", "шт", None])
    formula_row = sheet.max_row + 1
    text_cell(sheet, formula_row, 1, "=1+1")
    sheet.cell(formula_row, 2, "Без размера")
    sheet.cell(formula_row, 3, "4400000703")
    sheet.cell(formula_row, 4, "шт")
    number_row = formula_row + 1
    sheet.cell(number_row, 1, "Номер")
    sheet.cell(number_row, 2, "н/н (базовый)")
    sheet.cell(number_row, 3, 4400000610)
    sheet.cell(number_row, 4, "шт")
    book.save(path)


def save_warn(path: Path) -> None:
    book = Workbook()
    sheet = book.active
    sheet.append(["Альфа", "48", "4400000902", "шт", None])
    sheet.append(["Бета", "Без размера", "", "шт", None])
    sheet.append(["Гамма", "Без размера", "4400000901", "шт", None])
    sheet.append(["Гамма", "52", "4400000901", "шт", None])
    book.save(path)


def save_pdi(path: Path) -> None:
    book = Workbook()
    sheet = book.active
    sheet.append(["Наименование", "Н/Н", "Ед. изм.", "Тип"])
    sheet.append(["Стропа", "4400000801", "шт", None])
    sheet.append(["Купол", "4400000802", "шт", "SN"])
    sheet.append(["Ранец", "4400000803", None, "без"])
    sheet.append(["Петля", "", "шт", None])
    book.save(path)


def save_dup(path: Path) -> None:
    book = Workbook()
    sheet = book.active
    sheet.append(["Повтор", "4400000601", "шт", None])
    book.save(path)


def prepare() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-nom-imp-"))
    db_path = folder / "base.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(db_path))
    try:
        item_id = int(db.add_item("Запас", "4400000601", "шт", "qty", category=FLIGHT))
        db.add_variant(item_id, "Без размера", "4400000601", "qty")
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    save_flight(folder / "flight.xlsx")
    save_warn(folder / "warn.xlsx")
    save_pdi(folder / "pdi.xlsx")
    save_dup(folder / "dup.xlsx")
    Workbook().save(folder / "empty.xlsx")
    (folder / "bad.bin").write_bytes(b"not-xlsx")
    print(folder)


def projection(path: Path):
    conn = sqlite3.connect(path)
    try:
        items = conn.execute(
            """
            SELECT name, base_code, uom, type, category, COALESCE(archived, 0)
            FROM items
            ORDER BY name, base_code, category, type
            """
        ).fetchall()
        variants = conn.execute(
            """
            SELECT i.name, v.size_name, v.full_code, COALESCE(v.archived, 0)
            FROM variants v
            JOIN items i ON i.id = v.item_id
            ORDER BY i.name, v.full_code, v.size_name
            """
        ).fetchall()
        stock = conn.execute(
            """
            SELECT v.full_code, sq.category, sq.quantity
            FROM stock_qty sq
            JOIN variants v ON v.id = sq.variant_id
            ORDER BY v.full_code, sq.category
            """
        ).fetchall()
    finally:
        conn.close()
    return items, variants, stock


def same(label: str, left, right) -> bool:
    if len(left) != len(right):
        print(f"{label} {min(len(left), len(right)) + 1}")
        return False
    for index, pair in enumerate(zip(left, right)):
        if pair[0] != pair[1]:
            print(f"{label} {index + 1}")
            return False
    return True


def dumps_match(left: Path, right: Path) -> bool:
    actual = projection(left)
    expected = projection(right)
    return (
        same("ITEMS", actual[0], expected[0])
        and same("VARIANTS", actual[1], expected[1])
        and same("STOCK", actual[2], expected[2])
    )


def normalize(error: str) -> str:
    if MARK in error:
        head = error.split(MARK, 1)[0]
        return head + MARK + "такое наименование уже есть."
    return error


def build_message(items: int, variants: int, errors: list[str]) -> str:
    if items == 0 and variants == 0 and not errors:
        return "В файле нет данных для импорта."
    if errors and items == 0 and variants == 0:
        tail = "\n\u2026" if len(errors) > 15 else ""
        return "Импорт не выполнен.\n\n" + "\n".join(errors[:15]) + tail
    message = f"Импортировано: {items} изделий, {variants} вариантов."
    if errors:
        tail = "\n\u2026" if len(errors) > 10 else ""
        message += "\n\nПредупреждения:\n" + "\n".join(errors[:10]) + tail
    return message


def import_copy(source: Path, book: Path, category: str, times: int):
    folder = Path(tempfile.mkdtemp(prefix="lto-nom-py-"))
    target = folder / "py.db"
    shutil.copy(source, target)
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(target))
    try:
        last = (0, 0, [])
        for _ in range(times):
            last = db.import_nomenclature_from_excel(str(book), category=category or None)
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    return target, last


def compare() -> int:
    source = Path(sys.argv[2])
    node = Path(sys.argv[3])
    book = Path(sys.argv[4])
    category = sys.argv[5]
    times = int(sys.argv[6])
    report_path = Path(sys.argv[7])
    target, last = import_copy(source, book, category, times)
    try:
        items, variants, errors = last
        errors = [normalize(str(error)) for error in errors]
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if report.get("items") != items or report.get("variants") != variants:
            print("COUNT")
            return 1
        got = report.get("errors") or []
        if len(got) != len(errors):
            print(f"ERROR {min(len(got), len(errors)) + 1}")
            return 1
        for index, pair in enumerate(zip(got, errors)):
            if pair[0] != pair[1]:
                print(f"ERROR {index + 1}")
                return 1
        if report.get("message") != build_message(items, variants, errors):
            print("MSG")
            return 1
        if not dumps_match(node, target):
            return 1
    finally:
        shutil.rmtree(target.parent, ignore_errors=True)
    print("OK")
    return 0


def unchanged() -> int:
    source = Path(sys.argv[2])
    node = Path(sys.argv[3])
    if dumps_match(node, source):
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
    except Exception as error:
        print("FAIL")
        print(type(error).__name__, file=sys.stderr)
        raise SystemExit(1)
