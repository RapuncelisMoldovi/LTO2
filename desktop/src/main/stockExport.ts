import ExcelJS from "exceljs";
import { stockSheetRows } from "./readModel";

export const STOCK_SHEET_TITLE = "Остатки";

export const STOCK_SHEET_HEADERS = ["Н/Н (базовый)", "Название", "Новое", "Б/у", "Ед. изм."];

export async function writeStockWorkbook(
  db: Parameters<typeof stockSheetRows>[0],
  filePath: string,
): Promise<void> {
  const rows = stockSheetRows(db);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(STOCK_SHEET_TITLE);
  STOCK_SHEET_HEADERS.forEach((header, index) => {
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
