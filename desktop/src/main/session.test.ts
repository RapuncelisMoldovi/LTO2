import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assertCanWrite, clearSession, currentSession, establishSession, requireSession, SessionError } from "./session";
import { clearBootSession, restoreBootSession, saveBootSession, type SessionCipher } from "./storedSession";

function cipher(available = true): SessionCipher {
  return {
    available,
    encrypt: (value) => Buffer.from(value, "utf16le"),
    decrypt: (value) => value.toString("utf16le"),
  };
}

function sessionFile(): { file: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lto-session-"));
  return { file: path.join(dir, "session.json"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("сессия живёт в процессе и закрывает запись без входа и для просмотра", () => {
  clearSession();
  assert.equal(currentSession(), null);
  assert.throws(() => requireSession(), SessionError);
  assert.throws(() => assertCanWrite(), (error: unknown) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /Недостаточно прав/);
    return true;
  });

  establishSession("просмотр");
  assert.equal(requireSession().role, "просмотр");
  assert.throws(() => assertCanWrite(), (error: unknown) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /просмотр/);
    return true;
  });

  establishSession("учёт");
  assert.doesNotThrow(() => assertCanWrite());
  clearSession();
  assert.equal(currentSession(), null);
});

test("сессия восстанавливается после перезапуска приложения без пароля на диске", () => {
  const { file, cleanup } = sessionFile();
  try {
    const database = path.join(path.dirname(file), "warehouse.db");
    saveBootSession(file, "учёт", database, 100, cipher());
    const raw = fs.readFileSync(file, "utf8");
    assert.equal(raw.includes("учёт"), false);
    assert.equal(raw.includes(database), false);
    assert.equal(restoreBootSession(file, database, 100, cipher()), "учёт");
  } finally {
    cleanup();
  }
});

test("перезагрузка компьютера и смена базы сбрасывают сохранённую сессию", () => {
  const { file, cleanup } = sessionFile();
  try {
    const database = path.join(path.dirname(file), "warehouse.db");
    saveBootSession(file, "просмотр", database, 100, cipher());
    assert.equal(restoreBootSession(file, database, 101, cipher()), null);
    assert.equal(fs.existsSync(file), false);
    saveBootSession(file, "просмотр", database, 100, cipher());
    assert.equal(restoreBootSession(file, `${database}.other`, 100, cipher()), null);
    assert.equal(fs.existsSync(file), false);
  } finally {
    cleanup();
  }
});

test("logout очищает файл, а без системного шифрования восстанавливается только роль", () => {
  const { file, cleanup } = sessionFile();
  try {
    const database = path.join(path.dirname(file), "warehouse.db");
    saveBootSession(file, "учёт", database, 100, cipher());
    clearBootSession(file);
    assert.equal(fs.existsSync(file), false);
    saveBootSession(file, "просмотр", database, 100, cipher(false));
    assert.equal(fs.existsSync(file), true);
    assert.equal(restoreBootSession(file, database, 100, cipher(false)), "просмотр");
  } finally {
    cleanup();
  }
});
