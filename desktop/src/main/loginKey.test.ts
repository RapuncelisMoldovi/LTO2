import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loginKey } from "./loginKey";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const pythonPath = path.join(repoDir, ".venv", "Scripts", "python.exe");

test("ключ входа совпадает с casefold Python", () => {
  const result = spawnSync(
    pythonPath,
    [
      "-c",
      "samples = [' ИВАНОВ ', 'VIEW', 'Кладовщик']\n"
        + "for sample in samples:\n"
        + "    print(sample.strip().casefold())",
    ],
    { cwd: repoDir, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const expected = result.stdout.trim().split(/\r?\n/);
  assert.deepEqual(
    [" ИВАНОВ ", "VIEW", "Кладовщик"].map((sample) => loginKey(sample)),
    expected,
  );
});
