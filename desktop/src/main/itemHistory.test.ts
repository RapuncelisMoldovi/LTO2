import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { loginKey } from "./loginKey";
import { listItemHistory } from "./readModel";
import { applySchema } from "./schema";

function tempDb(): { db: Database.Database; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-history-"));
  const db = new Database(path.join(dir, "warehouse.db"));
  applySchema(db, loginKey);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Схема сама создаёт подразделения по умолчанию, id у них свои. */
function unitIdByName(db: Database.Database, name: string): number {
  const row = db.prepare("SELECT id FROM units WHERE name = ?").get(name) as { id: number } | undefined;
  assert.ok(row, `подразделение «${name}» должно быть в справочнике`);
  return Number(row.id);
}

function fill(db: Database.Database): void {
  db.prepare(
    "INSERT INTO items(id, name, base_code, type, uom, category) VALUES (1, 'Куртка учебная', 'КУ-001', 'qty', 'шт', 'лётное снаряжение')",
  ).run();
  db.prepare(
    "INSERT INTO variants(id, item_id, size_name, full_code) VALUES (1, 1, '48', 'КУ-001-48')",
  ).run();
  db.prepare(
    "INSERT INTO variants(id, item_id, size_name, full_code) VALUES (2, 1, '50', 'КУ-001-50')",
  ).run();
  db.prepare("INSERT INTO units(name) VALUES ('Цех')").run();
  const unitId = unitIdByName(db, "Цех");
  const insertJournal = db.prepare(
    `INSERT INTO journal(id, date, op_type, variant_id, quantity, unit_id, doc_name, posting_id, doc_date, qty_cat1, qty_cat2)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  insertJournal.run(1, "2026-01-02 10:00:00", "IN", 1, 5, unitId, "ПР-1", "p1", "2026-01-02", 5, null);
  insertJournal.run(2, "2026-01-03 10:00:00", "OUT", 1, 2, unitId, "ВЫД-1", "p2", "2026-01-03", 2, null);
  insertJournal.run(3, "2026-01-04 10:00:00", "IN", 2, 1, unitId, "ПР-2", "p3", "2026-01-04", 1, null);
  db.prepare(
    `INSERT INTO personnel(id, rank, last_name, first_name, patronymic, subdivision, supply_norm, status, created_at)
     VALUES (1, '', 'Иванов', 'Пётр', 'Сергеевич', 'Цех', '44', 'active', '2026-01-01')`,
  ).run();
  db.prepare(
    `INSERT INTO person_issues(id, person_id, variant_id, qty, factory_sn, issue_date, doc_name, op_type, journal_id)
     VALUES (1, 1, 1, 2, NULL, '2026-01-03', 'ВЫД-1', 'ISSUE', 2)`,
  ).run();
}

test("история изделия показывает движение по складу и по людям", () => {
  const { db, cleanup } = tempDb();
  try {
    fill(db);
    const history = listItemHistory(db, 1, null);
    assert.equal(history.total, 3);
    assert.equal(history.truncated, false);
    assert.deepEqual(
      history.rows.map((row) => [row.docDate, row.opType, row.moveKind, row.quantity]),
      [
        ["2026-01-04", "IN", "stock", 1],
        ["2026-01-03", "OUT", "person", 2],
        ["2026-01-02", "IN", "stock", 5],
      ],
    );
    const issued = history.rows.find((row) => row.moveKind === "person");
    assert.ok(issued);
    assert.equal(issued?.personName, "Иванов Пётр Сергеевич");
    assert.equal(issued?.personOpType, "ISSUE");
    assert.equal(issued?.unitName, "Цех");
  } finally {
    cleanup();
  }
});

test("история размера не смешивается с историей изделия", () => {
  const { db, cleanup } = tempDb();
  try {
    fill(db);
    const all = listItemHistory(db, 1, null);
    const one = listItemHistory(db, 1, 1);
    assert.equal(all.rows.length, 3);
    assert.equal(one.total, 2);
    assert.ok(one.rows.every((row) => row.variantId === 1));
    assert.deepEqual(
      one.variants.map((variant) => variant.sizeName),
      ["48", "50"],
    );
  } finally {
    cleanup();
  }
});

test("пустое изделие даёт пустую историю без ошибки", () => {
  const { db, cleanup } = tempDb();
  try {
    const history = listItemHistory(db, 999, null);
    assert.equal(history.total, 0);
    assert.equal(history.rows.length, 0);
    assert.equal(history.truncated, false);
  } finally {
    cleanup();
  }
});
