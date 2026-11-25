import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openReadOnlyDatabase, openWritableDatabase } from "./openDatabase";
import { SCHEMA_VERSION } from "./schema";

function tempDir(): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-open-"));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("несуществующий файл базы создаётся со схемой", () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = path.join(dir, "warehouse.db");
    const opened = openWritableDatabase(file, [file]);
    try {
      assert.equal(opened.snapshot.schemaVersion, SCHEMA_VERSION);
      const tables = (
        opened.db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>
      ).map((row) => row.name);
      assert.ok(tables.includes("journal"));
      assert.ok(tables.includes("users"));
    } finally {
      opened.db.close();
    }
  } finally {
    cleanup();
  }
});

test("база для чтения не создаётся и требует существующий файл", () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = path.join(dir, "warehouse.db");
    assert.throws(() => openReadOnlyDatabase(file, [file]), /Файл базы не найден/);
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test("созданная база открывается для чтения", () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = path.join(dir, "warehouse.db");
    const written = openWritableDatabase(file, [file]);
    written.db.close();
    const read = openReadOnlyDatabase(file, [file]);
    try {
      assert.equal(read.snapshot.schemaVersion, SCHEMA_VERSION);
      assert.equal(read.snapshot.loweredSample, "склад");
    } finally {
      read.db.close();
    }
  } finally {
    cleanup();
  }
});

test("база неподходящей схемы отвергается при чтении", () => {
  const { dir, cleanup } = tempDir();
  try {
    const file = path.join(dir, "warehouse.db");
    const written = openWritableDatabase(file, [file]);
    written.db.prepare("UPDATE _init_flags SET value = ? WHERE name = 'schema_version'").run(3);
    written.db.close();
    assert.throws(() => openReadOnlyDatabase(file, [file]), /Схема базы версии 3/);
  } finally {
    cleanup();
  }
});
