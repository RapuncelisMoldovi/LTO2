import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { loginKey } from "./loginKey";
import { hashPassword } from "./password";
import { assertCanWrite } from "./session";

export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}

const ROLES = new Set(["учёт", "просмотр"]);
const EMPTY_LOGIN = "Укажите имя для входа.";
const BAD_ROLE = "Роль должна быть «учёт» или «просмотр».";
const SHORT_PASSWORD = "Пароль должен быть не короче 8 символов.";
const DUPLICATE_LOGIN = "Такое имя для входа уже есть.";
const ALREADY_HAVE_USERS = "Учётные записи уже есть. Войдите под существующим именем.";
const PASSWORDS_DIFFER = "Пароли не совпадают.";

export type UserAccount = { id: number; login: string; role: string };

function isConstraint(error: unknown): boolean {
  return error instanceof Database.SqliteError && String(error.code).includes("CONSTRAINT");
}

function insertUser(db: Database.Database, login: string, password: string, role: string): void {
  const name = (login ?? "").trim();
  if (!name) {
    throw new UserError(EMPTY_LOGIN);
  }
  if (!ROLES.has(role)) {
    throw new UserError(BAD_ROLE);
  }
  if ((password ?? "").length < 8) {
    throw new UserError(SHORT_PASSWORD);
  }
  const salt = randomBytes(16);
  try {
    db.prepare(
      "INSERT INTO users(login, login_key, password_hash, salt, role) VALUES (?, ?, ?, ?, ?)",
    ).run(name, loginKey(name), hashPassword(password ?? "", salt), salt.toString("hex"), role);
  } catch (error) {
    if (isConstraint(error)) {
      throw new UserError(DUPLICATE_LOGIN);
    }
    throw error;
  }
}

export function listUsers(db: Database.Database): UserAccount[] {
  const rows = db
    .prepare("SELECT id, login, role FROM users ORDER BY lower_text(login)")
    .all() as Array<{ id: number; login: string; role: string }>;
  return rows.map((row) => ({
    id: Number(row.id),
    login: String(row.login ?? ""),
    role: String(row.role ?? ""),
  }));
}

export function addUser(db: Database.Database, login: string, password: string, role: string): void {
  assertCanWrite();
  const name = (login ?? "").trim();
  if (!name) {
    throw new UserError(EMPTY_LOGIN);
  }
  if (!ROLES.has(role)) {
    throw new UserError(BAD_ROLE);
  }
  if ((password ?? "").length < 8) {
    throw new UserError(SHORT_PASSWORD);
  }
  const write = db.transaction(() => {
    insertUser(db, login, password, role);
  });
  write();
}

/** Единственная запись без сессии: только пока в users нет ни одной строки. Роль всегда «учёт». */
export function createFirstUser(db: Database.Database, login: string, password: string, confirm: string): void {
  if ((password ?? "") !== (confirm ?? "")) {
    throw new UserError(PASSWORDS_DIFFER);
  }
  const write = db.transaction(() => {
    const row = db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number };
    if (Number(row.c ?? 0) !== 0) {
      throw new UserError(ALREADY_HAVE_USERS);
    }
    insertUser(db, login, password, "учёт");
  });
  write.immediate();
}
