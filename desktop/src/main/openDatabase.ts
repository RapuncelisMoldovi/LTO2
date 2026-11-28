import fs from "node:fs";
import Database from "better-sqlite3";
import {
  BUSY_TIMEOUT_MS,
  DatabaseGateError,
  SUPPORTED_SCHEMA_VERSION,
  assertDatabasePathAllowed,
} from "./databasePath";
import { lowerText } from "./lowerText";
import { loginKey } from "./loginKey";
import { applySchema } from "./schema";

export type FlagRow = { name: string; value: number };

export type DatabaseSnapshot = {
  schemaVersion: number;
  flags: FlagRow[];
  loweredSample: string;
};

export function openReadOnlyDatabase(
  candidate: string,
  livePaths: readonly string[],
): { db: Database.Database; snapshot: DatabaseSnapshot } {
  return openDatabase(candidate, livePaths, true);
}

/**
 * Открывает базу для записи. Если файла нет, он создаётся вместе со
 * схемой: окно самостоятельно поднимает новую базу.
 */
export function openWritableDatabase(
  candidate: string,
  livePaths: readonly string[],
): { db: Database.Database; snapshot: DatabaseSnapshot } {
  return openDatabase(candidate, livePaths, false);
}

function openDatabase(
  candidate: string,
  livePaths: readonly string[],
  readonly: boolean,
): { db: Database.Database; snapshot: DatabaseSnapshot } {
  const filePath = assertDatabasePathAllowed(candidate, livePaths);
  const exists = fs.existsSync(filePath);
  if (!exists && readonly) {
    throw new DatabaseGateError("Файл базы не найден.");
  }

  const db = new Database(filePath, {
    readonly,
    fileMustExist: readonly,
    timeout: BUSY_TIMEOUT_MS,
  });
  try {
    db.function("lower_text", { deterministic: true }, lowerText);
    db.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
    if (!readonly) {
      db.pragma("foreign_keys = ON");
      applySchema(db, loginKey);
    }
    const snapshot = readSnapshot(db);
    if (snapshot.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
      throw new DatabaseGateError(
        `Схема базы версии ${snapshot.schemaVersion}. Ожидается ${SUPPORTED_SCHEMA_VERSION}. Обновите программу.`,
      );
    }
    return { db, snapshot };
  } catch (error) {
    db.close();
    if (error instanceof DatabaseGateError) {
      throw error;
    }
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes("no such table")) {
      throw new DatabaseGateError("В базе нет схемы ЛТО. Обновите программу.");
    }
    throw new DatabaseGateError("Не удалось прочитать базу.");
  }
}

function readSnapshot(db: Database.Database): DatabaseSnapshot {
  let rows: FlagRow[];
  try {
    rows = db
      .prepare("SELECT name, value FROM _init_flags ORDER BY name")
      .all() as FlagRow[];
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes("no such table")) {
      throw new DatabaseGateError("В базе нет схемы ЛТО. Обновите программу.");
    }
    throw error;
  }
  const versionRow = rows.find((row) => row.name === "schema_version");
  const schemaVersion = versionRow == null ? 0 : Number(versionRow.value);
  const sample = db.prepare("SELECT lower_text(?) AS lowered").get("Склад") as { lowered: string };
  return { schemaVersion, flags: rows, loweredSample: sample.lowered };
}
