/** Лимит экрана и выгрузки журнала. Совпадает с JOURNAL_EXPORT_ROW_LIMIT в database.py. */
export const JOURNAL_EXPORT_ROW_LIMIT = 10_000;

export type JournalRecord = {
  id: number;
  date: string;
  docDate: string;
  postingId: string;
  opType: string;
  docName: string;
  variantId: number;
  workOrderId: number | null;
  workOrderNo: string;
  sizeName: string;
  fullCode: string;
  itemName: string;
  itemType: string;
  quantity: number;
  qtyCat1: number | null;
  qtyCat2: number | null;
  factorySn: string;
  manufactureYear: number | null;
  unitName: string;
};

export type JournalLine = {
  key: string;
  postingId: string;
  legacyId: number | null;
  dateIso: string;
  dateText: string;
  opText: string;
  docName: string;
  workOrderNo: string;
  positions: number;
  units: number;
  unitName: string;
  itemNames: string[];
  years: number[];
};

export function appliedJournalLimit(requested: number): number {
  if (!Number.isFinite(requested)) {
    return JOURNAL_EXPORT_ROW_LIMIT;
  }
  const whole = Math.floor(requested);
  if (whole < 1) {
    return 1;
  }
  return Math.min(whole, JOURNAL_EXPORT_ROW_LIMIT);
}

export function formatIsoDate(iso: string): string {
  const day = iso.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    return day;
  }
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function journalHint(
  dateFrom: string | null,
  dateTo: string | null,
  total: number,
  limit: number,
): string {
  const period =
    dateFrom && dateTo
      ? `Показан период ${formatIsoDate(dateFrom)} - ${formatIsoDate(dateTo)}.`
      : "Показан журнал.";
  if (total > limit) {
    return `${period} В периоде ${total} строк. На экране ${limit} самых новых. Сузьте даты.`;
  }
  return period;
}

/** Одна проводка - одна строка экрана. Ключ - posting_id, у старых строк без него - id строки. */
export function groupJournal(rows: readonly JournalRecord[]): JournalLine[] {
  const groups = new Map<string, JournalLine>();
  for (const row of rows) {
    const postingId = row.postingId.trim();
    const key = postingId || `row-${row.id}`;
    let line = groups.get(key);
    if (!line) {
      const dateIso = (row.docDate || row.date || "").slice(0, 10);
      line = {
        key,
        postingId,
        legacyId: postingId ? null : row.id,
        dateIso,
        dateText: formatIsoDate(dateIso),
        opText: row.opType === "IN" ? "Приход" : "Выдача",
        docName: row.docName,
        workOrderNo: "",
        positions: 0,
        units: 0,
        unitName: row.unitName,
        itemNames: [],
        years: [],
      };
      groups.set(key, line);
    }
    if (row.workOrderNo && !line.workOrderNo) {
      line.workOrderNo = row.workOrderNo;
    }
    line.positions += 1;
    line.units += row.itemType === "serial" ? 1 : row.quantity;
    if (row.itemName) {
      line.itemNames.push(row.itemName);
    }
    if (row.manufactureYear != null) {
      line.years.push(row.manufactureYear);
    }
  }
  return [...groups.values()];
}

/** Поиск как на экране журнала Python: нижний регистр по документу, наряду, дате, числу и названию. */
export function journalLineVisible(line: JournalLine, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (!text) {
    return true;
  }
  if (/^\d+$/.test(text)) {
    const number = Number(text);
    if (number === line.units || number === line.positions) {
      return true;
    }
  }
  if (line.docName.toLowerCase().includes(text)) {
    return true;
  }
  if (line.workOrderNo.toLowerCase().includes(text)) {
    return true;
  }
  if (line.dateIso.toLowerCase().includes(text)) {
    return true;
  }
  if (line.dateText.toLowerCase().includes(text)) {
    return true;
  }
  if (line.itemNames.some((name) => name.toLowerCase().includes(text))) {
    return true;
  }
  return line.years.some((year) => String(year) === text);
}
