import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { JOURNAL_EXPORT_ROW_LIMIT } from "../src/shared/journal";
import { addUnit } from "../src/main/directory";
import { loginKey } from "../src/main/loginKey";
import { lowerText } from "../src/main/lowerText";
import { addItem, addVariant } from "../src/main/nomenclature";
import { postBasket, searchVariants } from "../src/main/posting";
import {
  countJournal,
  journalRecords,
  listUnits,
  searchStockIds,
  stockParityRows,
  type ReadExpect,
} from "../src/main/readModel";
import { applySchema } from "../src/main/schema";
import { clearSession, establishSession } from "../src/main/session";
import { addUser } from "../src/main/users";

const outPath = process.argv[2];
if (!outPath) {
  console.error("Укажите путь к эталонному JSON.");
  process.exit(1);
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lto-read-"));
const filePath = path.join(folder, "copy.db");
const db = new Database(filePath);
try {
  db.function("lower_text", { deterministic: true }, lowerText);
  db.pragma("foreign_keys = ON");
  applySchema(db, loginKey);
  establishSession("учёт");

  addUser(db, "Кладовщик", "parol-1234", "учёт");
  addUser(db, "Смотр", "parol-1234", "просмотр");
  const jacket = addItem(db, "Куртка зимняя", "4400000001", "шт", "qty", "лётное снаряжение");
  const jacketSize = addVariant(db, jacket, "48", "4400000048", "qty");
  const helmet = addItem(db, "Шлем защитный", "4400000002", "шт", "serial", "лётное снаряжение");
  const helmetSize = addVariant(db, helmet, "Без размера", "4400000003", "serial");
  const empty = addItem(db, "Пустой ящик", "4400000009", "шт", "qty", "лётное снаряжение");
  addVariant(db, empty, "Без размера", "4400000010", "qty");
  const unitId = addUnit(db, "Цех сверки");
  const otherId = addUnit(db, "Другой цех");

  postBasket(db, {
    opType: "IN",
    docName: "Приход куртки",
    docDate: "2024-01-15",
    unitId,
    workOrderId: null,
    lines: [{ variantId: jacketSize, qty: 3, category: 1 }],
  });
  postBasket(db, {
    opType: "IN",
    docName: "Приход б/у",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [{ variantId: jacketSize, qty: 1, category: 2 }],
  });
  postBasket(db, {
    opType: "IN",
    docName: "Приход шлема",
    docDate: "2024-06-02",
    unitId: otherId,
    workOrderId: null,
    lines: [{ variantId: helmetSize, qty: 1, sn: "СН-100", manufactureYear: 2020, category: 1 }],
  });
  db.prepare("UPDATE journal SET doc_date = '' WHERE doc_name = ?").run("Приход куртки");

  const june = { dateFrom: "2024-06-01", dateTo: "2024-06-30" };
  const all = { dateFrom: null, dateTo: null, unitId: null };
  const payload: ReadExpect = {
    stock: stockParityRows(db),
    searchJacket: searchStockIds(db, "курт"),
    searchSerial: searchStockIds(db, "СН-100"),
    variantsJacket: [...new Set(searchVariants(db, "курт", true).map((row) => row.itemId))].sort(
      (left, right) => left - right,
    ),
    units: listUnits(db),
    journalAll: journalRecords(db, { ...all, limit: JOURNAL_EXPORT_ROW_LIMIT }),
    journalJune: journalRecords(db, { ...june, unitId: null, limit: JOURNAL_EXPORT_ROW_LIMIT }),
    journalUnit: journalRecords(db, { ...all, unitId, limit: JOURNAL_EXPORT_ROW_LIMIT }),
    journalLimit2: journalRecords(db, { ...all, limit: 2 }),
    june,
    unitId,
    counts: {
      all: countJournal(db, all),
      june: countJournal(db, { ...june, unitId: null }),
      unit: countJournal(db, { ...all, unitId }),
    },
    loginChecks: [
      { login: " кладовщик ", password: "parol-1234", role: "учёт" },
      { login: "СМОТР", password: "parol-1234", role: "просмотр" },
      { login: "Кладовщик", password: "wrong-pass", role: null },
    ],
  };
  db.pragma("wal_checkpoint(TRUNCATE)");
  fs.writeFileSync(outPath, JSON.stringify(payload), "utf8");
} finally {
  clearSession();
  db.close();
}
console.log(filePath);
