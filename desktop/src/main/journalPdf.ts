import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import type { JournalQuery } from "../shared/ipc";
import { journalFilterOf, journalSheetRows } from "./readModel";

const MM = 72 / 25.4;

export const JOURNAL_PDF_HEADERS = [
  "Дата",
  "Операция",
  "Документ",
  "Наряд",
  "Название",
  "Размер",
  "Кол-во",
  "Год вып.",
  "Подразделение",
];

const COLUMN_MM = [30, 18, 28, 24, 56, 18, 14, 14, 32];
const COLUMN_WIDTHS = COLUMN_MM.map((value) => value * MM);

export function ensurePdfPath(filePath: string): string {
  return filePath.endsWith(".pdf") ? filePath : `${filePath}.pdf`;
}

export function journalPdfTitle(dateFrom: string, dateTo: string): string {
  if (!dateFrom && !dateTo) {
    return "Журнал операций (все даты)";
  }
  return `Журнал операций (${dateFrom} \u2014 ${dateTo})`;
}

function programDirectory(): string | null {
  let dir = __dirname;
  for (let depth = 0; depth < 8; depth += 1) {
    // Каталог программы опознаётся по её собственным файлам.
    if (
      fs.existsSync(path.join(dir, "package.json")) &&
      fs.existsSync(path.join(dir, "electron.vite.config.ts"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
  return null;
}

function journalFontPath(): string | null {
  const root = programDirectory();
  const candidates = [
    root ? path.join(root, "fonts", "Inter-Regular.ttf") : "",
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/Library/Fonts/Arial.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? null;
}

export function useFont(doc: PDFKit.PDFDocument): string {
  const fontPath = journalFontPath();
  if (!fontPath) {
    doc.font("Helvetica");
    return "Helvetica";
  }
  doc.registerFont("ArialUnicode", fontPath);
  doc.font("ArialUnicode");
  return "ArialUnicode";
}

function rowHeight(doc: PDFKit.PDFDocument, cells: string[], fontSize: number): number {
  doc.fontSize(fontSize);
  let textHeight = doc.currentLineHeight();
  cells.forEach((cell, index) => {
    const inner = Math.max(1, COLUMN_WIDTHS[index] - 8);
    if (cell && doc.widthOfString(cell) > inner) {
      textHeight = Math.max(textHeight, doc.heightOfString(cell, { width: inner, lineGap: 0 }));
    }
  });
  return textHeight + 8;
}

function paintRow(
  doc: PDFKit.PDFDocument,
  y: number,
  cells: string[],
  fontSize: number,
  fill: string,
  color: string,
  height: number,
): void {
  const left = doc.page.margins.left;
  const total = COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0);
  doc.save();
  doc.fillColor(fill).rect(left, y, total, height).fill();
  doc.restore();
  let x = left;
  cells.forEach((cell, index) => {
    const width = COLUMN_WIDTHS[index];
    const inner = Math.max(1, width - 8);
    doc.save();
    doc.fontSize(fontSize);
    const textHeight = doc.widthOfString(cell) > inner ? doc.heightOfString(cell, { width: inner, lineGap: 0 }) : doc.currentLineHeight();
    const textY = y + Math.max(4, (height - textHeight) / 2);
    doc.rect(x, y, width, height).clip();
    doc.fillColor(color).text(cell, x + 4, textY, { width: inner, lineGap: 0, lineBreak: true });
    doc.restore();
    x += width;
  });
  doc.save();
  doc.lineWidth(0.4).strokeColor("#d0d5e8");
  doc.moveTo(left, y).lineTo(left + total, y).stroke();
  doc.moveTo(left, y + height).lineTo(left + total, y + height).stroke();
  x = left;
  doc.moveTo(x, y).lineTo(x, y + height).stroke();
  COLUMN_WIDTHS.forEach((width) => {
    x += width;
    doc.moveTo(x, y).lineTo(x, y + height).stroke();
  });
  doc.restore();
}

export function writeJournalPdf(
  db: Parameters<typeof journalSheetRows>[0],
  filePath: string,
  query: JournalQuery,
): Promise<void> {
  const filter = journalFilterOf(query);
  const rows = journalSheetRows(db, filter).map((line) => line.map((value) => (value == null ? "" : String(value))));
  const title = journalPdfTitle(filter.dateFrom ?? "", filter.dateTo ?? "");
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      layout: "landscape",
      margins: { top: 12 * MM, right: 10 * MM, bottom: 12 * MM, left: 10 * MM },
      autoFirstPage: true,
    });
    const stream = fs.createWriteStream(filePath);
    const fail = (error: unknown) => reject(error);
    stream.on("error", fail);
    doc.on("error", fail);
    stream.on("finish", () => resolve());
    doc.pipe(stream);
    try {
      const fontName = useFont(doc);
      doc.fontSize(12).fillColor("black");
      doc.text(title, doc.page.margins.left, doc.page.margins.top, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
      });
      let y = doc.y + 6 + 4 * MM;
      const headerHeight = rowHeight(doc, JOURNAL_PDF_HEADERS, 9);
      const drawHeader = () => {
        paintRow(doc, y, JOURNAL_PDF_HEADERS, 9, "#1f7aec", "white", headerHeight);
        y += headerHeight;
      };
      drawHeader();
      rows.forEach((line, index) => {
        const height = rowHeight(doc, line, 8);
        if (y + height > doc.page.maxY()) {
          doc.addPage();
          doc.font(fontName);
          y = doc.page.margins.top;
          drawHeader();
        }
        paintRow(doc, y, line, 8, index % 2 === 0 ? "#ffffff" : "#f0f4ff", "black", height);
        y += height;
      });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
