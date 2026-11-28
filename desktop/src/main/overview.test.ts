import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { loginKey } from "./loginKey";
import { readOverview } from "./overview";
import { applySchema } from "./schema";

function tempDb(): { db: Database.Database; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-overview-"));
  const db = new Database(path.join(dir, "warehouse.db"));
  db.function("lower_text", { deterministic: true }, (value: unknown) => String(value ?? "").toLowerCase());
  applySchema(db, loginKey);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("обзор группирует проводки и считает людей, остатки, наряды и замену", () => {
  const { db, cleanup } = tempDb();
  try {
    db.prepare("INSERT INTO items(id, name, base_code, type, uom, category) VALUES (1, 'Изделие количественное', '1000000001', 'qty', 'шт', 'лётное снаряжение')").run();
    db.prepare("INSERT INTO items(id, name, base_code, type, uom, category) VALUES (2, 'Изделие серийное', '1000000002', 'serial', 'шт', 'лётное снаряжение')").run();
    db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (1, 1, '48', '1000000001-48')").run();
    db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (2, 2, 'UNI', '1000000002')").run();
    db.prepare("INSERT INTO stock_qty(variant_id, category, quantity) VALUES (1, 1, 10), (1, 2, 2)").run();
    db.prepare("INSERT INTO stock_serial(variant_id, factory_sn, category) VALUES (2, 'ТЕСТ-СН', 1)").run();
    db.prepare("INSERT INTO app_settings(key, value) VALUES ('unit_climate', 'холодный')").run();
    db.prepare("INSERT INTO supply_norms(supply_norm, item_id, climate, quantity, wear_years) VALUES ('44', 1, 'холодный', 1, 1), ('45', 1, 'холодный', 1, 2)").run();

    const person = db.prepare("INSERT INTO personnel(id, last_name, supply_norm, status, created_at) VALUES (?, 'Проверка', ?, ?, '2026-01-01')");
    person.run(1, "44", "active");
    person.run(2, "44", "excluded");
    person.run(3, "45", "active");

    const unit = db.prepare("SELECT id FROM units WHERE name = 'Вещевой склад'").get() as { id: number };
    const order = db.prepare("INSERT INTO work_orders(id, created_at, order_no, unit_id, status) VALUES (?, '2026-01-01', ?, ?, ?)");
    order.run(1, "НР-ОТКРЫТ", unit.id, "реализован частично");
    order.run(2, "НР-ЗАКРЫТ", unit.id, "реализован");
    db.prepare("INSERT INTO work_order_items(work_order_id, variant_id, quantity) VALUES (1, 1, 4)").run();

    const journal = db.prepare(
      `INSERT INTO journal(id, date, op_type, variant_id, quantity, factory_sn, unit_id, doc_name, posting_id, doc_date, work_order_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    journal.run(1, "2026-01-01 09:00:00", "IN", 1, 4, null, unit.id, "ПР-1", "p1", "2026-01-01", null);
    journal.run(2, "2026-01-01 09:00:00", "IN", 2, 1, "ТЕСТ-СН", unit.id, "ПР-1", "p1", "2026-01-01", null);
    journal.run(3, "2026-01-02 10:00:00", "OUT", 1, 2, null, unit.id, "ВЫД-1", "p2", "2026-01-02", 1);
    journal.run(4, "2026-01-02 11:00:00", "OUT", 1, 1, null, unit.id, "ВЫД-2", "", "2026-01-02", null);

    const issue = db.prepare("INSERT INTO person_issues(person_id, variant_id, qty, issue_date, doc_name, op_type, journal_id) VALUES (?, 1, ?, '2020-01-01', 'ВЫД-1', 'ISSUE', 3)");
    issue.run(1, 2);
    issue.run(2, 5);
    issue.run(3, 1);

    const result = readOverview(db, { dateFrom: "2026-01-01", dateTo: "2026-01-02", unitId: null });
    assert.equal(result.positions, 2);
    assert.equal(result.cat1, 11);
    assert.equal(result.cat2, 2);
    assert.equal(result.activePeople, 2);
    assert.equal(result.excludedPeople, 1);
    assert.equal(result.replaceUnits, 3);
    assert.equal(result.replacePeople, 2);
    assert.deepEqual(result.days, [
      { date: "2026-01-01", inOperations: 1, outOperations: 0, inUnits: 5, outUnits: 0 },
      { date: "2026-01-02", inOperations: 0, outOperations: 2, inUnits: 0, outUnits: 3 },
    ]);
    assert.equal(result.orders.length, 1);
    assert.equal(result.orders[0].percent, 50);
    assert.equal(result.recent.length, 3);
    assert.equal(result.recent[0].dateIso, "2026-01-02");
    assert.equal(result.journalTruncated, false);
  } finally {
    cleanup();
  }
});
