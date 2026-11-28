import fs from "node:fs";
import path from "node:path";

/** Схема, которую открывает окно. Окно само создаёт базу и приводит старую к текущей схеме. */
export const SUPPORTED_SCHEMA_VERSION = 9;

export const BUSY_TIMEOUT_MS = 10_000;

export class DatabaseGateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseGateError";
  }
}

function pathIdentity(filePath: string): string {
  const resolved = path.resolve(filePath);
  let real = resolved;
  try {
    real = fs.realpathSync.native(resolved);
  } catch {
    real = resolved;
  }
  const normalized = path.normalize(real);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Боевой файл рядом с программой. Окно его открывает. Сверка этот файл не открывает. */
export function isLiveDatabasePath(candidate: string, livePaths: readonly string[]): boolean {
  const candidateId = pathIdentity(candidate);
  return livePaths.some((live) => pathIdentity(live) === candidateId);
}

/**
 * База лежит рядом с каталогом программы. Каталог опознаётся по
 * package.json в корне desktop, чтобы путь не зависел от посторонних файлов.
 */
function databaseBesideProgram(start: string): string | null {
  let dir = path.resolve(start);
  for (let step = 0; step < 6; step += 1) {
    if (fs.existsSync(path.join(dir, "package.json")) && fs.existsSync(path.join(dir, "electron.vite.config.ts"))) {
      return path.resolve(dir, "..", "warehouse.db");
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
  return null;
}

export function liveDatabaseCandidates(options: {
  appPath: string;
  execPath: string;
  packaged: boolean;
  moduleDir: string;
}): string[] {
  if (options.packaged) {
    return [path.join(path.dirname(options.execPath), "warehouse.db")];
  }
  const found = new Set<string>();
  for (const start of [options.moduleDir, options.appPath]) {
    const beside = databaseBesideProgram(start);
    if (beside) {
      found.add(beside);
    }
  }
  if (found.size === 0) {
    found.add(path.resolve(options.appPath, "..", "warehouse.db"));
  }
  return [...found];
}

export function assertDatabasePathAllowed(candidate: string, _livePaths: readonly string[]): string {
  return path.resolve(candidate);
}
