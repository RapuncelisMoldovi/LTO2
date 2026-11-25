import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { hashPassword, passwordMatches } from "./password";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const pythonPath = path.join(repoDir, ".venv", "Scripts", "python.exe");
const saltHex = "00112233445566778899aabbccddeeff";

test("PBKDF2 совпадает с hashlib Python", () => {
  const result = spawnSync(
    pythonPath,
    [
      "-c",
      "import hashlib\n"
        + `salt = bytes.fromhex('${saltHex}')\n`
        + "print(hashlib.pbkdf2_hmac('sha256', 'parol-1234'.encode('utf-8'), salt, 200000).hex())",
    ],
    { cwd: repoDir, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const expected = result.stdout.trim();
  const actual = hashPassword("parol-1234", Buffer.from(saltHex, "hex"));
  assert.equal(actual, expected);
  assert.equal(passwordMatches("parol-1234", saltHex, expected), true);
  assert.equal(passwordMatches("wrong-pass", saltHex, expected), false);
  assert.equal(passwordMatches("parol-1234", "zz", expected), false);
});
