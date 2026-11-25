import ExcelJS from "exceljs";
import path from "node:path";
import { setSupplyNorm } from "./directory";
import { logLto } from "./log";
import { addItem, addVariant, NomenclatureError } from "./nomenclature";
import { assertCanWrite } from "./session";
import type Database from "better-sqlite3";

const FLIGHT = "лётное снаряжение";
const CLIMATE_HINTS: Array<[string, string]> = [
  ["жаркий", "жаркий"],
  ["умеренный", "умеренный"],
  ["особо холодный", "особо холодный"],
  ["холодный климат", "холодный"],
];

export type NormsImportReport = {
  count: number;
  errors: string[];
};

function unwrap(value: ExcelJS.CellValue): ExcelJS.CellValue {
  if (value && typeof value === "object") {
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
    return String(raw);
  }
  if (typeof raw === "boolean") {
    return raw ? "True" : "False";
  }
  return String(raw).trim();
}

function asNumber(value: string): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number(value.trim().replace(",", "."));
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed;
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

function detectNorm(...texts: Array<string | null | undefined>): string | null {
  for (const text of texts) {
    const lower = (text || "").toLowerCase();
    if (lower.includes("итс") || lower.includes("45")) {
      return "45";
    }
    if (lower.includes("лс") || lower.includes("44")) {
      return "44";
    }
  }
  return null;
}

function rowValues(row: ExcelJS.Row): string[] {
  const cells: string[] = [];
  row.eachCell({ includeEmpty: true }, (cell, column) => {
    while (cells.length < column - 1) {
      cells.push("");
    }
    cells[column - 1] = cellString(cell.value);
  });
  return cells;
}

function at(row: string[], index: number): string {
  if (index < 0) {
    return row[row.length - 1] ?? "";
  }
  return index < row.length ? row[index] : "";
}

export function normsImportMessage(count: number, errors: string[]): string {
  let message = `Импортировано записей норм: ${count}.`;
  if (errors.length > 0) {
    message += `\n\nПропущено (нет в номенклатуре): ${errors.length}.\n${errors.slice(0, 10).join("\n")}${errors.length > 10 ? "\n\u2026" : ""}`;
  }
  return message;
}

export async function importNorms(
  db: Database.Database,
  filePath: string,
  supplyNorm: string | null,
  createItems = false,
): Promise<NormsImportReport> {
  assertCanWrite();
  const fileName = path.basename(filePath);
  let book: ExcelJS.Workbook;
  try {
    book = new ExcelJS.Workbook();
    await book.xlsx.readFile(filePath);
  } catch (error) {
    logLto(error);
    return { count: 0, errors: [readPhrase(error)] };
  }
  let count = 0;
  const errors: string[] = [];
  const findItem = db.prepare("SELECT id FROM items WHERE base_code = ?");
  for (const sheet of book.worksheets) {
    const norm = detectNorm(sheet.name) || supplyNorm || detectNorm(fileName);
    if (!norm) {
      continue;
    }
    let headerIndex: number | null = null;
    let nameCol = 0;
    let codeCol = 0;
    let qtyCol: number | null = null;
    let uomCol: number | null = null;
    const climateCols: Array<[string, number]> = [];
    const lastHeader = Math.min(8, sheet.rowCount || 8);
    for (let rowIndex = 1; rowIndex <= lastHeader; rowIndex += 1) {
      const cells = rowValues(sheet.getRow(rowIndex)).map((cell) => cell.toLowerCase());
      const codeIndex = cells.findIndex((cell) => cell.includes("номенклатур"));
      if (codeIndex < 0) {
        continue;
      }
      headerIndex = rowIndex;
      codeCol = codeIndex;
      const nameIndex = cells.slice(0, codeIndex).findIndex((cell) => cell.includes("наименование"));
      nameCol = nameIndex >= 0 ? nameIndex : codeIndex - 1;
      const quantityIndex = cells.findIndex((cell) => cell.includes("количество"));
      qtyCol = quantityIndex >= 0 ? quantityIndex : null;
      const uomIndex = cells.findIndex((cell) => cell.includes("единиц"));
      uomCol = uomIndex >= 0 ? uomIndex : null;
      cells.forEach((cell, index) => {
        for (const [hint, climate] of CLIMATE_HINTS) {
          if (cell.includes(hint)) {
            climateCols.push([climate, index]);
            break;
          }
        }
      });
      break;
    }
    if (headerIndex == null || climateCols.length === 0) {
      continue;
    }
    for (let rowIndex = headerIndex + 1; rowIndex <= sheet.rowCount; rowIndex += 1) {
      const row = rowValues(sheet.getRow(rowIndex));
      if (row.length === 0) {
        continue;
      }
      const name = at(row, nameCol);
      const code = at(row, codeCol);
      if (!name || !code || code === "б/н") {
        continue;
      }
      if (name.toLowerCase().includes("наименование") || code.toLowerCase().includes("номенклатур")) {
        continue;
      }
      let itemId: number | undefined;
      const existing = findItem.get(code) as { id: number } | undefined;
      if (!existing) {
        if (!createItems) {
          errors.push(`${name} (${code}): нет в номенклатуре \u2014 пропущено`);
          continue;
        }
        const uom = uomCol == null ? "" : at(row, uomCol);
        try {
          itemId = addItem(db, name, code, uom || "шт", "qty", FLIGHT);
          addVariant(db, itemId, "Без размера", code, "qty");
        } catch (error) {
          if (!(error instanceof NomenclatureError)) {
            throw error;
          }
          const again = findItem.get(code) as { id: number } | undefined;
          if (!again) {
            errors.push(`${name} (${code}): не удалось создать позицию \u2014 пропущено`);
            continue;
          }
          itemId = Number(again.id);
        }
      } else {
        itemId = Number(existing.id);
      }
      let quantity = 1;
      if (qtyCol != null && row.length > qtyCol) {
        const parsed = asNumber(row[qtyCol]);
        if (parsed && parsed > 0) {
          quantity = Math.trunc(parsed);
        }
      }
      for (const [climate, column] of climateCols) {
        if (row.length <= column) {
          continue;
        }
        const wear = asNumber(row[column]);
        if (!wear || wear <= 0) {
          continue;
        }
        setSupplyNorm(db, norm, itemId, climate, quantity, wear);
        count += 1;
      }
    }
  }
  if (count === 0 && errors.length === 0) {
    errors.push(
      "Не найдены данные норм: нужна строка заголовка с «Номенклатурный номер» и климатическими колонками.",
    );
  }
  return { count, errors };
}
