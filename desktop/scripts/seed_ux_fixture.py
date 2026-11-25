"""Временная база UX-проверки. Все люди и документы вымышлены."""
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_READ, ROLE_WRITE, DatabaseManager, clear_session, set_session


def make_item(db: DatabaseManager, name: str, code: str, item_type: str) -> tuple[int, int]:
    item_id = int(db.add_item(name, code, "шт", item_type, category="лётное снаряжение"))
    variant_id = int(db.add_variant(item_id, "48" if item_type == "qty" else "Без размера", code, item_type))
    return item_id, variant_id


def add_person(db: DatabaseManager, last_name: str, subdivision: str, norm: str = "44") -> int:
    return int(
        db.add_person(
            {
                "rank": "тест",
                "last_name": last_name,
                "first_name": "Проверка",
                "patronymic": "Интерфейсовна",
                "subdivision": subdivision,
                "supply_norm": norm,
                "order_enroll": "ТЕСТ-ЗАЧ-001",
                "height": 180,
                "neck": 40,
                "chest": 100,
                "headwear": "58",
                "footwear": "43",
                "clothing_size": "48",
            }
        )
    )


def main() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-ux-"))
    file_path = folder / "ux.db"
    clear_session()
    set_session("ux-admin", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        db.add_user("Учёт тест", "parol-1234", ROLE_WRITE)
        db.add_user("Просмотр тест", "parol-1234", ROLE_READ)
        db.set_setting("unit_number", "ТЕСТ-000")
        db.set_setting("unit_climate", "умеренный")
        unit_id = int(db.add_unit("Тестовое подразделение"))
        other_unit_id = int(db.add_unit("Учебный цех с длинным названием для проверки переноса"))

        jacket_id, jacket = make_item(db, "Куртка учебная", "4400001001", "qty")
        trousers_id, trousers = make_item(
            db,
            "Брюки учебные с очень длинным наименованием для проверки таблиц и подсказок",
            "4400001002",
            "qty",
        )
        helmet_id, helmet = make_item(db, "Шлем учебный серийный", "4400001003", "serial")
        empty_id, _empty = make_item(db, "Позиция без остатка", "4400001009", "qty")

        today = datetime.now()
        day_early = (today - timedelta(days=20)).strftime("%Y-%m-%d")
        day_middle = (today - timedelta(days=10)).strftime("%Y-%m-%d")
        day_late = (today - timedelta(days=2)).strftime("%Y-%m-%d")
        db.post_operation(
            [
                {"variant_id": jacket, "item_type": "qty", "qty": 12, "category": 1},
                {"variant_id": trousers, "item_type": "qty", "qty": 8, "category": 1},
            ],
            "IN",
            unit_id,
            "ТЕСТ-ПР-001",
            doc_date=day_early,
        )
        db.post_operation(
            [{"variant_id": jacket, "item_type": "qty", "qty": 4, "category": 2}],
            "IN",
            other_unit_id,
            "ТЕСТ-ПР-002-ДЛИННЫЙ-ДОКУМЕНТ",
            doc_date=day_middle,
        )
        db.post_operation(
            [
                {"variant_id": helmet, "item_type": "serial", "sn": "ТЕСТ-SN-001", "manufacture_year": 2024, "category": 1},
                {"variant_id": helmet, "item_type": "serial", "sn": "ТЕСТ-SN-002", "manufacture_year": 2025, "category": 1},
            ],
            "IN",
            unit_id,
            "ТЕСТ-ПР-003",
            doc_date=day_middle,
        )

        first = add_person(db, "Тестов", "Тестовое подразделение")
        second = add_person(db, "Проверочный", "Учебный цех с длинным названием для проверки переноса")
        add_person(db, "Сводный", "Тестовое подразделение", "45")
        db.issue_to_person(
            first,
            [
                {"variant_id": jacket, "item_type": "qty", "qty": 2},
                {"variant_id": helmet, "item_type": "serial", "sn": "ТЕСТ-SN-001"},
            ],
            "ТЕСТ-ВЫД-001",
            unit_id,
            doc_date=day_late,
        )
        db.issue_to_person(
            second,
            [{"variant_id": trousers, "item_type": "qty", "qty": 1}],
            "ТЕСТ-ВЫД-002",
            other_unit_id,
            doc_date=day_late,
        )

        order_id = int(db.add_work_order("ТЕСТ-НР-001", unit_id, "Учебный наряд для UX-проверки", "не реализован"))
        db.add_work_order_item(order_id, jacket, 3)
        db.add_work_order_item(order_id, trousers, 2)
        db.set_supply_norm("44", jacket_id, "умеренный", 1, 2)
        db.set_supply_norm("44", trousers_id, "умеренный", 1, 2)
        db.set_supply_norm("44", helmet_id, "умеренный", 1, 5)
        db.set_supply_norm("45", jacket_id, "умеренный", 2, 3)
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


if __name__ == "__main__":
    main()
