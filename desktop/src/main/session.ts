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

/**
 * Системные операции, которые выполняются до входа пользователя: создание
 * базы и загрузка встроенных норм. Права записи выдаются только на время
 * вызова, после него прежняя сессия возвращается.
 */
export function runAsSystem<T>(run: () => T): T {
  const previous = current;
  current = { role: "учёт" };
  try {
    return run();
  } finally {
    current = previous;
  }
}

/**
 * То же, что runAsSystem, но для асинхронной операции: права записи
 * удерживаются до её завершения.
 */
export async function runAsSystemAsync<T>(run: () => Promise<T>): Promise<T> {
  const previous = current;
  current = { role: "учёт" };
  try {
    return await run();
  } finally {
    current = previous;
  }
}
