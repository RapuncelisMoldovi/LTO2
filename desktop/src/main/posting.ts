import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { lowerText } from "./lowerText";
import { assertCanWrite } from "./session";

export class PostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PostError";
  }
}

export type BasketLine = {
  variantId: number;
  qty?: number;
  sn?: string | null;
  category?: number | null;
  manufactureYear?: number | null;
};

export type PostInput = {
  opType: "IN" | "OUT";
  docName: string;
  docDate: string;
  unitId: number | null;
  workOrderId: number | null;
  lines: BasketLine[];
};

type VariantRow = {
  id: number;
  itemType: string;
  itemName: string;
  sizeName: string;
};

const VARIANT_STOCK_SQL = `
SELECT
    v.id AS variant_id,
    v.full_code,
    v.size_name,
    i.id AS item_id,
    i.name AS item_name,
    i.type AS item_type,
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
    END AS stock_cat2,
    CASE
        WHEN i.type = 'qty' THEN (
            SELECT COALESCE(SUM(sq.quantity), 0) FROM stock_qty sq
            WHERE sq.variant_id = v.id
        )
        ELSE (SELECT COUNT(*) FROM stock_serial ss WHERE ss.variant_id = v.id)
    END AS stock_value
`;

export type VariantHit = {
  variantId: number;
  fullCode: string;
  sizeName: string;
  itemId: number;
  itemName: string;
  itemType: string;
  uom: string;
  stockCat1: number;
  stockCat2: number;
};

export type WorkOrderRow = {
  id: number;
  orderNo: string;
  description: string;
  status: string;
  unitId: number | null;
  unitName: string;
  percent: number;
};

export type WorkOrderItemRow = {
  id: number;
  variantId: number;
  fullCode: string;
  sizeName: string;
  itemName: string;
  itemType: string;
  quantity: number;
};

export type RemainingLine = WorkOrderItemRow & { qty: number };

function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function todayIso(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

export function coerceDocDate(value: string | null | undefined): string {
  const raw = (value ?? "").trim();
  if (!raw) {
    return todayIso();
  }
  const day = raw.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    throw new PostError("Дата документа должна быть в формате ГГГГ-ММ-ДД");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const parsed = new Date(year, month - 1, date);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== date) {
    throw new PostError("Дата документа должна быть в формате ГГГГ-ММ-ДД");
  }
  return day;
}

export function checkManufactureYear(value: number | null | undefined): number | null {
  if (value == null) {
    return null;
  }
  const text = String(value);
  if (text.length !== 4) {
    throw new PostError("Год выпуска: введите 4 цифры (например, 2024) или оставьте поле пустым.");
  }
  if (value < 1900 || value > 2100) {
    throw new PostError("Год выпуска: допустимы значения от 1900 до 2100.");
  }
  return value;
}

function inCategory(value: number | null | undefined): number {
  return Number(value) === 2 ? 2 : 1;
}

function pairFor(category: number, qty: number): [number, number] {
  return category === 2 ? [0, qty] : [qty, 0];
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

function mapHit(row: Record<string, unknown>): VariantHit {
  return {
    variantId: Number(row.variant_id),
    fullCode: String(row.full_code ?? ""),
    sizeName: String(row.size_name ?? ""),
    itemId: Number(row.item_id),
    itemName: String(row.item_name ?? ""),
    itemType: String(row.item_type ?? ""),
    uom: String(row.uom ?? ""),
    stockCat1: Number(row.stock_cat1 ?? 0),
    stockCat2: Number(row.stock_cat2 ?? 0),
  };
}

export function searchVariants(db: Database.Database, text: string, onlyInStock: boolean): VariantHit[] {
  const pattern = `%${lowerText(text.trim())}%`;
  const rows = db
    .prepare(
      `${VARIANT_STOCK_SQL}
       FROM variants v
       JOIN items i ON v.item_id = i.id
       WHERE COALESCE(i.archived, 0) = 0
         AND COALESCE(v.archived, 0) = 0
         AND (lower_text(v.full_code) LIKE ?
          OR lower_text(i.name) LIKE ?
          OR lower_text(COALESCE(v.size_name, '')) LIKE ?)
       ORDER BY i.name COLLATE NOCASE, v.size_name COLLATE NOCASE`,
    )
    .all(pattern, pattern, pattern) as Array<Record<string, unknown>>;
  const hits = rows.map(mapHit);
  if (!onlyInStock) {
    return hits;
  }
  return hits.filter((row) => row.stockCat1 + row.stockCat2 > 0);
}

export function recentVariants(db: Database.Database, limit = 40): VariantHit[] {
  const rows = db
    .prepare(
      `${VARIANT_STOCK_SQL}
       FROM journal j
       JOIN variants v ON v.id = j.variant_id AND COALESCE(v.archived, 0) = 0
       JOIN items i ON i.id = v.item_id AND COALESCE(i.archived, 0) = 0
       GROUP BY v.id
       ORDER BY MAX(j.id) DESC
       LIMIT ?`,
    )
    .all(limit) as Array<Record<string, unknown>>;
  if (rows.length > 0) {
    return rows.map(mapHit);
  }
  return searchVariants(db, "", false).slice(0, limit);
}

export function qtyStock(db: Database.Database, variantId: number): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_qty WHERE variant_id = ?")
    .get(variantId) as { q: number };
  return Number(row.q ?? 0);
}

function loadVariant(db: Database.Database, variantId: number): VariantRow {
  const row = db
    .prepare(
      `SELECT v.id AS id, i.type AS item_type, i.name AS item_name, v.size_name AS size_name
       FROM variants v JOIN items i ON i.id = v.item_id
       WHERE v.id = ?`,
    )
    .get(variantId) as { id: number; item_type: string; item_name: string; size_name: string } | undefined;
  if (!row) {
    throw new PostError("Выберите позицию из результатов поиска.");
  }
  return {
    id: Number(row.id),
    itemType: String(row.item_type),
    itemName: String(row.item_name ?? ""),
    sizeName: String(row.size_name ?? ""),
  };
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
    .prepare("UPDATE stock_qty SET quantity = quantity + ? WHERE variant_id = ? AND category = ?")
    .run(delta, variantId, category);
  if (info.changes !== 1) {
    throw new PostError(`Нет остатка категории ${category} для изменения на ${delta}`);
  }
}

function deductQty(db: Database.Database, variantId: number, qty: number): [number, number] {
  const rows = db
    .prepare("SELECT category, quantity FROM stock_qty WHERE variant_id = ? ORDER BY category")
    .all(variantId) as Array<{ category: number; quantity: number }>;
  const total = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  if (total < qty) {
    throw new PostError(`Недостаточно на складе: требуется ${qty}, доступно ${total}`);
  }
  let remaining = qty;
  let cat1 = 0;
  let cat2 = 0;
  const update = db.prepare(
    "UPDATE stock_qty SET quantity = quantity - ? WHERE variant_id = ? AND category = ?",
  );
  for (const row of rows) {
    const take = Math.min(Number(row.quantity), remaining);
    if (take <= 0) {
      continue;
    }
    update.run(take, variantId, row.category);
    if (Number(row.category) === 2) {
      cat2 += take;
    } else {
      cat1 += take;
    }
    remaining -= take;
    if (remaining === 0) {
      break;
    }
  }
  if (remaining !== 0) {
    throw new PostError(`Недостаточно на складе: требуется ${qty}, не списано ${remaining}`);
  }
  return [cat1, cat2];
}

function serialExists(db: Database.Database, variantId: number, factorySn: string): boolean {
  const row = db
    .prepare("SELECT id FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { id: number } | undefined;
  return row != null;
}

function serialYear(db: Database.Database, variantId: number, factorySn: string): number | null {
  const row = db
    .prepare("SELECT manufacture_year FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { manufacture_year: number | null } | undefined;
  if (!row || row.manufacture_year == null) {
    return null;
  }
  return Number(row.manufacture_year);
}

function serialCategory(db: Database.Database, variantId: number, factorySn: string): number | null {
  const row = db
    .prepare("SELECT category FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { category: number } | undefined;
  return row ? Number(row.category) : null;
}

export function variantSerials(
  db: Database.Database,
  variantId: number,
): Array<{ factorySn: string; manufactureYear: number | null; category: number }> {
  const rows = db
    .prepare(
      `SELECT factory_sn, manufacture_year, category
       FROM stock_serial WHERE variant_id = ?
       ORDER BY factory_sn COLLATE NOCASE`,
    )
    .all(variantId) as Array<{ factory_sn: string; manufacture_year: number | null; category: number }>;
  return rows.map((row) => ({
    factorySn: String(row.factory_sn),
    manufactureYear: row.manufacture_year == null ? null : Number(row.manufacture_year),
    category: Number(row.category ?? 1),
  }));
}

function recomputeWorkOrder(db: Database.Database, workOrderId: number): void {
  const items = db
    .prepare("SELECT variant_id, quantity AS requested_qty FROM work_order_items WHERE work_order_id = ?")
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
      issuedTotal += Math.min(req, Math.max(issued.get(Number(item.variant_id)) ?? 0, 0));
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

function fulfillment(db: Database.Database, workOrderId: number): number {
  const items = db
    .prepare("SELECT variant_id, quantity AS requested_qty FROM work_order_items WHERE work_order_id = ?")
    .all(workOrderId) as Array<{ variant_id: number; requested_qty: number }>;
  if (items.length === 0) {
    return 0;
  }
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
  const requested = items.reduce((sum, row) => sum + Number(row.requested_qty ?? 0), 0);
  const done = items.reduce((sum, row) => sum + Number(issued.get(Number(row.variant_id)) ?? 0), 0);
  return requested > 0 ? Math.round((done / requested) * 100) : 0;
}

function audit(db: Database.Database, action: string, entityType: string, entityId: number, details: string): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(stamp(), action, entityType, entityId, details, "");
}

export function postBasket(db: Database.Database, input: PostInput): { units: number; positions: number; message: string } {
  assertCanWrite();
  const docName = (input.docName ?? "").trim();
  if (!docName) {
    throw new PostError("Введите номер учётного документа.");
  }
  if (input.unitId == null) {
    throw new PostError("Выберите подразделение из справочника.");
  }
  const unit = db.prepare("SELECT id FROM units WHERE id = ?").get(input.unitId) as { id: number } | undefined;
  if (!unit) {
    throw new PostError("Выберите подразделение из справочника.");
  }
  const lines = input.lines ?? [];
  if (lines.length === 0) {
    throw new PostError("Корзина пуста. Добавьте позицию из поиска.");
  }
  const docDate = coerceDocDate(input.docDate);
  const opType = input.opType === "OUT" ? "OUT" : "IN";
  for (const line of lines) {
    const variant = loadVariant(db, line.variantId);
    if (variant.itemType === "qty" && Number(line.qty ?? 0) <= 0) {
      throw new PostError("Количество должно быть больше 0.");
    }
    if (variant.itemType === "serial") {
      checkManufactureYear(line.manufactureYear);
    }
  }
  const seen = new Set<string>();
  for (const line of lines) {
    const sn = (line.sn ?? "").trim();
    if (!sn) {
      continue;
    }
    if (seen.has(sn)) {
      throw new PostError(`S/N «${sn}» указан в строке несколько раз.`);
    }
    seen.add(sn);
  }

  const postingId = randomBytes(16).toString("hex");
  let units = 0;
  try {
    db.transaction(() => {
      const insertJournal = db.prepare(
        `INSERT INTO journal(
            date, op_type, variant_id, quantity, factory_sn, manufacture_year,
            unit_id, doc_name, work_order_id, posting_id, doc_date, qty_cat1, qty_cat2
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const line of lines) {
        const variant = loadVariant(db, line.variantId);
        if (variant.itemType === "qty") {
          const qty = Number(line.qty ?? 0);
          let cat1 = 0;
          let cat2 = 0;
          if (opType === "IN") {
            const category = inCategory(line.category);
            adjustQty(db, variant.id, qty, category);
            [cat1, cat2] = pairFor(category, qty);
          } else {
            [cat1, cat2] = deductQty(db, variant.id, qty);
          }
          const info = insertJournal.run(
            stamp(),
            opType,
            variant.id,
            qty,
            null,
            null,
            input.unitId,
            docName,
            input.workOrderId,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          audit(db, "JOURNAL_INSERT", "journal", Number(info.lastInsertRowid), `op=${opType} variant_id=${variant.id} doc=${docName}`);
          units += qty;
        } else {
          const sn = (line.sn ?? "").trim();
          if (!sn) {
            throw new PostError("Введите заводской номер (S/N) или несколько номеров через запятую.");
          }
          let year: number | null = null;
          let category = 1;
          if (opType === "IN") {
            if (serialExists(db, variant.id, sn)) {
              throw new PostError(`S/N «${sn}» уже числится на складе по этой позиции`);
            }
            year = checkManufactureYear(line.manufactureYear);
            category = inCategory(line.category);
            db.prepare(
              "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
            ).run(variant.id, sn, year, category);
          } else {
            category = serialCategory(db, variant.id, sn) ?? 0;
            if (!category) {
              throw new PostError(`S/N «${sn}» не найден на складе`);
            }
            year = serialYear(db, variant.id, sn);
            const removed = db
              .prepare("DELETE FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
              .run(variant.id, sn);
            if (removed.changes === 0) {
              throw new PostError(`S/N «${sn}» не найден на складе`);
            }
          }
          const [cat1, cat2] = pairFor(category, 1);
          const info = insertJournal.run(
            stamp(),
            opType,
            variant.id,
            1,
            sn,
            year,
            input.unitId,
            docName,
            input.workOrderId,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          audit(db, "JOURNAL_INSERT", "journal", Number(info.lastInsertRowid), `op=${opType} variant_id=${variant.id} doc=${docName}`);
          units += 1;
        }
      }
      if (input.workOrderId) {
        recomputeWorkOrder(db, input.workOrderId);
      }
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
  const positions = lines.length;
  const message =
    opType === "IN"
      ? `Приход проведён: ${units} ед. (${positions} поз.), документ ${docName}.`
      : `Выдача проведена: ${units} ед. (${positions} поз.), документ ${docName}.`;
  return { units, positions, message };
}

export function listWorkOrders(db: Database.Database, search: string): WorkOrderRow[] {
  const pattern = `%${lowerText(search.trim())}%`;
  const rows = db
    .prepare(
      `SELECT wo.id, wo.order_no, wo.description, wo.status, wo.unit_id, u.name AS unit_name
       FROM work_orders wo
       LEFT JOIN units u ON u.id = wo.unit_id
       WHERE lower_text(wo.order_no) LIKE ?
          OR lower_text(COALESCE(wo.description, '')) LIKE ?
          OR lower_text(COALESCE(u.name, '')) LIKE ?
          OR lower_text(wo.status) LIKE ?
       ORDER BY wo.id DESC`,
    )
    .all(pattern, pattern, pattern, pattern) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    orderNo: String(row.order_no ?? ""),
    description: String(row.description ?? ""),
    status: String(row.status ?? ""),
    unitId: row.unit_id == null ? null : Number(row.unit_id),
    unitName: row.unit_name == null ? "" : String(row.unit_name),
    percent: fulfillment(db, Number(row.id)),
  }));
}

export function workOrderItems(db: Database.Database, workOrderId: number): WorkOrderItemRow[] {
  const rows = db
    .prepare(
      `SELECT woi.id, woi.variant_id, woi.quantity AS requested_qty,
              v.full_code, v.size_name, i.name AS item_name, i.type AS item_type
       FROM work_order_items woi
       JOIN variants v ON v.id = woi.variant_id
       JOIN items i ON i.id = v.item_id
       WHERE woi.work_order_id = ?
       ORDER BY i.name COLLATE NOCASE, v.size_name COLLATE NOCASE`,
    )
    .all(workOrderId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    variantId: Number(row.variant_id),
    fullCode: String(row.full_code ?? ""),
    sizeName: String(row.size_name ?? ""),
    itemName: String(row.item_name ?? ""),
    itemType: String(row.item_type ?? ""),
    quantity: Number(row.requested_qty ?? 0),
  }));
}

export function remainingItems(db: Database.Database, workOrderId: number): RemainingLine[] {
  const items = workOrderItems(db, workOrderId);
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
  return items
    .map((item) => ({ ...item, qty: Math.max(0, item.quantity - (issued.get(item.variantId) ?? 0)) }))
    .filter((item) => item.qty > 0);
}

export function addWorkOrder(
  db: Database.Database,
  orderNo: string,
  unitId: number | null,
  description: string,
): number {
  assertCanWrite();
  const number = (orderNo ?? "").trim();
  if (!number) {
    throw new PostError("Введите номер наряда.");
  }
  try {
    return db.transaction(() => {
      const info = db
        .prepare(
          "INSERT INTO work_orders(created_at, order_no, unit_id, description, status) VALUES (?, ?, ?, ?, ?)",
        )
        .run(stamp(), number, unitId, (description ?? "").trim(), "не реализован");
      const id = Number(info.lastInsertRowid);
      audit(db, "WORK_ORDER_INSERT", "work_orders", id, `order_no=${number} status=не реализован`);
      return id;
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function updateWorkOrder(
  db: Database.Database,
  workOrderId: number,
  orderNo: string,
  unitId: number | null,
  description: string,
): void {
  assertCanWrite();
  const number = (orderNo ?? "").trim();
  if (!number) {
    throw new PostError("Введите номер наряда.");
  }
  const current = db.prepare("SELECT status FROM work_orders WHERE id = ?").get(workOrderId) as
    | { status: string }
    | undefined;
  if (!current) {
    throw new PostError("Выберите наряд для редактирования.");
  }
  const status = current.status || "не реализован";
  try {
    db.transaction(() => {
      db.prepare("UPDATE work_orders SET order_no = ?, unit_id = ?, description = ?, status = ? WHERE id = ?").run(
        number,
        unitId,
        (description ?? "").trim(),
        status,
        workOrderId,
      );
      audit(db, "WORK_ORDER_UPDATE", "work_orders", workOrderId, `order_no=${number} status=${status}`);
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function deleteWorkOrder(db: Database.Database, workOrderId: number): void {
  assertCanWrite();
  try {
    db.transaction(() => {
      db.prepare("DELETE FROM work_order_items WHERE work_order_id = ?").run(workOrderId);
      db.prepare("DELETE FROM work_orders WHERE id = ?").run(workOrderId);
      audit(db, "WORK_ORDER_DELETE", "work_orders", workOrderId, "");
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function addWorkOrderItem(db: Database.Database, workOrderId: number, variantId: number, quantity: number): void {
  assertCanWrite();
  if (quantity <= 0) {
    throw new PostError("Количество должно быть больше 0.");
  }
  try {
    db.transaction(() => {
      const existing = db
        .prepare("SELECT id, quantity FROM work_order_items WHERE work_order_id = ? AND variant_id = ?")
        .get(workOrderId, variantId) as { id: number; quantity: number } | undefined;
      let itemId: number;
      if (existing) {
        db.prepare("UPDATE work_order_items SET quantity = ? WHERE id = ?").run(
          Number(existing.quantity) + quantity,
          existing.id,
        );
        itemId = Number(existing.id);
      } else {
        const info = db
          .prepare("INSERT INTO work_order_items(work_order_id, variant_id, quantity) VALUES (?, ?, ?)")
          .run(workOrderId, variantId, quantity);
        itemId = Number(info.lastInsertRowid);
      }
      audit(
        db,
        "WORK_ORDER_ITEM_UPSERT",
        "work_order_items",
        itemId,
        `work_order_id=${workOrderId} variant_id=${variantId} qty=${quantity}`,
      );
      recomputeWorkOrder(db, workOrderId);
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function updateWorkOrderItemQty(db: Database.Database, itemId: number, quantity: number): void {
  assertCanWrite();
  const row = db.prepare("SELECT work_order_id FROM work_order_items WHERE id = ?").get(itemId) as
    | { work_order_id: number }
    | undefined;
  if (!row) {
    return;
  }
  try {
    db.transaction(() => {
      db.prepare("UPDATE work_order_items SET quantity = ? WHERE id = ?").run(quantity, itemId);
      audit(db, "WORK_ORDER_ITEM_UPDATE", "work_order_items", itemId, `qty=${quantity}`);
      recomputeWorkOrder(db, Number(row.work_order_id));
    })();
  } catch (error) {
    if (error instanceof PostError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PostError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function deleteWorkOrderItem(db: Database.Database, itemId: number): void {
  assertCanWrite();
  const row = db.prepare("SELECT work_order_id FROM work_order_items WHERE id = ?").get(itemId) as
    | { work_order_id: number }
    | undefined;
  if (!row) {
    return;
  }
  db.transaction(() => {
    db.prepare("DELETE FROM work_order_items WHERE id = ?").run(itemId);
    audit(db, "WORK_ORDER_ITEM_DELETE", "work_order_items", itemId, "");
    recomputeWorkOrder(db, Number(row.work_order_id));
  })();
}

type Step =
  | {
      op: "post";
      opType: "IN" | "OUT";
      docName: string;
      docDate?: string;
      unitName?: string | null;
      workOrderNo?: string | null;
      lines: Array<{ fullCode: string; qty?: number; sn?: string; category?: number; manufactureYear?: number | null }>;
    }
  | { op: "addOrder"; orderNo: string; unitName?: string | null; description?: string }
  | { op: "updateOrder"; orderNo: string; nextNo: string; unitName?: string | null; description?: string }
  | { op: "deleteOrder"; orderNo: string }
  | { op: "addItem"; orderNo: string; fullCode: string; quantity: number }
  | { op: "updateItem"; orderNo: string; fullCode: string; quantity: number }
  | { op: "deleteItem"; orderNo: string; fullCode: string };

export type PostingCommand = {
  role: "учёт" | "просмотр" | null;
  steps: Step[];
};

function unitIdByName(db: Database.Database, name: string | null | undefined): number | null {
  const cleaned = (name ?? "").trim();
  if (!cleaned) {
    return null;
  }
  const row = db.prepare("SELECT id FROM units WHERE name = ?").get(cleaned) as { id: number } | undefined;
  if (!row) {
    throw new PostError("Выберите подразделение из справочника.");
  }
  return Number(row.id);
}

function orderIdByNo(db: Database.Database, orderNo: string): number {
  const row = db.prepare("SELECT id FROM work_orders WHERE order_no = ? ORDER BY id LIMIT 1").get(orderNo) as
    | { id: number }
    | undefined;
  if (!row) {
    throw new PostError("Выберите наряд из списка.");
  }
  return Number(row.id);
}

function variantIdByCode(db: Database.Database, fullCode: string): number {
  const row = db
    .prepare(
      `SELECT v.id AS id FROM variants v
       WHERE v.full_code = ? AND COALESCE(v.archived, 0) = 0
       ORDER BY v.id LIMIT 1`,
    )
    .get(fullCode) as { id: number } | undefined;
  if (!row) {
    throw new PostError("Выберите позицию из результатов поиска.");
  }
  return Number(row.id);
}

export function applyPostingSteps(db: Database.Database, steps: Step[]): void {
  for (const step of steps) {
    if (step.op === "post") {
      postBasket(db, {
        opType: step.opType,
        docName: step.docName,
        docDate: step.docDate ?? "",
        unitId: unitIdByName(db, step.unitName),
        workOrderId: step.workOrderNo ? orderIdByNo(db, step.workOrderNo) : null,
        lines: (step.lines ?? []).map((line) => ({
          variantId: variantIdByCode(db, line.fullCode),
          qty: line.qty,
          sn: line.sn,
          category: line.category,
          manufactureYear: line.manufactureYear,
        })),
      });
    } else if (step.op === "addOrder") {
      addWorkOrder(db, step.orderNo, unitIdByName(db, step.unitName), step.description ?? "");
    } else if (step.op === "updateOrder") {
      updateWorkOrder(db, orderIdByNo(db, step.orderNo), step.nextNo, unitIdByName(db, step.unitName), step.description ?? "");
    } else if (step.op === "deleteOrder") {
      deleteWorkOrder(db, orderIdByNo(db, step.orderNo));
    } else if (step.op === "addItem") {
      addWorkOrderItem(db, orderIdByNo(db, step.orderNo), variantIdByCode(db, step.fullCode), step.quantity);
    } else if (step.op === "updateItem") {
      const orderId = orderIdByNo(db, step.orderNo);
      const variantId = variantIdByCode(db, step.fullCode);
      const item = db
        .prepare("SELECT id FROM work_order_items WHERE work_order_id = ? AND variant_id = ?")
        .get(orderId, variantId) as { id: number } | undefined;
      if (!item) {
        throw new PostError("Выберите позицию для изменения количества.");
      }
      updateWorkOrderItemQty(db, Number(item.id), step.quantity);
    } else {
      const orderId = orderIdByNo(db, step.orderNo);
      const variantId = variantIdByCode(db, step.fullCode);
      const item = db
        .prepare("SELECT id FROM work_order_items WHERE work_order_id = ? AND variant_id = ?")
        .get(orderId, variantId) as { id: number } | undefined;
      if (!item) {
        throw new PostError("Выберите позицию для удаления.");
      }
      deleteWorkOrderItem(db, Number(item.id));
    }
  }
}
