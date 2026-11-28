import ExcelJS from "exceljs";
import { logLto } from "./log";
import { addPerson, PersonError, setPersonStatus, updatePerson, type PersonInput } from "./personnel";
import { assertCanWrite } from "./session";
import type Database from "better-sqlite3";

const SUPPLY_NORMS = ["44", "45"];
const REQUIRED_FIELDS: Array<[string, string]> = [
  ["rank", "Воинское звание"],
  ["last_name", "Фамилия"],
  ["first_name", "Имя"],
  ["patronymic", "Отчество"],
  ["subdivision", "Подразделение"],
  ["order_enroll", "Приказ о зачислении"],
  ["supply_norm", "Норма снабжения"],
];
const HEADER_MAP: Record<string, string> = {
  "воинское звание": "rank",
  звание: "rank",
  фамилия: "last_name",
  имя: "first_name",
  отчество: "patronymic",
  подразделение: "subdivision",
  "приказ о зачислении": "order_enroll",
  "приказ об исключении": "order_exclude",
  "номер и дата справки": "certificate",
  справка: "certificate",
  рост: "height",
  "окружность шеи": "neck",
  "окружность груди": "chest",
  "головной убор": "headwear",
  обувь: "footwear",
  "размер одежды": "clothing_size",
  "норма снабжения": "supply_norm",
};
const MEASURES = new Set(["height", "neck", "chest"]);

type PersonCells = Record<string, string | number | null>;

export type PersonnelImportReport = {
  added: number;
  updated: number;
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
  if (typeof raw === "number" || typeof raw === "boolean") {
    return typeof raw === "boolean" ? (raw ? "True" : "False") : String(raw);
  }
  return String(raw).trim();
}

function headerKey(value: ExcelJS.CellValue): string {
  return cellString(value).toLowerCase().replaceAll("*", "").replace(/\s+/g, " ").trim();
}

function asNumber(value: ExcelJS.CellValue): number | null {
  const raw = unwrap(value);
  if (raw == null || raw === "") {
    return null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const parsed = Number(String(raw).trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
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

function rowValues(row: ExcelJS.Row): ExcelJS.CellValue[] {
  const cells: ExcelJS.CellValue[] = [];
  row.eachCell({ includeEmpty: true }, (cell, column) => {
    while (cells.length < column - 1) {
      cells.push(null);
    }
    cells[column - 1] = cell.value;
  });
  return cells;
}

function normFromSheet(name: string): string | null {
  for (const norm of SUPPLY_NORMS) {
    if (name.includes(norm)) {
      return norm;
    }
  }
  return null;
}

function personInput(data: PersonCells): PersonInput {
  const text = (field: string) => String(data[field] ?? "");
  const measure = (field: string) => (typeof data[field] === "number" ? data[field] : null);
  return {
    rank: text("rank"),
    lastName: text("last_name"),
    firstName: text("first_name"),
    patronymic: text("patronymic"),
    subdivision: text("subdivision"),
    supplyNorm: text("supply_norm"),
    orderEnroll: text("order_enroll"),
    orderExclude: text("order_exclude"),
    certificate: text("certificate"),
    height: measure("height"),
    neck: measure("neck"),
    chest: measure("chest"),
    headwear: text("headwear"),
    footwear: text("footwear"),
    clothingSize: text("clothing_size"),
  };
}

export function personnelImportMessage(report: PersonnelImportReport): string {
  if (report.added === 0 && report.updated === 0 && report.errors.length > 0) {
    return `Импорт не выполнен.\n\n${report.errors.slice(0, 10).join("\n")}${report.errors.length > 10 ? "\n\u2026" : ""}`;
  }
  let message = `Добавлено: ${report.added}, обновлено: ${report.updated}.`;
  if (report.errors.length > 0) {
    message += `\n\nПредупреждения:\n${report.errors.slice(0, 10).join("\n")}${report.errors.length > 10 ? "\n\u2026" : ""}`;
  }
  return message;
}

export async function importPersonnel(db: Database.Database, filePath: string): Promise<PersonnelImportReport> {
  assertCanWrite();
  let book: ExcelJS.Workbook;
  try {
    book = new ExcelJS.Workbook();
    await book.xlsx.readFile(filePath);
  } catch (error) {
    logLto(error);
    return { added: 0, updated: 0, errors: [readPhrase(error)] };
  }
  let added = 0;
  let updated = 0;
  const errors: string[] = [];
  let anySheet = false;
  const findPerson = db.prepare(
    `SELECT id FROM personnel
     WHERE lower_text(last_name)=lower_text(?) AND lower_text(first_name)=lower_text(?)
       AND lower_text(patronymic)=lower_text(?) AND supply_norm=?
     ORDER BY id LIMIT 1`,
  );
  for (const sheet of book.worksheets) {
    const sheetNorm = normFromSheet(sheet.name);
    let headerIndex: number | null = null;
    const columns = new Map<number, string>();
    for (let rowIndex = 1; rowIndex <= 10; rowIndex += 1) {
      const cells = rowValues(sheet.getRow(rowIndex)).map((cell) => headerKey(cell));
      const mapping = new Map<number, string>();
      cells.forEach((cell, index) => {
        const field = HEADER_MAP[cell];
        if (field) {
          mapping.set(index, field);
        }
      });
      const fields = new Set(mapping.values());
      if (fields.has("last_name") && fields.has("rank")) {
        headerIndex = rowIndex;
        mapping.forEach((field, index) => columns.set(index, field));
        break;
      }
    }
    if (headerIndex == null) {
      continue;
    }
    anySheet = true;
    for (let rowIndex = headerIndex + 1; rowIndex <= sheet.rowCount; rowIndex += 1) {
      const row = rowValues(sheet.getRow(rowIndex));
      if (row.length === 0) {
        continue;
      }
      const data: PersonCells = {};
      for (const [index, field] of columns) {
        if (row.length <= index) {
          continue;
        }
        data[field] = MEASURES.has(field) ? asNumber(row[index]) : cellString(row[index]);
      }
      if (!data.last_name && !data.first_name && !data.rank) {
        continue;
      }
      const rawNorm = String(data.supply_norm ?? "");
      const rowNorm = rawNorm === "44" || rawNorm === "45" ? rawNorm : sheetNorm;
      data.supply_norm = rowNorm || "";
      const missing = REQUIRED_FIELDS.filter(([field]) => !String(data[field] ?? "").trim()).map(([, title]) => title);
      if (missing.length > 0) {
        errors.push(
          `Строка ${rowIndex} (${String(data.last_name || "") || "без фамилии"}): не заполнены обязательные поля: ${missing.join(", ")} \u2014 пропущена`,
        );
        continue;
      }
      const excluded = Boolean(String(data.order_exclude ?? "").trim());
      const input = personInput(data);
      const existing = findPerson.get(input.lastName, input.firstName, input.patronymic, input.supplyNorm) as
        | { id: number }
        | undefined;
      try {
        if (existing) {
          updatePerson(db, Number(existing.id), input);
          if (excluded) {
            setPersonStatus(db, Number(existing.id), "excluded", null);
          }
          updated += 1;
        } else {
          const personId = addPerson(db, input);
          if (excluded) {
            setPersonStatus(db, personId, "excluded", null);
          }
          added += 1;
        }
      } catch (error) {
        if (error instanceof PersonError) {
          errors.push(`${input.lastName}: ${error.message}`);
          continue;
        }
        throw error;
      }
    }
  }
  if (!anySheet && errors.length === 0) {
    errors.push("Не найден лист с заголовком «Воинское звание / Фамилия / …»");
  }
  return { added, updated, errors };
}
