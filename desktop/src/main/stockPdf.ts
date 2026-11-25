import fs from "fs";
import PDFDocument from "pdfkit";
import { stockPdfBlocks } from "./readModel";
import { ensurePdfPath, useFont } from "./journalPdf";

const MM = 72 / 25.4;
const COLUMN_WIDTHS = [32, 70, 22, 22, 20].map((value) => value * MM);
const SIZE_HEADERS = ["  Размер", "Н/Н (полный)", "Новое", "Б/у", "Ед. изм."];

/** Заголовки, которые должны быть на странице выгрузки остатков. */
export const STOCK_PDF_HEADERS = ["Остатки на складе"];

type RowPaint = {
  fontSize: number;
  fill: string;
  color: string;
  padY: number;
  padLeft: number;
  padRight: number;
  grid: string;
  gridWidth: number;
};

const ITEM_PAINT: RowPaint = {
  fontSize: 9,
  fill: "#1f7aec",
  color: "white",
  padY: 5,
  padLeft: 6,
  padRight: 6,
  grid: "#1764c0",
  gridWidth: 0.4,
};

const SIZE_HEADER_PAINT: RowPaint = {
  fontSize: 8,
  fill: "#e8edf7",
  color: "black",
  padY: 3,
  padLeft: 4,
  padRight: 6,
  grid: "#d0d5e8",
  gridWidth: 0.3,
};

function sizePaint(index: number): RowPaint {
  return { ...SIZE_HEADER_PAINT, fill: index % 2 === 0 ? "#ffffff" : "#f5f7ff" };
}

export function stockPdfStamp(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `Сформировано: ${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function rowHeight(doc: PDFKit.PDFDocument, cells: string[], paint: RowPaint): number {
  doc.fontSize(paint.fontSize);
  let textHeight = doc.currentLineHeight();
  cells.forEach((cell, index) => {
    const inner = Math.max(1, COLUMN_WIDTHS[index] - paint.padLeft - paint.padRight);
    if (cell && doc.widthOfString(cell) > inner) {
      textHeight = Math.max(textHeight, doc.heightOfString(cell, { width: inner, lineGap: 0 }));
    }
  });
  return textHeight + paint.padY * 2;
}

function paintRow(doc: PDFKit.PDFDocument, y: number, cells: string[], paint: RowPaint, height: number): void {
  const left = doc.page.margins.left;
  const total = COLUMN_WIDTHS.reduce((sum, width) => sum + width, 0);
  doc.save();
  doc.fillColor(paint.fill).rect(left, y, total, height).fill();
  doc.restore();
  let x = left;
  cells.forEach((cell, index) => {
    const width = COLUMN_WIDTHS[index];
    const inner = Math.max(1, width - paint.padLeft - paint.padRight);
    doc.save();
    doc.fontSize(paint.fontSize);
    const textHeight =
      doc.widthOfString(cell) > inner ? doc.heightOfString(cell, { width: inner, lineGap: 0 }) : doc.currentLineHeight();
    const textY = y + Math.max(paint.padY, (height - textHeight) / 2);
    doc.rect(x, y, width, height).clip();
    doc.fillColor(paint.color).text(cell, x + paint.padLeft, textY, { width: inner, lineGap: 0, lineBreak: true });
    doc.restore();
    x += width;
  });
  doc.save();
  doc.lineWidth(paint.gridWidth).strokeColor(paint.grid);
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

export function writeStockPdf(db: Parameters<typeof stockPdfBlocks>[0], filePath: string): Promise<void> {
  const blocks = stockPdfBlocks(db);
  const stamp = stockPdfStamp(new Date());
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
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
      const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      doc.fontSize(12).fillColor("black").text("Остатки на складе", doc.page.margins.left, doc.page.margins.top, { width });
      let y = doc.y + 6;
      doc.fontSize(8).fillColor("#555555").text(stamp, doc.page.margins.left, y, { width });
      y = doc.y + 2 + 4 * MM;
      const place = (cells: string[], paint: RowPaint) => {
        const height = rowHeight(doc, cells, paint);
        if (y + height > doc.page.maxY()) {
          doc.addPage();
          doc.font(fontName);
          y = doc.page.margins.top;
        }
        paintRow(doc, y, cells, paint, height);
        y += height;
      };
      blocks.forEach((block) => {
        place(block.item, ITEM_PAINT);
        if (block.sizes.length > 0) {
          place(SIZE_HEADERS, SIZE_HEADER_PAINT);
          block.sizes.forEach((line, index) => place(line, sizePaint(index)));
        }
        y += 3 * MM;
      });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export { ensurePdfPath };
