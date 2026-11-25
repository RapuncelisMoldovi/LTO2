"""Снимки учёта прежней программы как эталон для сверки окна.

Скрипт нужен один раз, при переносе сверки на TypeScript: он сохраняет в
desktop/fixtures/etalon/ снимки состояния базы, которые снимает прежняя
программа. Дальше окно сверяется с этими снимками, и Python больше не нужен.

Запуск: python3 desktop/scripts/make_etalon.py
"""

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
REPO = SCRIPTS.parents[1]
OUT = SCRIPTS.parent / "fixtures" / "etalon"

# Версия схемы, которую открывает окно. Прежняя программа заканчивала на
# седьмой: окно само поднимает базу до этой версии.
SCHEMA_VERSION = 8

# Группы сверки: имя, скрипт-подготовка, как снимать снимок.
GROUPS = [
    ("nomenclature", "nomenclature_parity.py", "nomenclature"),
    ("directory", "directory_parity.py", "directory"),
    ("posting", "posting_parity.py", "posting"),
    ("reverse", "reverse_parity.py", "reverse"),
    ("personnel", "personnel_parity.py", "personnel"),
]


# Сводная карточка: чтение, а не действие. Прежняя программа готовила копию
# базы под сценарий и снимала с неё результат.
SUMMARY_CASES = [
    ("card-44", {"role": "учёт", "norm": "44"}),
    ("card-45", {"role": "учёт", "norm": "45"}),
    ("card-unknown", {"role": "учёт", "norm": "нет"}),
    ("card-cold", {"role": "учёт", "norm": "44", "dropClimate": True}),
    ("card-empty", {"role": "учёт", "norm": "44", "wipe": True}),
    ("card-viewer", {"role": "просмотр", "norm": "44"}),
]

# Пользователи: первый вход в пустой базе и добавление записи.
USERS_PASS = "parol-1234"

USERS_CASES = [
    ("first-ok", {"op": "first", "role": None, "login": "u-write", "password": USERS_PASS, "password2": USERS_PASS, "userRole": "учёт"}, False),
    ("first-role", {"op": "first", "role": None, "login": "u-write", "password": USERS_PASS, "password2": USERS_PASS, "userRole": "просмотр", "seedRole": "учёт"}, False),
    ("first-blank", {"op": "first", "role": None, "login": "   ", "password": USERS_PASS, "password2": USERS_PASS}, False),
    ("first-short", {"op": "first", "role": None, "login": "u-write", "password": "1234567", "password2": "1234567"}, False),
    ("add-read", {"op": "add", "role": "учёт", "login": "u-read", "password": USERS_PASS, "userRole": "просмотр"}, True),
    ("add-case", {"op": "add", "role": "учёт", "login": " U-Write ", "password": USERS_PASS, "userRole": "просмотр"}, True),
    ("add-role", {"op": "add", "role": "учёт", "login": "u-read", "password": USERS_PASS, "userRole": "админ"}, True),
    ("add-viewer", {"op": "add", "role": "просмотр", "login": "u-read", "password": USERS_PASS, "userRole": "просмотр"}, True),
]

# Начальная учётная запись для сценариев с подготовкой.
USERS_INITIAL = {"login": "u-write", "password": USERS_PASS, "userRole": "учёт", "role": "учёт"}


def run(script: str, args: list) -> str:
    result = subprocess.run(
        [sys.executable, str(SCRIPTS / script), *args],
        cwd=REPO,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode != 0:
        raise SystemExit(f"{script} {args}: {result.stderr or result.stdout}")
    return result.stdout.strip()


JOURNAL_COLUMNS = [
    "id",
    "date",
    "op_type",
    "variant_id",
    "quantity",
    "factory_sn",
    "manufacture_year",
    "unit_id",
    "doc_name",
    "posting_id",
    "doc_date",
    "qty_cat1",
    "qty_cat2",
    "work_order_id",
]

# Порядок колонок в снимке прежней сверки: некоторые группы отдают
# урезанный журнал, и его нужно развернуть в общий вид.
JOURNAL_SHORT = [
    "doc_date",
    "op_type",
    "variant_id",
    "quantity",
    "factory_sn",
    "manufacture_year",
    "qty_cat1",
    "qty_cat2",
    "unit_id",
    "doc_name",
    "work_order_id",
    "posting_id",
]


def normalize(payload: dict) -> dict:
    """Приводит снимок к виду, который сравнивает окно.

    Время проводки меняется при каждом запуске, а идентификатор проводки
    каждый раз новый. Время убирается, вместо идентификатора ставится
    порядковый номер проводки. Номер версии схемы приводится к текущей:
    версия окна отличается от прежней программы.
    """
    journal = payload.get("journal")
    if not isinstance(journal, list) or not journal:
        return payload

    rows = []
    groups: dict[str, int] = {}
    for number, row in enumerate(journal, start=1):
        row = list(row)
        if len(row) == len(JOURNAL_SHORT):
            values = dict(zip(JOURNAL_SHORT, row))
            values["date"] = None
            # У урезанного журнала нет номера строки: он идёт по порядку.
            values["id"] = number
        else:
            values = dict(zip(JOURNAL_COLUMNS, row))
            values["date"] = None
        posting = str(values.get("posting_id") or "")
        if posting not in groups:
            groups[posting] = len(groups) + 1
        values["posting_id"] = groups[posting]
        rows.append([values.get(name) for name in JOURNAL_COLUMNS])

    payload["journal"] = rows
    return payload


def fix_flags(payload: dict) -> dict:
    """Ставит в снимке текущий номер версии схемы."""
    flags = payload.get("flags")
    if isinstance(flags, list):
        payload["flags"] = [
            [name, SCHEMA_VERSION if name == "schema_version" else value]
            for name, value in flags
        ]
    return payload


# Таблицы, где отметка о создании меняется при каждом запуске.
WITHOUT_CREATED_AT = {
    "personnel": "created_at",
    "work_orders": "created_at",
}


def drop_created_at(payload: dict) -> dict:
    """Убирает отметку о создании: она меняется при каждом запуске.

    Колонка опознаётся по значению вида "ГГГГ-ММ-ДД ЧЧ:ММ:СС" в позиции,
    где в других группах стоит отметка о создании.
    """
    for table in ("personnel", "work_orders"):
        rows = payload.get(table)
        if not isinstance(rows, list) or not rows:
            continue
        index = None
        for position, value in enumerate(rows[0]):
            text = str(value)
            if len(text) == 19 and text[4] == "-" and text[10] == " ":
                index = position
                break
        if index is None:
            continue
        payload[table] = [
            row[:index] + row[index + 1:] if index < len(row) else row for row in rows
        ]
    return payload


def write_snapshot(target: Path, payload: dict) -> None:
    """Записывает снимок в едином виде."""
    target.write_text(
        json.dumps(
            fix_flags(drop_created_at(normalize(payload))), ensure_ascii=False, indent=1
        ),
        encoding="utf-8",
    )


def write_users(target: Path, payload: list) -> None:
    """Записывает снимок пользователей."""
    target.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")


def make_summary_etalon() -> None:
    """Снимки сводной карточки.

    Сводная карточка - чтение, а не действие. Прежняя программа готовила
    копию базы под сценарий и снимала с неё результат.
    """
    group_dir = OUT / "summary"
    group_dir.mkdir(parents=True, exist_ok=True)
    baseline = run("summary_parity.py", ["baseline"])
    baseline_dir = Path(baseline).parent
    try:
        for name, command in SUMMARY_CASES:
            py_db = baseline_dir / f"{name}-py.db"
            shutil.copyfile(baseline, py_db)
            command_file = baseline_dir / f"{name}.json"
            command_file.write_text(json.dumps(command, ensure_ascii=False), encoding="utf-8")
            run("summary_parity.py", ["prepare", str(py_db), str(command_file)])
            dump_file = baseline_dir / f"{name}-py.json"
            run("summary_parity.py", ["dump", str(py_db), str(command_file), str(dump_file)])
            (group_dir / f"{name}.json").write_text(
                dump_file.read_text(encoding="utf-8"), encoding="utf-8"
            )
    finally:
        shutil.rmtree(baseline_dir, ignore_errors=True)
    print(f"summary: {len(SUMMARY_CASES)} снимков")


def make_users_etalon() -> None:
    """Снимки пользователей."""
    group_dir = OUT / "users"
    group_dir.mkdir(parents=True, exist_ok=True)
    baseline = run("users_parity.py", ["baseline"])
    baseline_dir = Path(baseline).parent
    try:
        dump_file = baseline_dir / "baseline.json"
        run("users_parity.py", ["dump", str(baseline), str(dump_file)])
        write_users(
            group_dir / "baseline.json", json.loads(dump_file.read_text(encoding="utf-8"))
        )
        for name, command, prepare in USERS_CASES:
            py_db = baseline_dir / f"{name}-py.db"
            shutil.copyfile(baseline, py_db)
            command_file = baseline_dir / f"{name}.json"
            command_file.write_text(json.dumps(command, ensure_ascii=False), encoding="utf-8")
            if prepare:
                # Сценарий идёт по базе с начальной учётной записью.
                initial_file = baseline_dir / f"{name}-initial.json"
                initial_file.write_text(
                    json.dumps(USERS_INITIAL, ensure_ascii=False), encoding="utf-8"
                )
                run("users_parity.py", ["apply", str(py_db), str(initial_file)])
            run("users_parity.py", ["apply", str(py_db), str(command_file)])
            dump_file = baseline_dir / f"{name}-py.json"
            run("users_parity.py", ["dump", str(py_db), str(dump_file)])
            write_users(
                group_dir / f"{name}.json", json.loads(dump_file.read_text(encoding="utf-8"))
            )
    finally:
        shutil.rmtree(baseline_dir, ignore_errors=True)
    print(f"users: {len(USERS_CASES)} снимков")


def main() -> None:
    scenarios = json.loads((SCRIPTS / "parity-scenarios.json").read_text(encoding="utf-8"))
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    for key, script, dump_kind in GROUPS:
        group_dir = OUT / key
        group_dir.mkdir(parents=True, exist_ok=True)
        group = scenarios.get(key)
        if group is None:
            continue

        baseline = run(script, ["baseline"])
        baseline_dir = Path(baseline).parent
        try:
            # Снимок исходной базы: к нему сверяются сценарии без своего
            # ответа от прежней программы.
            base_dump = baseline_dir / "baseline.json"
            run(script, ["dump", baseline, str(base_dump)])
            write_snapshot(
                group_dir / "baseline.json",
                json.loads(base_dump.read_text(encoding="utf-8")),
            )

            for scenario in group["scenarios"]:
                name = scenario["name"]
                # Сценарии, которые прежняя программа не выполняет, сверяются
                # с неизменённой базой: так и поступала прежняя сверка.
                if not scenario.get("python", True):
                    (group_dir / f"{name}.json").write_text(
                        (group_dir / "baseline.json").read_text(encoding="utf-8"), encoding="utf-8"
                    )
                    continue

                py_db = baseline_dir / f"{name}-py.db"
                shutil.copyfile(baseline, py_db)
                command_file = baseline_dir / f"{name}.json"
                command_file.write_text(
                    json.dumps(scenario["command"], ensure_ascii=False), encoding="utf-8"
                )
                token = run(script, ["apply", str(py_db), str(command_file)]).splitlines()[-1]
                expected = scenario.get("expect")
                if expected is not None and token != expected:
                    raise SystemExit(
                        f"{key}/{name}: прежняя программа ответила {token!r}, ждали {expected!r}"
                    )
                dump_file = baseline_dir / f"{name}-py.json"
                run(script, ["dump", str(py_db), str(dump_file)])
                write_snapshot(
                    group_dir / f"{name}.json",
                    json.loads(dump_file.read_text(encoding="utf-8")),
                )
        finally:
            shutil.rmtree(baseline_dir, ignore_errors=True)

        print(f"{key}: {len(group['scenarios'])} снимков")

    make_summary_etalon()
    make_users_etalon()


if __name__ == "__main__":
    main()
