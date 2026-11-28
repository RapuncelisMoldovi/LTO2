import ExcelJS from "exceljs";
import type Database from "better-sqlite3";
import type { JournalQuery } from "../shared/ipc";
import { journalFilterOf, journalSheetRows, stockSheetRows } from "./readModel";
import { JOURNAL_SHEET_HEADERS } from "./journalExport";
import { STOCK_SHEET_HEADERS } from "./stockExport";

/**
 * Сверка выгруженной книги с тем, что должно быть в ней.
 *
 * Книга читается из файла и сравнивается со строками, которые считает
 * сама программа. Так проверяется не содержимое, а выгрузка: правильный
 * набор, правильный порядок, отсутствие формул вместо значений.
 */

export type Cell = string | number | boolean | null;

function cellValue(cell: ExcelJS.Cell): Cell {
  const value = cell.value;
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "object") {
    if ("result" in value) {
      return (value as { result: Cell }).result;
    }
    if ("text" in value) {
      return (value as { text: string }).text;
    }
    if ("richText" in value) {
      return (value as { richText: Array<{ text: string }> }).richText
        .map((part) => part.text)
        .join("");
    }
  }
  if (typeof value === "string" && value.startsWith("=")) {
    return value;
  }
  return value as Cell;
}

/**
 * Читает лист книги в строки. Формула вместо значения считается ошибкой:
 * в выгрузке должны быть числа и текст.
 */
export async function readSheet(
  filePath: string,
  expectedTitle: string,
  columnCount: number,
): Promise<{ rows: Cell[][]; formulas: boolean }> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(filePath);
  const sheet = book.worksheets[0];
  if (!sheet || sheet.name !== expectedTitle) {
    throw new Error(`Лист «${expectedTitle}» не найден`);
  }
  const rows: Cell[][] = [];
  let formulas = false;
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const line: Cell[] = [];
    for (let column = 1; column <= columnCount; column += 1) {
      const cell = row.getCell(column);
      if (cell.type === ExcelJS.ValueType.Formula) {
        formulas = true;
      }
      line.push(cellValue(cell));
    }
    rows.push(line);
  });
  return { rows, formulas };
}

/** Сравнивает две строки по значению. */
function sameCell(left: Cell, right: Cell): boolean {
  if (typeof left === "number" && typeof right === "number") {
    return left === right;
  }
  return String(left ?? "") === String(right ?? "");
}

export function compareGrid(actual: Cell[][], expected: Cell[][]): string | null {
  if (actual.length !== expected.length) {
    return `строк ${actual.length} и ${expected.length}`;
  }
  for (let index = 0; index < expected.length; index += 1) {
    const left = actual[index];
    const right = expected[index];
    if (left.length !== right.length) {
      return `строка ${index + 1}: колонок ${left.length} и ${right.length}`;
    }
    for (let column = 0; column < right.length; column += 1) {
      if (!sameCell(left[column], right[column])) {
        return `строка ${index + 1}, колонка ${column + 1}: ${String(left[column])} и ${String(right[column])}`;
      }
    }
  }
  return null;
}

/** Ожидаемое содержимое выгрузки журнала. */
export function journalGrid(db: Database.Database, query: JournalQuery): Cell[][] {
  return [JOURNAL_SHEET_HEADERS, ...journalSheetRows(db, journalFilterOf(query))] as Cell[][];
}

/** Ожидаемое содержимое выгрузки остатков. */
export function stockGrid(db: Database.Database): Cell[][] {
  return [STOCK_SHEET_HEADERS, ...stockSheetRows(db)] as Cell[][];
}
