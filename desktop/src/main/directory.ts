import Database from "better-sqlite3";
import { assertCanWrite } from "./session";

export class DirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DirectoryError";
  }
}

const PROTECTED_UNIT_NAME = "Вещевой склад";
const PROTECTED_UNIT_MESSAGE =
  "Подразделение «Вещевой склад» — системное, его нельзя удалить";
const USED_UNIT_MESSAGE =
  "Невозможно удалить подразделение, так как оно уже используется в операциях.";

const CLIMATES = ["жаркий", "умеренный", "холодный", "особо холодный"] as const;

export function normalizeSupplyNorm(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return text === "44" || text === "45" ? text : "44";
}

export function normalizeClimate(value: string | null | undefined): string {
  const text = (value ?? "").trim().toLowerCase();
  return CLIMATES.includes(text as (typeof CLIMATES)[number]) ? text : "холодный";
}

export type UnitRow = { id: number; name: string };
export type NormRow = {
  id: number;
  itemId: number;
  itemName: string;
  baseCode: string;
  quantity: number;
  wearYears: number | null;
};
export type NormChoice = { id: number; name: string; baseCode: string };

type Step =
  | { op: "addUnit"; name: string }
  | { op: "deleteUnit"; name: string }
  | {
      op: "setNorm";
      baseCode: string;
      supplyNorm: string;
      climate: string;
      quantity: number;
      wearYears: number | null;
    }
  | { op: "deleteNorm"; baseCode: string; supplyNorm: string; climate: string }
  | { op: "savePart"; unitNumber: string; climate: string };

export type DirectoryCommand = {
  role: "учёт" | "просмотр" | null;
  steps: Step[];
};

function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function audit(db: Database.Database, action: string, entityId: number, details: string): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(stamp(), action, "units", entityId, details, "");
}

function runWrite<T>(db: Database.Database, run: () => T): T {
  assertCanWrite();
  try {
    return db.transaction(run)();
  } catch (error) {
    if (error instanceof DirectoryError) {
      throw error;
    }
    if (error instanceof Database.SqliteError && error.message.includes("FOREIGN KEY")) {
      throw new DirectoryError(USED_UNIT_MESSAGE);
    }
    if (error instanceof Database.SqliteError && error.message.includes("units.name")) {
      throw new DirectoryError("Подразделение с таким именем уже существует.");
    }
    throw error;
  }
}

export function listDirectoryUnits(db: Database.Database): UnitRow[] {
  const rows = db.prepare("SELECT id, name FROM units ORDER BY name COLLATE NOCASE").all() as Array<{
    id: number;
    name: string;
  }>;
  return rows.map((row) => ({ id: Number(row.id), name: String(row.name) }));
}

export function findUnitId(db: Database.Database, name: string): number | null {
  const cleaned = (name ?? "").trim();
  if (!cleaned) {
    return null;
  }
  const row = db.prepare("SELECT id FROM units WHERE name = ?").get(cleaned) as { id: number } | undefined;
  return row ? Number(row.id) : null;
}

export function addUnit(db: Database.Database, name: string): number {
  const cleaned = (name ?? "").trim();
  if (!cleaned) {
    assertCanWrite();
    throw new DirectoryError("Наименование не может быть пустым.");
  }
  return runWrite(db, () => {
    const info = db.prepare("INSERT INTO units(name) VALUES (?)").run(cleaned);
    const unitId = Number(info.lastInsertRowid);
    audit(db, "UNIT_INSERT", unitId, `name=${cleaned}`);
    return unitId;
  });
}

export function deleteUnit(db: Database.Database, unitId: number): void {
  assertCanWrite();
  const row = db.prepare("SELECT name FROM units WHERE id = ?").get(unitId) as { name: string } | undefined;
  if (row && row.name === PROTECTED_UNIT_NAME) {
    throw new DirectoryError(PROTECTED_UNIT_MESSAGE);
  }
  runWrite(db, () => {
    db.prepare("DELETE FROM units WHERE id = ?").run(unitId);
    audit(db, "UNIT_DELETE", unitId, "");
  });
}

export function listNormChoices(db: Database.Database): NormChoice[] {
  const rows = db
    .prepare(
      `SELECT id, name, base_code FROM items
       WHERE COALESCE(archived, 0) = 0
       ORDER BY name COLLATE NOCASE`,
    )
    .all() as Array<{ id: number; name: string; base_code: string }>;
  return rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    baseCode: String(row.base_code),
  }));
}

export function listSupplyNorms(db: Database.Database, supplyNorm: string, climate: string): NormRow[] {
  const rows = db
    .prepare(
      `SELECT sn.id AS id, sn.quantity, sn.wear_years, i.id AS item_id, i.name AS item_name, i.base_code
       FROM supply_norms sn
       JOIN items i ON i.id = sn.item_id
       WHERE sn.supply_norm = ? AND sn.climate = ?
       ORDER BY i.name COLLATE NOCASE`,
    )
    .all(supplyNorm, climate) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    itemId: Number(row.item_id),
    itemName: String(row.item_name ?? ""),
    baseCode: String(row.base_code ?? ""),
    quantity: Number(row.quantity ?? 0),
    wearYears: row.wear_years == null ? null : Number(row.wear_years),
  }));
}

export function setSupplyNorm(
  db: Database.Database,
  supplyNorm: string,
  itemId: number,
  climate: string,
  quantity: number,
  wearYears: number | null,
): void {
  const norm = normalizeSupplyNorm(supplyNorm);
  const zone = normalizeClimate(climate);
  // Срок носки хранится дробным числом: целое значение приводится к дробному,
  // как в прежней программе.
  const wear = wearYears == null ? null : Number(wearYears);
  runWrite(db, () => {
    db.prepare(
      `INSERT INTO supply_norms (supply_norm, item_id, climate, quantity, wear_years)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(supply_norm, item_id, climate)
       DO UPDATE SET quantity = excluded.quantity, wear_years = excluded.wear_years`,
    ).run(norm, itemId, zone, Math.trunc(quantity), wear);
  });
}

export function deleteSupplyNorm(db: Database.Database, normId: number): void {
  runWrite(db, () => {
    db.prepare("DELETE FROM supply_norms WHERE id = ?").run(normId);
  });
}

export function unitSettings(db: Database.Database): { unitNumber: string; climate: string } {
  const numberRow = db.prepare("SELECT value FROM app_settings WHERE key = ?").get("unit_number") as
    | { value: string }
    | undefined;
  const climateRow = db.prepare("SELECT value FROM app_settings WHERE key = ?").get("unit_climate") as
    | { value: string }
    | undefined;
  return {
    unitNumber: numberRow ? String(numberRow.value) : "",
    climate: normalizeClimate(climateRow ? String(climateRow.value) : "холодный"),
  };
}

export function saveUnitNumber(db: Database.Database, unitNumber: string): void {
  runWrite(db, () => {
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)").run(
      "unit_number",
      unitNumber ?? "",
    );
  });
}

export function saveUnitClimate(db: Database.Database, climate: string): void {
  const zone = normalizeClimate(climate);
  runWrite(db, () => {
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)").run("unit_climate", zone);
  });
}

function itemIdByBase(db: Database.Database, baseCode: string): number {
  const row = db
    .prepare("SELECT id FROM items WHERE base_code = ? AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 1")
    .get(baseCode) as { id: number } | undefined;
  if (!row) {
    throw new DirectoryError("Изделие не найдено.");
  }
  return Number(row.id);
}

function normId(db: Database.Database, baseCode: string, supplyNorm: string, climate: string): number {
  const row = db
    .prepare(
      `SELECT sn.id AS id
       FROM supply_norms sn
       JOIN items i ON i.id = sn.item_id
       WHERE i.base_code = ? AND sn.supply_norm = ? AND sn.climate = ?
       ORDER BY sn.id LIMIT 1`,
    )
    .get(baseCode, normalizeSupplyNorm(supplyNorm), normalizeClimate(climate)) as { id: number } | undefined;
  if (!row) {
    throw new DirectoryError("Норма не найдена.");
  }
  return Number(row.id);
}

export function applyDirectorySteps(db: Database.Database, steps: Step[]): void {
  for (const step of steps) {
    if (step.op === "addUnit") {
      addUnit(db, step.name);
    } else if (step.op === "deleteUnit") {
      const unitId = findUnitId(db, step.name);
      if (unitId == null) {
        throw new DirectoryError("Подразделение не найдено.");
      }
      deleteUnit(db, unitId);
    } else if (step.op === "setNorm") {
      setSupplyNorm(
        db,
        step.supplyNorm,
        itemIdByBase(db, step.baseCode),
        step.climate,
        step.quantity,
        step.wearYears,
      );
    } else if (step.op === "deleteNorm") {
      deleteSupplyNorm(db, normId(db, step.baseCode, step.supplyNorm, step.climate));
    } else {
      saveUnitNumber(db, step.unitNumber);
      saveUnitClimate(db, step.climate);
    }
  }
}
