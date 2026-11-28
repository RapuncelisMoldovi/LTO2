import fs from "node:fs";
import path from "node:path";
import type { Role } from "../shared/ipc";

export type SessionCipher = {
  available: boolean;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
};

type StoredSession = {
  version: 1;
  bootId: number;
  encrypted?: string;
  role?: Role;
  databasePath?: string;
};

function databaseIdentity(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function clearBootSession(filePath: string): void {
  fs.rmSync(filePath, { force: true });
  fs.rmSync(`${filePath}.tmp`, { force: true });
}

export function saveBootSession(
  filePath: string,
  role: Role,
  databasePath: string,
  bootId: number,
  cipher: SessionCipher,
): void {
  const database = databaseIdentity(databasePath);
  const payload: StoredSession = { version: 1, bootId };
  if (cipher.available) {
    payload.encrypted = cipher.encrypt(JSON.stringify({ role, databasePath: database })).toString("base64");
  } else {
    payload.role = role;
    payload.databasePath = database;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(payload), { mode: 0o600 });
    fs.renameSync(temporary, filePath);
  } catch (error) {
    clearBootSession(temporary);
    throw error;
  }
}

export function restoreBootSession(
  filePath: string,
  databasePath: string,
  bootId: number,
  cipher: SessionCipher,
): Role | null {
  try {
    const payload = JSON.parse(fs.readFileSync(filePath, "utf8")) as StoredSession;
    if (payload.version !== 1 || payload.bootId !== bootId) {
      clearBootSession(filePath);
      return null;
    }
    let session: { role?: string; databasePath?: string };
    if (typeof payload.encrypted === "string") {
      if (!cipher.available) {
        clearBootSession(filePath);
        return null;
      }
      session = JSON.parse(cipher.decrypt(Buffer.from(payload.encrypted, "base64"))) as {
        role?: string;
        databasePath?: string;
      };
    } else {
      session = { role: payload.role, databasePath: payload.databasePath };
    }
    if (
      (session.role !== "учёт" && session.role !== "просмотр") ||
      session.databasePath !== databaseIdentity(databasePath)
    ) {
      clearBootSession(filePath);
      return null;
    }
    return session.role;
  } catch {
    clearBootSession(filePath);
    return null;
  }
}
