import Database from "better-sqlite3";
import { applySchema } from "../src/main/schema";
import { loginKey } from "../src/main/loginKey";

/**
 * Создаёт пустую базу со схемой ЛТО.
 *
 * Нужна для проверок: сверка и разработка идут на временных копиях,
 * боевая база не открывается. Схему создаёт тот же код, что и окно.
 *
 * Запуск: node scripts/electronNode.mjs --import tsx scripts/createSchema.ts <путь к файлу>
 */
const target = process.argv[2];
if (!target) {
  console.error("Укажите путь к файлу базы.");
  process.exit(1);
}

const db = new Database(target);
try {
  db.function("lower_text", { deterministic: true }, (value: unknown) =>
    String(value ?? "").toLowerCase(),
  );
  db.pragma("foreign_keys = ON");
  applySchema(db, loginKey);
} finally {
  db.close();
}
console.log(target);
