import fs from "fs";
import PDFDocument from "pdfkit";
import { getPerson, type PersonRow } from "./personnel";
import { ensurePdfPath, useFont } from "./journalPdf";
import type Database from "better-sqlite3";

const MM = 72 / 25.4;
const DASH = "\u2014";
const GAP = "   \u00b7   ";
const NORM_TITLES: Record<string, string> = {
  "44": "44 (лётный состав)",
  "45": "45 (ИТС)",
};

export const CARD_PDF_EMPTY =
  "Не удалось подготовить данные для выгрузки. Повторите экспорт; подробности записаны в журнал приложения.";
export const CARD_PDF_NO_PEOPLE = "В списке личного состава никого нет.";

export class CardPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CardPdfError";
  }
}

const HOLD_WIDTHS = [26, 76, 24, 26, 22].map((value) => value * MM);
const HIST_WIDTHS = [20, 18, 62, 20, 30, 24].map((value) => value * MM);
const HOLD_HEADERS = ["Н/Н", "Наименование", "Размер", "S/N", "Кол-во"];
const HIST_HEADERS = ["Дата", "Операция", "Наименование", "Размер", "Кол-во / S/N", "Документ"];

type Paint = {
  fontSize: number;
  fill: string;
  color: string;
  header: boolean;
};

function rawSetting(db: Database.Database, key: string): string {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row && row.value != null ? String(row.value) : "";
}

function realText(value: number | null): string {
  if (value == null) {
    return DASH;
  }
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function joined(parts: Array<string | null | undefined>): string {
  return parts.filter((part) => part).join(" ");
}

export function personnelCardIds(db: Database.Database): number[] {
  const rows = db
    .prepare(
      `SELECT id FROM personnel
       WHERE COALESCE(archived, 0) = 0
       ORDER BY status ASC, lower_text(last_name), lower_text(first_name)`,
    )
    .all() as Array<{ id: number }>;
  return rows.map((row) => Number(row.id));
}

function holdings(db: Database.Database, personId: number): string[][] {
  const rows = db
    .prepare(
      `SELECT v.full_code AS full_code, v.size_name AS size_name, i.name AS item_name, i.uom AS uom,
              pi.factory_sn AS factory_sn,
              SUM(CASE WHEN pi.op_type = 'ISSUE' THEN pi.qty ELSE -pi.qty END) AS balance
       FROM person_issues pi
       JOIN variants v ON v.id = pi.variant_id
       JOIN items i ON i.id = v.item_id
       WHERE pi.person_id = ?
       GROUP BY pi.variant_id, pi.factory_sn
       HAVING balance > 0
       ORDER BY i.name COLLATE NOCASE, v.size_name COLLATE NOCASE`,
    )
    .all(personId) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return [["", "\u2014 ничего не числится \u2014", "", "", ""]];
  }
  return rows.map((row) => [
    String(row.full_code ?? ""),
    String(row.item_name ?? ""),
    String(row.size_name ?? ""),
    row.factory_sn == null || row.factory_sn === "" ? DASH : String(row.factory_sn),
    `${row.balance ?? ""} ${row.uom ?? ""}`.trim(),
  ]);
}

function history(db: Database.Database, personId: number): string[][] {
  const rows = db
    .prepare(
      `SELECT pi.issue_date AS issue_date, pi.op_type AS op_type, pi.qty AS qty,
              pi.factory_sn AS factory_sn, pi.doc_name AS doc_name,
              v.size_name AS size_name, i.name AS item_name, i.uom AS uom
       FROM person_issues pi
       JOIN variants v ON v.id = pi.variant_id
       JOIN items i ON i.id = v.item_id
       WHERE pi.person_id = ?
       ORDER BY pi.issue_date, pi.id`,
    )
    .all(personId) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    return [["", "", "\u2014 записей нет \u2014", "", "", ""]];
  }
  return rows.map((row) => [
    String(row.issue_date ?? "").slice(0, 10),
    row.op_type === "ISSUE" ? "Выдача" : "Сдача",
    String(row.item_name ?? ""),
    String(row.size_name ?? ""),
    row.factory_sn == null || row.factory_sn === ""
      ? `${row.qty ?? ""} ${row.uom ?? ""}`.trim()
      : String(row.factory_sn),
    String(row.doc_name ?? ""),
  ]);
}

function headerLines(person: PersonRow, unitNo: string, climate: string): string[] {
  const fio = joined([person.lastName, person.firstName, person.patronymic]);
  const norm = NORM_TITLES[person.supplyNorm] ?? (person.supplyNorm || "");
  const lines = ["КАРТОЧКА", "УЧЁТА МАТЕРИАЛЬНЫХ ЦЕННОСТЕЙ"];
  if (unitNo) {
    lines.push(`Войсковая часть ${unitNo}`);
  }
  lines.push(`Структурное подразделение: ${person.subdivision || DASH}`);
  lines.push(joined([person.rank, fio]));
  lines.push(`Приказ о зачислении на обеспечение: ${person.orderEnroll || DASH}`);
  lines.push(`Приказ об исключении с обеспечения: ${person.orderExclude || DASH}`);
  lines.push(`Справка: ${person.certificate || DASH}`);
  lines.push(`Норма снабжения: ${norm}${climate ? `${GAP}климатический пояс: ${climate}` : ""}`);
  lines.push(
    `Рост: ${person.height == null ? DASH : String(Math.trunc(person.height))}${GAP}` +
      `окружность шеи: ${realText(person.neck)}${GAP}` +
      `окружность груди: ${realText(person.chest)}${GAP}` +
      `гол. убор: ${person.headwear || DASH}${GAP}` +
      `обувь: ${person.footwear || DASH}${GAP}` +
      `одежда: ${person.clothingSize || DASH}`,
  );
  lines.push("На руках:");
  return lines;
}

function rowHeight(doc: PDFKit.PDFDocument, cells: string[], widths: number[], fontSize: number): number {
  doc.fontSize(fontSize);
  let textHeight = doc.currentLineHeight();
  cells.forEach((cell, index) => {
    const inner = Math.max(1, widths[index] - 10);
    if (cell && doc.widthOfString(cell) > inner) {
      textHeight = Math.max(textHeight, doc.heightOfString(cell, { width: inner, lineGap: 0 }));
    }
  });
  return textHeight + 6;
}

function paintRow(
  doc: PDFKit.PDFDocument,
  y: number,
  cells: string[],
  widths: number[],
  paint: Paint,
  height: number,
): void {
  const left = doc.page.margins.left;
  const total = widths.reduce((sum, width) => sum + width, 0);
  doc.save();
  doc.fillColor(paint.fill).rect(left, y, total, height).fill();
  doc.restore();
  let x = left;
  cells.forEach((cell, index) => {
    const width = widths[index];
    const inner = Math.max(1, width - 10);
    doc.save();
    doc.fontSize(paint.fontSize);
    const textHeight =
      doc.widthOfString(cell) > inner ? doc.heightOfString(cell, { width: inner, lineGap: 0 }) : doc.currentLineHeight();
    const textY = y + Math.max(3, (height - textHeight) / 2);
    doc.rect(x, y, width, height).clip();
    doc.fillColor(paint.color).text(cell, x + 4, textY, { width: inner, lineGap: 0, lineBreak: true });
    doc.restore();
    x += width;
  });
  doc.save();
  doc.lineWidth(0.4).strokeColor("#d0d5e8");
  doc.moveTo(left, y).lineTo(left + total, y).stroke();
  doc.moveTo(left, y + height).lineTo(left + total, y + height).stroke();
  x = left;
  doc.moveTo(x, y).lineTo(x, y + height).stroke();
  widths.forEach((width) => {
    x += width;
    doc.moveTo(x, y).lineTo(x, y + height).stroke();
  });
  doc.restore();
}

export function cardPdfSuccess(count: number): string {
  return `Экспортировано карточек: ${count}.`;
}

export function writeCardsPdf(db: Database.Database, filePath: string, personIds: number[]): Promise<void> {
  const unitNo = rawSetting(db, "unit_number");
  const climate = rawSetting(db, "unit_climate");
  const stamp = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const foot = `Сформировано: ${pad(stamp.getDate())}.${pad(stamp.getMonth() + 1)}.${stamp.getFullYear()} ${pad(stamp.getHours())}:${pad(stamp.getMinutes())}`;
  const cards = personIds
    .map((id, index) => ({ index, person: getPerson(db, id) }))
    .filter((row): row is { index: number; person: PersonRow } => row.person != null);
  if (cards.length === 0) {
    return Promise.reject(new CardPdfError(CARD_PDF_EMPTY));
  }
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 12 * MM, right: 12 * MM, bottom: 12 * MM, left: 12 * MM },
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
      const width = () => doc.page.width - doc.page.margins.left - doc.page.margins.right;
      cards.forEach((card, drawn) => {
        if (card.index > 0) {
          doc.addPage();
          doc.font(fontName);
        } else if (drawn > 0) {
          doc.addPage();
          doc.font(fontName);
        }
        let y = doc.page.margins.top;
        const line = (text: string, size: number, align: "center" | "left", before: number, after: number) => {
          y += before;
          doc.font(fontName).fontSize(size).fillColor("black");
          const textHeight = doc.heightOfString(text || " ", { width: width(), align });
          if (y + textHeight > doc.page.maxY()) {
            doc.addPage();
            doc.font(fontName);
            y = doc.page.margins.top;
          }
          doc.text(text, doc.page.margins.left, y, { width: width(), align, lineGap: 0 });
          y = doc.y + after;
        };
        const lines = headerLines(card.person, unitNo, climate);
        lines.forEach((text, index) => {
          if (index < 2) {
            line(text, 13, "center", 0, 4);
            if (index === 1) {
              y += 2 * MM;
            }
            return;
          }
          if (text.startsWith("Войсковая часть") || text.startsWith("Структурное подразделение:")) {
            line(text, 9, "center", 0, 1);
            if (text.startsWith("Структурное подразделение:")) {
              y += 3 * MM;
            }
            return;
          }
          if (text === "На руках:") {
            line(text, 9.5, "left", 6, 2);
            return;
          }
          line(text, 8.5, "left", 0, 1);
        });
        const table = (headers: string[], rows: string[][], widths: number[], headerFill: string) => {
          const place = (cells: string[], paint: Paint) => {
            const height = rowHeight(doc, cells, widths, paint.fontSize);
            if (y + height > doc.page.maxY()) {
              doc.addPage();
              doc.font(fontName);
              y = doc.page.margins.top;
              if (!paint.header) {
                const headerHeight = rowHeight(doc, headers, widths, 8);
                paintRow(doc, y, headers, widths, { fontSize: 8, fill: headerFill, color: "white", header: true }, headerHeight);
                y += headerHeight;
              }
            }
            paintRow(doc, y, cells, widths, paint, height);
            y += height;
          };
          place(headers, { fontSize: 8, fill: headerFill, color: "white", header: true });
          rows.forEach((row, index) => {
            place(row, {
              fontSize: 7.5,
              fill: index % 2 === 0 ? "#ffffff" : "#f0f4ff",
              color: "black",
              header: false,
            });
          });
        };
        table(HOLD_HEADERS, holdings(db, card.person.id), HOLD_WIDTHS, "#1f7aec");
        line("История выдачи / сдачи:", 9.5, "left", 6, 2);
        table(HIST_HEADERS, history(db, card.person.id), HIST_WIDTHS, "#3a7d44");
        y += 4 * MM;
        doc.font(fontName).fontSize(7).fillColor("#777777");
        if (y + doc.currentLineHeight() > doc.page.maxY()) {
          doc.addPage();
          doc.font(fontName).fontSize(7).fillColor("#777777");
          y = doc.page.margins.top;
        }
        doc.text(foot, doc.page.margins.left, y, { width: width() });
      });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export { ensurePdfPath };
