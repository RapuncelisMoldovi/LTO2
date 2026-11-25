"""Сверка выгрузки остатков в Excel. Боевой warehouse.db не открывается."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session

HEADERS = ["Н/Н (базовый)", "Название", "Новое", "Б/у", "Ед. изм."]


def _finish(db: DatabaseManager, file_path: Path) -> None:
    db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.close()
    clear_session()
    print(file_path)


def _seed(db: DatabaseManager, with_stock: bool) -> None:
    qty_id = int(db.add_item("Куртка склада", "4400000801", "шт", "qty", category="лётное снаряжение"))
    qty_variant = int(db.add_variant(qty_id, "Без размера", "4400000801", "qty"))
    serial_id = int(db.add_item("Шлем склада", "4400000802", "шт", "serial", category="лётное снаряжение"))
    serial_variant = int(db.add_variant(serial_id, "Без размера", "4400000802", "serial"))
    empty_id = int(db.add_item("Пустой склад", "4400000803", "шт", "qty", category="лётное снаряжение"))
    int(db.add_variant(empty_id, "Без размера", "4400000803", "qty"))
    formula_id = int(db.add_item("=1+1", "4400000804", "компл", "qty", category="парашютно-десантное"))
    formula_variant = int(db.add_variant(formula_id, "Без размера", "4400000804", "qty"))
    archived_id = int(db.add_item("Архив склада", "4400000805", "шт", "qty", category="лётное снаряжение"))
    archived_variant = int(db.add_variant(archived_id, "Без размера", "4400000805", "qty"))
    if not with_stock:
        return
    db.conn.execute("UPDATE stock_qty SET quantity = 4 WHERE variant_id = ? AND category = 1", (qty_variant,))
    db.conn.execute(
        "INSERT INTO stock_qty(variant_id, category, quantity) VALUES (?, 2, 2)",
        (qty_variant,),
    )
    db.conn.execute("UPDATE stock_qty SET quantity = 1 WHERE variant_id = ? AND category = 1", (formula_variant,))
    db.conn.execute("UPDATE stock_qty SET quantity = 3 WHERE variant_id = ? AND category = 1", (archived_variant,))
    db.conn.execute(
        "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
        (serial_variant, "СН-1", 2019, 1),
    )
    db.conn.execute(
        "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?), (?, ?, ?, ?)",
        (serial_variant, "СН-2", 2018, 2, serial_variant, "СН-3", None, 2),
    )
    db.conn.execute("UPDATE items SET archived = 1 WHERE id = ?", (archived_id,))
    db.conn.commit()


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-stock-xlsx-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        _seed(db, True)
    except Exception:
        db.conn.rollback()
        raise
    finally:
        _finish(db, file_path)


def baseline_empty() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-stock-empty-"))
    file_path = folder / "empty.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        _seed(db, False)
    except Exception:
        db.conn.rollback()
        raise
    finally:
        _finish(db, file_path)


def _expected(file_path: str) -> list[list]:
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        grid = [HEADERS]
        for row in db.get_stock_view():
            grid.append(
                [
                    row["base_code"] or "",
                    row["item_name"] or "",
                    int(row["stock_cat1"] or 0),
                    int(row["stock_cat2"] or 0),
                    row["uom"] or "",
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


def compare(file_path: str, book_path: str) -> None:
    import openpyxl

    expected = _expected(file_path)
    book = openpyxl.load_workbook(book_path, data_only=False)
    sheet = book.active
    if sheet.title != "Остатки":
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
    command = sys.argv[1]
    if command == "baseline":
        baseline()
        return
    if command == "baseline-empty":
        baseline_empty()
        return
    if command == "compare":
        compare(sys.argv[2], sys.argv[3])
        return
    raise SystemExit(1)


if __name__ == "__main__":
    main()
