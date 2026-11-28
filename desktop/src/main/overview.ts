import type Database from "better-sqlite3";
import type { OverviewData, OverviewDay } from "../shared/ipc";
import { listWorkOrders } from "./posting";
import { journalFilterOf, listJournal, listStock } from "./readModel";
import { summaryCard } from "./summary";

function overviewDays(db: Database.Database, query: { dateFrom: string; dateTo: string; unitId: number | null }): OverviewDay[] {
  const filter = journalFilterOf(query);
  const day = "date(COALESCE(NULLIF(TRIM(j.doc_date), ''), j.date))";
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (filter.dateFrom) {
    conditions.push(`${day} >= ?`);
    params.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    conditions.push(`${day} <= ?`);
    params.push(filter.dateTo);
  }
  if (filter.unitId != null) {
    conditions.push("j.unit_id = ?");
    params.push(filter.unitId);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = db.prepare(
    `SELECT ${day} AS day, j.op_type,
            COUNT(DISTINCT CASE WHEN TRIM(COALESCE(j.posting_id, '')) <> '' THEN j.posting_id ELSE 'row-' || j.id END) AS operations,
            SUM(CASE WHEN i.type = 'serial' THEN 1 ELSE COALESCE(j.quantity, 0) END) AS units
     FROM journal j
     JOIN variants v ON v.id = j.variant_id
     JOIN items i ON i.id = v.item_id
     ${where}
     GROUP BY ${day}, j.op_type
     ORDER BY ${day}`,
  ).all(...params) as Array<{ day: string; op_type: string; operations: number; units: number }>;
  const days = new Map<string, OverviewDay>();
  for (const row of rows) {
    const current = days.get(row.day) ?? { date: row.day, inOperations: 0, outOperations: 0, inUnits: 0, outUnits: 0 };
    if (row.op_type === "IN") {
      current.inOperations = Number(row.operations);
      current.inUnits = Number(row.units);
    } else {
      current.outOperations = Number(row.operations);
      current.outUnits = Number(row.units);
    }
    days.set(row.day, current);
  }
  return [...days.values()];
}

function replacementOverview(db: Database.Database): { units: number; people: number } {
  let units = 0;
  const people = new Set<number>();
  for (const norm of ["44", "45"]) {
    const card = summaryCard(db, norm);
    const normPeople = new Set(card.people.map((person) => person.id));
    for (const cell of card.cells) {
      if (cell.replace <= 0 || !normPeople.has(cell.personId)) {
        continue;
      }
      units += cell.replace;
      people.add(cell.personId);
    }
  }
  return { units, people: people.size };
}

export function readOverview(db: Database.Database, query: { dateFrom: string; dateTo: string; unitId: number | null }): OverviewData {
  const stock = listStock(db, "");
  const journal = listJournal(db, query);
  const people = db.prepare(
    `SELECT
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN status <> 'active' THEN 1 ELSE 0 END) AS excluded
     FROM personnel
     WHERE COALESCE(archived, 0) = 0`,
  ).get() as { active: number | null; excluded: number | null };
  const replacement = replacementOverview(db);
  const orders = listWorkOrders(db, "")
    .filter((row) => row.status !== "реализован")
    .map((row) => ({ id: row.id, orderNo: row.orderNo, unitName: row.unitName, status: row.status, percent: row.percent }))
    .sort((left, right) => left.percent - right.percent || left.orderNo.localeCompare(right.orderNo, "ru"));
  return {
    positions: stock.length,
    cat1: stock.reduce((sum, row) => sum + row.stockCat1, 0),
    cat2: stock.reduce((sum, row) => sum + row.stockCat2, 0),
    activePeople: Number(people.active ?? 0),
    excludedPeople: Number(people.excluded ?? 0),
    replaceUnits: replacement.units,
    replacePeople: replacement.people,
    days: overviewDays(db, query),
    orders,
    recent: journal.lines.slice(0, 8),
    journalTruncated: journal.truncated,
  };
}
