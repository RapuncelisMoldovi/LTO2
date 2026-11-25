import Database from "better-sqlite3";
import { assertCanWrite } from "./session";

export class ReverseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReverseError";
  }
}

export type ReverseTarget = {
  postingId: string | null;
  journalId: number | null;
};

type JournalRow = {
  id: number;
  opType: string;
  variantId: number;
  itemType: string;
  quantity: number;
  factorySn: string;
  manufactureYear: number | null;
  qtyCat1: number | null;
  qtyCat2: number | null;
  workOrderId: number | null;
  docName: string;
  workOrderNo: string;
  itemName: string;
  sizeName: string;
  fullCode: string;
};

const LOAD_SQL = `
SELECT
    j.id AS id,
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
    j.manufacture_year AS manufacture_year
FROM journal j
JOIN variants v ON j.variant_id = v.id
JOIN items i ON v.item_id = i.id
LEFT JOIN work_orders wo ON j.work_order_id = wo.id
`;

const ORDER_SQL = "ORDER BY date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date)) DESC, j.id DESC";

function optionalInt(value: unknown): number | null {
  if (value == null || value === "") {
    return null;
  }
  return Number(value);
}

function mapRow(row: Record<string, unknown>): JournalRow {
  return {
    id: Number(row.id),
    opType: String(row.op_type ?? ""),
    variantId: Number(row.variant_id),
    itemType: String(row.item_type ?? ""),
    quantity: Number(row.quantity ?? 0),
    factorySn: row.factory_sn == null ? "" : String(row.factory_sn),
    manufactureYear: optionalInt(row.manufacture_year),
    qtyCat1: optionalInt(row.qty_cat1),
    qtyCat2: optionalInt(row.qty_cat2),
    workOrderId: optionalInt(row.work_order_id),
    docName: row.doc_name == null ? "" : String(row.doc_name),
    workOrderNo: row.work_order_no == null ? "" : String(row.work_order_no),
    itemName: row.item_name == null ? "" : String(row.item_name),
    sizeName: row.size_name == null ? "" : String(row.size_name),
    fullCode: row.full_code == null ? "" : String(row.full_code),
  };
}

export function loadReverseRows(db: Database.Database, target: ReverseTarget): JournalRow[] {
  const postingId = (target.postingId ?? "").trim();
  if (postingId) {
    const rows = db
      .prepare(`${LOAD_SQL} WHERE TRIM(COALESCE(j.posting_id, '')) = ? ${ORDER_SQL}`)
      .all(postingId) as Array<Record<string, unknown>>;
    return rows.map(mapRow);
  }
  if (target.journalId == null) {
    return [];
  }
  const rows = db
    .prepare(
      `${LOAD_SQL} WHERE j.id = ? AND TRIM(COALESCE(j.posting_id, '')) = '' ${ORDER_SQL}`,
    )
    .all(target.journalId) as Array<Record<string, unknown>>;
  return rows.map(mapRow);
}

function categoryPair(row: JournalRow): [number, number] | null {
  if (row.qtyCat1 == null && row.qtyCat2 == null) {
    return null;
  }
  return [Number(row.qtyCat1 ?? 0), Number(row.qtyCat2 ?? 0)];
}

function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function adjustQty(db: Database.Database, variantId: number, delta: number, category: number): void {
  if (delta >= 0) {
    db.prepare(
      `INSERT INTO stock_qty(variant_id, category, quantity)
       VALUES (?, ?, ?)
       ON CONFLICT(variant_id, category) DO UPDATE SET quantity = quantity + excluded.quantity`,
    ).run(variantId, category, delta);
    return;
  }
  const info = db
    .prepare(
      "UPDATE stock_qty SET quantity = quantity + ? WHERE variant_id = ? AND category = ?",
    )
    .run(delta, variantId, category);
  if (info.changes !== 1) {
    throw new ReverseError(`Нет остатка категории ${category} для изменения на ${delta}`);
  }
}

function serialExists(db: Database.Database, variantId: number, factorySn: string): boolean {
  const row = db
    .prepare("SELECT id FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { id: number } | undefined;
  return row != null;
}

function addSerial(
  db: Database.Database,
  variantId: number,
  factorySn: string,
  manufactureYear: number | null,
  category: number,
): void {
  db.prepare(
    "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
  ).run(variantId, factorySn.trim(), manufactureYear, category);
}

function removeSerial(db: Database.Database, variantId: number, factorySn: string): void {
  const cleaned = factorySn.trim();
  const info = db
    .prepare("DELETE FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .run(variantId, cleaned);
  if (info.changes === 0) {
    throw new ReverseError(`S/N «${cleaned}» не найден на складе`);
  }
}

function recomputeWorkOrder(db: Database.Database, workOrderId: number): void {
  const items = db
    .prepare(
      `SELECT variant_id, quantity AS requested_qty
       FROM work_order_items
       WHERE work_order_id = ?`,
    )
    .all(workOrderId) as Array<{ variant_id: number; requested_qty: number }>;
  let status = "не реализован";
  if (items.length > 0) {
    const issuedRows = db
      .prepare(
        `SELECT j.variant_id AS variant_id,
                SUM(CASE WHEN i.type = 'qty' THEN COALESCE(j.quantity, 0) ELSE 1 END) AS issued_qty
         FROM journal j
         JOIN variants v ON v.id = j.variant_id
         JOIN items i ON i.id = v.item_id
         WHERE j.op_type = 'OUT' AND j.work_order_id = ?
         GROUP BY j.variant_id`,
      )
      .all(workOrderId) as Array<{ variant_id: number; issued_qty: number }>;
    const issued = new Map(issuedRows.map((row) => [Number(row.variant_id), Number(row.issued_qty ?? 0)]));
    let requested = 0;
    let issuedTotal = 0;
    for (const item of items) {
      const req = Number(item.requested_qty ?? 0);
      requested += req;
      const got = issued.get(Number(item.variant_id)) ?? 0;
      issuedTotal += Math.min(req, Math.max(got, 0));
    }
    if (issuedTotal <= 0) {
      status = "не реализован";
    } else if (issuedTotal >= requested) {
      status = "реализован";
    } else {
      status = "реализован частично";
    }
  }
  db.prepare("UPDATE work_orders SET status = ? WHERE id = ?").run(status, workOrderId);
}

function sqlitePhrase(error: { message: string }): string {
  const text = error.message.toLowerCase();
  if (text.includes("unique")) {
    return "Такая запись уже есть.";
  }
  if (text.includes("foreign key")) {
    return "Запись связана с другими данными.";
  }
  if (text.includes("not null")) {
    return "Не заполнено обязательное поле.";
  }
  if (text.includes("check")) {
    return "Значение не проходит проверку учёта.";
  }
  return "Операция противоречит правилам учёта.";
}

function reverseRows(db: Database.Database, rows: JournalRow[]): void {
  const workOrders = new Set<number>();
  const audit = db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const person = db.prepare("SELECT id FROM person_issues WHERE journal_id = ?");
  const deletePerson = db.prepare("DELETE FROM person_issues WHERE journal_id = ?");
  const deleteJournal = db.prepare("DELETE FROM journal WHERE id = ?");
  for (const row of rows) {
    if (row.workOrderId) {
      workOrders.add(row.workOrderId);
    }
    const split = categoryPair(row);
    const qty = Number(row.quantity || 0);
    if (row.itemType === "qty") {
      if (row.opType === "IN") {
        if (split == null) {
          const linked = person.get(row.id) as { id: number } | undefined;
          adjustQty(db, row.variantId, -qty, linked ? 2 : 1);
        } else {
          if (split[0]) {
            adjustQty(db, row.variantId, -split[0], 1);
          }
          if (split[1]) {
            adjustQty(db, row.variantId, -split[1], 2);
          }
        }
      } else if (split == null) {
        adjustQty(db, row.variantId, qty, 1);
      } else {
        if (split[0]) {
          adjustQty(db, row.variantId, split[0], 1);
        }
        if (split[1]) {
          adjustQty(db, row.variantId, split[1], 2);
        }
      }
    } else if (row.opType === "IN") {
      removeSerial(db, row.variantId, row.factorySn);
    } else {
      if (serialExists(db, row.variantId, row.factorySn)) {
        throw new ReverseError(`S/N «${row.factorySn}» уже на складе — возможно, операция уже была отменена`);
      }
      let category = 1;
      if (split != null && split[1] && !split[0]) {
        category = 2;
      }
      addSerial(db, row.variantId, row.factorySn, row.manufactureYear, category);
    }
    if (person.get(row.id)) {
      deletePerson.run(row.id);
    }
    deleteJournal.run(row.id);
    audit.run(stamp(), "JOURNAL_REVERSE", "journal", row.id, `reversed op=${row.opType} variant_id=${row.variantId}`, "");
  }
  for (const workOrderId of workOrders) {
    recomputeWorkOrder(db, workOrderId);
  }
}

/** Отмена одной проводки. Пустой набор строк не пишет в базу. */
export function reversePosting(db: Database.Database, target: ReverseTarget): number {
  assertCanWrite();
  const rows = loadReverseRows(db, target);
  if (rows.length === 0) {
    return 0;
  }
  try {
    db.transaction(() => {
      reverseRows(db, rows);
    })();
  } catch (error) {
    if (error instanceof ReverseError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new ReverseError(sqlitePhrase(error));
    }
    throw error;
  }
  return rows.length;
}

export type OperationView = {
  opType: string;
  docName: string;
  workOrderNo: string;
  units: number;
  positions: number;
  rows: Array<{
    itemName: string;
    sizeName: string;
    fullCode: string;
    itemType: string;
    opType: string;
    quantity: number;
    factorySn: string;
    manufactureYear: number | null;
    qtyCat1: number | null;
    qtyCat2: number | null;
  }>;
};

export function operationView(db: Database.Database, target: ReverseTarget): OperationView | null {
  const rows = loadReverseRows(db, target);
  if (rows.length === 0) {
    return null;
  }
  const first = rows[0];
  let units = 0;
  for (const row of rows) {
    units += row.itemType === "serial" ? 1 : row.quantity;
  }
  let workOrderNo = "";
  for (const row of rows) {
    if (row.workOrderNo.trim()) {
      workOrderNo = row.workOrderNo.trim();
      break;
    }
  }
  return {
    opType: first.opType,
    docName: first.docName,
    workOrderNo,
    units,
    positions: rows.length,
    rows: rows.map((row) => ({
      itemName: row.itemName,
      sizeName: row.sizeName,
      fullCode: row.fullCode,
      itemType: row.itemType,
      opType: row.opType,
      quantity: row.quantity,
      factorySn: row.factorySn,
      manufactureYear: row.manufactureYear,
      qtyCat1: row.qtyCat1,
      qtyCat2: row.qtyCat2,
    })),
  };
}
