/**
 * Ключ входа: обрезка краёв и регистр как у str.casefold.
 * Для кириллицы и латиницы casefold совпадает с нижним регистром.
 * Турецкая локаль не используется: латинская I должна становиться i.
 */
export function loginKey(login: string | null | undefined): string {
  return (login ?? "").trim().toLowerCase();
}
