"""Временная копия для сверки сводной карточки. Боевой warehouse.db не открывается."""
import json
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from database import ROLE_WRITE, DatabaseManager, clear_session, set_session

DAY_OLD = "2000-01-15"
DAY_FUTURE = "2090-01-01"
DAY_EDGE = "2020-01-31"


def make_item(db: DatabaseManager, name: str, code: str) -> int:
    item_id = int(db.add_item(name, code, "шт", "qty", category="лётное снаряжение"))
    db.add_variant(item_id, "Без размера", code, "qty")
    return item_id


def add_human(db: DatabaseManager, last_name: str, subdivision: str, norm: str) -> int:
    return int(
        db.add_person(
            {
                "rank": "р",
                "last_name": last_name,
                "first_name": "Н",
                "patronymic": "О",
                "subdivision": subdivision,
                "supply_norm": norm,
                "order_enroll": "1",
            }
        )
    )


def baseline() -> None:
    folder = Path(tempfile.mkdtemp(prefix="lto-summary-"))
    file_path = folder / "baseline.db"
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(str(file_path))
    try:
        db.set_setting("unit_climate", "умеренный")
        unit_id = int(db.add_unit("Цех сводной"))
        item_a = make_item(db, "Куртка сводной", "4400000801")
        item_b = make_item(db, "Брюки сводной", "4400000802")
        make_item(db, "Вне нормы", "4400000803")
        item_e = make_item(db, "Край срока", "4400000804")
        variant_a = int(db.conn.execute("SELECT id FROM variants WHERE full_code = ?", ("4400000801",)).fetchone()["id"])
        variant_b = int(db.conn.execute("SELECT id FROM variants WHERE full_code = ?", ("4400000802",)).fetchone()["id"])
        variant_c = int(db.conn.execute("SELECT id FROM variants WHERE full_code = ?", ("4400000803",)).fetchone()["id"])
        variant_e = int(db.conn.execute("SELECT id FROM variants WHERE full_code = ?", ("4400000804",)).fetchone()["id"])
        db.set_supply_norm("44", item_a, "умеренный", 1, 1)
        db.set_supply_norm("44", item_a, "холодный", 7, 1)
        db.set_supply_norm("44", item_b, "умеренный", 2, 1.5)
        db.set_supply_norm("44", item_e, "умеренный", 1, 1 + 1 / 12)
        db.set_supply_norm("45", item_a, "умеренный", 3, 1)
        for variant, qty in ((variant_a, 4), (variant_b, 2), (variant_c, 2), (variant_e, 2)):
            db.post_operation(
                [{"variant_id": variant, "item_type": "qty", "qty": qty, "category": 1}],
                "IN",
                unit_id,
                "Д-СВ",
                doc_date=DAY_OLD,
            )
        first = add_human(db, "П1", "Цех-1", "44")
        second = add_human(db, "П2", "Цех-2", "44")
        excluded = add_human(db, "П3", "Цех-1", "44")
        archived = add_human(db, "П4", "Цех-1", "44")
        add_human(db, "П5", "Цех-1", "45")
        db.issue_to_person(first, [{"variant_id": variant_a, "item_type": "qty", "qty": 2}], "Д-1", unit_id, doc_date=DAY_OLD)
        db.return_from_person(first, [{"variant_id": variant_a, "item_type": "qty", "qty": 1}], "Д-2", unit_id, doc_date="2001-01-01")
        db.issue_to_person(first, [{"variant_id": variant_b, "item_type": "qty", "qty": 1}], "Д-3", unit_id, doc_date=DAY_FUTURE)
        db.issue_to_person(first, [{"variant_id": variant_c, "item_type": "qty", "qty": 1}], "Д-4", unit_id, doc_date=DAY_OLD)
        db.issue_to_person(second, [{"variant_id": variant_e, "item_type": "qty", "qty": 1}], "Д-5", unit_id, doc_date=DAY_EDGE)
        db.issue_to_person(excluded, [{"variant_id": variant_a, "item_type": "qty", "qty": 1}], "Д-6", unit_id, doc_date=DAY_OLD)
        db.set_person_status(excluded, "excluded", "1")
        db.delete_person(archived)
        db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        db.close()
        clear_session()
    print(file_path)


def project(data: dict) -> dict:
    return {
        "climate": data["climate"],
        "norms": [
            {
                "baseCode": row["base_code"],
                "quantity": row["quantity"],
                "wearYears": None if row["wear_years"] is None else float(row["wear_years"]),
            }
            for row in data["norms"]
        ],
        "extras": [row["base_code"] for row in data["extra_items"]],
        "people": [int(row["id"]) for row in data["people"]],
        "cells": sorted(
            [
                [int(person_id), int(item_id), int(cell["balance"]), int(cell["replace"])]
                for (person_id, item_id), cell in data["cells"].items()
            ]
        ),
    }


def prepare(file_path: str, command_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    if not command.get("dropClimate") and not command.get("wipe"):
        return
    conn = sqlite3.connect(file_path)
    try:
        if command.get("dropClimate"):
            conn.execute("DELETE FROM app_settings WHERE key = 'unit_climate'")
        if command.get("wipe"):
            conn.execute("DELETE FROM supply_norms")
            conn.execute("DELETE FROM person_issues")
        conn.commit()
    finally:
        conn.close()


def dump(file_path: str, command_path: str, out_path: str) -> None:
    command = json.loads(Path(command_path).read_text(encoding="utf-8"))
    clear_session()
    set_session("klad", ROLE_WRITE)
    db = DatabaseManager(file_path)
    try:
        payload = project(db.get_summary_card_data(command.get("norm") or ""))
    finally:
        db.close()
        clear_session()
    Path(out_path).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def main() -> None:
    mode = sys.argv[1]
    if mode == "baseline":
        baseline()
    elif mode == "prepare":
        prepare(sys.argv[2], sys.argv[3])
    elif mode == "dump":
        dump(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
