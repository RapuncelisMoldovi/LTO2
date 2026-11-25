import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

// better-sqlite3 собран под Windows, поэтому в обычном случае берём его из
// зависимостей проекта. Путь ищется один раз при загрузке.
const { default: Database } = require("better-sqlite3");

export const SCHEMA_VERSION = 8;

function tempFolder(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Пустая база со схемой. Схему создаёт сам модуль окна, поэтому Python
 * не нужен.
 */
export function createSchemaCopy() {
  const folder = tempFolder("lto-electron-");
  const target = path.join(folder, "copy.db");
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(desktopDir, "scripts", "createSchema.ts"), target],
    { cwd: desktopDir, encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Не удалось создать базу со схемой");
  }
  return target;
}

/** Число проводок по документу: нужно для сверки съёмки экранов. */
export function documentCount(dbPath, docName) {
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db
      .prepare("SELECT COUNT(*) AS c FROM journal WHERE doc_name = ?")
      .get(docName);
    return Number(row?.c ?? 0);
  } finally {
    db.close();
  }
}

/** База с заданной версией схемы: её окно должно отвергнуть. */
export function createVersionFile(version) {
  const folder = tempFolder("lto-version-");
  const target = path.join(folder, "old.db");
  const db = new Database(target);
  try {
    db.exec(`
      CREATE TABLE _init_flags (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
      INSERT INTO _init_flags(name, value) VALUES ('schema_version', ${Number(version)});
    `);
  } finally {
    db.close();
  }
  return target;
}

/** Пустой файл: базы без схемы в нём нет. */
export function createEmptyFile() {
  const folder = tempFolder("lto-empty-");
  const target = path.join(folder, "empty.db");
  fs.writeFileSync(target, "");
  return target;
}

/** Флаги базы: пара имя и значение. */
export function dumpFlags(filePath) {
  const db = new Database(filePath, { readonly: true });
  try {
    const rows = db.prepare("SELECT name, value FROM _init_flags ORDER BY name").all();
    return JSON.stringify(rows);
  } catch {
    return "[]";
  } finally {
    db.close();
  }
}

export { Database };
