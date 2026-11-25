import ExcelJS from "exceljs";
import { JOURNAL_EXPORT_ROW_LIMIT } from "../shared/journal";
import { countJournal, journalFilterOf, journalSheetRows, ReadQueryError } from "./readModel";
import type { JournalQuery } from "../shared/ipc";

export const JOURNAL_SHEET_TITLE = "Журнал операций";

export const JOURNAL_SHEET_HEADERS = [
  "Дата",
  "Операция",
  "Документ",
  "Наряд",
  "Название",
  "Размер",
  "Кол-во",
  "Год выпуска",
  "Подразделение",
];

export function ensureXlsxPath(filePath: string): string {
  return filePath.toLowerCase().endsWith(".xlsx") ? filePath : `${filePath}.xlsx`;
}

export function journalExportConfirmText(count: number): string {
  return (
    `По выбранным фильтрам записей: ${count}. В файл попадут не более ` +
    `${JOURNAL_EXPORT_ROW_LIMIT} (сначала самые новые по дате).\n\nПродолжить экспорт?`
  );
}

export function journalExportMessage(error: unknown): string {
  if (error instanceof ReadQueryError) {
    return error.message;
  }
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "ENOSPC") {
    return "Не хватает места на диске. Освободите место или выберите другой диск и повторите экспорт.";
  }
  if (code === "EACCES" || code === "EPERM") {
    return "Не удалось записать файл: нет доступа или он открыт в другой программе. Закройте файл или выберите другое имя и повторите экспорт.";
  }
  return "Не удалось записать файл. Проверьте, что папка существует и доступна, или выберите другой путь.";
}

export async function writeJournalWorkbook(
  db: Parameters<typeof journalSheetRows>[0],
  filePath: string,
  query: JournalQuery,
): Promise<void> {
  const rows = journalSheetRows(db, journalFilterOf(query));
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(JOURNAL_SHEET_TITLE);
  JOURNAL_SHEET_HEADERS.forEach((header, index) => {
    const cell = sheet.getCell(1, index + 1);
    cell.value = header;
    cell.font = { bold: true };
  });
  rows.forEach((line, rowIndex) => {
    line.forEach((value, columnIndex) => {
      sheet.getCell(rowIndex + 2, columnIndex + 1).value = value;
    });
  });
  await book.xlsx.writeFile(filePath);
}

export function journalExportCount(db: Parameters<typeof countJournal>[0], query: JournalQuery): number {
  return countJournal(db, journalFilterOf(query));
}
