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

const NORM_HEADER = [
  "Наименование \nматериальных \nсредств",
  "Номенклатурный \nномер",
  "Единица измерения",
  "Количество",
  "Жаркий климат",
  "Умеренный климат",
  "Холодный климат",
  "Особо холодный климат",
];

/** Книга норм: строки по климатам, дробное количество, позиция не в списке. */
export async function saveNorms(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(NORM_HEADER);
  sheet.addRow(["Позиция раз", "4400001001", "шт", 1, 3, 4, 0, 5]);
  sheet.addRow(["Позиция два", "4400001002", "шт", "2,5", 1.5, null, null, null]);
  sheet.addRow(["Нет в списке", "4400001999", "шт", 1, 2, 2, 2, 2]);
  sheet.addRow(["Без номера", "б/н", "шт", 1, 1, 1, 1, 1]);
  await saveBook(book, path);
}

/** Книга сводной карточки: климатические колонки без количества. */
export async function saveNormsSummary(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Сводная карточка ИТС");
  sheet.addRow([
    "Наименование",
    "Номенклатурный номер",
    "Жаркий климат",
    "Умеренный климат",
    "Холодный климат",
    "Особо холодный климат",
  ]);
  sheet.addRow(["Позиция два", "4400001002", null, 2, null, null]);
  await saveBook(book, path);
}

/** Книга норм 45: лист с другим названием. */
export async function saveNormsList45(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Данные");
  sheet.addRow(NORM_HEADER);
  sheet.addRow(["Позиция раз", "4400001001", "шт", 1, null, 6, null, null]);
  await saveBook(book, path);
}

/** Книга норм с новой позицией: её надо создать в номенклатуре. */
export async function saveNormsCreate(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(NORM_HEADER);
  sheet.addRow(["Новая позиция", "4400001003", "пар", 1, 2, null, null, null]);
  await saveBook(book, path);
}

/** Готовит набор книг для сверки импорта норм. */
export async function prepareNormsFiles(folder: string): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  await saveNorms(path.join(folder, "norm.xlsx"));
  await saveNormsSummary(path.join(folder, "summary.xlsx"));
  await saveNormsList45(path.join(folder, "list-45.xlsx"));
  await saveNormsCreate(path.join(folder, "create.xlsx"));
  await saveEmpty(path.join(folder, "empty.xlsx"));
  saveBad(path.join(folder, "bad.bin"));
}

const PERSON_HEADER = [
  "Воинское звание*",
  "Фамилия*",
  "Имя*",
  "Отчество*",
  "Подразделение*",
  "Приказ о зачислении*",
  "Приказ об исключении",
  "Номер и дата справки",
  "Рост",
  "Окружность шеи",
  "Окружность груди",
  "Головной убор",
  "Обувь",
  "Размер одежды",
  "Норма снабжения*",
];

type PersonRow = Array<string | number | null>;

function personRow(
  rank: string,
  last: string,
  first: string,
  patronymic: string,
  unit: string,
  enroll: string,
  exclude: string | null,
  certificate: string | null,
  height: number | null,
  neck: number | null,
  chest: number | null,
  head: string | null,
  foot: string | null,
  cloth: string | null,
  norm: string,
): PersonRow {
  return [
    rank,
    last,
    first,
    patronymic,
    unit,
    enroll,
    exclude,
    certificate,
    height,
    neck,
    chest,
    head,
    foot,
    cloth,
    norm,
  ];
}

/** Книга личного состава: полная строка, пустая, неполная, исключённый. */
export async function savePersonnelList(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Список 44");
  sheet.addRow(PERSON_HEADER);
  sheet.addRow(
    personRow(
      "ряд",
      "Тестов",
      "Тест",
      "Тестович",
      "Цех",
      "приказ 1",
      null,
      "справка 1",
      180,
      40.5,
      96,
      "56",
      "42",
      "48",
      "44",
    ),
  );
  sheet.addRow(new Array(PERSON_HEADER.length).fill(null));
  sheet.addRow(
    personRow(
      "ряд",
      "Неполный",
      "Тест",
      "Тестович",
      "Цех",
      "приказ 1",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "44",
    ),
  );
  sheet.addRow(
    personRow(
      "ряд",
      "Исключённый",
      "Тест",
      "Тестович",
      "Цех",
      "приказ 1",
      "приказ 2",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "44",
    ),
  );
  sheet.addRow(
    personRow(
      "ряд",
      "Другая норма",
      "Тест",
      "Тестович",
      "Цех",
      "приказ 1",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "45",
    ),
  );
  await saveBook(book, path);
}

/** Книга личного состава 45: на одну колонку меньше. */
export async function savePersonnelSheet45(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Список 45");
  sheet.addRow(PERSON_HEADER.slice(0, -1));
  sheet.addRow(
    personRow(
      "ряд",
      "Листовой",
      "Норм",
      "Нормович",
      "Цех",
      "приказ 5",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "44",
    ).slice(0, -1),
  );
  await saveBook(book, path);
}

/** Книга личного состава: изменение звания. */
export async function savePersonnelUpdate(path: string): Promise<void> {
  const book = newBook();
  const sheet = book.addWorksheet("Список 44");
  sheet.addRow(PERSON_HEADER);
  sheet.addRow(
    personRow(
      "старший",
      "Тестова",
      "Проверка",
      "Тестовна",
      "Цех",
      "приказ 2",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "44",
    ),
  );
  await saveBook(book, path);
}

/** Готовит набор книг для сверки импорта личного состава. */
export async function preparePersonnelFiles(folder: string): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  await savePersonnelList(path.join(folder, "list.xlsx"));
  await savePersonnelSheet45(path.join(folder, "sheet45.xlsx"));
  await savePersonnelUpdate(path.join(folder, "update.xlsx"));
  await saveEmpty(path.join(folder, "empty.xlsx"));
  saveBad(path.join(folder, "bad.bin"));
}

/** Готовит набор книг для сверки импорта серийных остатков. */
export async function prepareStockFiles(folder: string): Promise<void> {
  fs.mkdirSync(folder, { recursive: true });
  const header = [
    "Номенклатурный номер",
    "Наименование",
    "Ед. изм.",
    "Заводской номер",
    "Год выпуска",
  ];
  const book = newBook();
  const sheet = book.addWorksheet("Лист1");
  sheet.addRow(header);
  sheet.addRow(["1000000001", "Другое имя", "шт", "SN-1", 2024]);
  sheet.addRow(["1000000001", "Куртка", "шт", "", 2024]);
  sheet.addRow(["1000000002", "Ведро", "шт", "SN-2", 2024]);
  sheet.addRow(["0000000000", "Нет в справочнике", "шт", "SN-3", 2024]);
  sheet.addRow(["1000000001", "Куртка", "шт", "SN-1", 2024]);
  sheet.addRow(["1000000001", "Куртка", "шт", "SN-4", null]);
  sheet.addRow(["", "Без номера", "шт", "SN-X", 2024]);
  sheet.addRow(["1000000001", "Куртка", "шт", "SN-5", 2020]);
  await saveBook(book, path.join(folder, "stock.xlsx"));

  const headerOnly = newBook();
  headerOnly.addWorksheet("Лист1").addRow(header);
  await saveBook(headerOnly, path.join(folder, "header.xlsx"));

  await saveEmpty(path.join(folder, "empty.xlsx"));
  saveBad(path.join(folder, "bad.bin"));
}
