import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repoDir = path.resolve(desktopDir, "..");
export const pythonPath = path.join(repoDir, ".venv", "Scripts", "python.exe");

export function runPython(code, args = []) {
  const result = spawnSync(pythonPath, ["-c", code, ...args], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Python завершился с ошибкой");
  }
  return result.stdout.trim();
}

export function createSchemaCopy() {
  return runPython(`
import tempfile, os
from database import DatabaseManager
folder = tempfile.mkdtemp(prefix="lto-electron-")
file_path = os.path.join(folder, "copy.db")
DatabaseManager(file_path).close()
print(file_path)
`);
}

export function createVersionFile(version) {
  return runPython(`
import tempfile, os, sqlite3
folder = tempfile.mkdtemp(prefix="lto-electron-old-")
file_path = os.path.join(folder, "old.db")
conn = sqlite3.connect(file_path)
conn.execute("CREATE TABLE _init_flags (name TEXT PRIMARY KEY, value INTEGER NOT NULL)")
conn.execute("INSERT INTO _init_flags (name, value) VALUES ('schema_version', ${Number(version)})")
conn.commit()
conn.close()
print(file_path)
`);
}

export function createEmptyFile() {
  return runPython(`
import tempfile, os, sqlite3
folder = tempfile.mkdtemp(prefix="lto-electron-empty-")
file_path = os.path.join(folder, "empty.db")
sqlite3.connect(file_path).close()
print(file_path)
`);
}

export function seedReadFixture(expectFile) {
  const script = path.join(desktopDir, "scripts", "seed_read_fixture.py");
  const result = spawnSync(pythonPath, [script, expectFile], {
    cwd: repoDir,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Подготовка копии чтения не удалась");
  }
  return result.stdout.trim();
}

export function dumpFlags(filePath) {
  return runPython(
    `
import json, sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
rows = conn.execute("SELECT name, value FROM _init_flags ORDER BY name").fetchall()
conn.close()
print(json.dumps(rows))
`,
    [filePath],
  );
}
