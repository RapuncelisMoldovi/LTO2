import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSchemaCopy } from "./dbTools.mjs";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = createSchemaCopy();
console.log(`Копия схемы: ${dbPath}`);

const electronVite = path.join(desktopDir, "node_modules", "electron-vite", "bin", "electron-vite.js");
const child = spawn(process.execPath, [electronVite, "dev"], {
  cwd: desktopDir,
  stdio: "inherit",
  env: { ...process.env, LTO_DB_PATH: dbPath },
});
child.on("exit", (code) => {
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  process.exit(code ?? 1);
});
