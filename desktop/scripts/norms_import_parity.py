"""Сверка импорта норм из Excel. Боевой warehouse.db не открывается."""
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
HEADER = [
    "Наименование \nматериальных \nсредств",
    "Номенклатурный \nномер",
    "Единица измерения",
    "Количество",
    "Жаркий климат",
    "Умеренный климат",
    "Холодный климат",
    "Особо холодный климат",
]


def save_book(path: Path, sheets: list[tuple[str, list[list]]]) -> None:
    book = Workbook()
    first = True
    for name, rows in sheets:
        sheet = book.active if first else book.create_sheet()
        first = False
        sheet.title = name
        for row in rows:
            sheet.append(row)
    book.save(path)


def prepare() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-norm-imp-"))
    db_path = folder / "base.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(db_path))
    try:
        first = int(db.add_item("Позиция раз", "4400001001", "шт", "qty", category=FLIGHT))
        db.add_variant(first, "Без размера", "4400001001", "qty")
        second = int(db.add_item("Позиция два", "4400001002", "шт", "qty", category=FLIGHT))
        db.add_variant(second, "Без размера", "4400001002", "qty")
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    save_book(
        folder / "norm.xlsx",
        [
            (
                "Лист1",
                [
                    HEADER,
                    ["Позиция раз", "4400001001", "шт", 1, 3, 4, 0, 5],
                    ["Позиция два", "4400001002", "шт", "2,5", 1.5, None, None, None],
                    ["Нет в списке", "4400001999", "шт", 1, 2, 2, 2, 2],
                    ["Без номера", "б/н", "шт", 1, 1, 1, 1, 1],
                ],
            )
        ],
    )
    save_book(
        folder / "summary.xlsx",
        [
            (
                "Сводная карточка ИТС",
                [
                    [
                        "Наименование",
                        "Номенклатурный номер",
                        "Жаркий климат",
                        "Умеренный климат",
                        "Холодный климат",
                        "Особо холодный климат",
                    ],
                    ["Позиция два", "4400001002", None, 2, None, None],
                ],
            )
        ],
    )
    save_book(
        folder / "list-45.xlsx",
        [
            (
                "Данные",
                [
                    HEADER,
                    ["Позиция раз", "4400001001", "шт", 1, None, 6, None, None],
                ],
            )
        ],
    )
    save_book(
        folder / "create.xlsx",
        [
            (
                "Лист1",
                [
                    HEADER,
                    ["Новая позиция", "4400001003", "пар", 1, 2, None, None, None],
                ],
            )
        ],
    )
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
            ORDER BY name, base_code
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
        norms = conn.execute(
            """
            SELECT i.base_code, sn.supply_norm, sn.climate, sn.quantity, sn.wear_years
            FROM supply_norms sn
            JOIN items i ON i.id = sn.item_id
            ORDER BY sn.supply_norm, i.base_code, sn.climate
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
    return items, variants, norms, stock


def close(left, right) -> bool:
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return abs(float(left) - float(right)) < 1e-9
    return left == right


def same(label: str, left, right) -> bool:
    if len(left) != len(right):
        print(f"{label} {min(len(left), len(right)) + 1}")
        return False
    for index, pair in enumerate(zip(left, right)):
        if len(pair[0]) != len(pair[1]) or any(not close(a, b) for a, b in zip(pair[0], pair[1])):
            print(f"{label} {index + 1}")
            return False
    return True


def dumps_match(left: Path, right: Path) -> bool:
    actual = projection(left)
    expected = projection(right)
    labels = ("ITEMS", "VARIANTS", "NORMS", "STOCK")
    return all(same(label, actual[index], expected[index]) for index, label in enumerate(labels))


def build_message(count: int, errors: list[str]) -> str:
    message = f"Импортировано записей норм: {count}."
    if errors:
        tail = "\n\u2026" if len(errors) > 10 else ""
        message += f"\n\nПропущено (нет в номенклатуре): {len(errors)}.\n" + "\n".join(errors[:10]) + tail
    return message


def import_copy(source: Path, book: Path, supply_norm: str, create_items: bool, times: int):
    folder = Path(tempfile.mkdtemp(prefix="lto-norm-py-"))
    target = folder / "py.db"
    shutil.copy(source, target)
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(target))
    try:
        last = (0, [])
        for _ in range(times):
            last = db.import_norms_from_excel(
                str(book),
                supply_norm=supply_norm or None,
                create_items=create_items,
            )
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    return target, last


def compare() -> int:
    source = Path(sys.argv[2])
    node = Path(sys.argv[3])
    book = Path(sys.argv[4])
    supply_norm = sys.argv[5]
    create_items = sys.argv[6] == "1"
    times = int(sys.argv[7])
    report_path = Path(sys.argv[8])
    target, last = import_copy(source, book, supply_norm, create_items, times)
    try:
        count, errors = last
        errors = [str(error) for error in errors]
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if report.get("count") != count:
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
        if report.get("message") != build_message(count, errors):
            print("MSG")
            return 1
        if not dumps_match(node, target):
            return 1
    finally:
        shutil.rmtree(target.parent, ignore_errors=True)
    print("OK")
    return 0


def unchanged() -> int:
    if dumps_match(Path(sys.argv[3]), Path(sys.argv[2])):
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
