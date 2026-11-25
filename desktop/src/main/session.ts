import type { Role } from "../shared/ipc";

export class SessionError extends Error {
  constructor(message = "Нужен вход.") {
    super(message);
    this.name = "SessionError";
  }
}

type Session = { role: Role };

let current: Session | null = null;

export function establishSession(role: Role): void {
  current = { role };
}

export function clearSession(): void {
  current = null;
}

export function currentSession(): Session | null {
  return current;
}

/** Чтение склада доступно любой вошедшей роли. Пустую сессию Python сюда не переносим. */
export function requireSession(): Session {
  if (!current) {
    throw new SessionError();
  }
  return current;
}

/**
 * Запись отвергается до обращения к базе.
 * Нет входа и роль «просмотр» одинаково не доходят до SQL.
 */
export function assertCanWrite(): void {
  const session = currentSession();
  if (!session || session.role !== "учёт") {
    throw new SessionError("Недостаточно прав. Эта роль только для просмотра.");
  }
}
