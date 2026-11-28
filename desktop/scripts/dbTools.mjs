import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronBin = path.join(
  desktopDir,
  "node_modules",
  "electron",
  "dist",
  process.platform === "win32" ? "electron.exe" : "electron",
);
const require = createRequire(import.meta.url);

function databaseConstructor() {
  const betterSqlite = require("better-sqlite3");
  return betterSqlite.default ?? betterSqlite;
}

export const SCHEMA_VERSION = 9;

function tempFolder(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Пустая база со схемой. Схему создаёт сам модуль окна, посторонние
 * программы не нужны.
 */
export function createSchemaCopy() {
  const folder = tempFolder("lto-electron-");
  const target = path.join(folder, "copy.db");
  const result = spawnSync(
    electronBin,
    ["--import", "tsx", path.join(desktopDir, "scripts", "createSchema.ts"), target],
    {
      cwd: desktopDir,
      encoding: "utf8",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Не удалось создать базу со схемой");
  }
  return target;
}

export function seedReadFixture(expectFile) {
  const result = spawnSync(
    electronBin,
    ["--import", "tsx", path.join(desktopDir, "scripts", "seedReadFixture.ts"), expectFile],
    {
      cwd: desktopDir,
      encoding: "utf8",
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Не удалось создать базу сверки чтения");
  }
  return result.stdout.trim();
}

/**
 * Число проводок по документу: нужно для сверки съёмки экранов.
 *
 * Нативный модуль better-sqlite3 собран под Electron, поэтому считает его
 * сам Electron в режиме Node, а не текущий процесс.
 */
export function documentCount(dbPath, docName) {
  const script =
    "const Database = require('better-sqlite3');" +
    "const db = new Database(process.argv[1], { readonly: true });" +
    "const row = db.prepare('SELECT COUNT(*) AS c FROM journal WHERE doc_name = ?').get(process.argv[2]);" +
    "db.close();" +
    "process.stdout.write(String(Number(row?.c ?? 0)));";
  const result = spawnSync(electronBin, ["-e", script, dbPath, docName], {
    cwd: desktopDir,
    encoding: "utf8",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Не удалось посчитать проводки по документу");
  }
  return Number(result.stdout.trim() || 0);
}

/** База с заданной версией схемы: её окно должно отвергнуть. */
export function createVersionFile(version) {
  const folder = tempFolder("lto-version-");
  const target = path.join(folder, "old.db");
  const Database = databaseConstructor();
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
  const Database = databaseConstructor();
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
