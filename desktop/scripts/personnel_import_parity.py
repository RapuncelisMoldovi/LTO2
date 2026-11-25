"""Сверка импорта личного состава из Excel. Боевой warehouse.db не открывается."""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session

HEADER = [
    "Воинское звание*",
    "Фамилия*",
    "Имя*",
    "Отчество*",
    "Подразделение*",
    "Приказ о зачислении*",
    "Приказ об исключении",
    "Номер и дата справки",
    "Рост",
    "Окружность шеи",
    "Окружность груди",
    "Головной убор",
    "Обувь",
    "Размер одежды",
    "Норма снабжения*",
]


def person(rank, last, first, patronymic, unit, enroll, exclude, certificate, height, neck, chest, head, foot, cloth, norm):
    return [rank, last, first, patronymic, unit, enroll, exclude, certificate, height, neck, chest, head, foot, cloth, norm]


def save_book(path: Path, sheets: list[tuple[str, list]]) -> None:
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
    folder = Path(tempfile.mkdtemp(prefix="lto-people-imp-"))
    db_path = folder / "base.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(db_path))
    try:
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    full = person(
        "ряд",
        "Тестов",
        "Тест",
        "Тестович",
        "Цех",
        "приказ 1",
        None,
        "справка 1",
        180,
        40.5,
        96,
        "56",
        42,
        "48",
        "44",
    )
    excluded = person(
        "ряд",
        "Тестова",
        "Проверка",
        "Тестовна",
        "Цех",
        "приказ 2",
        "приказ искл",
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        "44",
    )
    other_norm = person(
        "ряд",
        "Тестов",
        "Тест",
        "Тестович",
        "Цех",
        "приказ 3",
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        "45",
    )
    incomplete = person(
        "ряд",
        "Пустой",
        "Тест",
        None,
        "Цех",
        "приказ 4",
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        "44",
    )
    save_book(
        folder / "list.xlsx",
        [("Список 44", [HEADER, full, [None] * len(HEADER), incomplete, excluded, other_norm])],
    )
    short_header = HEADER[:-1]
    save_book(
        folder / "sheet45.xlsx",
        [("Список 45", [short_header, person(
            "ряд", "Листовой", "Норм", "Нормович", "Цех", "приказ 5", None, None, None, None, None, None, None, None, None
        )[:-1]])],
    )
    changed = person(
        "старший",
        "Тестова",
        "Проверка",
        "Тестовна",
        "Цех",
        "приказ 2",
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        None,
        "44",
    )
    save_book(folder / "update.xlsx", [("Список 44", [HEADER, changed])])
    Workbook().save(folder / "empty.xlsx")
    (folder / "bad.bin").write_bytes(b"not-xlsx")
    print(folder)


def projection(path: Path):
    conn = sqlite3.connect(path)
    try:
        rows = conn.execute(
            """
            SELECT rank, last_name, first_name, patronymic, subdivision, supply_norm,
                   order_enroll, order_exclude, certificate, height, neck, chest,
                   headwear, footwear, clothing_size, status, COALESCE(archived, 0)
            FROM personnel
            ORDER BY supply_norm, last_name, first_name, patronymic
            """
        ).fetchall()
    finally:
        conn.close()
    return rows


def close(left, right) -> bool:
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return abs(float(left) - float(right)) < 1e-9
    return left == right


def same(left, right) -> bool:
    if len(left) != len(right):
        print(f"ROW {min(len(left), len(right)) + 1}")
        return False
    for index, pair in enumerate(zip(left, right)):
        if len(pair[0]) != len(pair[1]) or any(not close(a, b) for a, b in zip(pair[0], pair[1])):
            print(f"ROW {index + 1}")
            return False
    return True


def build_message(added: int, updated: int, errors: list[str]) -> str:
    if added == 0 and updated == 0 and errors:
        tail = "\n\u2026" if len(errors) > 10 else ""
        return "Импорт не выполнен.\n\n" + "\n".join(errors[:10]) + tail
    message = f"Добавлено: {added}, обновлено: {updated}."
    if errors:
        tail = "\n\u2026" if len(errors) > 10 else ""
        message += "\n\nПредупреждения:\n" + "\n".join(errors[:10]) + tail
    return message


def apply_books(source: Path, books: list[Path]):
    folder = Path(tempfile.mkdtemp(prefix="lto-people-py-"))
    target = folder / "py.db"
    shutil.copy(source, target)
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(target))
    try:
        last = (0, 0, [])
        for book in books:
            last = db.import_personnel_from_excel(str(book))
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    return target, last


def compare() -> int:
    source = Path(sys.argv[2])
    node = Path(sys.argv[3])
    report_path = Path(sys.argv[4])
    books = [Path(item) for item in sys.argv[5:]]
    target, last = apply_books(source, books)
    try:
        added, updated, errors = last
        errors = [str(error) for error in errors]
        report = json.loads(report_path.read_text(encoding="utf-8"))
        if report.get("added") != added or report.get("updated") != updated:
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
        if report.get("message") != build_message(added, updated, errors):
            print("MSG")
            return 1
        if not same(projection(node), projection(target)):
            return 1
    finally:
        shutil.rmtree(target.parent, ignore_errors=True)
    print("OK")
    return 0


def unchanged() -> int:
    if same(projection(Path(sys.argv[3])), projection(Path(sys.argv[2]))):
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
