"""Временная база и эталон чтения. Боевой warehouse.db не открывается.

Поиск по названию и заводскому номеру повторяет SQL из readModel.ts.
"""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager


def stock_rows(db: DatabaseManager) -> list[dict]:
    rows = []
    for row in db.get_stock_view():
        rows.append(
            {
                "itemId": int(row["item_id"]),
                "itemName": row["item_name"],
                "baseCode": row["base_code"],
                "itemType": row["item_type"],
                "uom": row["uom"],
                "stockCat1": int(row["stock_cat1"] or 0),
                "stockCat2": int(row["stock_cat2"] or 0),
                "stockValue": int(row["stock_value"] or 0),
            }
        )
    return rows


def search_ids(db: DatabaseManager, text: str) -> list[int]:
    pattern = f"%{text.strip().lower()}%"
    found = db.conn.execute(
        """
        SELECT DISTINCT i.id AS item_id
        FROM items i
        JOIN variants v ON v.item_id = i.id
        LEFT JOIN stock_serial ss ON ss.variant_id = v.id
        WHERE py_lower(i.name) LIKE ?
           OR py_lower(i.base_code) LIKE ?
           OR py_lower(v.full_code) LIKE ?
           OR py_lower(COALESCE(v.size_name, '')) LIKE ?
           OR py_lower(COALESCE(ss.factory_sn, '')) LIKE ?
        ORDER BY i.id
        """,
        (pattern, pattern, pattern, pattern, pattern),
    ).fetchall()
    in_stock = {int(row["item_id"]) for row in db.get_stock_view()}
    return [int(row["item_id"]) for row in found if int(row["item_id"]) in in_stock]


def variant_ids(db: DatabaseManager, text: str) -> list[int]:
    rows = db.search_variants(text, only_in_stock=True)
    return sorted({int(row["item_id"]) for row in rows})


def journal_rows(db: DatabaseManager, limit: int, date_from, date_to, unit_id) -> list[dict]:
    rows = []
    for row in db.get_journal_view(
        limit=limit, date_from=date_from, date_to=date_to, unit_id=unit_id
    ):
        rows.append(
            {
                "id": int(row["id"]),
                "date": row["date"] or "",
                "docDate": row["doc_date"] or "",
                "postingId": row["posting_id"] or "",
                "opType": row["op_type"] or "",
                "docName": row["doc_name"] or "",
                "variantId": int(row["variant_id"]),
                "workOrderId": None if row["work_order_id"] is None else int(row["work_order_id"]),
                "workOrderNo": row["work_order_no"] or "",
                "sizeName": row["size_name"] or "",
                "fullCode": row["full_code"] or "",
                "itemName": row["item_name"] or "",
                "itemType": row["item_type"] or "",
                "quantity": int(row["quantity"] or 0),
                "qtyCat1": None if row["qty_cat1"] is None else int(row["qty_cat1"]),
                "qtyCat2": None if row["qty_cat2"] is None else int(row["qty_cat2"]),
                "factorySn": row["factory_sn"] or "",
                "manufactureYear": None
                if row["manufacture_year"] is None
                else int(row["manufacture_year"]),
                "unitName": row["unit_name"] or "",
            }
        )
    return rows


def main() -> None:
    out_path = Path(sys.argv[1])
    folder = Path(tempfile.mkdtemp(prefix="lto-read-"))
    file_path = folder / "copy.db"
    db = DatabaseManager(str(file_path))
    try:
        db.add_user("Кладовщик", "parol-1234", ROLE_WRITE)
        db.add_user("Смотр", "parol-1234", ROLE_READ)
        jacket = db.add_item("Куртка зимняя", "4400000001", "шт", "qty")
        jacket_size = db.add_variant(jacket, "48", "4400000048", "qty")
        helmet = db.add_item("Шлем защитный", "4400000002", "шт", "serial")
        helmet_size = db.add_variant(helmet, "Без размера", "4400000003", "serial")
        empty = db.add_item("Пустой ящик", "4400000009", "шт", "qty")
        db.add_variant(empty, "Без размера", "4400000010", "qty")
        unit_id = int(db.add_unit("Цех сверки"))
        other_id = int(db.add_unit("Другой цех"))
        db.post_operation(
            [{"variant_id": jacket_size, "item_type": "qty", "qty": 3, "category": 1}],
            "IN",
            unit_id,
            "Приход куртки",
            doc_date="2024-01-15",
        )
        db.post_operation(
            [{"variant_id": jacket_size, "item_type": "qty", "qty": 1, "category": 2}],
            "IN",
            unit_id,
            "Приход б/у",
            doc_date="2024-06-01",
        )
        db.post_operation(
            [
                {
                    "variant_id": helmet_size,
                    "item_type": "serial",
                    "sn": "СН-100",
                    "manufacture_year": 2020,
                }
            ],
            "IN",
            other_id,
            "Приход шлема",
            doc_date="2024-06-02",
        )
        db.conn.execute(
            "UPDATE journal SET doc_date = '' WHERE doc_name = ?",
            ("Приход куртки",),
        )
        db.conn.commit()
        june = {"dateFrom": "2024-06-01", "dateTo": "2024-06-30"}
        payload = {
            "stock": stock_rows(db),
            "searchJacket": search_ids(db, "курт"),
            "searchSerial": search_ids(db, "СН-100"),
            "variantsJacket": variant_ids(db, "курт"),
            "units": [{"id": int(row["id"]), "name": row["name"]} for row in db.get_units()],
            "journalAll": journal_rows(db, 10000, None, None, None),
            "journalJune": journal_rows(db, 10000, june["dateFrom"], june["dateTo"], None),
            "journalUnit": journal_rows(db, 10000, None, None, unit_id),
            "journalLimit2": journal_rows(db, 2, None, None, None),
            "june": june,
            "unitId": unit_id,
            "counts": {
                "all": db.count_journal_rows(),
                "june": db.count_journal_rows(date_from=june["dateFrom"], date_to=june["dateTo"]),
                "unit": db.count_journal_rows(unit_id=unit_id),
            },
            "loginChecks": [
                {"login": " кладовщик ", "password": "parol-1234", "role": ROLE_WRITE},
                {"login": "СМОТР", "password": "parol-1234", "role": ROLE_READ},
                {"login": "Кладовщик", "password": "wrong-pass", "role": None},
            ],
        }
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
    out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(file_path)


if __name__ == "__main__":
    main()
