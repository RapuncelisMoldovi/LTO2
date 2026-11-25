import Database from "better-sqlite3";
import { normalizeClimate, normalizeSupplyNorm } from "./directory";

export type SummaryPerson = {
  id: number;
  rank: string;
  lastName: string;
  firstName: string;
  patronymic: string;
  subdivision: string;
};

export type SummaryItem = {
  itemId: number;
  itemName: string;
  baseCode: string;
  quantity: number | null;
  wearYears: number | null;
};

export type SummaryCell = {
  personId: number;
  itemId: number;
  balance: number;
  replace: number;
};

export type SummaryCard = {
  climate: string;
  norms: SummaryItem[];
  extraItems: SummaryItem[];
  people: SummaryPerson[];
  cells: SummaryCell[];
};

export type SummaryProjection = {
  climate: string;
  norms: Array<{ baseCode: string; quantity: number | null; wearYears: number | null }>;
  extras: string[];
  people: number[];
  cells: Array<[number, number, number, number]>;
};

function pythonRound(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction > 0.5) {
    return floor + 1;
  }
  if (fraction < 0.5) {
    return floor;
  }
  return floor % 2 === 0 ? floor : floor + 1;
}

export function addYears(dateText: string, years: number): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateText);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) {
    return null;
  }
  const whole = Math.trunc(years);
  const months = pythonRound((years - whole) * 12);
  const monthIndex = month - 1 + months;
  const nextYear = year + whole + Math.floor(monthIndex / 12);
  const nextMonth = ((monthIndex % 12) + 12) % 12;
  const result = new Date(nextYear, nextMonth, day);
  if (result.getFullYear() !== nextYear || result.getMonth() !== nextMonth || result.getDate() !== day) {
    return null;
  }
  return result;
}

function climateOf(db: Database.Database): string {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get("unit_climate") as
    | { value: string }
    | undefined;
  return normalizeClimate(row ? String(row.value) : "");
}

export function summaryCard(db: Database.Database, supplyNorm: string): SummaryCard {
  const norm = normalizeSupplyNorm(supplyNorm);
  const climate = climateOf(db);
  const normRows = db
    .prepare(
      `SELECT i.id AS item_id, i.name AS item_name, i.base_code, sn.quantity, sn.wear_years
       FROM supply_norms sn
       JOIN items i ON i.id = sn.item_id
       WHERE sn.supply_norm = ? AND sn.climate = ?
       ORDER BY i.name COLLATE NOCASE`,
    )
    .all(norm, climate) as Array<Record<string, unknown>>;
  const norms: SummaryItem[] = normRows.map((row) => ({
    itemId: Number(row.item_id),
    itemName: String(row.item_name ?? ""),
    baseCode: String(row.base_code ?? ""),
    quantity: Number(row.quantity ?? 0),
    wearYears: row.wear_years == null ? null : Number(row.wear_years),
  }));
  const peopleRows = db
    .prepare(
      `SELECT id, rank, last_name, first_name, patronymic, subdivision
       FROM personnel
       WHERE supply_norm = ? AND status = 'active' AND COALESCE(archived, 0) = 0
       ORDER BY py_lower(last_name), py_lower(first_name)`,
    )
    .all(norm) as Array<Record<string, unknown>>;
  const people: SummaryPerson[] = peopleRows.map((row) => ({
    id: Number(row.id),
    rank: String(row.rank ?? ""),
    lastName: String(row.last_name ?? ""),
    firstName: String(row.first_name ?? ""),
    patronymic: String(row.patronymic ?? ""),
    subdivision: String(row.subdivision ?? ""),
  }));
  const held = db
    .prepare(
      `SELECT pi.person_id AS person_id, v.item_id AS item_id,
              SUM(CASE WHEN pi.op_type = 'ISSUE' THEN pi.qty ELSE -pi.qty END) AS balance,
              MAX(CASE WHEN pi.op_type = 'ISSUE' THEN pi.issue_date END) AS last_issue
       FROM person_issues pi
       JOIN variants v ON v.id = pi.variant_id
       GROUP BY pi.person_id, v.item_id, pi.factory_sn
       HAVING balance > 0`,
    )
    .all() as Array<Record<string, unknown>>;
  const wearByItem = new Map(norms.map((item) => [item.itemId, item.wearYears]));
  const now = new Date();
  const folded = new Map<string, SummaryCell>();
  for (const row of held) {
    const personId = Number(row.person_id);
    const itemId = Number(row.item_id);
    const balance = Number(row.balance ?? 0);
    const key = `${personId}:${itemId}`;
    const cell = folded.get(key) ?? { personId, itemId, balance: 0, replace: 0 };
    cell.balance += balance;
    const wear = wearByItem.get(itemId);
    if (wear) {
      const expiry = addYears(String(row.last_issue ?? ""), wear);
      if (expiry && expiry.getTime() <= now.getTime()) {
        cell.replace += balance;
      }
    }
    folded.set(key, cell);
  }
  const cells = [...folded.values()];
  const normed = new Set(norms.map((item) => item.itemId));
  const extraIds = [...new Set(cells.map((cell) => cell.itemId).filter((itemId) => !normed.has(itemId)))];
  let extraItems: SummaryItem[] = [];
  if (extraIds.length > 0) {
    const marks = extraIds.map(() => "?").join(",");
    const rows = db
      .prepare(
        `SELECT id AS item_id, name AS item_name, base_code
         FROM items WHERE id IN (${marks}) ORDER BY name COLLATE NOCASE`,
      )
      .all(...extraIds) as Array<Record<string, unknown>>;
    extraItems = rows.map((row) => ({
      itemId: Number(row.item_id),
      itemName: String(row.item_name ?? ""),
      baseCode: String(row.base_code ?? ""),
      quantity: null,
      wearYears: null,
    }));
  }
  return { climate, norms, extraItems, people, cells };
}

export function summaryProjection(card: SummaryCard): SummaryProjection {
  return {
    climate: card.climate,
    norms: card.norms.map((item) => ({
      baseCode: item.baseCode,
      quantity: item.quantity,
      wearYears: item.wearYears,
    })),
    extras: card.extraItems.map((item) => item.baseCode),
    people: card.people.map((person) => person.id),
    cells: card.cells
      .map((cell) => [cell.personId, cell.itemId, cell.balance, cell.replace] as [number, number, number, number])
      .sort((left, right) => left[0] - right[0] || left[1] - right[1]),
  };
}
