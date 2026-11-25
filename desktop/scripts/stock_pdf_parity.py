"""Сверка выгрузки остатков в PDF. Боевой warehouse.db не открывается."""
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session
from stock_export_parity import _finish, _seed

SIZE_HEADERS = ["  Размер", "Н/Н (полный)", "Новое", "Б/у", "Ед. изм."]
A4_SHORT = 595.28
A4_LONG = 841.89


def _text(value) -> str:
    return "" if value is None else str(value)


def _norm(value) -> str:
    return "".join(_text(value).split())


def baseline(with_stock: bool) -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-stock-pdf-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        _seed(db, with_stock)
        if with_stock:
            row = db.conn.execute("SELECT id FROM items WHERE base_code = ?", ("4400000801",)).fetchone()
            db.add_variant(int(row["id"]), "48", "440000080148", "qty")
    except Exception:
        db.conn.rollback()
        raise
    finally:
        _finish(db, file_path)


def _lines(db: DatabaseManager) -> tuple[list[list[str]], list[str]]:
    lines: list[list[str]] = []
    shown = set()
    for row in db.get_stock_view():
        shown.add(row["item_id"])
        lines.append(
            [
                row["base_code"] or "",
                row["item_name"] or "",
                str(int(row["stock_cat1"] or 0)),
                str(int(row["stock_cat2"] or 0)),
                row["uom"] or "",
            ]
        )
        details = db.get_item_stock_details(row["item_id"])
        if details:
            lines.append(SIZE_HEADERS)
            for detail in details:
                lines.append(
                    [
                        f"  {detail['size_name']}",
                        detail["full_code"] or "",
                        str(int(detail["stock_cat1"] or 0)),
                        str(int(detail["stock_cat2"] or 0)),
                        detail["uom"] or "",
                    ]
                )
    hidden = [
        item["name"]
        for item in db.conn.execute("SELECT id, name FROM items")
        if item["id"] not in shown
    ]
    return lines, hidden


def _page_text(page) -> str:
    textpage = page.get_textpage()
    try:
        if hasattr(textpage, "get_text_bounded"):
            return textpage.get_text_bounded() or ""
        return textpage.get_text_range() or ""
    finally:
        textpage.close()


def compare(file_path: str, book_path: str) -> None:
    import pypdfium2 as pdfium

    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        lines, hidden = _lines(db)
    finally:
        db.close()
        clear_session()

    pdf = pdfium.PdfDocument(book_path)
    try:
        if len(pdf) < 1:
            print("PAGE")
            raise SystemExit(1)
        pages = []
        for index in range(len(pdf)):
            page = pdf[index]
            width, height = page.get_size()
            if abs(width - A4_SHORT) > 1.5 or abs(height - A4_LONG) > 1.5:
                print("PAGE")
                raise SystemExit(1)
            pages.append(_page_text(page))
            page.close()
    finally:
        pdf.close()

    blob = _norm("\n".join(pages))
    if "Остаткинаскладе" not in blob:
        print("TITLE")
        raise SystemExit(1)
    today = datetime.now().strftime("%d.%m.%Y")
    stamp = re.search(rf"Сформировано:{re.escape(today)}(\d{{2}}:\d{{2}})", blob)
    if not stamp:
        print("STAMP")
        raise SystemExit(1)
    cursor = stamp.end()
    for index, line in enumerate(lines):
        for cell in line:
            token = _norm(cell)
            if not token:
                continue
            found = blob.find(token, cursor)
            if found < 0:
                print(f"ROW {index + 1}")
                raise SystemExit(1)
            cursor = found + len(token)
    expected = {_norm(cell) for line in lines for cell in line}
    expected.discard("")
    for name in hidden:
        token = _norm(name)
        if not token or token in expected or any(token in other for other in expected):
            continue
        if token in blob:
            print("ROWS")
            raise SystemExit(1)
    print("OK")


def main() -> None:
    command = sys.argv[1]
    if command == "baseline":
        baseline(True)
        return
    if command == "baseline-empty":
        baseline(False)
        return
    if command == "compare":
        compare(sys.argv[2], sys.argv[3])
        return
    raise SystemExit(1)


if __name__ == "__main__":
    main()
