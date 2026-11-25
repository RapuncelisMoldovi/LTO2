import ExcelJS from "exceljs";
import { addItem, addVariant, deleteItem, NomenclatureError, normalizeCategory } from "./nomenclature";
import { logLto } from "./log";
import { assertCanWrite } from "./session";
import type Database from "better-sqlite3";

const PARACHUTE = "парашютно-десантное";
const MARKERS = ["н/н (базовый)", "Без размера"];
const HEADER_NAMES = new Set(["наименование", "название", "name", "номер", "n", "наименование изделия"]);

type FlightRow = [string, string, string, string, string];
type PdiRow = [string, string, string, string];

export type NomenclatureImportReport = {
  items: number;
  variants: number;
  errors: string[];
};

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "True" : "False";
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Date) {
    return String(value);
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("result" in value) {
      return cellText(value.result as ExcelJS.CellValue);
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
  }
  return String(value);
}

function readPhrase(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "ENOENT") {
    return "Файл не найден. Выберите его заново.";
  }
  if (code === "EACCES" || code === "EPERM" || code === "EBUSY") {
    return "Не удалось открыть файл: он занят другой программой или нет доступа. Закройте его и повторите.";
  }
  if (code) {
    return "Не удалось прочитать файл. Проверьте, что он доступен, и повторите.";
  }
  return "Файл повреждён или это не книга Excel. Откройте его в Excel, сохраните как .xlsx и повторите.";
}

function isBaseRow(colB: string): boolean {
  const text = colB.trim();
  return MARKERS.some((marker) => text === marker || text.toLowerCase() === marker.toLowerCase());
}

function itemTypeOf(value: string): "qty" | "serial" {
  return value.trim().toLowerCase() === "sn" ? "serial" : "qty";
}

function duplicateName(name: string, code?: string): string {
  const reason = "не удалось добавить изделие \u2014 такое наименование уже есть.";
  return code ? `\u00ab${name}\u00bb (н/н \u00ab${code}\u00bb): ${reason}` : `\u00ab${name}\u00bb: ${reason}`;
}

async function readSheet(filePath: string): Promise<ExcelJS.Worksheet> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(filePath);
  const active = book.views?.[0]?.activeTab;
  const sheet = (typeof active === "number" ? book.worksheets[active] : undefined) ?? book.worksheets[0];
  if (!sheet) {
    throw new NomenclatureError("В книге нет активного листа");
  }
  return sheet;
}

function sheetRows(sheet: ExcelJS.Worksheet, parachute: boolean): { flight: FlightRow[]; pdi: PdiRow[] } {
  const flight: FlightRow[] = [];
  const pdi: PdiRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells = [1, 2, 3, 4, 5].map((index) => cellText(row.getCell(index).value));
    if (parachute) {
      const name = cells[0].trim();
      if (!name) {
        return;
      }
      pdi.push([name, cells[1].trim(), cells[2].trim() || "шт", cells[3].trim()]);
      return;
    }
    if (!cells[0].trim()) {
      return;
    }
    flight.push([cells[0].trim(), cells[1].trim(), cells[2].trim(), cells[3].trim() || "шт", cells[4].trim()]);
  });
  return { flight, pdi };
}

function dropHeader<T extends { 0: string }>(rows: T[]): T[] {
  if (rows.length === 0) {
    return rows;
  }
  return HEADER_NAMES.has(rows[0][0].trim().toLowerCase()) ? rows.slice(1) : rows;
}

export function nomenclatureImportMessage(report: NomenclatureImportReport): string {
  if (report.items === 0 && report.variants === 0 && report.errors.length === 0) {
    return "В файле нет данных для импорта.";
  }
  if (report.errors.length > 0 && report.items === 0 && report.variants === 0) {
    return `Импорт не выполнен.\n\n${report.errors.slice(0, 15).join("\n")}${report.errors.length > 15 ? "\n\u2026" : ""}`;
  }
  let message = `Импортировано: ${report.items} изделий, ${report.variants} вариантов.`;
  if (report.errors.length > 0) {
    message += `\n\nПредупреждения:\n${report.errors.slice(0, 10).join("\n")}${report.errors.length > 10 ? "\n\u2026" : ""}`;
  }
  return message;
}

export async function importNomenclature(
  db: Database.Database,
  filePath: string,
  category: string | null,
): Promise<NomenclatureImportReport> {
  assertCanWrite();
  const importCategory = normalizeCategory(category);
  const parachute = importCategory === PARACHUTE;
  let flight: FlightRow[] = [];
  let pdi: PdiRow[] = [];
  try {
    const sheet = await readSheet(filePath);
    const parsed = sheetRows(sheet, parachute);
    flight = dropHeader(parsed.flight);
    pdi = dropHeader(parsed.pdi);
  } catch (error) {
    if (error instanceof NomenclatureError) {
      return { items: 0, variants: 0, errors: [error.message] };
    }
    logLto(error);
    return { items: 0, variants: 0, errors: [readPhrase(error)] };
  }
  if (parachute) {
    if (pdi.length === 0) {
      return {
        items: 0,
        variants: 0,
        errors: ["В файле нет данных (ПДИ: A \u2014 наименование, B \u2014 н/н, C \u2014 ед. изм., D \u2014 sn или без/пусто)."],
      };
    }
    return importParachute(db, pdi, importCategory);
  }
  if (flight.length === 0) {
    return {
      items: 0,
      variants: 0,
      errors: ["В файле нет данных (ожидаются колонки: наименование, размер/маркер, н/н, ед. изм., тип [sn или пусто])."],
    };
  }
  return importFlight(db, flight, importCategory);
}

function importParachute(db: Database.Database, rows: PdiRow[], category: string): NomenclatureImportReport {
  let items = 0;
  let variants = 0;
  const errors: string[] = [];
  const exists = db.prepare("SELECT 1 AS hit FROM variants WHERE full_code = ?");
  for (const [name, code, uom, kind] of rows) {
    if (!name) {
      errors.push("Пустое наименование (колонка A) \u2014 строка пропущена");
      continue;
    }
    if (!code) {
      errors.push(`\u00ab${name}\u00bb: не указан номенклатурный номер (колонка B)`);
      continue;
    }
    if (exists.get(code)) {
      errors.push(`\u00ab${name}\u00bb: н/н \u00ab${code}\u00bb уже есть в номенклатуре \u2014 пропущено`);
      continue;
    }
    let itemId: number;
    try {
      itemId = addItem(db, name, code, uom || "шт", itemTypeOf(kind), category);
      items += 1;
    } catch (error) {
      if (error instanceof NomenclatureError) {
        errors.push(duplicateName(name, code));
        continue;
      }
      throw error;
    }
    try {
      addVariant(db, itemId, "Без размера", code, itemTypeOf(kind));
      variants += 1;
    } catch (error) {
      if (error instanceof NomenclatureError) {
        errors.push(`\u00ab${name}\u00bb (н/н \u00ab${code}\u00bb): дубликат н/н при добавлении варианта \u2014 пропущено`);
        deleteItem(db, itemId);
        continue;
      }
      throw error;
    }
  }
  return { items, variants, errors };
}

function importFlight(db: Database.Database, rows: FlightRow[], category: string): NomenclatureImportReport {
  let items = 0;
  let variants = 0;
  const errors: string[] = [];
  const sorted = [...rows].sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
  let index = 0;
  while (index < sorted.length) {
    const name = sorted[index][0];
    const group: FlightRow[] = [];
    while (index < sorted.length && sorted[index][0] === name) {
      group.push(sorted[index]);
      index += 1;
    }
    const base = group.find((row) => isBaseRow(row[1]));
    if (!base) {
      errors.push(`\u00ab${name}\u00bb: нет строки с маркером \u00abн/н (базовый)\u00bb или \u00abБез размера\u00bb во второй колонке`);
      continue;
    }
    const baseCode = base[2].trim();
    if (!baseCode) {
      errors.push(`\u00ab${name}\u00bb: в базовой строке (н/н (базовый) или Без размера) не указан номенклатурный номер (колонка C)`);
      continue;
    }
    const itemType = itemTypeOf(base[4] ?? "");
    let itemId: number;
    try {
      itemId = addItem(db, name, baseCode, base[3] || "шт", itemType, category);
      items += 1;
    } catch (error) {
      if (error instanceof NomenclatureError) {
        errors.push(duplicateName(name));
        continue;
      }
      throw error;
    }
    for (const row of group) {
      const baseRow = isBaseRow(row[1]);
      const sizeName = baseRow ? "Без размера" : row[1] || "Без размера";
      const fullCode = (baseRow ? baseCode : row[2].trim()) || baseCode;
      try {
        addVariant(db, itemId, sizeName, fullCode, itemType);
        variants += 1;
      } catch (error) {
        if (error instanceof NomenclatureError) {
          errors.push(`\u00ab${name}\u00bb, размер \u00ab${sizeName}\u00bb: дубликат н/н \u00ab${fullCode}\u00bb \u2014 пропущено`);
          continue;
        }
        throw error;
      }
    }
  }
  return { items, variants, errors };
}
