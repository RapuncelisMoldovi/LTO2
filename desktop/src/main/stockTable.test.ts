import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { loginKey } from "./loginKey";
import { lowerText } from "./lowerText";
import { listStock, listStockTable } from "./readModel";
import { applySchema } from "./schema";

function tempDb(): { db: Database.Database; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-stock-table-"));
  const db = new Database(path.join(dir, "warehouse.db"));
  db.function("lower_text", { deterministic: true }, lowerText);
  applySchema(db, loginKey);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("таблица остатков раскладывает итог изделия по размерам", () => {
  const { db, cleanup } = tempDb();
  try {
    db.prepare("INSERT INTO items(id, name, base_code, type, uom, category) VALUES (1, 'Куртка тестовая', '4400001000', 'qty', 'шт', 'лётное снаряжение')").run();
    db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (1, 1, '48', '4400001001')").run();
    db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (2, 1, '50', '4400001002')").run();
    db.prepare("INSERT INTO stock_qty(variant_id, category, quantity) VALUES (1, 1, 5), (1, 2, 2), (2, 1, 3)").run();

    const rows = listStockTable(db, "");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stockCat1, 8);
    assert.equal(rows[0].stockCat2, 2);
    assert.deepEqual(rows[0].variants, [
      { fullCode: "4400001001", sizeName: "48", stockCat1: 5, stockCat2: 2 },
      { fullCode: "4400001002", sizeName: "50", stockCat1: 3, stockCat2: 0 },
    ]);
    assert.equal(rows[0].stockCat1, rows[0].variants.reduce((sum, variant) => sum + variant.stockCat1, 0));
    assert.equal(rows[0].stockCat2, rows[0].variants.reduce((sum, variant) => sum + variant.stockCat2, 0));
    assert.equal(listStockTable(db, "50").length, 1);
    assert.equal(listStockTable(db, "4400001002")[0].variants.length, 2);
    assert.equal("variants" in listStock(db, "")[0], false);
  } finally {
    cleanup();
  }
});

test("таблица остатков считает серийное имущество по категориям", () => {
  const { db, cleanup } = tempDb();
  try {
    db.prepare("INSERT INTO items(id, name, base_code, type, uom, category) VALUES (1, 'Прибор тестовый', '4400002000', 'serial', 'шт', 'лётное снаряжение')").run();
    db.prepare("INSERT INTO variants(id, item_id, size_name, full_code) VALUES (1, 1, 'Без размера', '4400002001')").run();
    db.prepare("INSERT INTO stock_serial(variant_id, factory_sn, category) VALUES (1, 'TEST-1', 1), (1, 'TEST-2', 2)").run();

    const rows = listStockTable(db, "");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stockCat1, 1);
    assert.equal(rows[0].stockCat2, 1);
    assert.deepEqual(rows[0].variants, [
      { fullCode: "4400002001", sizeName: "Без размера", stockCat1: 1, stockCat2: 1 },
    ]);
  } finally {
    cleanup();
  }
});
