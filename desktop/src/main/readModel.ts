import type Database from "better-sqlite3";
import type { JournalRecord } from "../shared/journal";
import {
  JOURNAL_EXPORT_ROW_LIMIT,
  appliedJournalLimit,
  groupJournal,
  journalHint,
  type JournalLine,
} from "../shared/journal";
import type { ItemHistoryRow, ItemHistoryVariant, Role, StockRow, StockTableRow, StockVariantRow, UnitOption } from "../shared/ipc";
import { loginKey } from "./loginKey";
import { passwordMatches } from "./password";
import { lowerText } from "./lowerText";

export class ReadQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadQueryError";
  }
}

const ROLES = new Set<Role>(["учёт", "просмотр"]);

const STOCK_SQL = `
SELECT * FROM (
    SELECT
        i.id AS item_id,
        i.name AS item_name,
        i.base_code,
        i.type AS item_type,
        i.uom AS uom,
        CASE
            WHEN i.type = 'qty' THEN COALESCE((
                SELECT SUM(sq.quantity) FROM stock_qty sq
                JOIN variants v2 ON v2.id = sq.variant_id
                WHERE v2.item_id = i.id AND sq.category = 1
            ), 0)
            ELSE (
                SELECT COUNT(*) FROM stock_serial ss
                JOIN variants v2 ON v2.id = ss.variant_id
                WHERE v2.item_id = i.id AND COALESCE(ss.category, 1) = 1
            )
        END AS stock_cat1,
        CASE
            WHEN i.type = 'qty' THEN COALESCE((
                SELECT SUM(sq.quantity) FROM stock_qty sq
                JOIN variants v2 ON v2.id = sq.variant_id
                WHERE v2.item_id = i.id AND sq.category = 2
            ), 0)
            ELSE (
                SELECT COUNT(*) FROM stock_serial ss
                JOIN variants v2 ON v2.id = ss.variant_id
                WHERE v2.item_id = i.id AND COALESCE(ss.category, 1) = 2
            )
        END AS stock_cat2,
        CASE
            WHEN i.type = 'qty' THEN COALESCE((
                SELECT SUM(sq.quantity) FROM stock_qty sq
                JOIN variants v2 ON v2.id = sq.variant_id
                WHERE v2.item_id = i.id
            ), 0)
            ELSE (
                SELECT COUNT(*) FROM stock_serial ss
                JOIN variants v2 ON v2.id = ss.variant_id
                WHERE v2.item_id = i.id
            )
        END AS stock_value
    FROM items i
)
WHERE stock_value > 0
ORDER BY item_name COLLATE NOCASE
`;

const SEARCH_SQL = `
SELECT DISTINCT i.id AS item_id
FROM items i
JOIN variants v ON v.item_id = i.id
LEFT JOIN stock_serial ss ON ss.variant_id = v.id
WHERE lower_text(i.name) LIKE ?
   OR lower_text(i.base_code) LIKE ?
   OR lower_text(v.full_code) LIKE ?
   OR lower_text(COALESCE(v.size_name, '')) LIKE ?
   OR lower_text(COALESCE(ss.factory_sn, '')) LIKE ?
ORDER BY i.id
`;

const JOURNAL_SQL = `
SELECT
    j.id AS id,
    j.date AS date,
    j.doc_date AS doc_date,
    j.posting_id AS posting_id,
    j.op_type AS op_type,
    j.doc_name AS doc_name,
    j.variant_id AS variant_id,
    j.work_order_id AS work_order_id,
    wo.order_no AS work_order_no,
    v.size_name AS size_name,
    v.full_code AS full_code,
    i.name AS item_name,
    i.type AS item_type,
    j.quantity AS quantity,
    j.qty_cat1 AS qty_cat1,
    j.qty_cat2 AS qty_cat2,
    j.factory_sn AS factory_sn,
    j.manufacture_year AS manufacture_year,
    u.name AS unit_name
FROM journal j
JOIN variants v ON j.variant_id = v.id
JOIN items i ON v.item_id = i.id
LEFT JOIN units u ON j.unit_id = u.id
LEFT JOIN work_orders wo ON j.work_order_id = wo.id
`;

type StockSqlRow = {
  item_id: number;
  item_name: string;
  base_code: string;
  item_type: string;
  uom: string;
  stock_cat1: number;
  stock_cat2: number;
  stock_value: number;
};

export type StockParityRow = {
  itemId: number;
  itemName: string;
  baseCode: string;
  itemType: string;
  uom: string;
  stockCat1: number;
  stockCat2: number;
  stockValue: number;
};

type JournalFilter = {
  dateFrom: string | null;
  dateTo: string | null;
  unitId: number | null;
  limit: number;
};

function asInt(value: unknown): number {
  return Number(value ?? 0);
}

function asText(value: unknown): string {
  return value == null ? "" : String(value);
}

function asOptionalInt(value: unknown): number | null {
  if (value == null || value === "") {
    return null;
  }
  return Number(value);
}

function isoDay(value: string | null | undefined, label: string): string | null {
  if (value == null || value.trim() === "") {
    return null;
  }
  const day = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new ReadQueryError(`Укажите ${label} в формате ГГГГ-ММ-ДД.`);
  }
  return day;
}

function journalFilters(filter: JournalFilter): { whereSql: string; params: Array<string | number> } {
  const dayExpr = "date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date))";
  const parts: string[] = [];
  const params: Array<string | number> = [];
  if (filter.dateFrom) {
    parts.push(`${dayExpr} >= ?`);
    params.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    parts.push(`${dayExpr} <= ?`);
    params.push(filter.dateTo);
  }
  if (filter.unitId != null) {
    parts.push("j.unit_id = ?");
    params.push(filter.unitId);
  }
  const whereSql = parts.length > 0 ? ` WHERE ${parts.join(" AND ")}` : "";
  return { whereSql, params };
}

function mapJournal(row: Record<string, unknown>): JournalRecord {
  return {
    id: asInt(row.id),
    date: asText(row.date),
    docDate: asText(row.doc_date),
    postingId: asText(row.posting_id),
    opType: asText(row.op_type),
    docName: asText(row.doc_name),
    variantId: asInt(row.variant_id),
    workOrderId: asOptionalInt(row.work_order_id),
    workOrderNo: asText(row.work_order_no),
    sizeName: asText(row.size_name),
    fullCode: asText(row.full_code),
    itemName: asText(row.item_name),
    itemType: asText(row.item_type),
    quantity: asInt(row.quantity),
    qtyCat1: asOptionalInt(row.qty_cat1),
    qtyCat2: asOptionalInt(row.qty_cat2),
    factorySn: asText(row.factory_sn),
    manufactureYear: asOptionalInt(row.manufacture_year),
    unitName: asText(row.unit_name),
  };
}

export function userCount(db: Database.Database): number {
  const row = db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
  return Number(row.c ?? 0);
}

export function authenticate(db: Database.Database, login: string, password: string): Role | null {
  const row = db
    .prepare("SELECT password_hash, salt, role FROM users WHERE login_key = ?")
    .get(loginKey(login)) as { password_hash: string; salt: string; role: string } | undefined;
  if (!row) {
    return null;
  }
  if (!passwordMatches(password ?? "", row.salt, row.password_hash)) {
    return null;
  }
  if (!ROLES.has(row.role as Role)) {
    return null;
  }
  return row.role as Role;
}

export function loginWithDatabase(
  db: Database.Database,
  login: string,
  password: string,
): { ok: true; role: Role } | { ok: false; message: string } {
  if (userCount(db) === 0) {
    return {
      ok: false,
      message: "В базе нет учётных записей. Создайте первую учётную запись.",
    };
  }
  const role = authenticate(db, login, password);
  if (!role) {
    return { ok: false, message: "Неверное имя или пароль." };
  }
  return { ok: true, role };
}

export function stockParityRows(db: Database.Database): StockParityRow[] {
  const rows = db.prepare(STOCK_SQL).all() as StockSqlRow[];
  return rows.map((row) => ({
    itemId: Number(row.item_id),
    itemName: row.item_name,
    baseCode: row.base_code,
    itemType: row.item_type,
    uom: row.uom,
    stockCat1: Number(row.stock_cat1 ?? 0),
    stockCat2: Number(row.stock_cat2 ?? 0),
    stockValue: Number(row.stock_value ?? 0),
  }));
}

export function stockSheetRows(db: Database.Database): Array<Array<string | number>> {
  const rows = db.prepare(STOCK_SQL).all() as StockSqlRow[];
  return rows.map((row) => [
    asText(row.base_code),
    asText(row.item_name),
    Number(row.stock_cat1 ?? 0),
    Number(row.stock_cat2 ?? 0),
    asText(row.uom),
  ]);
}

const STOCK_VARIANT_SQL = `
SELECT
    v.item_id,
    v.id AS variant_id,
    v.full_code,
    v.size_name,
    i.uom AS uom,
    CASE
        WHEN i.type = 'qty' THEN (
            SELECT COALESCE(SUM(sq.quantity), 0) FROM stock_qty sq
            WHERE sq.variant_id = v.id AND sq.category = 1
        )
        ELSE (
            SELECT COUNT(*) FROM stock_serial ss
            WHERE ss.variant_id = v.id AND COALESCE(ss.category, 1) = 1
        )
    END AS stock_cat1,
    CASE
        WHEN i.type = 'qty' THEN (
            SELECT COALESCE(SUM(sq.quantity), 0) FROM stock_qty sq
            WHERE sq.variant_id = v.id AND sq.category = 2
        )
        ELSE (
            SELECT COUNT(*) FROM stock_serial ss
            WHERE ss.variant_id = v.id AND COALESCE(ss.category, 1) = 2
        )
    END AS stock_cat2
FROM variants v
JOIN items i ON v.item_id = i.id
`;

const STOCK_DETAIL_SQL = `
${STOCK_VARIANT_SQL}
WHERE v.item_id = ?
ORDER BY v.size_name COLLATE NOCASE
`;

type StockDetailRow = {
  full_code: string;
  size_name: string;
  uom: string;
  stock_cat1: number;
  stock_cat2: number;
};

type StockVariantSqlRow = StockDetailRow & { item_id: number };

export function stockPdfBlocks(db: Database.Database): Array<{ item: string[]; sizes: string[][] }> {
  const items = db.prepare(STOCK_SQL).all() as StockSqlRow[];
  const detail = db.prepare(STOCK_DETAIL_SQL);
  return items.map((row) => {
    const sizes = detail.all(row.item_id) as StockDetailRow[];
    return {
      item: [
        asText(row.base_code),
        asText(row.item_name),
        String(Number(row.stock_cat1 ?? 0)),
        String(Number(row.stock_cat2 ?? 0)),
        asText(row.uom),
      ],
      sizes: sizes.map((size) => [
        `  ${asText(size.size_name)}`,
        asText(size.full_code),
        String(Number(size.stock_cat1 ?? 0)),
        String(Number(size.stock_cat2 ?? 0)),
        asText(size.uom),
      ]),
    };
  });
}

export function listStock(db: Database.Database, search: string): StockRow[] {
  const rows = stockParityRows(db);
  const text = search.trim();
  if (!text) {
    return rows.map(toStockRow);
  }
  const visible = new Set(searchStockIds(db, text));
  return rows.filter((row) => visible.has(row.itemId)).map(toStockRow);
}

export function listStockTable(db: Database.Database, search: string): StockTableRow[] {
  const items = listStock(db, search);
  if (items.length === 0) {
    return [];
  }
  const visible = new Set(items.map((item) => item.itemId));
  const variants = db.prepare(`${STOCK_VARIANT_SQL} ORDER BY v.item_id, v.size_name COLLATE NOCASE`).all() as StockVariantSqlRow[];
  const grouped = new Map<number, StockVariantRow[]>();
  for (const row of variants) {
    const itemId = Number(row.item_id);
    if (!visible.has(itemId)) {
      continue;
    }
    const list = grouped.get(itemId) ?? [];
    list.push({
      fullCode: asText(row.full_code),
      sizeName: asText(row.size_name),
      stockCat1: Number(row.stock_cat1 ?? 0),
      stockCat2: Number(row.stock_cat2 ?? 0),
    });
    grouped.set(itemId, list);
  }
  return items.map((item) => ({ ...item, variants: grouped.get(item.itemId) ?? [] }));
}

function toStockRow(row: StockParityRow): StockRow {
  return {
    itemId: row.itemId,
    itemName: row.itemName,
    baseCode: row.baseCode,
    uom: row.uom,
    stockCat1: row.stockCat1,
    stockCat2: row.stockCat2,
  };
}

export function searchStockIds(db: Database.Database, search: string): number[] {
  const pattern = `%${lowerText(search.trim())}%`;
  const found = db.prepare(SEARCH_SQL).all(pattern, pattern, pattern, pattern, pattern) as Array<{
    item_id: number;
  }>;
  const inStock = new Set(stockParityRows(db).map((row) => row.itemId));
  return found.map((row) => Number(row.item_id)).filter((id) => inStock.has(id));
}

/**
 * История перемещений по изделию или его размеру.
 *
 * Источник - журнал проводок. К каждой строке журнала подтягивается
 * person_issues: там видно, когда имущество уходило человеку и когда
 * человек его вернул. Ничего не вычисляется на стороне окна.
 */
export function listItemHistory(
  db: Database.Database,
  itemId: number,
  variantId: number | null,
): {
  rows: ItemHistoryRow[];
  variants: ItemHistoryVariant[];
  total: number;
  limit: number;
  truncated: boolean;
  hint: string;
} {
  const variants = db
    .prepare(
      `SELECT v.id AS variant_id, v.full_code AS full_code, v.size_name AS size_name
       FROM variants v
       JOIN items i ON i.id = v.item_id
       WHERE v.item_id = ? AND COALESCE(v.archived, 0) = 0
       ORDER BY v.size_name COLLATE NOCASE, v.full_code COLLATE NOCASE`,
    )
    .all(itemId) as Array<Record<string, unknown>>;
  const variantList: ItemHistoryVariant[] = variants.map((row) => ({
    variantId: asInt(row.variant_id),
    fullCode: asText(row.full_code),
    sizeName: asText(row.size_name),
  }));

  const parts = ["v.item_id = ?"];
  const params: Array<string | number> = [itemId];
  if (variantId != null) {
    parts.push("j.variant_id = ?");
    params.push(variantId);
  }
  const whereSql = `WHERE ${parts.join(" AND ")}`;

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM journal j JOIN variants v ON v.id = j.variant_id ${whereSql}`)
    .get(...params) as { cnt: number };
  const total = asInt(countRow.cnt);

  const limit = JOURNAL_EXPORT_ROW_LIMIT;
  const rows = db
    .prepare(
      `SELECT j.id AS journal_id,
              COALESCE(NULLIF(TRIM(j.doc_date), ''), date(j.date)) AS doc_date,
              j.op_type AS op_type,
              j.doc_name AS doc_name,
              j.variant_id AS variant_id,
              v.size_name AS size_name,
              v.full_code AS full_code,
              j.quantity AS quantity,
              j.qty_cat1 AS qty_cat1,
              j.qty_cat2 AS qty_cat2,
              j.factory_sn AS factory_sn,
              j.manufacture_year AS manufacture_year,
              COALESCE(u.name, '') AS unit_name,
              COALESCE(wo.order_no, '') AS work_order_no,
              COALESCE((SELECT GROUP_CONCAT(
                    TRIM(COALESCE(p.last_name, '') || ' ' ||
                        COALESCE(p.first_name, '') || ' ' ||
                        COALESCE(p.patronymic, '')), ', ')
                 FROM person_issues pi
                 JOIN personnel p ON p.id = pi.person_id
                 WHERE pi.journal_id = j.id), '') AS person_name,
              COALESCE((SELECT MIN(pi.op_type) FROM person_issues pi
                 WHERE pi.journal_id = j.id), '') AS person_op_type,
              EXISTS(SELECT 1 FROM person_issues pi WHERE pi.journal_id = j.id) AS has_person
       FROM journal j
       JOIN variants v ON v.id = j.variant_id
       LEFT JOIN units u ON u.id = j.unit_id
       LEFT JOIN work_orders wo ON wo.id = j.work_order_id
       ${whereSql}
       ORDER BY COALESCE(NULLIF(TRIM(j.doc_date), ''), date(j.date)) DESC, j.id DESC
       LIMIT ?`,
    )
    .all(...params, limit) as Array<Record<string, unknown>>;

  const historyRows: ItemHistoryRow[] = rows.map((row) => {
    const serial = asText(row.factory_sn);
    const quantity = row.quantity == null || row.quantity === "" ? (serial ? 1 : 0) : asInt(row.quantity);
    return {
      journalId: asInt(row.journal_id),
      docDate: asText(row.doc_date),
      opType: asText(row.op_type),
      moveKind: asInt(row.has_person) === 1 ? "person" : "stock",
      docName: asText(row.doc_name),
      variantId: asInt(row.variant_id),
      sizeName: asText(row.size_name),
      fullCode: asText(row.full_code),
      quantity,
      qtyCat1: row.qty_cat1 == null ? null : asInt(row.qty_cat1),
      qtyCat2: row.qty_cat2 == null ? null : asInt(row.qty_cat2),
      factorySn: serial ? serial : null,
      manufactureYear:
        row.manufacture_year == null || row.manufacture_year === "" ? null : asInt(row.manufacture_year),
      unitName: asText(row.unit_name),
      workOrderNo: asText(row.work_order_no),
      personName: asText(row.person_name),
      personOpType: asText(row.person_op_type),
    };
  });

  const scope = variantId == null ? "по изделию" : "по размеру";
  const hint =
    total > limit
      ? `${scope} ${total} строк. На экране ${limit} самых новых. Сузьте период.`
      : `Показана история ${scope}.`;
  return {
    rows: historyRows,
    variants: variantList,
    total,
    limit,
    truncated: total > limit,
    hint,
  };
}

export function listUnits(db: Database.Database): UnitOption[] {
  const rows = db.prepare("SELECT id, name FROM units ORDER BY name COLLATE NOCASE").all() as Array<{
    id: number;
    name: string;
  }>;
  return rows.map((row) => ({ id: Number(row.id), name: String(row.name) }));
}

export function journalFilterOf(query: {
  dateFrom: string;
  dateTo: string;
  unitId: number | null;
}): Omit<JournalFilter, "limit"> {
  return {
    dateFrom: isoDay(query.dateFrom, "дату начала"),
    dateTo: isoDay(query.dateTo, "дату конца"),
    unitId: query.unitId,
  };
}

export function journalSheetRows(
  db: Database.Database,
  filter: Omit<JournalFilter, "limit">,
): Array<Array<string | number>> {
  const { whereSql, params } = journalFilters({ ...filter, limit: JOURNAL_EXPORT_ROW_LIMIT });
  const sql = `${JOURNAL_SQL}${whereSql} ORDER BY date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date)) DESC, j.id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...params, JOURNAL_EXPORT_ROW_LIMIT) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const doc = asText(row.doc_date).trim();
    const day = doc ? doc.slice(0, 10) : asText(row.date).slice(0, 10);
    const serial = asText(row.factory_sn);
    const quantity =
      row.quantity == null || row.quantity === "" ? (serial ? 1 : 0) : Number(row.quantity);
    const year =
      row.manufacture_year == null || row.manufacture_year === "" ? "" : Number(row.manufacture_year);
    return [
      day,
      asText(row.op_type) === "IN" ? "Приход" : "Выдача",
      asText(row.doc_name),
      asText(row.work_order_no).trim(),
      asText(row.item_name),
      asText(row.size_name),
      quantity,
      year,
      asText(row.unit_name),
    ];
  });
}

export function journalRecords(db: Database.Database, filter: JournalFilter): JournalRecord[] {
  const { whereSql, params } = journalFilters(filter);
  const limit = appliedJournalLimit(filter.limit);
  const sql = `${JOURNAL_SQL}${whereSql} ORDER BY date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date)) DESC, j.id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>;
  return rows.map(mapJournal);
}

export function countJournal(db: Database.Database, filter: Omit<JournalFilter, "limit">): number {
  const { whereSql, params } = journalFilters({ ...filter, limit: JOURNAL_EXPORT_ROW_LIMIT });
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM journal j ${whereSql}`).get(...params) as {
    cnt: number;
  };
  return Number(row.cnt ?? 0);
}

export function listJournal(
  db: Database.Database,
  query: { dateFrom: string; dateTo: string; unitId: number | null },
): {
  lines: JournalLine[];
  total: number;
  limit: number;
  truncated: boolean;
  hint: string;
} {
  const filter = { ...journalFilterOf(query), limit: JOURNAL_EXPORT_ROW_LIMIT };
  const dateFrom = filter.dateFrom;
  const dateTo = filter.dateTo;
  const total = countJournal(db, filter);
  const records = journalRecords(db, filter);
  const limit = JOURNAL_EXPORT_ROW_LIMIT;
  return {
    lines: groupJournal(records),
    total,
    limit,
    truncated: total > limit,
    hint: journalHint(dateFrom, dateTo, total, limit),
  };
}

type LoginCheck = { login: string; password: string; role: string | null };

export type ReadExpect = {
  stock: StockParityRow[];
  searchJacket: number[];
  searchSerial: number[];
  variantsJacket: number[];
  units: UnitOption[];
  journalAll: JournalRecord[];
  journalJune: JournalRecord[];
  journalUnit: JournalRecord[];
  journalLimit2: JournalRecord[];
  june: { dateFrom: string; dateTo: string };
  unitId: number;
  counts: { all: number; june: number; unit: number };
  loginChecks: LoginCheck[];
};

function sameRows(label: string, actual: unknown, expected: unknown): string | null {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left === right) {
    return null;
  }
  const actualCount = Array.isArray(actual) ? actual.length : -1;
  const expectedCount = Array.isArray(expected) ? expected.length : -1;
  if (actualCount !== expectedCount) {
    return `${label} не совпали: строк ${actualCount} и ${expectedCount}.`;
  }
  return `${label} не совпали по полям.`;
}

/** Сверка чтения с эталоном. В текст ошибки не попадают строки склада и журнала. */
export function mismatchMessage(db: Database.Database, dump: ReadExpect): string | null {
  const checks: Array<string | null> = [
    sameRows("Остатки", stockParityRows(db), dump.stock),
    sameRows("Поиск по названию", searchStockIds(db, "курт"), dump.searchJacket),
    sameRows("Поиск варианта", searchStockIds(db, "курт"), dump.variantsJacket),
    sameRows("Поиск по заводскому номеру", searchStockIds(db, "СН-100"), dump.searchSerial),
    sameRows("Подразделения", listUnits(db), dump.units),
    sameRows(
      "Журнал",
      journalRecords(db, { dateFrom: null, dateTo: null, unitId: null, limit: JOURNAL_EXPORT_ROW_LIMIT }),
      dump.journalAll,
    ),
    sameRows(
      "Журнал за июнь",
      journalRecords(db, {
        dateFrom: dump.june.dateFrom,
        dateTo: dump.june.dateTo,
        unitId: null,
        limit: JOURNAL_EXPORT_ROW_LIMIT,
      }),
      dump.journalJune,
    ),
    sameRows(
      "Журнал подразделения",
      journalRecords(db, { dateFrom: null, dateTo: null, unitId: dump.unitId, limit: JOURNAL_EXPORT_ROW_LIMIT }),
      dump.journalUnit,
    ),
    sameRows(
      "Журнал с лимитом",
      journalRecords(db, { dateFrom: null, dateTo: null, unitId: null, limit: 2 }),
      dump.journalLimit2,
    ),
    sameRows("Число строк журнала", countJournal(db, { dateFrom: null, dateTo: null, unitId: null }), dump.counts.all),
    sameRows(
      "Число строк за июнь",
      countJournal(db, { dateFrom: dump.june.dateFrom, dateTo: dump.june.dateTo, unitId: null }),
      dump.counts.june,
    ),
    sameRows(
      "Число строк подразделения",
      countJournal(db, { dateFrom: null, dateTo: null, unitId: dump.unitId }),
      dump.counts.unit,
    ),
  ];
  if (dump.searchSerial.length === 0) {
    return "Поиск по заводскому номеру ничего не нашёл.";
  }
  if (appliedJournalLimit(100_001) !== JOURNAL_EXPORT_ROW_LIMIT) {
    return "Лимит журнала поднялся выше допустимого.";
  }
  for (const check of dump.loginChecks) {
    const role = authenticate(db, check.login, check.password);
    if (role !== check.role) {
      return "Вход не совпал с эталоном.";
    }
  }
  return checks.find((item) => item != null) ?? null;
}
