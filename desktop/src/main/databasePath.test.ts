import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  SUPPORTED_SCHEMA_VERSION,
  assertDatabasePathAllowed,
  isLiveDatabasePath,
  liveDatabaseCandidates,
} from "./databasePath";

test("боевой файл является базой окна и не открывается в тесте", () => {
  const live = path.resolve("D:/Git/LTO/warehouse.db");
  assert.equal(isLiveDatabasePath(live, [live]), true);
  assert.equal(isLiveDatabasePath(live.toLowerCase(), [live]), process.platform === "win32");
  assert.equal(assertDatabasePathAllowed(live, [live]), live);
});

test("копия во временном каталоге разрешена", () => {
  const live = path.resolve("D:/Git/LTO/warehouse.db");
  const copy = path.resolve("C:/Temp/lto-copy/copy.db");
  assert.equal(isLiveDatabasePath(copy, [live]), false);
  assert.equal(assertDatabasePathAllowed(copy, [live]), copy);
});

test("окно читает текущую схему", () => {
  assert.equal(SUPPORTED_SCHEMA_VERSION, 8);
});

test("боевой файл ищется рядом с каталогом desktop, а не рядом со сборкой", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lto-path-"));
  const desktopDir = path.join(root, "desktop");
  fs.mkdirSync(desktopDir, { recursive: true });
  fs.writeFileSync(path.join(desktopDir, "package.json"), "{}");
  fs.writeFileSync(path.join(desktopDir, "electron.vite.config.ts"), "");
  const moduleDir = path.join(desktopDir, "out", "main");
  fs.mkdirSync(moduleDir, { recursive: true });
  const candidates = liveDatabaseCandidates({
    appPath: moduleDir,
    execPath: "electron",
    packaged: false,
    moduleDir,
  });
  assert.deepEqual(candidates, [path.join(root, "warehouse.db")]);
});
