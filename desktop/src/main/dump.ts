import type Database from "better-sqlite3";

/**
 * Снимок состояния базы для сверки.
 *
 * Формат повторяет прежнюю сверку: таблицы читаются в порядке
 * колонок PRAGMA table_info, идентификатор проводки заменяется порядковым
 * номером, а время проводки не попадает в снимок. Так снимок не зависит
 * от момента запуска.
 */

export type Dump = Record<string, unknown[]>;

function rows(
  db: Database.Database,
  table: string,
  order?: string,
  skip: readonly string[] = [],
): unknown[][] {
  const info = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const columns = info.map((row) => row.name).filter((name) => !skip.includes(name));
  if (columns.length === 0) {
    return [];
  }
  const sort = order ?? (columns.includes("id") ? "id" : columns[0]);
  const statement = db.prepare(
    `SELECT ${columns.join(", ")} FROM ${table} ORDER BY ${sort}`,
  );
  return statement.all().map((row) => columns.map((name) => (row as Record<string, unknown>)[name]));
}

/**
 * Журнал в едином виде: без времени проводки, вместо идентификатора
 * проводки - порядковый номер.
 *
 * Время меняется при каждом запуске, а идентификатор проводки каждый раз
 * новый. Для сверки значимы только сами проводки.
 */
function journalPlain(db: Database.Database): unknown[][] {
  const raw = db
    .prepare(
      `SELECT id, date, op_type, variant_id, quantity, factory_sn, manufacture_year,
              unit_id, doc_name, posting_id, doc_date, qty_cat1, qty_cat2, work_order_id
       FROM journal ORDER BY id`,
    )
    .all() as Array<Record<string, unknown>>;
  const groups = new Map<string, number>();
  let next = 1;
  return raw.map((row) => {
    const posting = String(row.posting_id ?? "");
    if (!groups.has(posting)) {
      groups.set(posting, next);
      next += 1;
    }
    return [
      row.id,
      null,
      row.op_type,
      row.variant_id,
      row.quantity,
      row.factory_sn,
      row.manufacture_year,
      row.unit_id,
      row.doc_name,
      groups.get(posting),
      row.doc_date,
      row.qty_cat1,
      row.qty_cat2,
      row.work_order_id,
    ];
  });
}

/** Журнал аудита: действие и запись, без времени и без исполнителя. */
function audit(db: Database.Database): unknown[][] {
  const raw = db
    .prepare("SELECT action, entity_id FROM audit_log ORDER BY id")
    .all() as Array<{ action: string; entity_id: number | null }>;
  return raw.map((row) => [row.action, row.entity_id]);
}

/**
 * Журнал аудита со всеми колонками, кроме времени и исполнителя.
 * Порядок колонок берётся из самой таблицы.
 */
function auditFull(db: Database.Database): unknown[][] {
  return rows(db, "audit_log", "id", ["ts", "actor"]);
}

/** Выданное и сданное имущество: дата сокращена до дня. */
function issues(db: Database.Database): unknown[][] {
  const raw = db
    .prepare(
      `SELECT person_id, variant_id, qty, factory_sn, doc_name, op_type, journal_id, issue_date
       FROM person_issues ORDER BY id`,
    )
    .all() as Array<Record<string, unknown>>;
  return raw.map((row) => [
    row.person_id,
    row.variant_id,
    row.qty,
    row.factory_sn,
    row.doc_name,
    row.op_type,
    row.journal_id,
    String(row.issue_date ?? "").slice(0, 10),
  ]);
}

export function dumpNomenclature(db: Database.Database): Dump {
  return {
    items: rows(db, "items"),
    variants: rows(db, "variants"),
    journal: journalPlain(db),
    person_issues: rows(db, "person_issues"),
    stock_qty: rows(db, "stock_qty", "variant_id, category"),
    stock_serial: rows(db, "stock_serial"),
    work_order_items: rows(db, "work_order_items"),
    audit: auditFull(db),
    flags: rows(db, "_init_flags", "name"),
  };
}

export function dumpDirectory(db: Database.Database): Dump {
  return {
    units: rows(db, "units"),
    items: rows(db, "items"),
    supply_norms: rows(db, "supply_norms"),
    app_settings: rows(db, "app_settings", "key"),
    journal: journalPlain(db),
    work_orders: rows(db, "work_orders"),
    audit: audit(db),
    flags: rows(db, "_init_flags", "name"),
  };
}

/**
 * Таблицы с отметкой о создании. Отметка меняется при каждом запуске,
 * поэтому в снимок не попадает.
 */
function withoutCreatedAt(db: Database.Database, table: string): unknown[][] {
  return rows(db, table, "id", ["created_at"]);
}

export function dumpReverse(db: Database.Database): Dump {
  return {
    journal: journalPlain(db),
    stock_qty: rows(db, "stock_qty", "variant_id, category"),
    stock_serial: rows(db, "stock_serial"),
    person_issues: rows(db, "person_issues"),
    personnel: withoutCreatedAt(db, "personnel"),
    work_orders: withoutCreatedAt(db, "work_orders"),
    work_order_items: rows(db, "work_order_items"),
    audit: audit(db),
    flags: rows(db, "_init_flags", "name"),
  };
}

export function dumpPosting(db: Database.Database): Dump {
  return {
    journal: journalPlain(db),
    stock_qty: rows(db, "stock_qty", "variant_id, category"),
    stock_serial: rows(db, "stock_serial", "variant_id, factory_sn"),
    work_orders: rows(db, "work_orders", "id", ["created_at"]),
    work_order_items: rows(db, "work_order_items", "id"),
    person_issues: rows(db, "person_issues", "id"),
    audit: audit(db),
    flags: rows(db, "_init_flags", "name"),
  };
}

export function dumpPersonnel(db: Database.Database): Dump {
  return {
    journal: journalPlain(db),
    stock_qty: rows(db, "stock_qty", "variant_id, category"),
    stock_serial: rows(db, "stock_serial", "variant_id, factory_sn"),
    work_orders: rows(db, "work_orders", "id", ["created_at"]),
    work_order_items: rows(db, "work_order_items", "id"),
    personnel: rows(db, "personnel", "id", ["created_at"]),
    person_issues: issues(db),
    units: rows(db, "units", "id"),
    audit: audit(db),
    flags: rows(db, "_init_flags", "name"),
  };
}

/**
 * Пользователи: логин, ключ входа, роль и пустая ли привязка Telegram.
 * Хэш и соль не попадают в снимок.
 */
export function dumpUsers(db: Database.Database): unknown[] {
  const raw = db
    .prepare(
      `SELECT login, login_key, role, telegram_id IS NULL AS telegram_empty
       FROM users ORDER BY lower_text(login)`,
    )
    .all() as Array<Record<string, unknown>>;
  return raw.map((row) => ({
    login: String(row.login),
    loginKey: String(row.login_key),
    role: String(row.role),
    telegramEmpty: Number(row.telegram_empty) === 1,
  }));
}

/**
 * Сравнивает снимок с эталоном. Возвращает описание расхождения или null,
 * когда всё совпало.
 *
 * Значения сравниваются по величине, а не по тексту: дробное число 3.0 и
 * целое 3 - одно и то же значение, различается только запись.
 */
export function compareDump(actual: Dump, expected: Dump): string | null {
  const actualFlags = actual.flags.filter((row) => Array.isArray(row) && row[0] !== "schema_version");
  const expectedFlags = expected.flags.filter((row) => Array.isArray(row) && row[0] !== "schema_version");
  if (!sameValue(actualFlags, expectedFlags)) {
    return "Схема изменилась.";
  }
  for (const key of Object.keys(expected)) {
    if (key === "flags") {
      continue;
    }
    if (sameValue(actual[key], expected[key])) {
      continue;
    }
    const leftRows = Array.isArray(actual[key]) ? actual[key].length : -1;
    const rightRows = Array.isArray(expected[key]) ? expected[key].length : -1;
    if (leftRows !== rightRows) {
      return `${key} не совпали: строк ${leftRows} и ${rightRows}.`;
    }
    if (Array.isArray(actual[key]) && Array.isArray(expected[key])) {
      for (let index = 0; index < actual[key].length; index += 1) {
        if (!sameValue(actual[key][index], expected[key][index])) {
          return `${key} не совпали по полям, строка ${index + 1}.`;
        }
      }
    }
    return `${key} не совпали по полям.`;
  }
  for (const key of Object.keys(actual)) {
    if (!(key in expected)) {
      return `В снимке есть лишний раздел ${key}.`;
    }
  }
  return null;
}

/** Сравнение по величине: целое и дробное одного значения равны. */
function sameValue(left: unknown, right: unknown): boolean {
  if (typeof left === "number" && typeof right === "number") {
    return left === right;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }
    return left.every((value, index) => sameValue(value, right[index]));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftKeys = Object.keys(left as object);
    const rightKeys = Object.keys(right as object);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every((key) =>
      sameValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
    );
  }
  return JSON.stringify(left) === JSON.stringify(right);
}
