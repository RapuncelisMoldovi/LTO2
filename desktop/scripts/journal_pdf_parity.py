"""Сверка выгрузки журнала в PDF. Боевой warehouse.db не открывается."""
import json
import sys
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
    "Год вып.",
    "Подразделение",
]
A4_LONG = 841.89
A4_SHORT = 595.28


def _text(value) -> str:
    return "" if value is None else str(value)


def _norm(value) -> str:
    return "".join(_text(value).split())


def _title(command: dict) -> str:
    date_from = command.get("dateFrom") or ""
    date_to = command.get("dateTo") or ""
    return f"Журнал операций ({date_from} \u2014 {date_to})"


def _rows(db: DatabaseManager, command: dict, limit: int):
    unit_id = command.get("unitId")
    return db.get_journal_view(
        limit=limit,
        date_from=command.get("dateFrom") or None,
        date_to=command.get("dateTo") or None,
        unit_id=unit_id,
    )


def _grid(rows) -> list[list[str]]:
    grid = [HEADERS]
    for row in rows:
        doc = _text(row["doc_date"]).strip()
        day = doc[:10] if doc else _text(row["date"])[:10]
        quantity = row["quantity"]
        if quantity is None:
            quantity = 1 if row["factory_sn"] else 0
        year = "" if row["manufacture_year"] is None else str(int(row["manufacture_year"]))
        grid.append(
            [
                day,
                "Приход" if row["op_type"] == "IN" else "Выдача",
                row["doc_name"] or "",
                (row["work_order_no"] or "").strip(),
                row["item_name"] or "",
                row["size_name"] or "",
                str(int(quantity)),
                year,
                row["unit_name"] or "",
            ]
        )
    return grid


def _page_text(page) -> str:
    textpage = page.get_textpage()
    try:
        if hasattr(textpage, "get_text_bounded"):
            return textpage.get_text_bounded() or ""
        return textpage.get_text_range() or ""
    finally:
        textpage.close()


def compare(file_path: str, book_path: str, command_path: str) -> None:
    import pypdfium2 as pdfium

    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        expected_rows = _rows(db, command, JOURNAL_EXPORT_ROW_LIMIT)
        probe = _rows(db, command, JOURNAL_EXPORT_ROW_LIMIT + 1)
        unfiltered = db.get_journal_view(
            limit=JOURNAL_EXPORT_ROW_LIMIT + 1,
            date_from=None,
            date_to=None,
            unit_id=command.get("unitId"),
        )
        grid = _grid(expected_rows)
        expected_ids = {row["id"] for row in expected_rows}
        banned = [row for row in list(probe) + list(unfiltered) if row["id"] not in expected_ids]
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
            if abs(width - A4_LONG) > 1.5 or abs(height - A4_SHORT) > 1.5:
                print("PAGE")
                raise SystemExit(1)
            pages.append(_page_text(page))
            page.close()
        if len(expected_rows) > 40 and len(pdf) < 2:
            print("PAGE")
            raise SystemExit(1)
        if len(pdf) > 1:
            second = _norm(pages[1])
            if "Дата" not in second or _norm("Подразделение") not in second:
                print("PAGE")
                raise SystemExit(1)
    finally:
        pdf.close()

    blob = _norm("\n".join(pages))
    title = _norm(_title(command))
    title_at = blob.find(title)
    if title_at < 0:
        print("TITLE")
        raise SystemExit(1)
    cursor = title_at + len(title)
    for index, line in enumerate(grid):
        for cell in line:
            token = _norm(cell)
            if not token:
                continue
            found = blob.find(token, cursor)
            if found < 0:
                print(f"ROW {index + 1}")
                raise SystemExit(1)
            cursor = found + len(token)
    expected_tokens = {_norm(cell) for line in grid for cell in line}
    expected_tokens.discard("")
    for row in banned:
        token = _norm(row["doc_name"] or "")
        if not token or token in expected_tokens:
            continue
        if any(token in other for other in expected_tokens):
            continue
        if token in blob:
            print("ROWS")
            raise SystemExit(1)
    print("OK")


def main() -> None:
    if sys.argv[1] != "compare":
        raise SystemExit(1)
    compare(sys.argv[2], sys.argv[3], sys.argv[4])


if __name__ == "__main__":
    main()
