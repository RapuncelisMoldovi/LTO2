import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { importNorms } from "./normsImport";
import { logLto } from "./log";
import { runAsSystemAsync } from "./session";

/**
 * Нормы снабжения 44 и 45, встроенные в программу.
 *
 * Файлы лежат в каталоге default_data рядом с программой. Они загружаются
 * один раз в жизни базы: флаг default_norms_loaded не даёт восстановить
 * нормы после того, как пользователь их отредактировал или удалил.
 */

export const DEFAULT_NORMS_FLAG = "default_norms_loaded";

const DEFAULT_NORM_FILES: Array<{ file: string; norm: string }> = [
  { file: "44norm.xlsx", norm: "44" },
  { file: "45norm.xlsx", norm: "45" },
];

/**
 * Ищет каталог с файлами норм: рядом с собранной программой, в корне
 * исходников и в ресурсах упакованного приложения.
 */
export function defaultDataDirs(candidates: Array<string | undefined>): string[] {
  const dirs: string[] = [];
  const add = (dir: string | undefined) => {
    if (!dir) {
      return;
    }
    const resolved = path.resolve(dir);
    if (!dirs.includes(resolved)) {
      dirs.push(resolved);
    }
  };
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const resolved = path.resolve(candidate);
    add(path.join(resolved, "default_data"));
    add(path.join(resolved, "..", "default_data"));
    add(path.join(resolved, "..", "..", "default_data"));
  }
  return dirs;
}

export function findDefaultNormFile(dirs: readonly string[], fileName: string): string | null {
  for (const dir of dirs) {
    const candidate = path.join(dir, fileName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Загружает встроенные нормы, если база ещё их не видела.
 * Возвращает количество загруженных норм.
 */
export async function loadDefaultNorms(
  db: Database.Database,
  dirs: readonly string[],
): Promise<number> {
  const flag = db
    .prepare("SELECT value FROM _init_flags WHERE name = ?")
    .get(DEFAULT_NORMS_FLAG);
  if (flag != null) {
    return 0;
  }
  let total = 0;
  const parts: string[] = [];
  // Загрузка встроенных норм идёт до входа пользователя: это системная
  // операция, а не действие учётной записи.
  await runAsSystemAsync(async () => {
    for (const { file, norm } of DEFAULT_NORM_FILES) {
      const filePath = findDefaultNormFile(dirs, file);
      if (filePath == null) {
        continue;
      }
      const report = await importNorms(db, filePath, norm, true);
      total += report.count;
      parts.push(`${norm}: ${report.count} норм`);
      for (const error of report.errors.slice(0, 20)) {
        logLto(new Error(`Default norms (${norm}): ${error}`));
      }
    }
  });
  db.prepare("INSERT OR REPLACE INTO _init_flags(name, value) VALUES (?, 1)").run(DEFAULT_NORMS_FLAG);
  if (parts.length > 0) {
    logLto(new Error(`Default norms loaded: ${parts.join(", ")}`));
  }
  return total;
}
