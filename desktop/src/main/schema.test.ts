import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { loginKey } from "./loginKey";
import { applySchema, SCHEMA_VERSION } from "./schema";

function tempDb(): { file: string; db: Database.Database; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-schema-"));
  const file = path.join(dir, "warehouse.db");
  const db = new Database(file);
  return { file, db, cleanup: () => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  } };
}

const EXPECTED_TABLES = [
  "_init_flags",
  "app_settings",
  "audit_log",
  "invoice_buffer",
  "invoice_drafts",
  "items",
  "journal",
  "person_issues",
  "personnel",
  "posting_files",
  "posting_attachments",
  "stock_qty",
  "stock_serial",
  "supply_norms",
  "units",
  "users",
  "variants",
  "work_order_items",
  "work_orders",
];

test("новая база получает все таблицы и текущую версию схемы", () => {
  const { db, cleanup } = tempDb();
  try {
    const result = applySchema(db, loginKey);
    assert.equal(result.from, 0);
    assert.equal(result.to, SCHEMA_VERSION);

    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name);
    for (const table of EXPECTED_TABLES) {
      assert.ok(tables.includes(table), `нет таблицы ${table}`);
    }

    const version = db
      .prepare("SELECT value FROM _init_flags WHERE name = 'schema_version'")
      .get() as { value: number };
    assert.equal(Number(version.value), SCHEMA_VERSION);
  } finally {
    cleanup();
  }
});

test("повторное применение схемы ничего не ломает", () => {
  const { db, cleanup } = tempDb();
  try {
    applySchema(db, loginKey);
    db.prepare("INSERT INTO units(name) VALUES ('Склад-1')").run();
    db.prepare(
      "INSERT INTO users(login, login_key, password_hash, salt, role) VALUES (?, ?, 'x', 'y', 'учёт')",
    ).run("Пользователь", loginKey("Пользователь"));
    const before = db.prepare("SELECT COUNT(*) AS c FROM units").get() as { c: number };
    const beforeSequence = db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'units'")
      .get() as { seq: number };
    const beforeChanges = db.prepare("SELECT total_changes() AS value").get() as { value: number };
    const result = applySchema(db, loginKey);
    assert.equal(result.from, SCHEMA_VERSION);
    assert.equal(result.to, SCHEMA_VERSION);
    const after = db.prepare("SELECT COUNT(*) AS c FROM units").get() as { c: number };
    assert.equal(Number(after.c), Number(before.c));
    const afterSequence = db
      .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'units'")
      .get() as { seq: number };
    assert.equal(Number(afterSequence.seq), Number(beforeSequence.seq));
    const afterChanges = db.prepare("SELECT total_changes() AS value").get() as { value: number };
    assert.equal(Number(afterChanges.value), Number(beforeChanges.value));
    const kept = db.prepare("SELECT name FROM units WHERE name = 'Склад-1'").get();
    assert.ok(kept != null);
  } finally {
    cleanup();
  }
});

test("системное подразделение «Вещевой склад» присутствует всегда", () => {
  const { db, cleanup } = tempDb();
  try {
    applySchema(db, loginKey);
    const row = db.prepare("SELECT name FROM units WHERE name = 'Вещевой склад'").get();
    assert.ok(row != null);
  } finally {
    cleanup();
  }
});

test("пустая база не получает подразделения по умолчанию после их удаления", () => {
  const { db, cleanup } = tempDb();
  try {
    applySchema(db, loginKey);
    db.prepare("DELETE FROM units WHERE name != 'Вещевой склад'").run();
    applySchema(db, loginKey);
    const rows = db.prepare("SELECT name FROM units").all() as Array<{ name: string }>;
    assert.deepEqual(rows.map((row) => row.name), ["Вещевой склад"]);
  } finally {
    cleanup();
  }
});

test("логин без учёта регистра получает уникальный ключ", () => {
  const { db, cleanup } = tempDb();
  try {
    applySchema(db, loginKey);
    const insert = db.prepare(
      "INSERT INTO users(login, login_key, password_hash, salt, role) VALUES (?, ?, 'x', 'y', 'учёт')",
    );
    insert.run("ИВАНОВ", loginKey("ИВАНОВ"));
    assert.throws(() => insert.run("иванов", loginKey("иванов")), /UNIQUE/i);
  } finally {
    cleanup();
  }
});

test("старые базы получают недостающие колонки и версию схемы", () => {
  const { db, cleanup } = tempDb();
  try {
    // База версии 1: без архива, без пользователей, без накладных.
    db.exec(`
      CREATE TABLE units (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
      CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, base_code TEXT NOT NULL,
        uom TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE variants (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL,
        size_name TEXT NOT NULL, full_code TEXT NOT NULL UNIQUE);
      CREATE TABLE stock_qty (variant_id INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (variant_id));
      CREATE TABLE stock_serial (id INTEGER PRIMARY KEY AUTOINCREMENT, variant_id INTEGER NOT NULL,
        factory_sn TEXT NOT NULL UNIQUE);
      CREATE TABLE journal (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, op_type TEXT NOT NULL,
        variant_id INTEGER NOT NULL, quantity INTEGER, factory_sn TEXT);
      CREATE TABLE work_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, order_no TEXT NOT NULL,
        unit_id INTEGER, description TEXT, status TEXT NOT NULL);
      CREATE TABLE work_order_items (id INTEGER PRIMARY KEY AUTOINCREMENT, work_order_id INTEGER NOT NULL,
        variant_id INTEGER NOT NULL, quantity INTEGER NOT NULL);
      CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, action TEXT NOT NULL,
        entity_type TEXT NOT NULL, entity_id INTEGER, details TEXT);
      CREATE TABLE personnel (id INTEGER PRIMARY KEY AUTOINCREMENT, rank TEXT NOT NULL DEFAULT '',
        last_name TEXT NOT NULL, first_name TEXT NOT NULL DEFAULT '', patronymic TEXT NOT NULL DEFAULT '',
        subdivision TEXT NOT NULL DEFAULT '', supply_norm TEXT NOT NULL DEFAULT '44', order_enroll TEXT NOT NULL DEFAULT '',
        order_exclude TEXT NOT NULL DEFAULT '', height INTEGER, neck INTEGER, chest INTEGER, headwear TEXT,
        footwear TEXT, clothing_size TEXT);
      CREATE TABLE person_issues (id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, variant_id INTEGER NOT NULL,
        qty INTEGER NOT NULL DEFAULT 1, issue_date TEXT NOT NULL, doc_name TEXT NOT NULL DEFAULT '',
        op_type TEXT NOT NULL, journal_id INTEGER);
      CREATE TABLE supply_norms (id INTEGER PRIMARY KEY AUTOINCREMENT, supply_norm TEXT NOT NULL, item_id INTEGER NOT NULL,
        climate TEXT NOT NULL DEFAULT 'холодный', quantity INTEGER NOT NULL DEFAULT 0, wear_years INTEGER);
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
      CREATE TABLE _init_flags (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
      INSERT INTO _init_flags(name, value) VALUES ('schema_version', 1);
    `);

    const result = applySchema(db, loginKey);
    assert.equal(result.from, 1);
    assert.equal(result.to, SCHEMA_VERSION);

    const archived = db.prepare("PRAGMA table_info(items)").all() as Array<{ name: string }>;
    assert.ok(archived.some((row) => row.name === "archived"));
    const users = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
    assert.ok(users.some((row) => row.name === "login_key"));
    assert.ok(users.some((row) => row.name === "telegram_id"));
    const stockQty = db.prepare("PRAGMA table_info(stock_qty)").all() as Array<{ name: string }>;
    assert.ok(stockQty.some((row) => row.name === "category"));
  } finally {
    cleanup();
  }
});

test("количественный остаток старой базы переносится в первую категорию", () => {
  const { db, cleanup } = tempDb();
  try {
    db.exec(`
      CREATE TABLE units (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
      CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, base_code TEXT NOT NULL,
        uom TEXT NOT NULL, type TEXT NOT NULL);
      CREATE TABLE variants (id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL,
        size_name TEXT NOT NULL, full_code TEXT NOT NULL UNIQUE);
      CREATE TABLE stock_qty (variant_id INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (variant_id));
      CREATE TABLE _init_flags (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
      INSERT INTO _init_flags(name, value) VALUES ('schema_version', 1);
      INSERT INTO stock_qty(variant_id, quantity) VALUES (1, 7);
    `);
    applySchema(db, loginKey);
    const row = db.prepare("SELECT variant_id, category, quantity FROM stock_qty").get() as {
      variant_id: number;
      category: number;
      quantity: number;
    };
    assert.equal(Number(row.variant_id), 1);
    assert.equal(Number(row.category), 1);
    assert.equal(Number(row.quantity), 7);
  } finally {
    cleanup();
  }
});
