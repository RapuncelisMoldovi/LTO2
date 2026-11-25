/** Нижний регистр как у Python str.lower / bytes.decode для функции py_lower в SQLite. */
export function pyLower(value: unknown): string {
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
