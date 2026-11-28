import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { importNomenclature } from "./nomenclatureImport";
import { importNorms } from "./normsImport";
import { importPersonnel } from "./personnelImport";
import { importStock } from "./stockImport";
import { establishSession, clearSession } from "./session";
import { lowerText } from "./lowerText";

function openImportDatabase(filePath: string): Database.Database {
  const db = new Database(filePath);
  db.function("lower_text", { deterministic: true }, lowerText);
  return db;
}

/**
 * Сверка импорта.
 *
 * Файл импортируется в копию базы, отчёт импорта сверяется с ожидаемым,
 * а состояние базы - с эталоном. Ожидаемый отчёт и состояние считаются
 * тем же кодом, что и сама программа, поэтому проверка ловит расхождение
 * между тем, что показано пользователю, и тем, что записано в базу.
 */

/** Отметка в тексте ошибки: за ней следует имя изделия. */
const MARK = ": ";

export type ImportExpect = {
  items: number;
  variants: number;
  errors: string[];
  message: string;
};

/** Текст отчёта импорта: так его показывает программа. */
export function buildMessage(items: number, variants: number, errors: string[]): string {
  if (items === 0 && variants === 0 && errors.length === 0) {
    return "В файле нет данных для импорта.";
  }
  if (errors.length > 0 && items === 0 && variants === 0) {
    const tail = errors.length > 15 ? "\n…" : "";
    return `Импорт не выполнен.\n\n${errors.slice(0, 15).join("\n")}${tail}`;
  }
  let message = `Импортировано: ${items} изделий, ${variants} вариантов.`;
  if (errors.length > 0) {
    const tail = errors.length > 10 ? "\n…" : "";
    message += `\n\nПредупреждения:\n${errors.slice(0, 10).join("\n")}${tail}`;
  }
  return message;
}

/**
 * Имя изделия в ошибке заменяется на постоянное: иначе сообщение зависит
 * от того, какие изделия уже были в базе.
 */
export function normalizeError(error: string): string {
  const at = error.indexOf(MARK);
  if (at < 0) {
    return error;
  }
  const head = error.slice(0, at);
  return `${head}${MARK}такое наименование уже есть.`;
}

/** Импортирует файл в копию базы и возвращает отчёт. */
export async function importInto(
  db: Database.Database,
  bookPath: string,
  category: string,
  times: number,
): Promise<{ items: number; variants: number; errors: string[] }> {
  clearSession();
  establishSession("учёт");
  let last = { items: 0, variants: 0, errors: [] as string[] };
  for (let index = 0; index < times; index += 1) {
    last = await importNomenclature(db, bookPath, category || null);
  }
  clearSession();
  return last;
}

/** Состояние номенклатуры и остатков: изделия, размеры, остатки. */
export function projection(db: Database.Database): {
  items: unknown[][];
  variants: unknown[][];
  stock: unknown[][];
} {
  const items = db
    .prepare(
      `SELECT id, name, base_code, uom, type, category, COALESCE(archived, 0) AS archived
       FROM items ORDER BY id`,
    )
    .all() as unknown[][];
  const variants = db
    .prepare(
      `SELECT id, item_id, size_name, full_code, COALESCE(archived, 0) AS archived
       FROM variants ORDER BY id`,
    )
    .all() as unknown[][];
  const stock = db
    .prepare(
      `SELECT sq.variant_id, sq.category, sq.quantity, ss.factory_sn, ss.manufacture_year, ss.category
       FROM stock_qty sq
       LEFT JOIN stock_serial ss ON ss.variant_id = sq.variant_id
       ORDER BY sq.variant_id, sq.category, ss.factory_sn`,
    )
    .all() as unknown[][];
  return { items, variants, stock };
}

/** Сравнивает два состояния номенклатуры. */
export function sameProjection(
  left: ReturnType<typeof projection>,
  right: ReturnType<typeof projection>,
): string | null {
  if (JSON.stringify(left.items) !== JSON.stringify(right.items)) {
    return "изделия не совпали";
  }
  if (JSON.stringify(left.variants) !== JSON.stringify(right.variants)) {
    return "размеры не совпали";
  }
  if (JSON.stringify(left.stock) !== JSON.stringify(right.stock)) {
    return "остатки не совпали";
  }
  return null;
}

/** Ожидаемый отчёт импорта для указанного числа попыток. */
export async function expectImport(
  sourcePath: string,
  bookPath: string,
  category: string,
  times: number,
  folder: string,
): Promise<ImportExpect> {
  const target = path.join(folder, `expect-${path.basename(bookPath)}-${times}.db`);
  fs.copyFileSync(sourcePath, target);
  const db = openImportDatabase(target);
  try {
    const report = await importInto(db, bookPath, category, times);
    const errors = report.errors.map((error) => normalizeError(String(error)));
    return {
      items: report.items,
      variants: report.variants,
      errors,
      message: buildMessage(report.items, report.variants, errors),
    };
  } finally {
    db.close();
  }
}

/** Состояние норм: изделия, размеры, нормы, остатки. */
export function normsProjection(db: Database.Database): unknown[][][] {
  const items = db
    .prepare(
      `SELECT name, base_code, uom, type, category, COALESCE(archived, 0)
       FROM items ORDER BY name, base_code`,
    )
    .all() as unknown[][];
  const variants = db
    .prepare(
      `SELECT i.name, v.size_name, v.full_code, COALESCE(v.archived, 0)
       FROM variants v JOIN items i ON i.id = v.item_id
       ORDER BY i.name, v.full_code, v.size_name`,
    )
    .all() as unknown[][];
  const norms = db
    .prepare(
      `SELECT i.base_code, sn.supply_norm, sn.climate, sn.quantity, sn.wear_years
       FROM supply_norms sn JOIN items i ON i.id = sn.item_id
       ORDER BY sn.supply_norm, i.base_code, sn.climate`,
    )
    .all() as unknown[][];
  const stock = db
    .prepare(
      `SELECT v.full_code, sq.category, sq.quantity
       FROM stock_qty sq JOIN variants v ON v.id = sq.variant_id
       ORDER BY v.full_code, sq.category`,
    )
    .all() as unknown[][];
  return [items, variants, norms, stock];
}

/** Ожидаемый отчёт импорта норм. */
export async function expectNormsImport(
  sourcePath: string,
  bookPath: string,
  supplyNorm: string,
  createItems: boolean,
  times: number,
  folder: string,
): Promise<{ count: number; errors: string[] }> {
  const target = path.join(folder, `expect-${path.basename(bookPath)}-${times}.db`);
  fs.copyFileSync(sourcePath, target);
  const db = openImportDatabase(target);
  try {
    clearSession();
    establishSession("учёт");
    let last = { count: 0, errors: [] as string[] };
    for (let index = 0; index < times; index += 1) {
      last = await importNorms(db, bookPath, supplyNorm || null, createItems);
    }
    clearSession();
    return { count: last.count, errors: last.errors.map((error) => String(error)) };
  } finally {
    db.close();
  }
}

/** Состояние личного состава. */
export function personnelProjection(db: Database.Database): unknown[][] {
  return db
    .prepare(
      `SELECT last_name, first_name, patronymic, rank, subdivision,
              supply_norm, order_enroll, order_exclude, certificate,
              height, neck, chest, headwear, footwear, clothing_size, status
       FROM personnel ORDER BY id`,
    )
    .all() as unknown[][];
}

/** Ожидаемый отчёт импорта личного состава. */
export async function expectPersonnelImport(
  sourcePath: string,
  bookPaths: string[],
  folder: string,
): Promise<{ added: number; updated: number; errors: string[] }> {
  const target = path.join(folder, `expect-${path.basename(bookPaths[0] ?? "books")}.db`);
  fs.copyFileSync(sourcePath, target);
  const db = openImportDatabase(target);
  try {
    clearSession();
    establishSession("учёт");
    let last = { added: 0, updated: 0, errors: [] as string[] };
    for (const bookPath of bookPaths) {
      last = await importPersonnel(db, bookPath);
    }
    clearSession();
    return { added: last.added, updated: last.updated, errors: last.errors.map((e) => String(e)) };
  } finally {
    db.close();
  }
}

/** Ожидаемый отчёт импорта серийных остатков. */
export async function expectStockImport(
  sourcePath: string,
  bookPaths: string[],
  unitId: number,
  docName: string,
  folder: string,
): Promise<{
  accepted: number;
  skipped: number;
  readErrors: string[];
  messages: string[];
  empty: boolean;
}> {
  const target = path.join(folder, `expect-${path.basename(bookPaths[0] ?? "books")}.db`);
  fs.copyFileSync(sourcePath, target);
  const db = openImportDatabase(target);
  try {
    clearSession();
    establishSession("учёт");
    let last = {
      accepted: 0,
      skipped: 0,
      readErrors: [] as string[],
      messages: [] as string[],
      empty: false,
    };
    for (const bookPath of bookPaths) {
      last = await importStock(db, bookPath, unitId, docName);
    }
    clearSession();
    return {
      accepted: last.accepted,
      skipped: last.skipped,
      readErrors: last.readErrors.map((error) => String(error)),
      messages: last.messages.map((message) => String(message)),
      empty: last.empty,
    };
  } finally {
    db.close();
  }
}
