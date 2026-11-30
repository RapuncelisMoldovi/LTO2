import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import { JOURNAL_EXPORT_ROW_LIMIT } from "../shared/journal";
import type { Role } from "../shared/ipc";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  DirectoryError,
  addUnit,
  applyDirectorySteps,
  deleteSupplyNorm,
  deleteUnit,
  listNormChoices,
  listSupplyNorms,
  saveUnitClimate,
  saveUnitNumber,
  setSupplyNorm,
  unitSettings,
  type DirectoryCommand,
} from "./directory";
import { DatabaseGateError, liveDatabaseCandidates } from "./databasePath";
import { defaultDataDirs, loadDefaultNorms } from "./defaultNorms";
import { logLto } from "./log";
import {
  buildBaseline,
  prepareImportFiles,
  prepareSummary,
  seedUser,
  snapshot,
  summarySnapshot,
  usersSnapshot,
  writeSnapshot,
} from "./parityHarness";
import { openReadOnlyDatabase, openWritableDatabase } from "./openDatabase";
import type { DatabaseSnapshot } from "./openDatabase";
import { readOverview } from "./overview";
import {
  NomenclatureError,
  applyNomenclatureSteps,
  createItemWithDefaultVariant,
  deleteItem,
  deleteVariant,
  listNomenclature,
  updateItem,
  updateVariant,
  addSize,
  type NomenclatureCommand,
} from "./nomenclature";
import {
  ReadQueryError,
  listItemHistory,
  listJournal,
  listStock,
  listStockTable,
  listUnits,
  loginWithDatabase,
  mismatchMessage,
  userCount,
  type ReadExpect,
} from "./readModel";
import {
  PersonError,
  addPerson,
  applyPersonnelSteps,
  archivePerson,
  getPerson,
  holdings,
  issueToPerson,
  listPersonnel,
  personCard,
  returnFromPerson,
  setPersonStatus,
  unitFromPerson,
  updatePerson,
  type PersonnelCommand,
  type PersonInput,
} from "./personnel";
import {
  PostError,
  addWorkOrder,
  addWorkOrderItem,
  applyPostingSteps,
  deleteWorkOrder,
  deleteWorkOrderItem,
  listWorkOrders,
  postBasket,
  recentVariants,
  remainingItems,
  searchVariants,
  updateWorkOrder,
  updateWorkOrderItemQty,
  variantSerials,
  workOrderItems,
  type PostingCommand,
} from "./posting";
import { ReverseError, operationView, reversePosting, type ReverseTarget } from "./reverse";
import {
  JOURNAL_SHEET_HEADERS,
  JOURNAL_SHEET_TITLE,
  ensureXlsxPath,
  journalExportConfirmText,
  journalExportCount,
  journalExportMessage,
  writeJournalWorkbook,
} from "./journalExport";
import { STOCK_SHEET_HEADERS, STOCK_SHEET_TITLE, writeStockWorkbook } from "./stockExport";
import { compareGrid, journalGrid, readSheet, stockGrid } from "./exportCheck";
import { JOURNAL_PDF_HEADERS, ensurePdfPath, writeJournalPdf } from "./journalPdf";
import { STOCK_PDF_HEADERS, writeStockPdf } from "./stockPdf";
import { checkPdf, readPdf } from "./pdfCheck";
import {
  buildMessage,
  expectImport,
  expectNormsImport,
  expectPersonnelImport,
  expectStockImport,
  normalizeError,
} from "./importCheck";
import {
  CARD_PDF_EMPTY,
  CARD_PDF_NO_PEOPLE,
  CardPdfError,
  cardPdfSuccess,
  personnelCardIds,
  writeCardsPdf,
} from "./cardsPdf";
import { summaryCard, summaryProjection } from "./summary";
import { AttachmentError, addAttachments, listAttachments, readAttachment } from "./attachments";
import { SessionError, assertCanWrite, clearSession, currentSession, establishSession, requireSession } from "./session";
import { clearBootSession, restoreBootSession, saveBootSession } from "./storedSession";
import { UserError, addUser, createFirstUser, listUsers } from "./users";
import { importNomenclature, nomenclatureImportMessage } from "./nomenclatureImport";
import { importNorms, normsImportMessage } from "./normsImport";
import { importPersonnel, personnelImportMessage } from "./personnelImport";
import { importStock, stockImportMessage } from "./stockImport";

type GateResult =
  | {
      ok: true;
      schemaVersion: number;
      flags: DatabaseSnapshot["flags"];
      loweredSample: string;
    }
  | { ok: false; message: string };

type CheckResult = { ok: true } | { ok: false; message: string };

let gate: GateResult = {
  ok: false,
  message: "База не выбрана. Укажите путь к копии в LTO_DB_PATH.",
};

let database: Database.Database | null = null;

function livePaths(): string[] {
  return liveDatabaseCandidates({
    appPath: app.getAppPath(),
    execPath: process.execPath,
    packaged: app.isPackaged,
    moduleDir: __dirname,
  });
}

function windowDatabasePath(): string {
  const fromEnv = process.env.LTO_DB_PATH?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return livePaths()[0] ?? "";
}

const sessionCipher = {
  available: safeStorage.isEncryptionAvailable(),
  encrypt: (value: string) => safeStorage.encryptString(value),
  decrypt: (value: Buffer) => safeStorage.decryptString(value),
};

function sessionFilePath(): string {
  return path.join(app.getPath("userData"), "lto-session.json");
}

function currentBootId(): number {
  return Math.floor((Date.now() - os.uptime() * 1000) / 1000);
}

function persistSession(role: Role): void {
  try {
    saveBootSession(sessionFilePath(), role, windowDatabasePath(), currentBootId(), sessionCipher);
  } catch (error) {
    logLto(error);
  }
}

function restoreSession(): Role | null {
  const role = restoreBootSession(sessionFilePath(), windowDatabasePath(), currentBootId(), sessionCipher);
  if (role) {
    establishSession(role);
  }
  return role;
}

function readGate(dbPath: string | undefined): GateResult {
  const chosen = dbPath?.trim() ?? "";
  if (!chosen) {
    return {
      ok: false,
      message: "База не выбрана. Укажите путь к копии в LTO_DB_PATH.",
    };
  }
  try {
    const opened = openReadOnlyDatabase(chosen, livePaths());
    const snapshot = opened.snapshot;
    opened.db.close();
    return {
      ok: true,
      schemaVersion: snapshot.schemaVersion,
      flags: snapshot.flags,
      loweredSample: snapshot.loweredSample,
    };
  } catch (error) {
    const message =
      error instanceof DatabaseGateError ? error.message : "Не удалось прочитать базу.";
    return { ok: false, message };
  }
}

function holdDatabase(dbPath: string): void {
  if (!dbPath || !gate.ok) {
    return;
  }
  const opened = openWritableDatabase(dbPath, livePaths());
  database = opened.db;
}

function writeJson(result: unknown, code: number): void {
  const file = process.env.LTO_RESULT_FILE;
  if (file) {
    fs.writeFileSync(file, JSON.stringify(result), "utf8");
  }
  process.stdout.write(`LTO_RESULT ${JSON.stringify(result)}\n`);
  app.exit(code);
}

function runCompare(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const expectFile = process.env.LTO_EXPECT_FILE?.trim();
  if (!dbPath || !expectFile) {
    return { ok: false, message: "Сверка чтения не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    const dump = JSON.parse(fs.readFileSync(expectFile, "utf8")) as ReadExpect;
    const message = mismatchMessage(opened, dump);
    return message ? { ok: false, message } : { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Сверка чтения не выполнена." };
  } finally {
    opened?.close();
  }
}

type ReverseCommand = ReverseTarget & {
  role: "учёт" | "просмотр" | null;
  journalDoc?: string | null;
};

type JournalExportCommand = {
  role: "учёт" | "просмотр" | null;
  dateFrom: string;
  dateTo: string;
  unitId: number | null;
  confirm: boolean;
};

async function runJournalExport(): Promise<{ ok: true; cancelled?: boolean } | { ok: false; message: string }> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_EXPORT_PATH?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка выгрузки журнала не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as JournalExportCommand;
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    const query = {
      dateFrom: command.dateFrom ?? "",
      dateTo: command.dateTo ?? "",
      unitId: typeof command.unitId === "number" ? command.unitId : null,
    };
    const count = journalExportCount(opened, query);
    if (count > JOURNAL_EXPORT_ROW_LIMIT && !command.confirm) {
      return { ok: true, cancelled: true };
    }
    await writeJournalWorkbook(opened, ensureXlsxPath(outPath), query);
    return { ok: true, cancelled: false };
  } catch (error) {
    if (error instanceof SessionError || error instanceof ReadQueryError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: journalExportMessage(error) };
  } finally {
    clearSession();
    opened?.close();
  }
}

async function runJournalPdf(): Promise<{ ok: true; cancelled?: boolean } | { ok: false; message: string }> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_EXPORT_PATH?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка выгрузки журнала не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as JournalExportCommand;
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    const query = {
      dateFrom: command.dateFrom ?? "",
      dateTo: command.dateTo ?? "",
      unitId: typeof command.unitId === "number" ? command.unitId : null,
    };
    const count = journalExportCount(opened, query);
    if (count > JOURNAL_EXPORT_ROW_LIMIT && !command.confirm) {
      return { ok: true, cancelled: true };
    }
    await writeJournalPdf(opened, ensurePdfPath(outPath), query);
    return { ok: true, cancelled: false };
  } catch (error) {
    if (error instanceof SessionError || error instanceof ReadQueryError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: journalExportMessage(error) };
  } finally {
    clearSession();
    opened?.close();
  }
}

async function runCardsPdf(): Promise<{ ok: true } | { ok: false; message: string }> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_EXPORT_PATH?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка выгрузки карточек не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as {
      role: "учёт" | "просмотр" | null;
      scope: "all" | "ids";
      ids?: number[];
    };
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    const ids = command.scope === "all" ? personnelCardIds(opened) : (command.ids ?? []).filter((id) => Number.isFinite(id));
    if (command.scope === "all" && ids.length === 0) {
      return { ok: false, message: CARD_PDF_NO_PEOPLE };
    }
    await writeCardsPdf(opened, ensurePdfPath(outPath), ids);
    return { ok: true };
  } catch (error) {
    if (error instanceof SessionError || error instanceof CardPdfError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: journalExportMessage(error) };
  } finally {
    clearSession();
    opened?.close();
  }
}

async function runStockPdf(): Promise<{ ok: true } | { ok: false; message: string }> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_EXPORT_PATH?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка выгрузки остатков не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as { role: "учёт" | "просмотр" | null };
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    await writeStockPdf(opened, ensurePdfPath(outPath));
    return { ok: true };
  } catch (error) {
    if (error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: journalExportMessage(error) };
  } finally {
    clearSession();
    opened?.close();
  }
}

async function runStockExport(): Promise<{ ok: true } | { ok: false; message: string }> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_EXPORT_PATH?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка выгрузки остатков не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as { role: "учёт" | "просмотр" | null };
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    await writeStockWorkbook(opened, ensureXlsxPath(outPath));
    return { ok: true };
  } catch (error) {
    if (error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: journalExportMessage(error) };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runSummary(): { ok: true; summary: ReturnType<typeof summaryProjection> } | { ok: false; message: string } {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка сводной карточки не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as { role: "учёт" | "просмотр" | null; norm: string };
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    requireSession();
    return { ok: true, summary: summaryProjection(summaryCard(opened, command.norm ?? "")) };
  } catch (error) {
    if (error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось прочитать данные." };
  } finally {
    clearSession();
    opened?.close();
  }
}

type UsersCommand = {
  op: "first" | "add" | "list" | "auth";
  role: "учёт" | "просмотр" | null;
  login?: string;
  password?: string;
  password2?: string;
  userRole?: string;
};

/**
 * Готовит базу для сверки: создаёт файл со схемой и данными набора.
 * Дальше сценарий применяется к копии этой базы.
 */
async function runParityBaseline(): Promise<CheckResult> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!dbPath || !kind) {
    return { ok: false, message: "Подготовка базы сверки не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    opened = openWritableDatabase(dbPath, livePaths()).db;
    await loadDefaultNorms(opened, defaultDataDirs([app.getAppPath(), __dirname]));
    establishSession("учёт");
    buildBaseline(opened, kind);
    clearSession();
    return { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "База сверки не подготовлена." };
  } finally {
    opened?.close();
  }
}

/** Снимает с базы снимок состояния и кладёт его в файл. */
function runParityDump(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const outPath = process.env.LTO_PARITY_OUT?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!dbPath || !outPath || !kind) {
    return { ok: false, message: "Снимок состояния не настроен." };
  }
  let opened: Database.Database | null = null;
  try {
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    const payload = kind === "users" ? usersSnapshot(opened) : snapshot(opened, kind);
    writeSnapshot(outPath, payload);
    return { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Снимок состояния не снят." };
  } finally {
    opened?.close();
  }
}

/**
 * Готовит копию базы под сценарий сводной карточки и снимает саму карточку.
 */
function runParitySummary(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_PARITY_OUT?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сводная карточка не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as {
      role: string | null;
      norm: string;
      dropClimate?: boolean;
      wipe?: boolean;
    };
    opened = openWritableDatabase(dbPath, livePaths()).db;
    prepareSummary(opened, command.dropClimate === true, command.wipe === true);
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const card = summarySnapshot(opened, command.norm ?? "");
    writeSnapshot(outPath, card);
    return { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Сводная карточка не снята." };
  } finally {
    opened?.close();
  }
}

/**
 * Создаёт учётную запись по команде и снимает список пользователей.
 */
function runParityUsers(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const outPath = process.env.LTO_PARITY_OUT?.trim();
  if (!dbPath || !commandFile || !outPath) {
    return { ok: false, message: "Сверка пользователей не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as {
      login?: string;
      password?: string;
      seedRole?: string;
      userRole?: string;
    };
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    establishSession("учёт");
    seedUser(opened, command);
    clearSession();
    writeSnapshot(outPath, usersSnapshot(opened));
    return { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Учётная запись не создана." };
  } finally {
    opened?.close();
  }
}

/**
 * Сверяет выгруженную книгу с тем, что должно быть в ней.
 * Возвращает текст расхождения или пустую строку, когда всё совпало.
 */
async function runParityExportCheck(): Promise<CheckResult> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const bookPath = process.env.LTO_EXPORT_PATH?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!dbPath || !commandFile || !bookPath || !kind) {
    return { ok: false, message: "Сверка выгрузки не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as {
      role: string | null;
      dateFrom?: string;
      dateTo?: string;
      unitId?: number | null;
    };
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const query = {
      role: command.role,
      dateFrom: command.dateFrom ?? "",
      dateTo: command.dateTo ?? "",
      unitId: command.unitId ?? null,
    };
    const expected =
      kind === "journal"
        ? journalGrid(opened, query)
        : stockGrid(opened);
    const sheet =
      kind === "journal"
        ? await readSheet(bookPath, JOURNAL_SHEET_TITLE, JOURNAL_SHEET_HEADERS.length)
        : await readSheet(bookPath, STOCK_SHEET_TITLE, STOCK_SHEET_HEADERS.length);
    if (sheet.formulas) {
      return { ok: false, message: "В выгрузке текст записан формулой" };
    }
    const mismatch = compareGrid(sheet.rows, expected);
    if (mismatch) {
      return { ok: false, message: `Выгрузка не совпала: ${mismatch}` };
    }
    return { ok: true };
  } catch (error) {
    logLto(error);
    return { ok: false, message: "Выгрузка не прочитана." };
  } finally {
    opened?.close();
  }
}

/**
 * Проверяет выгруженный PDF: формат страниц, наличие текста и повтор
 * заголовков таблицы на каждой странице.
 */
async function runParityPdfCheck(): Promise<CheckResult> {
  const pdfPath = process.env.LTO_EXPORT_PATH?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!pdfPath || !kind) {
    return { ok: false, message: "Проверка PDF не настроена." };
  }
  try {
    const info = await readPdf(pdfPath);
    const headers = kind === "journal" ? JOURNAL_PDF_HEADERS : kind === "stock" ? STOCK_PDF_HEADERS : [];
    const problem = checkPdf(info, headers);
    if (problem) {
      return { ok: false, message: `PDF не подходит: ${problem}` };
    }
    return { ok: true };
  } catch (error) {
    logLto(error);
    return { ok: false, message: "PDF не прочитан." };
  }
}

/**
 * Первые два неархивных активных человека: их номера нужны, чтобы
 * выгрузить карточки по списку.
 */
function runParityPersonIds():
  | { ok: true; ids: number[] }
  | { ok: false; message: string } {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  if (!dbPath) {
    return { ok: false, message: "Список людей не настроен." };
  }
  let opened: Database.Database | null = null;
  try {
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    const rows = opened
      .prepare(
        "SELECT id FROM personnel WHERE status = 'active' AND COALESCE(archived, 0) = 0 ORDER BY id LIMIT 2",
      )
      .all() as Array<{ id: number }>;
    return { ok: true, ids: rows.map((row) => Number(row.id)) };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Список людей не прочитан." };
  } finally {
    opened?.close();
  }
}

/**
 * Сверяет импорт любого вида: отчёт импорта и состояние базы после
 * импорта. Эталон считается вторым прогоном в чистую копию базы.
 */
async function runParityImportCheck(): Promise<CheckResult> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!dbPath || !commandFile || !kind) {
    return { ok: false, message: "Сверка импорта не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as {
      role: string | null;
      category?: string;
      times?: number;
      supplyNorm?: string;
      createItems?: boolean;
      books?: string[];
      unitId?: number;
      docName?: string;
    };
    const times = Math.max(1, Math.min(5, Number(command.times) || 1));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lto-import-"));
    try {
      if (kind === "norms") {
        const book = process.env.LTO_IMPORT_FILE?.trim();
        if (!book) {
          return { ok: false, message: "Файл норм не указан." };
        }
        const expected = await expectNormsImport(
          dbPath,
          book,
          command.supplyNorm ?? "",
          command.createItems === true,
          times,
          folder,
        );
        opened = openWritableDatabase(dbPath, livePaths()).db;
        clearSession();
        if (command.role === "учёт" || command.role === "просмотр") {
          establishSession(command.role);
        }
        let report = { count: 0, errors: [] as string[] };
        for (let step = 0; step < times; step += 1) {
          report = await importNorms(
            opened,
            book,
            command.supplyNorm || null,
            command.createItems === true,
          );
        }
        if (report.count !== expected.count) {
          return { ok: false, message: `Импорт дал ${report.count} норм, ждали ${expected.count}` };
        }
        const errors = report.errors.map((error) => String(error));
        if (errors.length !== expected.errors.length) {
          return {
            ok: false,
            message: `Ошибок импорта ${errors.length}, ждали ${expected.errors.length}`,
          };
        }
        for (const [index, pair] of errors.map((text, at) => [text, expected.errors[at]]).entries()) {
          if (pair[0] !== pair[1]) {
            return { ok: false, message: `Ошибка импорта ${index + 1}: ${pair[0]} и ${pair[1]}` };
          }
        }
        return { ok: true };
      }

      if (kind === "personnel" || kind === "stock") {
        const books = (command.books ?? []).map((name) => path.isAbsolute(name) ? name : path.join(folder, name));
        const expected =
          kind === "personnel"
            ? await expectPersonnelImport(dbPath, books, folder)
            : await expectStockImport(
                dbPath,
                books,
                Number(command.unitId ?? 0),
                command.docName ?? "",
                folder,
              );
        opened = openWritableDatabase(dbPath, livePaths()).db;
        clearSession();
        if (command.role === "учёт" || command.role === "просмотр") {
          establishSession(command.role);
        }
        let last: Record<string, unknown> = {};
        for (const book of books) {
          last =
            kind === "personnel"
              ? await importPersonnel(opened, book)
              : await importStock(opened, book, Number(command.unitId ?? 0), command.docName ?? "");
        }
        for (const [key, value] of Object.entries(expected)) {
          if (JSON.stringify(last[key]) !== JSON.stringify(value)) {
            return { ok: false, message: `Отчёт импорта не совпал: ${key}` };
          }
        }
        return { ok: true };
      }

      const book = process.env.LTO_IMPORT_FILE?.trim();
      if (!book) {
        return { ok: false, message: "Файл импорта не указан." };
      }
      const expected = await expectImport(
        dbPath,
        book,
        command.category ?? "",
        times,
        folder,
      );
      opened = openWritableDatabase(dbPath, livePaths()).db;
      clearSession();
      if (command.role === "учёт" || command.role === "просмотр") {
        establishSession(command.role);
      }
      let report = { items: 0, variants: 0, errors: [] as string[] };
      for (let step = 0; step < times; step += 1) {
        report = await importNomenclature(opened, book, command.category || null);
      }
      const errors = report.errors.map((error) => normalizeError(String(error)));
      const actualMessage = buildMessage(report.items, report.variants, errors);
      if (report.items !== expected.items || report.variants !== expected.variants) {
        return {
          ok: false,
          message: `Импорт дал ${report.items} изделий и ${report.variants} вариантов, ждали ${expected.items} и ${expected.variants}`,
        };
      }
      if (errors.length !== expected.errors.length) {
        return {
          ok: false,
          message: `Ошибок импорта ${errors.length}, ждали ${expected.errors.length}`,
        };
      }
      for (const [index, pair] of errors.map((text, at) => [text, expected.errors[at]]).entries()) {
        if (pair[0] !== pair[1]) {
          return { ok: false, message: `Ошибка импорта ${index + 1}: ${pair[0]} и ${pair[1]}` };
        }
      }
      if (actualMessage !== expected.message) {
        return { ok: false, message: "Текст отчёта импорта не совпал" };
      }
      return { ok: true };
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  } catch (error) {
    logLto(error);
    const detail = error instanceof Error ? `: ${error.message}` : "";
    return { ok: false, message: `Импорт не проверен${detail}.` };
  } finally {
    opened?.close();
  }
}

/**
 * Готовит тестовые книги для сверки импорта и сообщает их имена.
 */
async function runParityImportFiles(): Promise<
  { ok: true; files: string[] } | { ok: false; message: string }
> {
  const folder = process.env.LTO_PARITY_OUT?.trim();
  const kind = process.env.LTO_PARITY_KIND?.trim() ?? "";
  if (!folder || !kind) {
    return { ok: false, message: "Подготовка книг не настроена." };
  }
  try {
    const files = await prepareImportFiles(kind, folder);
    return { ok: true, files };
  } catch (error) {
    logLto(error);
    return { ok: false, message: "Книги не подготовлены." };
  }
}

function runUsers():
  | { ok: true; role?: string; users?: { id: number; login: string; role: string }[] }
  | { ok: false; message: string } {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка пользователей не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as UsersCommand;
    const readOnly = command.op === "list" || command.op === "auth";
    opened = (readOnly ? openReadOnlyDatabase : openWritableDatabase)(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    if (command.op === "first") {
      createFirstUser(opened, command.login ?? "", command.password ?? "", command.password2 ?? "");
      establishSession("учёт");
      return { ok: true, role: currentSession()?.role };
    }
    if (command.op === "add") {
      addUser(opened, command.login ?? "", command.password ?? "", command.userRole ?? "");
      return { ok: true };
    }
    if (command.op === "list") {
      requireSession();
      return { ok: true, users: listUsers(opened) };
    }
    if (command.op === "auth") {
      return loginWithDatabase(opened, command.login ?? "", command.password ?? "");
    }
    return { ok: false, message: "Сверка пользователей не настроена." };
  } catch (error) {
    if (error instanceof UserError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось записать пользователя." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runPersonnel(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка личного состава не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as PersonnelCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    applyPersonnelSteps(opened, command.steps);
    return { ok: true };
  } catch (error) {
    if (error instanceof PersonError || error instanceof PostError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось провести операцию. Подробности в журнале приложения." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runPosting(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка проведения не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as PostingCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    applyPostingSteps(opened, command.steps);
    return { ok: true };
  } catch (error) {
    if (error instanceof PostError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось провести операцию. Подробности в журнале приложения." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runReverse(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка отмены не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as ReverseCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    let journalId = command.journalId ?? null;
    const postingId = (command.postingId ?? "").trim();
    if (!postingId && journalId == null && command.journalDoc) {
      const found = opened
        .prepare(
          "SELECT id FROM journal WHERE doc_name = ? AND TRIM(COALESCE(posting_id, '')) = '' ORDER BY id LIMIT 1",
        )
        .get(command.journalDoc) as { id: number } | undefined;
      journalId = found ? Number(found.id) : null;
    }
    const count = reversePosting(opened, { postingId: postingId || null, journalId });
    if (count === 0 && (command.role === "учёт" || command.role == null)) {
      return { ok: false, message: "Проводка не найдена." };
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof ReverseError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось отменить операцию." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runDirectory(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка подразделений не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as DirectoryCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    applyDirectorySteps(opened, command.steps);
    return { ok: true };
  } catch (error) {
    if (error instanceof DirectoryError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось сохранить." };
  } finally {
    clearSession();
    opened?.close();
  }
}

type NomenclatureImportCommand = {
  role?: "учёт" | "просмотр" | null;
  category?: string | null;
  times?: number;
};

async function runNomenclatureImport(): Promise<
  { ok: true; items: number; variants: number; errors: string[]; message: string } | { ok: false; message: string }
> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const filePath = process.env.LTO_IMPORT_FILE?.trim();
  if (!dbPath || !commandFile || !filePath) {
    return { ok: false, message: "Сверка импорта номенклатуры не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as NomenclatureImportCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const times = Math.max(1, Math.min(5, Number(command.times) || 1));
    let report = { items: 0, variants: 0, errors: [] as string[] };
    for (let step = 0; step < times; step += 1) {
      report = await importNomenclature(opened, filePath, command.category ?? null);
    }
    return { ok: true, ...report, message: nomenclatureImportMessage(report) };
  } catch (error) {
    if (error instanceof SessionError || error instanceof NomenclatureError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось загрузить номенклатуру." };
  } finally {
    clearSession();
    opened?.close();
  }
}

type NormsImportCommand = {
  role?: "учёт" | "просмотр" | null;
  supplyNorm?: string | null;
  createItems?: boolean;
  times?: number;
};

async function runNormsImport(): Promise<
  { ok: true; count: number; errors: string[]; message: string } | { ok: false; message: string }
> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const filePath = process.env.LTO_IMPORT_FILE?.trim();
  if (!dbPath || !commandFile || !filePath) {
    return { ok: false, message: "Сверка импорта норм не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as NormsImportCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const times = Math.max(1, Math.min(5, Number(command.times) || 1));
    let report = { count: 0, errors: [] as string[] };
    for (let step = 0; step < times; step += 1) {
      report = await importNorms(opened, filePath, command.supplyNorm ?? null, command.createItems === true);
    }
    return { ok: true, ...report, message: normsImportMessage(report.count, report.errors) };
  } catch (error) {
    if (error instanceof SessionError || error instanceof DirectoryError || error instanceof NomenclatureError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось загрузить нормы." };
  } finally {
    clearSession();
    opened?.close();
  }
}

type StockImportCommand = {
  role?: "учёт" | "просмотр" | null;
  unitId?: number | null;
  docName?: string | null;
};

async function runStockImport(): Promise<
  | {
      ok: true;
      accepted: number;
      skipped: number;
      readErrors: string[];
      messages: string[];
      empty: boolean;
      message: string;
    }
  | { ok: false; message: string }
> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const filePath = process.env.LTO_IMPORT_FILE?.trim();
  if (!dbPath || !commandFile || !filePath) {
    return { ok: false, message: "Сверка импорта остатков не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as StockImportCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const docName = (command.docName ?? "").trim();
    const unitId = command.unitId;
    if (!docName || unitId == null) {
      return { ok: false, message: "Укажите документ и подразделение из справочника." };
    }
    const report = await importStock(opened, filePath, unitId, docName);
    return { ok: true, ...report, message: stockImportMessage(report) };
  } catch (error) {
    if (error instanceof SessionError || error instanceof PostError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось загрузить остатки." };
  } finally {
    clearSession();
    opened?.close();
  }
}

type PersonnelImportCommand = {
  role?: "учёт" | "просмотр" | null;
};

async function runPersonnelImport(): Promise<
  { ok: true; added: number; updated: number; errors: string[]; message: string } | { ok: false; message: string }
> {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  const filePath = process.env.LTO_IMPORT_FILE?.trim();
  if (!dbPath || !commandFile || !filePath) {
    return { ok: false, message: "Сверка импорта личного состава не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as PersonnelImportCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    const report = await importPersonnel(opened, filePath);
    return { ok: true, ...report, message: personnelImportMessage(report) };
  } catch (error) {
    if (error instanceof SessionError || error instanceof PersonError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось загрузить личный состав." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runNomenclature(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  const commandFile = process.env.LTO_COMMAND_FILE?.trim();
  if (!dbPath || !commandFile) {
    return { ok: false, message: "Сверка номенклатуры не настроена." };
  }
  let opened: Database.Database | null = null;
  try {
    const command = JSON.parse(fs.readFileSync(commandFile, "utf8")) as NomenclatureCommand;
    opened = openWritableDatabase(dbPath, livePaths()).db;
    clearSession();
    if (command.role === "учёт" || command.role === "просмотр") {
      establishSession(command.role);
    }
    applyNomenclatureSteps(opened, command.steps);
    return { ok: true };
  } catch (error) {
    if (error instanceof NomenclatureError || error instanceof SessionError) {
      return { ok: false, message: error.message };
    }
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось изменить номенклатуру." };
  } finally {
    clearSession();
    opened?.close();
  }
}

function runEmptyUsers(): CheckResult {
  const dbPath = process.env.LTO_DB_PATH?.trim();
  if (!dbPath) {
    return { ok: false, message: "База не выбрана." };
  }
  let opened: Database.Database | null = null;
  try {
    opened = openReadOnlyDatabase(dbPath, livePaths()).db;
    const result = loginWithDatabase(opened, "nobody", "parol-1234");
    if (result.ok || !result.message.includes("нет учётных записей")) {
      return { ok: false, message: "Пустая учётная запись не отклонена." };
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof DatabaseGateError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Проверка пустого входа не выполнена." };
  } finally {
    opened?.close();
  }
}

function holdLock(): void {
  const readyFile = process.env.LTO_HOLD_FILE;
  const stopFile = process.env.LTO_HOLD_STOP;
  const gotLock = app.requestSingleInstanceLock();
  if (readyFile) {
    fs.writeFileSync(readyFile, gotLock ? "locked" : "no", "utf8");
  }
  if (!gotLock) {
    app.exit(2);
    return;
  }
  const timer = setInterval(() => {
    if (stopFile && fs.existsSync(stopFile)) {
      clearInterval(timer);
      app.quit();
    }
  }, 100);
}

function journalQueryFrom(payload: unknown): { dateFrom: string; dateTo: string; unitId: number | null } {
  const source = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const unitId = typeof source.unitId === "number" && Number.isInteger(source.unitId) ? source.unitId : null;
  return {
    dateFrom: typeof source.dateFrom === "string" ? source.dateFrom : "",
    dateTo: typeof source.dateTo === "string" ? source.dateTo : "",
    unitId,
  };
}

function textField(payload: unknown, key: string): string {
  if (!payload || typeof payload !== "object" || !(key in payload)) {
    return "";
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function registerIpc(): void {
  ipcMain.handle("lto:minimizeWindow", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.handle("lto:toggleWindowMaximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) {
      return false;
    }
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return win.isMaximized();
  });
  ipcMain.handle("lto:isWindowMaximized", (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false;
  });
  ipcMain.handle("lto:closeWindow", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle("lto:getDatabaseGate", () => {
    let needsFirstUser = false;
    if (gate.ok && database) {
      try {
        needsFirstUser = userCount(database) === 0;
      } catch (error) {
        logLto(error);
      }
    }
    return {
      ok: gate.ok,
      schemaVersion: gate.ok ? gate.schemaVersion : undefined,
      message: gate.ok ? undefined : gate.message,
      needsFirstUser: gate.ok ? needsFirstUser : undefined,
    };
  });

  ipcMain.handle("lto:getStoredSession", () => restoreSession());

  ipcMain.handle("lto:login", (_event, payload: unknown) => {
    if (!database || !gate.ok) {
      return { ok: false, message: gate.ok ? "База не открыта." : gate.message };
    }
    try {
      const result = loginWithDatabase(database, textField(payload, "login"), textField(payload, "password"));
      if (!result.ok) {
        clearSession();
        return result;
      }
      establishSession(result.role);
      persistSession(result.role);
      return result;
    } catch (error) {
      logLto(error);
      clearSession();
      return { ok: false, message: "Не удалось выполнить вход." };
    }
  });

  ipcMain.handle("lto:createFirstUser", (_event, payload: unknown) => {
    if (!database || !gate.ok) {
      return { ok: false as const, message: gate.ok ? "База не открыта." : gate.message };
    }
    try {
      createFirstUser(
        database,
        textField(payload, "login"),
        textField(payload, "password"),
        textField(payload, "password2"),
      );
      establishSession("учёт");
      persistSession("учёт");
      return { ok: true as const, role: "учёт" as const };
    } catch (error) {
      if (error instanceof UserError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось записать пользователя." };
    }
  });

  ipcMain.handle("lto:addUser", (_event, payload: unknown) => {
    try {
      assertCanWrite();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      addUser(database, textField(payload, "login"), textField(payload, "password"), textField(payload, "role"));
      return { ok: true as const };
    } catch (error) {
      if (error instanceof SessionError || error instanceof UserError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось записать пользователя." };
    }
  });

  ipcMain.handle("lto:listUsers", () => withRead((db) => ({ ok: true as const, users: listUsers(db) })));

  ipcMain.handle("lto:logout", () => {
    clearSession();
    try {
      clearBootSession(sessionFilePath());
    } catch (error) {
      logLto(error);
    }
    return { ok: true as const };
  });

  ipcMain.handle("lto:overview", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, data: readOverview(db, journalQueryFrom(payload)) })),
  );

  ipcMain.handle("lto:listStock", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, rows: listStockTable(db, textField(payload, "search")) })),
  );

  ipcMain.handle("lto:itemHistory", (_event, payload: unknown) =>
    withRead((db) => {
      const itemId = numberField(payload, "itemId");
      if (itemId == null) {
        return { ok: false as const, message: "Выберите позицию." };
      }
      const variantId = numberField(payload, "variantId");
      return {
        ok: true as const,
        ...listItemHistory(db, itemId, variantId),
      };
    }),
  );

  ipcMain.handle("lto:listUnits", () => withRead((db) => ({ ok: true as const, units: listUnits(db) })));

  ipcMain.handle("lto:listNomenclature", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      items: listNomenclature(db, textField(payload, "category")),
    })),
  );

  ipcMain.handle("lto:createItem", (_event, payload: unknown) =>
    withWrite((db) => {
      const input = itemInput(payload);
      if (!input) {
        return { ok: false as const, message: "Заполните все поля." };
      }
      createItemWithDefaultVariant(db, input.name, input.baseCode, input.uom, input.itemType, input.category);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:importNomenclatureExcel", async (_event, payload: unknown) => {
    try {
      assertCanWrite();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const win = BrowserWindow.getFocusedWindow();
      const openOptions = {
        title: "Загрузить номенклатуру из Excel",
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
        properties: ["openFile"] as ("openFile")[],
      };
      const picked = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: true as const, cancelled: true as const };
      }
      const report = await importNomenclature(database, picked.filePaths[0], textField(payload, "category"));
      const message = nomenclatureImportMessage(report);
      if (report.items === 0 && report.variants === 0 && report.errors.length > 0) {
        return { ok: false as const, message };
      }
      return { ok: true as const, cancelled: false as const, message };
    } catch (error) {
      if (error instanceof SessionError || error instanceof NomenclatureError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось загрузить номенклатуру." };
    }
  });

  ipcMain.handle("lto:updateItem", (_event, payload: unknown) =>
    withWrite((db) => {
      const input = itemInput(payload);
      const itemId = numberField(payload, "itemId");
      if (!input || itemId == null) {
        return { ok: false as const, message: "Заполните все поля." };
      }
      updateItem(db, itemId, input.name, input.baseCode, input.uom, input.itemType, input.category);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteItem", (_event, payload: unknown) =>
    withWrite((db) => {
      const itemId = numberField(payload, "itemId");
      if (itemId == null) {
        return { ok: false as const, message: "Выберите изделие." };
      }
      deleteItem(db, itemId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:addVariant", (_event, payload: unknown) =>
    withWrite((db) => {
      const itemId = numberField(payload, "itemId");
      const sizeName = textField(payload, "sizeName");
      const fullCode = textField(payload, "fullCode");
      if (itemId == null || !sizeName.trim() || !fullCode.trim()) {
        return { ok: false as const, message: "Заполните все поля." };
      }
      addSize(db, itemId, sizeName, fullCode);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:updateVariant", (_event, payload: unknown) =>
    withWrite((db) => {
      const variantId = numberField(payload, "variantId");
      const sizeName = textField(payload, "sizeName");
      const fullCode = textField(payload, "fullCode");
      if (variantId == null || !sizeName.trim() || !fullCode.trim()) {
        return { ok: false as const, message: "Заполните все поля." };
      }
      updateVariant(db, variantId, sizeName, fullCode);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteVariant", (_event, payload: unknown) =>
    withWrite((db) => {
      const variantId = numberField(payload, "variantId");
      if (variantId == null) {
        return { ok: false as const, message: "Выберите размер." };
      }
      deleteVariant(db, variantId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:listNormChoices", () =>
    withRead((db) => ({ ok: true as const, items: listNormChoices(db) })),
  );

  ipcMain.handle("lto:listNorms", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      rows: listSupplyNorms(db, textField(payload, "supplyNorm"), textField(payload, "climate")),
    })),
  );

  ipcMain.handle("lto:unitSettings", () =>
    withRead((db) => ({ ok: true as const, settings: unitSettings(db) })),
  );

  ipcMain.handle("lto:addUnit", (_event, payload: unknown) =>
    withDirectory((db) => {
      addUnit(db, textField(payload, "name"));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteUnit", (_event, payload: unknown) =>
    withDirectory((db) => {
      const unitId = numberField(payload, "unitId");
      if (unitId == null) {
        return { ok: false as const, message: "Выберите подразделение." };
      }
      deleteUnit(db, unitId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:pickStockImport", async () => {
    try {
      assertCanWrite();
      const win = BrowserWindow.getFocusedWindow();
      const openOptions = {
        title: "Импорт серийных остатков",
        filters: [
          { name: "Excel", extensions: ["xlsx", "xls"] },
          { name: "Все файлы", extensions: ["*"] },
        ],
        properties: ["openFile"] as ("openFile")[],
      };
      const picked = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: true as const, cancelled: true as const };
      }
      return { ok: true as const, cancelled: false as const, path: picked.filePaths[0] };
    } catch (error) {
      if (error instanceof SessionError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось выбрать файл." };
    }
  });

  ipcMain.handle("lto:importStockExcel", async (_event, payload: unknown) => {
    try {
      assertCanWrite();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const filePath = textField(payload, "path");
      const docName = textField(payload, "docName").trim();
      const unitId = numberField(payload, "unitId");
      if (!filePath || !docName || unitId == null) {
        return { ok: false as const, message: "Укажите документ и подразделение из справочника." };
      }
      const report = await importStock(database, filePath, unitId, docName);
      const message = stockImportMessage(report);
      if (report.empty) {
        return { ok: false as const, message };
      }
      return { ok: true as const, cancelled: false as const, message };
    } catch (error) {
      if (error instanceof SessionError || error instanceof PostError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось загрузить остатки." };
    }
  });

  ipcMain.handle("lto:importPersonnelExcel", async () => {
    try {
      assertCanWrite();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const win = BrowserWindow.getFocusedWindow();
      const openOptions = {
        title: "Загрузить список личного состава из Excel",
        filters: [
          { name: "Excel", extensions: ["xlsx"] },
          { name: "Все файлы", extensions: ["*"] },
        ],
        properties: ["openFile"] as ("openFile")[],
      };
      const picked = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: true as const, cancelled: true as const };
      }
      const report = await importPersonnel(database, picked.filePaths[0]);
      const message = personnelImportMessage(report);
      if (report.added === 0 && report.updated === 0 && report.errors.length > 0) {
        return { ok: false as const, message };
      }
      return { ok: true as const, cancelled: false as const, message };
    } catch (error) {
      if (error instanceof SessionError || error instanceof PersonError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось загрузить личный состав." };
    }
  });

  ipcMain.handle("lto:importNormsExcel", async (_event, payload: unknown) => {
    try {
      assertCanWrite();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const win = BrowserWindow.getFocusedWindow();
      const openOptions = {
        title: "Импорт норм из сводной карточки Excel",
        filters: [
          { name: "Excel", extensions: ["xlsx"] },
          { name: "Все файлы", extensions: ["*"] },
        ],
        properties: ["openFile"] as ("openFile")[],
      };
      const picked = win ? await dialog.showOpenDialog(win, openOptions) : await dialog.showOpenDialog(openOptions);
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: true as const, cancelled: true as const };
      }
      const report = await importNorms(database, picked.filePaths[0], textField(payload, "supplyNorm"), false);
      return { ok: true as const, cancelled: false as const, message: normsImportMessage(report.count, report.errors) };
    } catch (error) {
      if (error instanceof SessionError || error instanceof DirectoryError || error instanceof NomenclatureError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: "Не удалось загрузить нормы." };
    }
  });

  ipcMain.handle("lto:setNorm", (_event, payload: unknown) =>
    withDirectory((db) => {
      const itemId = numberField(payload, "itemId");
      const quantity = integerField(payload, "quantity");
      if (itemId == null || quantity == null) {
        return { ok: false as const, message: "Заполните все поля." };
      }
      setSupplyNorm(
        db,
        textField(payload, "supplyNorm"),
        itemId,
        textField(payload, "climate"),
        quantity,
        wearField(payload),
      );
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteNorm", (_event, payload: unknown) =>
    withDirectory((db) => {
      const normId = numberField(payload, "normId");
      if (normId == null) {
        return { ok: false as const, message: "Выберите норму." };
      }
      deleteSupplyNorm(db, normId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:savePart", (_event, payload: unknown) =>
    withDirectory((db) => {
      saveUnitNumber(db, textField(payload, "unitNumber"));
      saveUnitClimate(db, textField(payload, "climate"));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:searchVariants", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      rows: searchVariants(db, textField(payload, "text"), booleanField(payload, "onlyInStock")),
    })),
  );

  ipcMain.handle("lto:recentVariants", () => withRead((db) => ({ ok: true as const, rows: recentVariants(db) })));

  ipcMain.handle("lto:listWorkOrders", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, rows: listWorkOrders(db, textField(payload, "search")) })),
  );

  ipcMain.handle("lto:workOrderItems", (_event, payload: unknown) =>
    withRead((db) => {
      const workOrderId = numberField(payload, "workOrderId");
      return { ok: true as const, rows: workOrderId == null ? [] : workOrderItems(db, workOrderId) };
    }),
  );

  ipcMain.handle("lto:remainingItems", (_event, payload: unknown) =>
    withRead((db) => {
      const workOrderId = numberField(payload, "workOrderId");
      return { ok: true as const, rows: workOrderId == null ? [] : remainingItems(db, workOrderId) };
    }),
  );

  ipcMain.handle("lto:variantSerials", (_event, payload: unknown) =>
    withRead((db) => {
      const variantId = numberField(payload, "variantId");
      return { ok: true as const, rows: variantId == null ? [] : variantSerials(db, variantId) };
    }),
  );

  ipcMain.handle("lto:postBasket", (_event, payload: unknown) =>
    withPost((db) => {
      const input = postInput(payload);
      if (!input) {
        return { ok: false as const, message: "Корзина пуста. Добавьте позицию из поиска." };
      }
      const done = postBasket(db, input);
      return { ok: true as const, message: done.message };
    }),
  );

  ipcMain.handle("lto:summaryCard", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, card: summaryCard(db, textField(payload, "supplyNorm")) })),
  );

  ipcMain.handle("lto:listPersonnel", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      rows: listPersonnel(db, textField(payload, "search"), includeExcluded(payload)),
    })),
  );

  ipcMain.handle("lto:getPerson", (_event, payload: unknown) =>
    withRead((db) => {
      const personId = numberField(payload, "personId");
      return { ok: true as const, person: personId == null ? null : getPerson(db, personId) };
    }),
  );

  ipcMain.handle("lto:personHoldings", (_event, payload: unknown) =>
    withRead((db) => {
      const personId = numberField(payload, "personId");
      return { ok: true as const, rows: personId == null ? [] : holdings(db, personId) };
    }),
  );

  ipcMain.handle("lto:personCard", (_event, payload: unknown) =>
    withRead((db) => {
      const personId = numberField(payload, "personId");
      return { ok: true as const, rows: personId == null ? [] : personCard(db, personId) };
    }),
  );

  ipcMain.handle("lto:addPerson", (_event, payload: unknown) =>
    withPost((db) => {
      addPerson(db, personInput(payload));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:updatePerson", (_event, payload: unknown) =>
    withPost((db) => {
      const personId = numberField(payload, "personId");
      if (personId == null) {
        return { ok: false as const, message: "Выберите человека." };
      }
      updatePerson(db, personId, personInput(payload));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:setPersonStatus", (_event, payload: unknown) =>
    withPost((db) => {
      const personId = numberField(payload, "personId");
      if (personId == null) {
        return { ok: false as const, message: "Выберите человека." };
      }
      const status = textField(payload, "status");
      const order = payload && typeof payload === "object" && "orderExclude" in payload
        ? (payload as Record<string, unknown>).orderExclude
        : "";
      setPersonStatus(db, personId, status, typeof order === "string" ? order : order == null ? null : "");
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:archivePerson", (_event, payload: unknown) =>
    withPost((db) => {
      const personId = numberField(payload, "personId");
      if (personId == null) {
        return { ok: false as const, message: "Выберите человека." };
      }
      archivePerson(db, personId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:issueToPerson", (_event, payload: unknown) =>
    withPost((db) => {
      const move = personMove(payload);
      if (move.unitId == null) {
        return { ok: false as const, message: "Выберите подразделение из справочника." };
      }
      const done = issueToPerson(db, move);
      return { ok: true as const, message: done.message };
    }),
  );

  ipcMain.handle("lto:issueFromPerson", (_event, payload: unknown) =>
    withPost((db) => {
      const move = personMove(payload);
      const unitId = unitFromPerson(db, move.personId);
      const done = issueToPerson(db, { ...move, unitId });
      return { ok: true as const, message: done.message };
    }),
  );

  ipcMain.handle("lto:returnFromPerson", (_event, payload: unknown) =>
    withPost((db) => {
      const move = personMove(payload);
      const unitId = unitFromPerson(db, move.personId);
      returnFromPerson(db, { ...move, unitId });
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:addWorkOrder", (_event, payload: unknown) =>
    withPost((db) => {
      addWorkOrder(db, textField(payload, "orderNo"), optionalUnitId(payload), textField(payload, "description"));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:updateWorkOrder", (_event, payload: unknown) =>
    withPost((db) => {
      const workOrderId = numberField(payload, "workOrderId");
      if (workOrderId == null) {
        return { ok: false as const, message: "Выберите наряд для редактирования." };
      }
      updateWorkOrder(db, workOrderId, textField(payload, "orderNo"), optionalUnitId(payload), textField(payload, "description"));
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteWorkOrder", (_event, payload: unknown) =>
    withPost((db) => {
      const workOrderId = numberField(payload, "workOrderId");
      if (workOrderId == null) {
        return { ok: false as const, message: "Выберите наряд для удаления." };
      }
      deleteWorkOrder(db, workOrderId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:addWorkOrderItem", (_event, payload: unknown) =>
    withPost((db) => {
      const workOrderId = numberField(payload, "workOrderId");
      const variantId = numberField(payload, "variantId");
      const quantity = integerField(payload, "quantity");
      if (workOrderId == null || variantId == null || quantity == null) {
        return { ok: false as const, message: "Выберите позицию из результатов поиска." };
      }
      addWorkOrderItem(db, workOrderId, variantId, quantity);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:updateWorkOrderItem", (_event, payload: unknown) =>
    withPost((db) => {
      const itemId = numberField(payload, "itemId");
      const quantity = integerField(payload, "quantity");
      if (itemId == null || quantity == null) {
        return { ok: false as const, message: "Выберите позицию для изменения количества." };
      }
      updateWorkOrderItemQty(db, itemId, quantity);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:deleteWorkOrderItem", (_event, payload: unknown) =>
    withPost((db) => {
      const itemId = numberField(payload, "itemId");
      if (itemId == null) {
        return { ok: false as const, message: "Выберите позицию для удаления." };
      }
      deleteWorkOrderItem(db, itemId);
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:listJournalAttachments", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, files: listAttachments(db, reverseTarget(payload)) })),
  );

  ipcMain.handle("lto:addJournalAttachments", async (_event, payload: unknown) => {
    const target = reverseTarget(payload);
    try {
      const picked = await dialog.showOpenDialog({
        properties: ["openFile", "multiSelections"],
        filters: [{ name: "Скан PDF или JPG", extensions: ["pdf", "jpg", "jpeg"] }],
      });
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: true as const, cancelled: true, added: 0, skipped: 0, files: [] };
      }
      return withAttachments((db) => ({ ok: true as const, cancelled: false, ...addAttachments(db, target, picked.filePaths) }));
    } catch (error) {
      logLto(error);
      return { ok: false as const, message: "Не удалось выбрать сканы." };
    }
  });

  ipcMain.handle("lto:journalAttachmentContent", (_event, payload: unknown) =>
    withRead((db) => ({ ok: true as const, file: readAttachment(db, numberField(payload, "id") ?? 0) })),
  );

  ipcMain.handle("lto:journalOperation", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      operation: operationView(db, reverseTarget(payload)),
    })),
  );

  ipcMain.handle("lto:reversePosting", (_event, payload: unknown) =>
    withReverse((db) => {
      const count = reversePosting(db, reverseTarget(payload));
      if (count === 0) {
        return { ok: false as const, message: "Проводка не найдена." };
      }
      return { ok: true as const };
    }),
  );

  ipcMain.handle("lto:listJournal", (_event, payload: unknown) =>
    withRead((db) => ({
      ok: true as const,
      ...listJournal(db, journalQueryFrom(payload)),
    })),
  );

  ipcMain.handle("lto:exportJournalExcel", async (_event, payload: unknown) => {
    try {
      requireSession();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const query = journalQueryFrom(payload);
      const count = journalExportCount(database, query);
      const win = BrowserWindow.getFocusedWindow();
      const saveOptions = {
        title: "Экспорт журнала",
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) {
        return { ok: true as const, cancelled: true as const };
      }
      const filePath = ensureXlsxPath(picked.filePath);
      if (count > JOURNAL_EXPORT_ROW_LIMIT) {
        const confirmOptions = {
          type: "question" as const,
          title: "Экспорт журнала",
          message: journalExportConfirmText(count),
          buttons: ["Экспортировать", "Отмена"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        };
        const answer = win
          ? await dialog.showMessageBox(win, confirmOptions)
          : await dialog.showMessageBox(confirmOptions);
        if (answer.response !== 0) {
          return { ok: true as const, cancelled: true as const };
        }
      }
      await writeJournalWorkbook(database, filePath, query);
      return { ok: true as const, cancelled: false as const, message: "Журнал экспортирован в Excel." };
    } catch (error) {
      if (error instanceof SessionError || error instanceof ReadQueryError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: journalExportMessage(error) };
    }
  });

  ipcMain.handle("lto:exportJournalPdf", async (_event, payload: unknown) => {
    try {
      requireSession();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const query = journalQueryFrom(payload);
      const count = journalExportCount(database, query);
      const win = BrowserWindow.getFocusedWindow();
      const saveOptions = {
        title: "Экспорт журнала",
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) {
        return { ok: true as const, cancelled: true as const };
      }
      const filePath = ensurePdfPath(picked.filePath);
      if (count > JOURNAL_EXPORT_ROW_LIMIT) {
        const confirmOptions = {
          type: "question" as const,
          title: "Экспорт журнала",
          message: journalExportConfirmText(count),
          buttons: ["Экспортировать", "Отмена"],
          defaultId: 1,
          cancelId: 1,
          noLink: true,
        };
        const answer = win
          ? await dialog.showMessageBox(win, confirmOptions)
          : await dialog.showMessageBox(confirmOptions);
        if (answer.response !== 0) {
          return { ok: true as const, cancelled: true as const };
        }
      }
      await writeJournalPdf(database, filePath, query);
      return { ok: true as const, cancelled: false as const, message: "Журнал экспортирован в PDF." };
    } catch (error) {
      if (error instanceof SessionError || error instanceof ReadQueryError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: journalExportMessage(error) };
    }
  });

  ipcMain.handle("lto:exportStockExcel", async () => {
    try {
      requireSession();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const win = BrowserWindow.getFocusedWindow();
      const saveOptions = {
        title: "Экспорт остатков",
        filters: [{ name: "Excel", extensions: ["xlsx"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) {
        return { ok: true as const, cancelled: true as const };
      }
      await writeStockWorkbook(database, ensureXlsxPath(picked.filePath));
      return { ok: true as const, cancelled: false as const, message: "Остатки экспортированы в Excel." };
    } catch (error) {
      if (error instanceof SessionError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: journalExportMessage(error) };
    }
  });

  ipcMain.handle("lto:exportStockPdf", async () => {
    try {
      requireSession();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const win = BrowserWindow.getFocusedWindow();
      const saveOptions = {
        title: "Экспорт остатков",
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) {
        return { ok: true as const, cancelled: true as const };
      }
      await writeStockPdf(database, ensurePdfPath(picked.filePath));
      return { ok: true as const, cancelled: false as const, message: "Остатки экспортированы в PDF." };
    } catch (error) {
      if (error instanceof SessionError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: journalExportMessage(error) };
    }
  });

  ipcMain.handle("lto:exportPersonCardsPdf", async (_event, payload: unknown) => {
    try {
      requireSession();
      if (!database) {
        return { ok: false as const, message: "База не открыта." };
      }
      const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
      const scope = body.scope === "all" ? "all" : "ids";
      const ids =
        scope === "all"
          ? personnelCardIds(database)
          : Array.isArray(body.ids)
            ? body.ids.filter((id): id is number => typeof id === "number" && Number.isFinite(id)).map((id) => Math.trunc(id))
            : [];
      if (scope === "all" && ids.length === 0) {
        return { ok: false as const, message: CARD_PDF_NO_PEOPLE };
      }
      if (ids.length === 0) {
        return { ok: false as const, message: CARD_PDF_EMPTY };
      }
      const win = BrowserWindow.getFocusedWindow();
      const defaultName = typeof body.defaultName === "string" && body.defaultName.trim() ? body.defaultName : "Карточка.pdf";
      const saveOptions = {
        title: "Экспорт карточек в PDF",
        defaultPath: defaultName,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
      if (picked.canceled || !picked.filePath) {
        return { ok: true as const, cancelled: true as const };
      }
      await writeCardsPdf(database, ensurePdfPath(picked.filePath), ids);
      return { ok: true as const, cancelled: false as const, message: cardPdfSuccess(ids.length) };
    } catch (error) {
      if (error instanceof SessionError || error instanceof CardPdfError) {
        return { ok: false as const, message: error.message };
      }
      logLto(error);
      return { ok: false as const, message: journalExportMessage(error) };
    }
  });
}

function integerField(payload: unknown, key: string): number | null {
  if (!payload || typeof payload !== "object" || !(key in payload)) {
    return null;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}

function wearField(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || !("wearYears" in payload)) {
    return null;
  }
  const value = (payload as Record<string, unknown>).wearYears;
  if (value == null || value === "") {
    return null;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function numberField(payload: unknown, key: string): number | null {
  if (!payload || typeof payload !== "object" || !(key in payload)) {
    return null;
  }
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function itemInput(payload: unknown): {
  name: string;
  baseCode: string;
  uom: string;
  itemType: "qty" | "serial";
  category: string;
} | null {
  const name = textField(payload, "name").trim();
  const baseCode = textField(payload, "baseCode").trim();
  const uom = textField(payload, "uom").trim();
  const itemType = textField(payload, "itemType");
  const category = textField(payload, "category");
  if (!name || !uom || !baseCode) {
    return null;
  }
  if (itemType !== "qty" && itemType !== "serial") {
    return null;
  }
  return { name, baseCode, uom, itemType, category };
}

function includeExcluded(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || !("includeExcluded" in payload)) {
    return true;
  }
  return (payload as Record<string, unknown>).includeExcluded !== false;
}

function booleanField(payload: unknown, key: string): boolean {
  if (!payload || typeof payload !== "object" || !(key in payload)) {
    return false;
  }
  return (payload as Record<string, unknown>)[key] === true;
}

function optionalUnitId(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || !("unitId" in payload)) {
    return null;
  }
  const value = (payload as Record<string, unknown>).unitId;
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function personInput(payload: unknown): PersonInput {
  const source = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key] : "");
  const measure = (key: string) => {
    const value = source[key];
    if (value == null || value === "") {
      return null;
    }
    return typeof value === "number" ? value : Number(String(value).replace(",", "."));
  };
  return {
    rank: text("rank"),
    lastName: text("lastName"),
    firstName: text("firstName"),
    patronymic: text("patronymic"),
    subdivision: text("subdivision"),
    supplyNorm: text("supplyNorm"),
    orderEnroll: text("orderEnroll"),
    orderExclude: text("orderExclude"),
    certificate: text("certificate"),
    height: measure("height"),
    neck: measure("neck"),
    chest: measure("chest"),
    headwear: text("headwear"),
    footwear: text("footwear"),
    clothingSize: text("clothingSize"),
  };
}

function personMove(payload: unknown): {
  personId: number;
  docName: string;
  docDate: string;
  unitId: number | null;
  workOrderId: number | null;
  lines: Array<{ variantId: number; qty?: number; sn?: string | null }>;
} {
  const source = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const lines = Array.isArray(source.lines) ? source.lines : [];
  return {
    personId: typeof source.personId === "number" ? source.personId : 0,
    docName: typeof source.docName === "string" ? source.docName : "",
    docDate: typeof source.docDate === "string" ? source.docDate : "",
    unitId: typeof source.unitId === "number" ? source.unitId : null,
    workOrderId: typeof source.workOrderId === "number" ? source.workOrderId : null,
    lines: lines.flatMap((line) => {
      if (!line || typeof line !== "object") {
        return [];
      }
      const row = line as Record<string, unknown>;
      if (typeof row.variantId !== "number") {
        return [];
      }
      return [
        {
          variantId: row.variantId,
          qty: typeof row.qty === "number" ? row.qty : undefined,
          sn: typeof row.sn === "string" ? row.sn : null,
        },
      ];
    }),
  };
}

function postInput(payload: unknown): {
  opType: "IN" | "OUT";
  docName: string;
  docDate: string;
  unitId: number | null;
  workOrderId: number | null;
  lines: Array<{
    variantId: number;
    qty?: number;
    sn?: string | null;
    category?: number | null;
    manufactureYear?: number | null;
  }>;
} | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const source = payload as Record<string, unknown>;
  const opType = source.opType === "OUT" ? "OUT" : "IN";
  const lines = Array.isArray(source.lines) ? source.lines : [];
  return {
    opType,
    docName: typeof source.docName === "string" ? source.docName : "",
    docDate: typeof source.docDate === "string" ? source.docDate : "",
    unitId: optionalUnitId(payload),
    workOrderId:
      typeof source.workOrderId === "number" && Number.isInteger(source.workOrderId) ? source.workOrderId : null,
    lines: lines.flatMap((line) => {
      if (!line || typeof line !== "object") {
        return [];
      }
      const row = line as Record<string, unknown>;
      if (typeof row.variantId !== "number" || !Number.isInteger(row.variantId)) {
        return [];
      }
      return [
        {
          variantId: row.variantId,
          qty: typeof row.qty === "number" ? row.qty : undefined,
          sn: typeof row.sn === "string" ? row.sn : null,
          category: typeof row.category === "number" ? row.category : null,
          manufactureYear: typeof row.manufactureYear === "number" ? row.manufactureYear : null,
        },
      ];
    }),
  };
}

function withPost<T>(run: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    assertCanWrite();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return run(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof PostError || error instanceof PersonError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось провести операцию. Подробности в журнале приложения." };
  }
}

function reverseTarget(payload: unknown): ReverseTarget {
  const postingId = textField(payload, "postingId").trim();
  return { postingId: postingId || null, journalId: numberField(payload, "journalId") };
}

function withReverse<T>(run: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    assertCanWrite();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return run(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof ReverseError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось отменить операцию." };
  }
}

function withDirectory<T>(run: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    assertCanWrite();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return run(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof DirectoryError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось сохранить." };
  }
}

function withWrite<T>(run: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    assertCanWrite();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return run(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof NomenclatureError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось изменить номенклатуру." };
  }
}

function withAttachments<T>(run: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    assertCanWrite();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return run(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof AttachmentError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось добавить сканы." };
  }
}

function withRead<T>(read: (db: Database.Database) => T): T | { ok: false; message: string } {
  try {
    requireSession();
    if (!database) {
      return { ok: false, message: "База не открыта." };
    }
    return read(database);
  } catch (error) {
    if (error instanceof SessionError || error instanceof ReadQueryError || error instanceof AttachmentError) {
      return { ok: false, message: error.message };
    }
    logLto(error);
    return { ok: false, message: "Не удалось прочитать данные." };
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1280,
    minHeight: 800,
    show: false,
    frame: false,
    autoHideMenuBar: true,
    title: "ЛТО",
    icon: app.isPackaged
      ? path.join(process.resourcesPath, "icon.ico")
      : path.join(app.getAppPath(), "resources", "icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.on("maximize", () => win.webContents.send("lto:windowMaximizedChange", true));
  win.on("unmaximize", () => win.webContents.send("lto:windowMaximizedChange", false));
  win.on("ready-to-show", () => win.show());
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

function closeDatabase(): void {
  database?.close();
  database = null;
  clearSession();
}

if (process.env.LTO_HOLD_FILE) {
  void app.whenReady().then(holdLock);
} else if (process.env.LTO_VERIFY === "1") {
  void app.whenReady().then(() => {
    const result = readGate(process.env.LTO_DB_PATH);
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_STOCK_IMPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runStockImport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PERSONNEL_IMPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runPersonnelImport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_NORMS_IMPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runNormsImport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_NOMENCLATURE_IMPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runNomenclatureImport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_BASELINE === "1") {
  void app.whenReady().then(async () => {
    const result = await runParityBaseline();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_DUMP === "1") {
  void app.whenReady().then(() => {
    const result = runParityDump();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_SUMMARY === "1") {
  void app.whenReady().then(() => {
    const result = runParitySummary();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_USERS === "1") {
  void app.whenReady().then(() => {
    const result = runParityUsers();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_EXPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runParityExportCheck();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_PDF === "1") {
  void app.whenReady().then(async () => {
    const result = await runParityPdfCheck();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_PERSON_IDS === "1") {
  void app.whenReady().then(() => {
    const result = runParityPersonIds();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_IMPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runParityImportCheck();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PARITY_IMPORT_FILES === "1") {
  void app.whenReady().then(async () => {
    const result = await runParityImportFiles();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_NOMENCLATURE === "1") {
  void app.whenReady().then(() => {
    const result = runNomenclature();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_DIRECTORY === "1") {
  void app.whenReady().then(() => {
    const result = runDirectory();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_JOURNAL_EXPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runJournalExport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_JOURNAL_PDF === "1") {
  void app.whenReady().then(async () => {
    const result = await runJournalPdf();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_STOCK_EXPORT === "1") {
  void app.whenReady().then(async () => {
    const result = await runStockExport();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_STOCK_PDF === "1") {
  void app.whenReady().then(async () => {
    const result = await runStockPdf();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_CARDS_PDF === "1") {
  void app.whenReady().then(async () => {
    const result = await runCardsPdf();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_USERS === "1") {
  void app.whenReady().then(() => {
    const result = runUsers();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_SUMMARY === "1") {
  void app.whenReady().then(() => {
    const result = runSummary();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_PERSONNEL === "1") {
  void app.whenReady().then(() => {
    const result = runPersonnel();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_POSTING === "1") {
  void app.whenReady().then(() => {
    const result = runPosting();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_REVERSE === "1") {
  void app.whenReady().then(() => {
    const result = runReverse();
    writeJson(result, result.ok ? 0 : 1);
  });
} else if (process.env.LTO_READ_PARITY === "1" || process.env.LTO_READ_PARITY === "empty") {
  void app.whenReady().then(() => {
    const result = process.env.LTO_READ_PARITY === "empty" ? runEmptyUsers() : runCompare();
    writeJson(result, result.ok ? 0 : 1);
  });
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.exit(2);
  } else {
    void app.whenReady().then(async () => {
      const dbPath = windowDatabasePath();
      gate = readGate(dbPath);
      if (gate.ok) {
        try {
          holdDatabase(dbPath);
        } catch (error) {
          gate = {
            ok: false,
            message: error instanceof DatabaseGateError ? error.message : "Не удалось прочитать базу.",
          };
        }
      } else {
        // Базы ещё нет или нужна миграция: открываем для записи, применяем
        // схему и загружаем встроенные нормы. readGate остаётся read-only.
        try {
          const opened = openWritableDatabase(dbPath, livePaths());
          database = opened.db;
          await loadDefaultNorms(database, defaultDataDirs([app.getAppPath(), __dirname]));
          gate = readGate(dbPath);
        } catch (error) {
          gate = {
            ok: false,
            message: error instanceof DatabaseGateError ? error.message : "Не удалось создать базу.",
          };
        }
      }
      registerIpc();
      createWindow();
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow();
        }
      });
    });
    app.on("second-instance", () => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        if (win.isMinimized()) {
          win.restore();
        }
        win.focus();
      }
    });
    app.on("window-all-closed", () => {
      closeDatabase();
      if (process.platform !== "darwin") {
        app.quit();
      }
    });
  }
}
