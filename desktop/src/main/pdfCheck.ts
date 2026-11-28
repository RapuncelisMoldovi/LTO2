import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

GlobalWorkerOptions.workerSrc = pathToFileURL(
  createRequire(__filename).resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
).href;

/**
 * Проверка выгруженного PDF.
 *
 * Проверяется то, что важно для учёта: страница имеет размер A4, текст
 * на страницах есть, а заголовки повторяются на каждой странице.
 */

/** Размер страницы A4 в точках. */
const A4_LONG = 842;
const A4_SHORT = 595;

export type PdfPage = {
  width: number;
  height: number;
  text: string;
};

export type PdfInfo = {
  pages: PdfPage[];
};

export async function readPdf(filePath: string): Promise<PdfInfo> {
  const data = new Uint8Array(await import("node:fs").then((fs) => fs.readFileSync(filePath)));
  const document = await getDocument({ data }).promise;
  const pages: PdfPage[] = [];
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? (item as TextItem).str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ width: viewport.width, height: viewport.height, text });
    page.cleanup();
  }
  await document.cleanup();
  return { pages };
}

/** Страница должна быть A4: отклонение больше полутора пунктов не считается. */
export function isA4(page: PdfPage): boolean {
  const long = Math.max(page.width, page.height);
  const short = Math.min(page.width, page.height);
  return Math.abs(long - A4_LONG) <= 1.5 && Math.abs(short - A4_SHORT) <= 1.5;
}

/**
 * Проверяет документ: страницы формата A4, на каждой странице есть текст,
 * а на второй и дальше повторяются заголовки таблицы.
 */
export function checkPdf(info: PdfInfo, headers: string[]): string | null {
  if (info.pages.length === 0) {
    return "документ без страниц";
  }
  for (const [index, page] of info.pages.entries()) {
    if (!isA4(page)) {
      return `страница ${index + 1} не формата A4`;
    }
    if (page.text.length === 0) {
      return `страница ${index + 1} без текста`;
    }
  }
  for (const header of headers) {
    for (const [index, page] of info.pages.entries()) {
      if (index === 0) {
        continue;
      }
      if (!page.text.includes(header)) {
        return `на странице ${index + 1} нет заголовка «${header}»`;
      }
    }
  }
  return null;
}

/** Ищет в тексте значение: число или строку. */
export function hasValue(text: string, value: string): boolean {
  return text.includes(value);
}
