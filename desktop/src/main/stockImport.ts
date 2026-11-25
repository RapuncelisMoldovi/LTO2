import ExcelJS from "exceljs";
import type Database from "better-sqlite3";
import { logLto } from "./log";
import { PostError, postBasket } from "./posting";
import { assertCanWrite } from "./session";

type RawRow = [string, string, string, string, number | null];

export type StockImportReport = {
  accepted: number;
  skipped: number;
  readErrors: string[];
  messages: string[];
  empty: boolean;
};

const HEADER_A = ["номенклатур", "н/н", "нн", "код", "артикул"];
const HEADER_B = ["наименован", "название", "name", "изделие"];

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

function unwrap(value: ExcelJS.CellValue): ExcelJS.CellValue {
  if (value && typeof value === "object" && !(value instanceof Date)) {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("result" in value) {
      return unwrap(value.result as ExcelJS.CellValue);
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
  }
  return value;
}

function cellString(value: ExcelJS.CellValue): string {
  const raw = unwrap(value);
  if (raw == null) {
    return "";
  }
  if (typeof raw === "number") {
    return Number.isInteger(raw) ? String(raw) : String(raw);
  }
  if (typeof raw === "boolean") {
    return raw ? "True" : "False";
  }
  if (raw instanceof Date) {
    return String(raw).trim();
  }
  return String(raw).trim();
}

function parseYear(value: ExcelJS.CellValue): number | null {
  const raw = unwrap(value);
  if (raw == null || raw === "") {
    return null;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return null;
    }
    return Number.isInteger(raw) ? raw : null;
  }
  if (typeof raw === "boolean" || raw instanceof Date) {
    return null;
  }
  const text = String(raw).trim();
  if (!text) {
    return null;
  }
  const parsed = Number(text.replace(",", "."));
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return null;
  }
  return parsed;
}

function looksLikeHeader(colA: string, colB: string): boolean {
  const left = colA.toLowerCase();
  const right = colB.toLowerCase();
  return HEADER_A.some((hint) => left.includes(hint)) && HEADER_B.some((hint) => right.includes(hint));
}

function sameName(left: string, right: string): boolean {
  return left.localeCompare(right, "ru", { sensitivity: "accent" }) === 0;
}

export function stockImportMessage(report: StockImportReport): string {
  if (report.empty) {
    const head = "Нет строк для импорта.";
    if (report.readErrors.length === 0) {
      return head;
    }
    return `${head}\n${report.readErrors.slice(0, 12).join("\n")}`;
  }
  const lines = [`Принято ${report.accepted}, пропущено ${report.skipped}.`];
  const extra = [...report.readErrors, ...report.messages];
  lines.push(...extra.slice(0, 12));
  if (extra.length > 12) {
    lines.push("Остальные строки смотрите в журнале приложения.");
  }
  return lines.join("\n");
}

async function loadRows(filePath: string): Promise<{ raw: RawRow[]; error: string }> {
  const suffix = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
  const dot = suffix.startsWith(".") ? suffix : "";
  if (dot !== ".xlsx" && dot !== ".xlsm" && dot !== ".xls") {
    return {
      raw: [],
      error: `Поддерживаются .xls, .xlsx и .xlsm; у файла расширение «${dot || "(нет)"}»`,
    };
  }
  if (dot === ".xls") {
    return {
      raw: [],
      error: "Файл .xls сохраните как .xlsx и повторите импорт.",
    };
  }
  try {
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(filePath);
    const sheet = book.worksheets[0];
    if (!sheet) {
      return { raw: [], error: "В книге нет активного листа" };
    }
    const raw: RawRow[] = [];
    for (let index = 1; index <= sheet.rowCount; index += 1) {
      const row = sheet.getRow(index);
      const colA = cellString(row.getCell(1).value);
      const colB = cellString(row.getCell(2).value);
      if (!colA && !colB) {
        continue;
      }
      raw.push([
        colA,
        colB,
        cellString(row.getCell(3).value),
        cellString(row.getCell(4).value),
        parseYear(row.getCell(5).value),
      ]);
    }
    return { raw, error: "" };
  } catch (error) {
    logLto(error);
    return { raw: [], error: readPhrase(error) };
  }
}

export async function importStock(
  db: Database.Database,
  filePath: string,
  unitId: number,
  docName: string,
): Promise<StockImportReport> {
  assertCanWrite();
  const loaded = await loadRows(filePath);
  if (loaded.error) {
    return { accepted: 0, skipped: 0, readErrors: [loaded.error], messages: [], empty: true };
  }
  let raw = loaded.raw;
  if (raw.length === 0) {
    return {
      accepted: 0,
      skipped: 0,
      readErrors: ["В файле нет строк с данными в колонках A\u2013E"],
      messages: [],
      empty: true,
    };
  }
  if (looksLikeHeader(raw[0][0], raw[0][1])) {
    raw = raw.slice(1);
  }
  const readErrors: string[] = [];
  const rows: RawRow[] = [];
  raw.forEach((row, index) => {
    const code = row[0].trim();
    if (!code) {
      readErrors.push(`Строка ${index + 1}: нет номенклатурного номера (колонка A)`);
      return;
    }
    rows.push([code, row[1].trim(), row[2].trim() || "шт", row[3].trim(), row[4]]);
  });
  if (rows.length === 0) {
    return { accepted: 0, skipped: 0, readErrors, messages: [], empty: true };
  }

  const findVariant = db.prepare(
    `SELECT v.id AS variant_id, i.name AS item_name, i.type AS item_type
     FROM variants v
     JOIN items i ON i.id = v.item_id
     WHERE v.full_code = ?`,
  );
  const serialHere = db.prepare(
    "SELECT id FROM stock_serial WHERE variant_id = ? AND factory_sn = ?",
  );
  let accepted = 0;
  let skipped = 0;
  const messages: string[] = [];
  const seen = new Set<string>();
  const mismatchNoted = new Set<string>();

  rows.forEach((row, index) => {
    const [code, excelName, , factorySn, year] = row;
    const line = `Строка данных ${index + 1}`;
    if (!factorySn) {
      messages.push(`${line}: пустой заводской номер \u2014 пропуск`);
      skipped += 1;
      return;
    }
    const variant = findVariant.get(code) as { variant_id: number; item_name: string; item_type: string } | undefined;
    if (!variant) {
      messages.push(
        `${line}: н/н «${code}» \u2014 н/н отсутствует в номенклатуре \u2014 добавьте позицию в справочник и повторите импорт`,
      );
      skipped += 1;
      return;
    }
    const nomenName = (variant.item_name || "").trim();
    if (variant.item_type !== "serial") {
      messages.push(`${line}: н/н «${code}» \u2014 ведётся количественный учёт, не серийный (в номенклатуре: «${nomenName}»)`);
      skipped += 1;
      return;
    }
    const snKey = factorySn.trim();
    const pair = `${variant.variant_id}\u0000${snKey}`;
    if (seen.has(pair)) {
      messages.push(`${line}: повтор н/н «${code}» + S/N «${snKey}» в файле \u2014 пропуск`);
      skipped += 1;
      return;
    }
    seen.add(pair);
    if (serialHere.get(variant.variant_id, snKey)) {
      messages.push(`${line}: S/N «${snKey}» уже на складе по этому н/н \u2014 пропуск`);
      skipped += 1;
      return;
    }
    if (excelName && nomenName && !sameName(excelName, nomenName) && !mismatchNoted.has(code)) {
      mismatchNoted.add(code);
      messages.push(
        `${line}: наименование в файле («${excelName}») не совпадает со справочником («${nomenName}») \u2014 использован н/н «${code}»`,
      );
    }
    try {
      postBasket(db, {
        opType: "IN",
        docName,
        docDate: "",
        unitId,
        workOrderId: null,
        lines: [{ variantId: variant.variant_id, sn: factorySn, manufactureYear: year, qty: 1 }],
      });
      accepted += 1;
    } catch (error) {
      skipped += 1;
      if (error instanceof PostError) {
        messages.push(`${line}: не удалось провести приход «${factorySn}»: ${error.message}`);
        return;
      }
      logLto(error);
      messages.push(`${line}: не удалось провести приход «${factorySn}».`);
    }
  });

  return { accepted, skipped, readErrors, messages, empty: false };
}
