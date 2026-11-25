import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

/**
 * Тестовые файлы для сверки импорта.
 *
 * Набор данных повторяет прежнюю сверку: те же книги, те же строки.
 * Книги собираются здесь, чтобы проверка импорта не зависела от Python.
 */

type Row = Array<string | number | null>;

function newBook(): ExcelJS.Workbook {
  return new ExcelJS.Workbook();
}

async function saveBook(book: ExcelJS.Workbook, filePath: string): Promise<void> {
  await book.xlsx.writeFile(filePath);
}

/** Книга лётного снаряжения: размеры, формула вместо названия, номер числом. */
export async function saveFlight(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(["Наименование", "Размер", "Н/Н", "Ед. изм.", "Тип"]);
  sheet.addRow(["Якорь", "Без размера", "4400000702", "шт", "sn"]);
  sheet.addRow(["Ботинки", "н/н (базовый)", "4400000701", "шт", null]);
  sheet.addRow(["Ботинки", "48", "4400000748", "шт", "sn"]);
  sheet.addRow(["Ботинки", "50", "4400000750", "шт", null]);
  const formulaRow = sheet.rowCount + 1;
  sheet.getCell(formulaRow, 1).value = "=1+1";
  sheet.getCell(formulaRow, 2).value = "Без размера";
  sheet.getCell(formulaRow, 3).value = "4400000703";
  sheet.getCell(formulaRow, 4).value = "шт";
  const numberRow = formulaRow + 1;
  sheet.getCell(numberRow, 1).value = "Номер";
  sheet.getCell(numberRow, 2).value = "н/н (базовый)";
  sheet.getCell(numberRow, 3).value = 4400000610;
  sheet.getCell(numberRow, 4).value = "шт";
  await saveBook(book, path);
}

/** Книга без заголовка: часть строк мимо, часть с пустым номером. */
export async function saveWarn(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(["Альфа", "48", "4400000902", "шт", null]);
  sheet.addRow(["Бета", "Без размера", "", "шт", null]);
  sheet.addRow(["Гамма", "Без размера", "4400000901", "шт", null]);
  sheet.addRow(["Гамма", "52", "4400000901", "шт", null]);
  await saveBook(book, path);
}

/** Книга парашютно-десантного снаряжения. */
export async function savePdi(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(["Наименование", "Н/Н", "Ед. изм.", "Тип"]);
  sheet.addRow(["Стропа", "4400000801", "шт", null]);
  sheet.addRow(["Купол", "4400000802", "шт", "SN"]);
  sheet.addRow(["Ранец", "4400000803", null, "без"]);
  sheet.addRow(["Петля", "", "шт", null]);
  await saveBook(book, path);
}

/** Книга с номером, который уже есть в справочнике. */
export async function saveDup(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(["Повтор", "4400000601", "шт", null]);
  await saveBook(book, path);
}

/** Пустая книга: данных для импорта нет. */
export async function saveEmpty(path: string): Promise<void> {
  const book = newBook();
  book.addWorksheet("Лист1");
  await saveBook(book, path);
}

/** Файл, который не является книгой. */
export function saveBad(path: string): void {
  fs.writeFileSync(path, "not-xlsx", "utf8");
}

/** Готовит набор книг для сверки импорта номенклатуры. */
export async function prepareNomenclatureFiles(folder: string): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  await saveFlight(path.join(folder, "flight.xlsx"));
  await saveWarn(path.join(folder, "warn.xlsx"));
  await savePdi(path.join(folder, "pdi.xlsx"));
  await saveDup(path.join(folder, "dup.xlsx"));
  await saveEmpty(path.join(folder, "empty.xlsx"));
  saveBad(path.join(folder, "bad.bin"));
}
