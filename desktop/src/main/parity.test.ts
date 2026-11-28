import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { applySchema } from "./schema";
import { clearSession, establishSession } from "./session";
import { loginKey } from "./loginKey";
import { defaultDataDirs, loadDefaultNorms } from "./defaultNorms";
import {
  directoryBaseline,
  nomenclatureBaseline,
  personnelBaseline,
  postingBaseline,
  reverseBaseline,
} from "./parityBaseline";
import {
  compareDump,
  dumpDirectory,
  dumpNomenclature,
  dumpPosting,
  dumpReverse,
  type Dump,
} from "./dump";
import { snapshot } from "./parityHarness";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const etalonDir = path.join(desktopDir, "fixtures", "etalon");
const scenarios = JSON.parse(
  fs.readFileSync(path.join(desktopDir, "scripts", "parity-scenarios.json"), "utf8"),
) as Record<
  string,
  {
    phrases: Record<string, string>;
    scenarios: Array<{ name: string; expect: string; etalon: boolean; command: unknown }>;
  }
>;

type Baseline = (db: Database.Database) => void;

/**
 * База для сверки: схема, встроенные нормы и данные сценария.
 * Всё как в прежней сверке, только без прежней программы.
 */
async function makeDb(baseline: Baseline): Promise<Database.Database> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lto-parity-"));
  const file = path.join(folder, "parity.db");
  const db = new Database(file);
  db.function("lower_text", { deterministic: true }, (value: unknown) =>
    String(value ?? "").toLowerCase(),
  );
  db.pragma("foreign_keys = ON");
  applySchema(db, loginKey);
  await loadDefaultNorms(db, defaultDataDirs([desktopDir]));
  establishSession("учёт");
  baseline(db);
  return db;
}

function etalon(group: string, name: string): Dump {
  const file = path.join(etalonDir, group, `${name}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as Dump;
}

test("номенклатура совпадает с эталоном прежней программы", async () => {
  const db = await makeDb(nomenclatureBaseline);
  try {
    const mismatch = compareDump(dumpNomenclature(db), etalon("nomenclature", "baseline"));
    assert.equal(mismatch, null);
  } finally {
    db.close();
  }
});

test("справочники совпадают с эталоном прежней программы", async () => {
  const db = await makeDb(directoryBaseline);
  try {
    const mismatch = compareDump(dumpDirectory(db), etalon("directory", "baseline"));
    assert.equal(mismatch, null);
  } finally {
    db.close();
  }
});

test("проведение и наряды совпадают с эталоном прежней программы", async () => {
  const db = await makeDb(postingBaseline);
  try {
    const mismatch = compareDump(dumpPosting(db), etalon("posting", "baseline"));
    assert.equal(mismatch, null);
  } finally {
    db.close();
  }
});

test("отмена проводки совпадает с эталоном прежней программы", async () => {
  const db = await makeDb(reverseBaseline);
  try {
    const mismatch = compareDump(dumpReverse(db), etalon("reverse", "baseline"));
    assert.equal(mismatch, null);
  } finally {
    db.close();
  }
});

test("личный состав совпадает с эталоном прежней программы", async () => {
  const db = await makeDb(personnelBaseline);
  try {
    const mismatch = compareDump(snapshot(db, "personnel"), etalon("personnel", "baseline"));
    assert.equal(mismatch, null);
  } finally {
    db.close();
  }
});

test("эталоны покрывают все сценарии сверки", () => {
  for (const [group, data] of Object.entries(scenarios)) {
    for (const scenario of data.scenarios) {
      const file = path.join(etalonDir, group, `${scenario.name}.json`);
      assert.ok(fs.existsSync(file), `нет эталона ${group}/${scenario.name}`);
    }
  }
});

test("эталоны не содержат времени проводки", () => {
  for (const group of ["nomenclature", "directory", "posting", "reverse", "personnel"]) {
    const dir = path.join(etalonDir, group);
    for (const file of fs.readdirSync(dir)) {
      const dump = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as Dump;
      const journal = dump.journal;
      if (!Array.isArray(journal) || journal.length === 0) {
        continue;
      }
      for (const row of journal as unknown[][]) {
        assert.equal(row[1], null, `${group}/${file}: осталось время проводки`);
      }
    }
  }
});
