/**
 * Нижний регистр для поиска по кириллице.
 *
 * Встроенная функция `lower()` в SQLite не обрабатывает кириллицу, поэтому
 * для текстовых колонок используется своя функция `lower_text`.
 * Строки и байты UTF-8 приводятся к одному виду, чтобы поиск не зависел
 * от того, откуда пришло значение.
 */
export function lowerText(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (typeof value === "string") {
    return value.toLowerCase();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString("utf8").toLowerCase();
  }
  return String(value).toLowerCase();
}
