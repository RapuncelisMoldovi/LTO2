/** Короткий след в лог процесса. Текст sqlite не уходит в окно. Персональные поля сюда не передавать. */
export function logLto(error: unknown): void {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : "неизвестная ошибка";
  console.error(`LTO ${name}: ${message.slice(0, 500)}`);
}
