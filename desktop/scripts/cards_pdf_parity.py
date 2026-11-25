"""Сверка выгрузки карточек личного состава в PDF. Боевой warehouse.db не открывается."""
import json
import re
import sqlite3
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session

DASH = "\u2014"
GAP = "   \u00b7   "
TITLES = {"44": "44 (лётный состав)", "45": "45 (ИТС)"}
HOLD_HEADERS = ["Н/Н", "Наименование", "Размер", "S/N", "Кол-во"]
HIST_HEADERS = ["Дата", "Операция", "Наименование", "Размер", "Кол-во / S/N", "Документ"]
A4_SHORT = 595.28
A4_LONG = 841.89


def _text(value) -> str:
    return "" if value is None else str(value)


def _norm(value) -> str:
    return "".join(_text(value).split())


def _dash(value) -> str:
    return DASH if value is None or value == "" else str(value)


def _join(parts) -> str:
    return " ".join(part for part in parts if part)


def _finish(db: DatabaseManager, file_path: Path) -> None:
    db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    db.close()
    clear_session()
    print(file_path)


def _person(db: DatabaseManager, last: str, norm: str, status: str) -> int:
    return int(
        db.add_person(
            {
                "rank": "ряд",
                "last_name": last,
                "first_name": "Имя",
                "patronymic": "Отч",
                "subdivision": "Цех",
                "supply_norm": norm,
                "order_enroll": "пр-1",
                "order_exclude": "" if status == "active" else "пр-иск",
                "certificate": "справка-1" if last.endswith("А") else "",
                "height": 180 if last.endswith("А") else None,
                "neck": None,
                "chest": 96 if last.endswith("А") else None,
                "headwear": "",
                "footwear": "42" if last.endswith("А") else "",
                "clothing_size": "",
                "status": status,
            }
        )
    )


def baseline(kind: str) -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-cards-pdf-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        if kind == "archived":
            archived = _person(db, "Карта-Г", "44", "active")
            db.conn.execute("UPDATE personnel SET archived = 1 WHERE id = ?", (archived,))
            db.conn.commit()
        elif kind == "plain":
            _person(db, "Карта-П", "44", "active")
        else:
            unit_id = int(db.add_unit("Цех-карт"))
            qty_item = int(db.add_item("Куртка карты", "4400000701", "шт", "qty", category="лётное снаряжение"))
            qty_variant = int(db.add_variant(qty_item, "Без размера", "4400000701", "qty"))
            serial_item = int(db.add_item("Шлем карты", "4400000702", "шт", "serial", category="лётное снаряжение"))
            serial_variant = int(db.add_variant(serial_item, "Без размера", "4400000702", "serial"))
            db.post_operation(
                [{"variant_id": qty_variant, "item_type": "qty", "qty": 4, "category": 1}],
                "IN",
                unit_id,
                "Д-П",
                doc_date="2024-06-01",
            )
            db.post_operation(
                [{"variant_id": serial_variant, "item_type": "serial", "sn": "СН-К1", "manufacture_year": 2019, "category": 1}],
                "IN",
                unit_id,
                "Д-С",
                doc_date="2024-06-01",
            )
            first = _person(db, "Карта-А", "44", "active")
            _person(db, "Карта-Б", "45", "active")
            _person(db, "Карта-В", "44", "excluded")
            archived = _person(db, "Карта-Г", "44", "active")
            db.issue_to_person(first, [{"variant_id": qty_variant, "item_type": "qty", "qty": 2}], "Д-К", unit_id, doc_date="2024-06-02")
            db.issue_to_person(
                first,
                [{"variant_id": serial_variant, "item_type": "serial", "sn": "СН-К1"}],
                "Д-СН",
                unit_id,
                doc_date="2024-06-02",
            )
            db.return_from_person(first, [{"variant_id": qty_variant, "item_type": "qty", "qty": 1}], "Д-СД", unit_id, doc_date="2024-06-03")
            db.return_from_person(
                first,
                [{"variant_id": serial_variant, "item_type": "serial", "sn": "СН-К1"}],
                "Д-СД2",
                unit_id,
                doc_date="2024-06-03",
            )
            db.conn.execute("UPDATE personnel SET archived = 1 WHERE id = ?", (archived,))
            db.conn.commit()
            db.set_setting("unit_number", "12345")
            db.set_setting("unit_climate", "холодный")
    except Exception:
        db.conn.rollback()
        raise
    finally:
        _finish(db, file_path)


def active_ids(file_path: str) -> None:
    conn = sqlite3.connect(file_path)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            "SELECT id FROM personnel WHERE status = 'active' AND COALESCE(archived, 0) = 0 ORDER BY id"
        ).fetchall()
    finally:
        conn.close()
    print(",".join(str(row["id"]) for row in rows[:2]))


def _people(db: DatabaseManager, command: dict):
    if command.get("scope") == "all":
        return list(db.get_personnel())
    wanted = [int(item) for item in command.get("ids") or []]
    people = []
    for person_id in wanted:
        person = db.get_person(person_id)
        if person:
            people.append(person)
    return people


def _blocks(db: DatabaseManager, person) -> list[list[str]]:
    unit = db.get_setting("unit_number", "")
    climate = db.get_setting("unit_climate", "")
    fio = _join([person["last_name"], person["first_name"], person["patronymic"]])
    norm = TITLES.get(person["supply_norm"], person["supply_norm"] or "")
    lines = [["КАРТОЧКА"], ["УЧЁТА МАТЕРИАЛЬНЫХ ЦЕННОСТЕЙ"]]
    if unit:
        lines.append([f"Войсковая часть {unit}"])
    lines.append([f"Структурное подразделение: {person['subdivision'] or DASH}"])
    lines.append([_join([person["rank"], fio])])
    lines.append([f"Приказ о зачислении на обеспечение: {person['order_enroll'] or DASH}"])
    lines.append([f"Приказ об исключении с обеспечения: {person['order_exclude'] or DASH}"])
    lines.append([f"Справка: {person['certificate'] or DASH}"])
    lines.append([f"Норма снабжения: {norm}{GAP + 'климатический пояс: ' + climate if climate else ''}"])
    height = DASH if person["height"] is None else str(int(person["height"]))
    lines.append(
        [
            f"Рост: {height}{GAP}окружность шеи: {_dash(person['neck'])}{GAP}"
            f"окружность груди: {_dash(person['chest'])}{GAP}гол. убор: {person['headwear'] or DASH}{GAP}"
            f"обувь: {person['footwear'] or DASH}{GAP}одежда: {person['clothing_size'] or DASH}"
        ]
    )
    lines.append(["На руках:"])
    lines.append(HOLD_HEADERS)
    holdings = db.get_person_holdings(int(person["id"]))
    if not holdings:
        lines.append(["", "\u2014 ничего не числится \u2014", "", "", ""])
    else:
        for row in holdings:
            lines.append(
                [
                    row["full_code"] or "",
                    row["item_name"] or "",
                    row["size_name"] or "",
                    row["factory_sn"] or DASH,
                    f"{row['balance']} {row['uom'] or ''}".strip(),
                ]
            )
    lines.append(["История выдачи / сдачи:"])
    lines.append(HIST_HEADERS)
    history = db.get_person_card(int(person["id"]))
    if not history:
        lines.append(["", "", "\u2014 записей нет \u2014", "", "", ""])
    else:
        for row in history:
            amount = row["factory_sn"] or f"{row['qty']} {row['uom'] or ''}".strip()
            lines.append(
                [
                    (row["issue_date"] or "")[:10],
                    "Выдача" if row["op_type"] == "ISSUE" else "Сдача",
                    row["item_name"] or "",
                    row["size_name"] or "",
                    amount,
                    row["doc_name"] or "",
                ]
            )
    return lines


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
        people = _people(db, command)
        blocks = [_blocks(db, person) for person in people]
        unit = db.get_setting("unit_number", "")
        climate = db.get_setting("unit_climate", "")
        shown = {int(person["id"]) for person in people}
        hidden = [row["last_name"] for row in db.conn.execute("SELECT id, last_name FROM personnel") if int(row["id"]) not in shown]
    finally:
        db.close()
        clear_session()

    pdf = pdfium.PdfDocument(book_path)
    try:
        if len(pdf) != len(people) or len(pdf) < 1:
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
    if blob.count("КАРТОЧКА") != len(people):
        print("ROWS")
        raise SystemExit(1)
    if not unit and "Войсковаячасть" in blob:
        print("ROWS")
        raise SystemExit(1)
    if not climate and "климатическийпояс" in blob:
        print("ROWS")
        raise SystemExit(1)
    today = datetime.now().strftime("%d.%m.%Y")
    cursor = 0
    for index, lines in enumerate(blocks):
        for cell_index, line in enumerate(lines):
            for cell in line:
                token = _norm(cell)
                if not token:
                    continue
                found = blob.find(token, cursor)
                if found < 0:
                    print(f"ROW {index + 1}")
                    raise SystemExit(1)
                cursor = found + len(token)
        stamp = re.search(rf"Сформировано:{re.escape(today)}(\d{{2}}:\d{{2}})", blob[cursor:])
        if not stamp:
            print("STAMP")
            raise SystemExit(1)
        cursor += stamp.end()
    expected = {_norm(cell) for lines in blocks for line in lines for cell in line}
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
        baseline("full")
        return
    if command == "baseline-plain":
        baseline("plain")
        return
    if command == "baseline-archived":
        baseline("archived")
        return
    if command == "ids":
        active_ids(sys.argv[2])
        return
    if command == "compare":
        compare(sys.argv[2], sys.argv[3], sys.argv[4])
        return
    raise SystemExit(1)


if __name__ == "__main__":
    main()
