import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  compareDump,
  dumpDirectory,
  dumpNomenclature,
  dumpPosting,
  dumpReverse,
  dumpUsers,
  type Dump,
} from "./dump";
import {
  cardsBaseline,
  directoryBaseline,
  exportBaseline,
  exportLimitBaseline,
  nomenclatureBaseline,
  personnelBaseline,
  postingBaseline,
  reverseBaseline,
  stockBaseline,
  summaryBaseline,
} from "./parityBaseline";
import { summaryCard, summaryProjection } from "./summary";
import { addUser } from "./users";
import { JOURNAL_EXPORT_ROW_LIMIT } from "../shared/journal";

/**
 * Подготовка баз и снимков состояния для сверки.
 *
 * База готовится теми же средствами, что и боевая программа, а снимок
 * сравнивается с тем, что сняла прежняя программа: он лежит в
 * desktop/fixtures/etalon/.
 */

export type BaselineKind =
  | "nomenclature"
  | "directory"
  | "posting"
  | "reverse"
  | "personnel"
  | "summary"
  | "export"
  | "export-limit"
  | "stock"
  | "stock-empty"
  | "cards"
  | "cards-plain"
  | "cards-archived"
  | "users";

const BASELINES: Partial<Record<BaselineKind, (db: Database.Database) => void>> = {
  nomenclature: nomenclatureBaseline,
  directory: directoryBaseline,
  posting: postingBaseline,
  reverse: reverseBaseline,
  personnel: personnelBaseline,
  summary: summaryBaseline,
  export: exportBaseline,
  users: () => {
    // База пользователей пустая: записи создаёт сценарий.
  },
};

/**
 * Готовит копию базы под сценарий сводной карточки: убирает климатический
 * пояс или нормы с выдачей.
 */
export function prepareSummary(db: Database.Database, dropClimate: boolean, wipe: boolean): void {
  if (!dropClimate && !wipe) {
    return;
  }
  if (dropClimate) {
    db.prepare("DELETE FROM app_settings WHERE key = 'unit_climate'").run();
  }
  if (wipe) {
    db.prepare("DELETE FROM supply_norms").run();
    db.prepare("DELETE FROM person_issues").run();
  }
}

export function buildBaseline(db: Database.Database, kind: string): void {
  if (kind === "export-limit") {
    exportLimitBaseline(db, JOURNAL_EXPORT_ROW_LIMIT);
    return;
  }
  if (kind === "stock") {
    stockBaseline(db, true);
    return;
  }
  if (kind === "stock-empty") {
    stockBaseline(db, false);
    return;
  }
  if (kind === "cards") {
    cardsBaseline(db, "full");
    return;
  }
  if (kind === "cards-plain") {
    cardsBaseline(db, "plain");
    return;
  }
  if (kind === "cards-archived") {
    cardsBaseline(db, "archived");
    return;
  }
  const build = BASELINES[kind as BaselineKind];
  if (!build) {
    throw new Error(`Неизвестный набор данных сверки: ${kind}`);
  }
  build(db);
}

/** Снимок состояния базы для указанной группы сверки. */
export function snapshot(db: Database.Database, kind: string): Dump {
  switch (kind) {
    case "nomenclature":
      return dumpNomenclature(db);
    case "directory":
      return dumpDirectory(db);
    case "posting":
      return dumpPosting(db);
    case "reverse":
      return dumpReverse(db);
    default:
      throw new Error(`Неизвестный вид снимка: ${kind}`);
  }
}

/**
 * Сводная карточка: не снимок базы, а сама карточка в том виде, в каком
 * её видит пользователь.
 */
export function summarySnapshot(db: Database.Database, norm: string): unknown {
  return summaryProjection(summaryCard(db, norm));
}

/**
 * Создаёт учётную запись. Роль берётся из команды, как в прежней сверке.
 */
export function seedUser(
  db: Database.Database,
  command: { login?: string; password?: string; seedRole?: string; userRole?: string },
): void {
  const role = command.seedRole || command.userRole || "учёт";
  addUser(db, command.login ?? "", command.password ?? "", role);
}

/** Снимок пользователей: это список, а не объект с разделами. */
export function usersSnapshot(db: Database.Database): unknown[] {
  return dumpUsers(db);
}

/** Записывает снимок в файл. */
export function writeSnapshot(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 1), "utf8");
}

export { compareDump };
