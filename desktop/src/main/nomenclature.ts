import Database from "better-sqlite3";
import type { NomenclatureItem } from "../shared/ipc";
import { assertCanWrite } from "./session";

export class NomenclatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NomenclatureError";
  }
}

const FLIGHT = "лётное снаряжение";
const PARACHUTE = "парашютно-десантное";
const CATEGORIES = new Set([FLIGHT, PARACHUTE]);

export function normalizeCategory(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return CATEGORIES.has(text) ? text : FLIGHT;
}

type Step =
  | {
      op: "createItem";
      name: string;
      baseCode: string;
      uom: string;
      itemType: string;
      category: string;
    }
  | {
      op: "updateItem";
      baseCode: string;
      name: string;
      uom: string;
      itemType: string;
      category: string;
    }
  | {
      op: "updateVariant";
      fullCode: string;
      sizeName: string;
      nextFullCode: string;
    }
  | {
      op: "addVariant";
      baseCode: string;
      sizeName: string;
      fullCode: string;
    }
  | { op: "deleteItem"; baseCode: string }
  | { op: "deleteVariant"; fullCode: string };

export type NomenclatureCommand = {
  role: "учёт" | "просмотр" | null;
  steps: Step[];
};

function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function audit(
  db: Database.Database,
  action: string,
  entityType: string,
  entityId: number,
  details: string,
): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(stamp(), action, entityType, entityId, details, "");
}

function mapSqlite(error: unknown): string | null {
  if (!(error instanceof Database.SqliteError)) {
    return null;
  }
  const text = error.message;
  if (text.includes("variants.full_code")) {
    return "Вариант с таким полным кодом уже существует.";
  }
  if (text.includes("UNIQUE")) {
    return "Не удалось сохранить изделие (возможно, дубликат Н/Н).";
  }
  if (text.includes("CHECK")) {
    return "Не удалось сохранить изделие.";
  }
  return null;
}

function runWrite<T>(db: Database.Database, run: () => T): T {
  assertCanWrite();
  try {
    return db.transaction(run)();
  } catch (error) {
    if (error instanceof NomenclatureError) {
      throw error;
    }
    const message = mapSqlite(error);
    if (message) {
      throw new NomenclatureError(message);
    }
    throw error;
  }
}

function ids(rows: Array<{ id: number }>): number[] {
  return rows.map((row) => Number(row.id));
}

function variantIds(db: Database.Database, itemId: number): number[] {
  return ids(
    db.prepare("SELECT id FROM variants WHERE item_id = ?").all(itemId) as Array<{ id: number }>,
  );
}

function stockCount(db: Database.Database, variantId: number): number {
  const meta = db
    .prepare(
      `SELECT i.type AS item_type
       FROM variants v JOIN items i ON i.id = v.item_id
       WHERE v.id = ?`,
    )
    .get(variantId) as { item_type: string } | undefined;
  if (!meta) {
    return 0;
  }
  if (meta.item_type === "serial") {
    const row = db
      .prepare("SELECT COUNT(*) AS c FROM stock_serial WHERE variant_id = ?")
      .get(variantId) as { c: number };
    return Number(row.c);
  }
  const row = db
    .prepare("SELECT COALESCE(SUM(quantity), 0) AS q FROM stock_qty WHERE variant_id = ?")
    .get(variantId) as { q: number };
  return Number(row.q);
}

function historyForVariants(db: Database.Database, variantIdList: number[]): boolean {
  if (variantIdList.length === 0) {
    return false;
  }
  const marks = variantIdList.map(() => "?").join(", ");
  const journal = db
    .prepare(`SELECT 1 FROM journal WHERE variant_id IN (${marks}) LIMIT 1`)
    .get(...variantIdList);
  if (journal) {
    return true;
  }
  const issued = db
    .prepare(`SELECT 1 FROM person_issues WHERE variant_id IN (${marks}) LIMIT 1`)
    .get(...variantIdList);
  return issued != null;
}

function hasJournalForItem(db: Database.Database, itemId: number): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM journal j
       JOIN variants v ON v.id = j.variant_id
       WHERE v.item_id = ?`,
    )
    .get(itemId) as { cnt: number };
  return Number(row.cnt) > 0;
}

function itemIdByBase(db: Database.Database, baseCode: string): number {
  const row = db
    .prepare(
      "SELECT id FROM items WHERE base_code = ? AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 1",
    )
    .get(baseCode) as { id: number } | undefined;
  if (!row) {
    throw new NomenclatureError("Изделие не найдено.");
  }
  return Number(row.id);
}

function variantIdByFull(db: Database.Database, fullCode: string): number {
  const row = db
    .prepare(
      "SELECT id FROM variants WHERE full_code = ? AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 1",
    )
    .get(fullCode) as { id: number } | undefined;
  if (!row) {
    throw new NomenclatureError("Размер не найден.");
  }
  return Number(row.id);
}

export function addItem(
  db: Database.Database,
  name: string,
  baseCode: string,
  uom: string,
  itemType: string,
  category: string | null,
): number {
  const cat = normalizeCategory(category);
  const cleanName = name.trim();
  const cleanCode = baseCode.trim();
  const cleanUom = uom.trim();
  return runWrite(db, () => {
    const info = db
      .prepare("INSERT INTO items(name, base_code, uom, type, category) VALUES (?, ?, ?, ?, ?)")
      .run(cleanName, cleanCode, cleanUom, itemType, cat);
    const itemId = Number(info.lastInsertRowid);
    audit(db, "ITEM_INSERT", "items", itemId, `name=${cleanName} base_code=${cleanCode} category=${cat}`);
    return itemId;
  });
}

export function addVariant(
  db: Database.Database,
  itemId: number,
  sizeName: string,
  fullCode: string,
  itemType: string,
): number {
  const cleanSize = sizeName.trim();
  const cleanCode = fullCode.trim();
  return runWrite(db, () => {
    const info = db
      .prepare("INSERT INTO variants(item_id, size_name, full_code) VALUES (?, ?, ?)")
      .run(itemId, cleanSize, cleanCode);
    const variantId = Number(info.lastInsertRowid);
    if (itemType === "qty") {
      db.prepare("INSERT OR IGNORE INTO stock_qty(variant_id, quantity) VALUES (?, 0)").run(variantId);
    }
    audit(
      db,
      "VARIANT_INSERT",
      "variants",
      variantId,
      `item_id=${itemId} size=${cleanSize} full_code=${cleanCode}`,
    );
    return variantId;
  });
}

/** Экран, не add_item: вторая транзакция создаёт вариант «Без размера». */
export function createItemWithDefaultVariant(
  db: Database.Database,
  name: string,
  baseCode: string,
  uom: string,
  itemType: string,
  category: string | null,
): number {
  const itemId = addItem(db, name, baseCode, uom, itemType, category);
  addVariant(db, itemId, "Без размера", baseCode, itemType);
  return itemId;
}

export function updateItem(
  db: Database.Database,
  itemId: number,
  name: string,
  baseCode: string,
  uom: string,
  itemType: string,
  category: string | null,
): void {
  const cat = normalizeCategory(category);
  const cleanName = name.trim();
  const cleanCode = baseCode.trim();
  const cleanUom = uom.trim();
  runWrite(db, () => {
    db.prepare(
      "UPDATE items SET name = ?, base_code = ?, uom = ?, type = ?, category = ? WHERE id = ?",
    ).run(cleanName, cleanCode, cleanUom, itemType, cat, itemId);
    audit(db, "ITEM_UPDATE", "items", itemId, `name=${cleanName} base_code=${cleanCode} category=${cat}`);
  });
}

export function updateVariant(
  db: Database.Database,
  variantId: number,
  sizeName: string,
  fullCode: string,
): void {
  const cleanSize = sizeName.trim();
  const cleanCode = fullCode.trim();
  runWrite(db, () => {
    db.prepare("UPDATE variants SET size_name = ?, full_code = ? WHERE id = ?").run(
      cleanSize,
      cleanCode,
      variantId,
    );
    audit(db, "VARIANT_UPDATE", "variants", variantId, `size=${cleanSize} full_code=${cleanCode}`);
  });
}

export function deleteItem(db: Database.Database, itemId: number): void {
  assertCanWrite();
  const variants = variantIds(db, itemId);
  const stock = variants.reduce((sum, variantId) => sum + stockCount(db, variantId), 0);
  if (stock > 0) {
    throw new NomenclatureError("На складе есть остаток. Сначала спишите его. Журнал не удаляется.");
  }
  if (historyForVariants(db, variants) || hasJournalForItem(db, itemId)) {
    runWrite(db, () => {
      db.prepare("UPDATE items SET archived = 1 WHERE id = ?").run(itemId);
      db.prepare("UPDATE variants SET archived = 1 WHERE item_id = ?").run(itemId);
      audit(db, "ITEM_ARCHIVE", "items", itemId, "");
    });
    return;
  }
  runWrite(db, () => {
    if (variants.length > 0) {
      const marks = variants.map(() => "?").join(", ");
      db.prepare(`DELETE FROM work_order_items WHERE variant_id IN (${marks})`).run(...variants);
      db.prepare(`DELETE FROM stock_qty WHERE variant_id IN (${marks})`).run(...variants);
      db.prepare(`DELETE FROM stock_serial WHERE variant_id IN (${marks})`).run(...variants);
    }
    db.prepare("DELETE FROM variants WHERE item_id = ?").run(itemId);
    db.prepare("DELETE FROM items WHERE id = ?").run(itemId);
    audit(db, "ITEM_DELETE", "items", itemId, `variants=[${variants.join(", ")}]`);
  });
}

export function deleteVariant(db: Database.Database, variantId: number): void {
  assertCanWrite();
  if (stockCount(db, variantId) > 0) {
    throw new NomenclatureError("На складе есть остаток этого размера. Журнал не удаляется.");
  }
  if (historyForVariants(db, [variantId])) {
    runWrite(db, () => {
      db.prepare("UPDATE variants SET archived = 1 WHERE id = ?").run(variantId);
      audit(db, "VARIANT_ARCHIVE", "variants", variantId, "");
    });
    return;
  }
  runWrite(db, () => {
    db.prepare("DELETE FROM work_order_items WHERE variant_id = ?").run(variantId);
    db.prepare("DELETE FROM stock_qty WHERE variant_id = ?").run(variantId);
    db.prepare("DELETE FROM stock_serial WHERE variant_id = ?").run(variantId);
    db.prepare("DELETE FROM variants WHERE id = ?").run(variantId);
    audit(db, "VARIANT_DELETE", "variants", variantId, "");
  });
}

export function listNomenclature(db: Database.Database, category: string | null): NomenclatureItem[] {
  const cat = category ? normalizeCategory(category) : null;
  const sql = cat
    ? `SELECT i.id AS item_id, i.name AS item_name, i.base_code, i.uom, i.type AS item_type,
              v.id AS variant_id, v.size_name, v.full_code
       FROM items i
       LEFT JOIN variants v ON v.item_id = i.id AND COALESCE(v.archived, 0) = 0
       WHERE i.category = ? AND COALESCE(i.archived, 0) = 0
       ORDER BY i.name COLLATE NOCASE, v.size_name COLLATE NOCASE`
    : `SELECT i.id AS item_id, i.name AS item_name, i.base_code, i.uom, i.type AS item_type,
              v.id AS variant_id, v.size_name, v.full_code
       FROM items i
       LEFT JOIN variants v ON v.item_id = i.id AND COALESCE(v.archived, 0) = 0
       WHERE COALESCE(i.archived, 0) = 0
       ORDER BY i.name COLLATE NOCASE, v.size_name COLLATE NOCASE`;
  const rows = db.prepare(sql).all(...(cat ? [cat] : [])) as Array<Record<string, unknown>>;
  const items: NomenclatureItem[] = [];
  for (const row of rows) {
    const itemId = Number(row.item_id);
    let current = items.find((item) => item.id === itemId);
    if (!current) {
      const itemType = row.item_type === "serial" ? "serial" : "qty";
      current = {
        id: itemId,
        name: String(row.item_name ?? ""),
        baseCode: String(row.base_code ?? ""),
        uom: String(row.uom ?? ""),
        itemType,
        variants: [],
      };
      items.push(current);
    }
    if (row.variant_id != null) {
      current.variants.push({
        id: Number(row.variant_id),
        sizeName: String(row.size_name ?? ""),
        fullCode: String(row.full_code ?? ""),
      });
    }
  }
  return items;
}

function itemTypeOf(db: Database.Database, itemId: number): string {
  const row = db.prepare("SELECT type FROM items WHERE id = ?").get(itemId) as { type: string } | undefined;
  if (!row) {
    throw new NomenclatureError("Изделие не найдено.");
  }
  return row.type;
}

export function addSize(db: Database.Database, itemId: number, sizeName: string, fullCode: string): number {
  return addVariant(db, itemId, sizeName, fullCode, itemTypeOf(db, itemId));
}

export function applyNomenclatureSteps(db: Database.Database, steps: Step[]): void {
  for (const step of steps) {
    if (step.op === "createItem") {
      createItemWithDefaultVariant(db, step.name, step.baseCode, step.uom, step.itemType, step.category);
    } else if (step.op === "updateItem") {
      updateItem(
        db,
        itemIdByBase(db, step.baseCode),
        step.name,
        step.baseCode,
        step.uom,
        step.itemType,
        step.category,
      );
    } else if (step.op === "updateVariant") {
      updateVariant(db, variantIdByFull(db, step.fullCode), step.sizeName, step.nextFullCode);
    } else if (step.op === "addVariant") {
      const itemId = itemIdByBase(db, step.baseCode);
      addVariant(db, itemId, step.sizeName, step.fullCode, itemTypeOf(db, itemId));
    } else if (step.op === "deleteItem") {
      deleteItem(db, itemIdByBase(db, step.baseCode));
    } else {
      deleteVariant(db, variantIdByFull(db, step.fullCode));
    }
  }
}
