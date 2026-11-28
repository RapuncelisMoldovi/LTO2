import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { PostError, coerceDocDate, postBasket } from "./posting";
import { assertCanWrite } from "./session";

export class PersonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PersonError";
  }
}

const PROTECTED_UNIT = "Вещевой склад";

const REQUIRED_FIELDS: Array<[keyof PersonInput, string]> = [
  ["rank", "Воинское звание"],
  ["lastName", "Фамилия"],
  ["firstName", "Имя"],
  ["patronymic", "Отчество"],
  ["subdivision", "Подразделение"],
  ["orderEnroll", "Приказ о зачислении"],
];

export type PersonInput = {
  rank: string;
  lastName: string;
  firstName: string;
  patronymic: string;
  subdivision: string;
  supplyNorm: string;
  orderEnroll: string;
  orderExclude: string;
  certificate: string;
  height: number | null;
  neck: number | null;
  chest: number | null;
  headwear: string;
  footwear: string;
  clothingSize: string;
};

export type PersonRow = PersonInput & {
  id: number;
  status: string;
};

export type PersonListRow = {
  id: number;
  rank: string;
  lastName: string;
  firstName: string;
  patronymic: string;
  subdivision: string;
  supplyNorm: string;
  clothingSize: string;
  footwear: string;
  headwear: string;
  status: string;
};

export type HoldingRow = {
  variantId: number;
  factorySn: string | null;
  fullCode: string;
  sizeName: string;
  itemName: string;
  itemType: string;
  balance: number;
};

export type CardRow = {
  issueDate: string;
  opType: string;
  qty: number;
  factorySn: string | null;
  docName: string;
  fullCode: string;
  sizeName: string;
  itemName: string;
};

export type PersonLine = {
  variantId: number;
  qty?: number;
  sn?: string | null;
};

export type PersonMove = {
  personId: number;
  docName: string;
  docDate: string;
  unitId: number | null;
  workOrderId?: number | null;
  lines: PersonLine[];
};

function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function clock(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

function sqlitePhrase(error: { message: string }): string {
  const text = error.message.toLowerCase();
  if (text.includes("unique")) {
    return "Такая запись уже есть.";
  }
  if (text.includes("foreign key")) {
    return "Запись связана с другими данными.";
  }
  if (text.includes("not null")) {
    return "Не заполнено обязательное поле.";
  }
  if (text.includes("check")) {
    return "Значение не проходит проверку учёта.";
  }
  return "Операция противоречит правилам учёта.";
}

export function supplyNorm(value: string | null | undefined): string {
  const text = (value ?? "").trim();
  return text === "44" || text === "45" ? text : "44";
}

export function parseMeasure(value: unknown): number | null {
  if (value == null) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? (Number.isInteger(value) ? value : value) : null;
  }
  const text = String(value).trim().replace(",", ".");
  if (!text) {
    return null;
  }
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Number.isInteger(parsed) ? parsed : parsed;
}

export function requiredPersonMessage(input: PersonInput): string {
  const missing = REQUIRED_FIELDS.filter(([key]) => !String(input[key] ?? "").trim()).map(([, title]) => title);
  if (missing.length === 0) {
    return "";
  }
  return `Не заполнены обязательные поля:\n${missing.map((title) => `• ${title}`).join("\n")}`;
}

function cleanInput(input: PersonInput): PersonInput {
  return {
    rank: (input.rank ?? "").trim(),
    lastName: (input.lastName ?? "").trim(),
    firstName: (input.firstName ?? "").trim(),
    patronymic: (input.patronymic ?? "").trim(),
    subdivision: (input.subdivision ?? "").trim(),
    supplyNorm: supplyNorm(input.supplyNorm),
    orderEnroll: (input.orderEnroll ?? "").trim(),
    orderExclude: (input.orderExclude ?? "").trim(),
    certificate: (input.certificate ?? "").trim(),
    height: parseMeasure(input.height),
    neck: parseMeasure(input.neck),
    chest: parseMeasure(input.chest),
    headwear: String(input.headwear ?? "").trim(),
    footwear: String(input.footwear ?? "").trim(),
    clothingSize: (input.clothingSize ?? "").trim(),
  };
}

function audit(db: Database.Database, action: string, entityId: number, details: string): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(stamp(), action, "personnel", entityId, details, "");
}

function mapPerson(row: Record<string, unknown>): PersonRow {
  return {
    id: Number(row.id),
    rank: String(row.rank ?? ""),
    lastName: String(row.last_name ?? ""),
    firstName: String(row.first_name ?? ""),
    patronymic: String(row.patronymic ?? ""),
    subdivision: String(row.subdivision ?? ""),
    supplyNorm: String(row.supply_norm ?? ""),
    orderEnroll: String(row.order_enroll ?? ""),
    orderExclude: String(row.order_exclude ?? ""),
    certificate: String(row.certificate ?? ""),
    height: row.height == null ? null : Number(row.height),
    neck: row.neck == null ? null : Number(row.neck),
    chest: row.chest == null ? null : Number(row.chest),
    headwear: String(row.headwear ?? ""),
    footwear: String(row.footwear ?? ""),
    clothingSize: String(row.clothing_size ?? ""),
    status: String(row.status ?? ""),
  };
}

export function listPersonnel(db: Database.Database, search: string, includeExcluded = true): PersonListRow[] {
  const where = ["COALESCE(archived, 0) = 0"];
  const params: string[] = [];
  if (!includeExcluded) {
    where.push("status = 'active'");
  }
  const text = search.trim();
  if (text) {
    where.push(
      "(lower_text(last_name) LIKE lower_text(?) OR lower_text(first_name) LIKE lower_text(?) OR lower_text(patronymic) LIKE lower_text(?) OR lower_text(rank) LIKE lower_text(?) OR lower_text(subdivision) LIKE lower_text(?))",
    );
    const like = `%${text}%`;
    params.push(like, like, like, like, like);
  }
  const rows = db
    .prepare(
      `SELECT id, rank, last_name, first_name, patronymic, subdivision, supply_norm,
              clothing_size, footwear, headwear, status
       FROM personnel
       WHERE ${where.join(" AND ")}
       ORDER BY status ASC, lower_text(last_name), lower_text(first_name)`,
    )
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: Number(row.id),
    rank: String(row.rank ?? ""),
    lastName: String(row.last_name ?? ""),
    firstName: String(row.first_name ?? ""),
    patronymic: String(row.patronymic ?? ""),
    subdivision: String(row.subdivision ?? ""),
    supplyNorm: String(row.supply_norm ?? ""),
    clothingSize: String(row.clothing_size ?? ""),
    footwear: String(row.footwear ?? ""),
    headwear: String(row.headwear ?? ""),
    status: String(row.status ?? ""),
  }));
}

export function getPerson(db: Database.Database, personId: number): PersonRow | null {
  const row = db.prepare("SELECT * FROM personnel WHERE id = ?").get(personId) as Record<string, unknown> | undefined;
  return row ? mapPerson(row) : null;
}

export function addPerson(db: Database.Database, input: PersonInput): number {
  assertCanWrite();
  const missing = requiredPersonMessage(input);
  if (missing) {
    throw new PersonError(missing);
  }
  const data = cleanInput(input);
  try {
    return db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO personnel (
              rank, last_name, first_name, patronymic, subdivision, supply_norm,
              order_enroll, order_exclude, certificate,
              height, neck, chest, headwear, footwear, clothing_size,
              status, created_at
           ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          data.rank,
          data.lastName,
          data.firstName,
          data.patronymic,
          data.subdivision,
          data.supplyNorm,
          data.orderEnroll,
          data.orderExclude,
          data.certificate,
          data.height,
          data.neck,
          data.chest,
          data.headwear,
          data.footwear,
          data.clothingSize,
          "active",
          stamp(),
        );
      const id = Number(info.lastInsertRowid);
      audit(db, "PERSON_INSERT", id, `${data.lastName} norm=${data.supplyNorm}`);
      return id;
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function updatePerson(db: Database.Database, personId: number, input: PersonInput): void {
  assertCanWrite();
  const missing = requiredPersonMessage(input);
  if (missing) {
    throw new PersonError(missing);
  }
  const data = cleanInput(input);
  try {
    db.transaction(() => {
      db.prepare(
        `UPDATE personnel SET
            rank=?, last_name=?, first_name=?, patronymic=?, subdivision=?, supply_norm=?,
            order_enroll=?, order_exclude=?, certificate=?,
            height=?, neck=?, chest=?, headwear=?, footwear=?, clothing_size=?
         WHERE id=?`,
      ).run(
        data.rank,
        data.lastName,
        data.firstName,
        data.patronymic,
        data.subdivision,
        data.supplyNorm,
        data.orderEnroll,
        data.orderExclude,
        data.certificate,
        data.height,
        data.neck,
        data.chest,
        data.headwear,
        data.footwear,
        data.clothingSize,
        personId,
      );
      audit(db, "PERSON_UPDATE", personId, "");
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function setPersonStatus(
  db: Database.Database,
  personId: number,
  status: string,
  orderExclude: string | null,
): void {
  assertCanWrite();
  if (status !== "active" && status !== "excluded") {
    return;
  }
  try {
    db.transaction(() => {
      if (orderExclude != null) {
        db.prepare("UPDATE personnel SET status=?, order_exclude=? WHERE id=?").run(
          status,
          orderExclude.trim(),
          personId,
        );
      } else {
        db.prepare("UPDATE personnel SET status=? WHERE id=?").run(status, personId);
      }
      audit(db, "PERSON_STATUS", personId, status);
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function holdings(db: Database.Database, personId: number): HoldingRow[] {
  const rows = db
    .prepare(
      `SELECT pi.variant_id AS variant_id, pi.factory_sn AS factory_sn,
              v.full_code AS full_code, v.size_name AS size_name,
              i.name AS item_name, i.type AS item_type,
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
  return rows.map((row) => ({
    variantId: Number(row.variant_id),
    factorySn: row.factory_sn == null ? null : String(row.factory_sn),
    fullCode: String(row.full_code ?? ""),
    sizeName: String(row.size_name ?? ""),
    itemName: String(row.item_name ?? ""),
    itemType: String(row.item_type ?? ""),
    balance: Number(row.balance ?? 0),
  }));
}

export function personCard(db: Database.Database, personId: number): CardRow[] {
  const rows = db
    .prepare(
      `SELECT pi.issue_date AS issue_date, pi.op_type AS op_type, pi.qty AS qty,
              pi.factory_sn AS factory_sn, pi.doc_name AS doc_name,
              v.full_code AS full_code, v.size_name AS size_name, i.name AS item_name
       FROM person_issues pi
       JOIN variants v ON v.id = pi.variant_id
       JOIN items i ON i.id = v.item_id
       WHERE pi.person_id = ?
       ORDER BY pi.issue_date, pi.id`,
    )
    .all(personId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    issueDate: String(row.issue_date ?? ""),
    opType: String(row.op_type ?? ""),
    qty: Number(row.qty ?? 0),
    factorySn: row.factory_sn == null ? null : String(row.factory_sn),
    docName: String(row.doc_name ?? ""),
    fullCode: String(row.full_code ?? ""),
    sizeName: String(row.size_name ?? ""),
    itemName: String(row.item_name ?? ""),
  }));
}

export function archivePerson(db: Database.Database, personId: number): void {
  assertCanWrite();
  if (holdings(db, personId).length > 0) {
    throw new PersonError("На руках есть имущество. Сначала примите сдачу. Карточка не стирается.");
  }
  try {
    db.transaction(() => {
      db.prepare("UPDATE personnel SET archived = 1 WHERE id = ?").run(personId);
      audit(db, "PERSON_ARCHIVE", personId, "");
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
}

export function findUnitId(db: Database.Database, name: string | null | undefined): number | null {
  const cleaned = (name ?? "").trim();
  if (!cleaned) {
    return null;
  }
  const row = db.prepare("SELECT id FROM units WHERE name = ?").get(cleaned) as { id: number } | undefined;
  return row ? Number(row.id) : null;
}

export function unitChoices(db: Database.Database): Array<{ id: number; name: string }> {
  const rows = db.prepare("SELECT id, name FROM units ORDER BY name COLLATE NOCASE").all() as Array<{
    id: number;
    name: string;
  }>;
  return rows.filter((row) => row.name !== PROTECTED_UNIT);
}

function pairFor(category: number, qty: number): [number, number] {
  return category === 2 ? [0, qty] : [qty, 0];
}

function loadType(db: Database.Database, variantId: number): string {
  const row = db
    .prepare(
      `SELECT i.type AS item_type FROM variants v JOIN items i ON i.id = v.item_id WHERE v.id = ?`,
    )
    .get(variantId) as { item_type: string } | undefined;
  if (!row) {
    throw new PersonError("Выберите позицию.");
  }
  return String(row.item_type);
}

function adjustQty(db: Database.Database, variantId: number, delta: number, category: number): void {
  db.prepare(
    `INSERT INTO stock_qty(variant_id, category, quantity)
     VALUES (?, ?, ?)
     ON CONFLICT(variant_id, category) DO UPDATE SET quantity = quantity + excluded.quantity`,
  ).run(variantId, category, delta);
}

function deductQty(db: Database.Database, variantId: number, qty: number): [number, number] {
  const rows = db
    .prepare("SELECT category, quantity FROM stock_qty WHERE variant_id = ? ORDER BY category")
    .all(variantId) as Array<{ category: number; quantity: number }>;
  const total = rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  if (total < qty) {
    throw new PersonError(`Недостаточно на складе: требуется ${qty}, доступно ${total}`);
  }
  let remaining = qty;
  let cat1 = 0;
  let cat2 = 0;
  const update = db.prepare("UPDATE stock_qty SET quantity = quantity - ? WHERE variant_id = ? AND category = ?");
  for (const row of rows) {
    const take = Math.min(Number(row.quantity), remaining);
    if (take <= 0) {
      continue;
    }
    update.run(take, variantId, row.category);
    if (Number(row.category) === 2) {
      cat2 += take;
    } else {
      cat1 += take;
    }
    remaining -= take;
    if (remaining === 0) {
      break;
    }
  }
  if (remaining !== 0) {
    throw new PersonError(`Недостаточно на складе: требуется ${qty}, не списано ${remaining}`);
  }
  return [cat1, cat2];
}

function serialCategory(db: Database.Database, variantId: number, factorySn: string): number | null {
  const row = db
    .prepare("SELECT category FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { category: number } | undefined;
  return row ? Number(row.category) : null;
}

function serialYear(db: Database.Database, variantId: number, factorySn: string): number | null {
  const row = db
    .prepare("SELECT manufacture_year FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { manufacture_year: number | null } | undefined;
  if (!row || row.manufacture_year == null) {
    return null;
  }
  return Number(row.manufacture_year);
}

function serialExists(db: Database.Database, variantId: number, factorySn: string): boolean {
  const row = db
    .prepare("SELECT id FROM stock_serial WHERE variant_id = ? AND factory_sn = ?")
    .get(variantId, factorySn.trim()) as { id: number } | undefined;
  return row != null;
}

export function lastSerialYear(db: Database.Database, variantId: number, factorySn: string): number | null {
  const row = db
    .prepare(
      `SELECT manufacture_year FROM journal
       WHERE variant_id = ? AND factory_sn = ? AND manufacture_year IS NOT NULL
       ORDER BY id DESC LIMIT 1`,
    )
    .get(variantId, factorySn.trim()) as { manufacture_year: number } | undefined;
  return row ? Number(row.manufacture_year) : null;
}

function recomputeWorkOrder(db: Database.Database, workOrderId: number): void {
  const items = db
    .prepare("SELECT variant_id, quantity AS requested_qty FROM work_order_items WHERE work_order_id = ?")
    .all(workOrderId) as Array<{ variant_id: number; requested_qty: number }>;
  let status = "не реализован";
  if (items.length > 0) {
    const issuedRows = db
      .prepare(
        `SELECT j.variant_id AS variant_id,
                SUM(CASE WHEN i.type = 'qty' THEN COALESCE(j.quantity, 0) ELSE 1 END) AS issued_qty
         FROM journal j
         JOIN variants v ON v.id = j.variant_id
         JOIN items i ON i.id = v.item_id
         WHERE j.op_type = 'OUT' AND j.work_order_id = ?
         GROUP BY j.variant_id`,
      )
      .all(workOrderId) as Array<{ variant_id: number; issued_qty: number }>;
    const issued = new Map(issuedRows.map((row) => [Number(row.variant_id), Number(row.issued_qty ?? 0)]));
    let requested = 0;
    let issuedTotal = 0;
    for (const item of items) {
      const req = Number(item.requested_qty ?? 0);
      requested += req;
      issuedTotal += Math.min(req, Math.max(issued.get(Number(item.variant_id)) ?? 0, 0));
    }
    if (issuedTotal <= 0) {
      status = "не реализован";
    } else if (issuedTotal >= requested) {
      status = "реализован";
    } else {
      status = "реализован частично";
    }
  }
  db.prepare("UPDATE work_orders SET status = ? WHERE id = ?").run(status, workOrderId);
}

function journalAudit(db: Database.Database, action: string, entityId: number, details: string): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(stamp(), action, "journal", entityId, details, "");
}

function addPersonIssue(
  db: Database.Database,
  personId: number,
  variantId: number,
  qty: number,
  factorySn: string | null,
  docName: string,
  opType: "ISSUE" | "RETURN",
  journalId: number,
  docDate: string,
): void {
  db.prepare(
    `INSERT INTO person_issues (
        person_id, variant_id, qty, factory_sn, issue_date, doc_name, op_type, journal_id
     ) VALUES (?,?,?,?,?,?,?,?)`,
  ).run(personId, variantId, qty, factorySn, `${docDate} ${clock()}`, docName, opType, journalId);
}

function docDay(value: string): string {
  try {
    return coerceDocDate(value);
  } catch (error) {
    if (error instanceof PostError) {
      throw new PersonError(error.message);
    }
    throw error;
  }
}

function holdingMap(rows: HoldingRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(`${row.variantId}\n${row.factorySn ?? ""}`, row.balance);
  }
  return map;
}

export function issueToPerson(db: Database.Database, input: PersonMove): { message: string } {
  assertCanWrite();
  const docName = (input.docName ?? "").trim();
  if (!docName) {
    throw new PersonError("Введите номер учётного документа.");
  }
  const lines = input.lines ?? [];
  if (lines.length === 0) {
    throw new PersonError("Добавьте хотя бы одну позицию в выдачу.");
  }
  const docDate = docDay(input.docDate);
  const postingId = randomBytes(16).toString("hex");
  let units = 0;
  try {
    db.transaction(() => {
      const insertJournal = db.prepare(
        `INSERT INTO journal(
            date, op_type, variant_id, quantity, factory_sn, manufacture_year,
            unit_id, doc_name, work_order_id, posting_id, doc_date, qty_cat1, qty_cat2
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const line of lines) {
        const itemType = loadType(db, line.variantId);
        if (itemType === "qty") {
          const qty = Number(line.qty ?? 0);
          const [cat1, cat2] = deductQty(db, line.variantId, qty);
          const info = insertJournal.run(
            stamp(),
            "OUT",
            line.variantId,
            qty,
            null,
            null,
            input.unitId,
            docName,
            input.workOrderId ?? null,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          const journalId = Number(info.lastInsertRowid);
          journalAudit(db, "JOURNAL_INSERT", journalId, `op=OUT variant_id=${line.variantId} doc=${docName}`);
          addPersonIssue(db, input.personId, line.variantId, qty, null, docName, "ISSUE", journalId, docDate);
          units += qty;
        } else {
          const sn = (line.sn ?? "").trim();
          if (!sn) {
            throw new PersonError("Нет доступного заводского номера.");
          }
          const category = serialCategory(db, line.variantId, sn);
          if (!category) {
            throw new PersonError(`S/N «${sn}» не найден на складе`);
          }
          const year = serialYear(db, line.variantId, sn);
          const removed = db.prepare("DELETE FROM stock_serial WHERE variant_id = ? AND factory_sn = ?").run(line.variantId, sn);
          if (removed.changes === 0) {
            throw new PersonError(`S/N «${sn}» не найден на складе`);
          }
          const [cat1, cat2] = pairFor(category, 1);
          const info = insertJournal.run(
            stamp(),
            "OUT",
            line.variantId,
            1,
            sn,
            year,
            input.unitId,
            docName,
            input.workOrderId ?? null,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          const journalId = Number(info.lastInsertRowid);
          journalAudit(db, "JOURNAL_INSERT", journalId, `op=OUT variant_id=${line.variantId} doc=${docName}`);
          addPersonIssue(db, input.personId, line.variantId, 1, sn, docName, "ISSUE", journalId, docDate);
          units += 1;
        }
      }
      if (input.workOrderId) {
        recomputeWorkOrder(db, input.workOrderId);
      }
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
  return {
    message: `Выдача на личный состав проведена: ${units} ед. (${lines.length} поз.), документ ${docName}.`,
  };
}

export function unitFromPerson(db: Database.Database, personId: number): number | null {
  const person = getPerson(db, personId);
  if (!person) {
    throw new PersonError("Выберите человека.");
  }
  const subdivision = person.subdivision.trim();
  if (!subdivision) {
    return null;
  }
  const unitId = findUnitId(db, subdivision);
  if (unitId == null) {
    throw new PersonError(
      "Подразделения человека нет в справочнике. Выберите его в карточке, новое из текста не создаётся.",
    );
  }
  return unitId;
}

export function returnFromPerson(db: Database.Database, input: PersonMove): void {
  assertCanWrite();
  const docName = (input.docName ?? "").trim();
  if (!docName) {
    throw new PersonError("Введите номер учётного документа.");
  }
  const lines = input.lines ?? [];
  if (lines.length === 0) {
    throw new PersonError("Выберите позицию.");
  }
  const docDate = docDay(input.docDate);
  const postingId = randomBytes(16).toString("hex");
  try {
    db.transaction(() => {
      const held = holdingMap(holdings(db, input.personId));
      const requested = new Map<string, { variantId: number; sn: string | null; need: number }>();
      for (const line of lines) {
        const itemType = loadType(db, line.variantId);
        const sn = itemType === "serial" ? (line.sn ?? "").trim() : null;
        const key = `${line.variantId}\n${sn ?? ""}`;
        const current = requested.get(key);
        const need = itemType === "serial" ? 1 : Number(line.qty ?? 0);
        if (current) {
          current.need += need;
        } else {
          requested.set(key, { variantId: line.variantId, sn, need });
        }
      }
      for (const item of requested.values()) {
        const have = held.get(`${item.variantId}\n${item.sn ?? ""}`) ?? 0;
        if (item.sn != null && item.need > 1) {
          throw new PersonError(`S/N «${item.sn}» указан в корзине несколько раз`);
        }
        if (have < item.need) {
          if (item.sn != null) {
            throw new PersonError(`S/N «${item.sn}» не числится за человеком`);
          }
          throw new PersonError(`За человеком числится меньше: требуется сдать ${item.need}, числится ${have}`);
        }
      }
      const insertJournal = db.prepare(
        `INSERT INTO journal(
            date, op_type, variant_id, quantity, factory_sn, manufacture_year,
            unit_id, doc_name, work_order_id, posting_id, doc_date, qty_cat1, qty_cat2
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const line of lines) {
        const itemType = loadType(db, line.variantId);
        if (itemType === "qty") {
          const qty = Number(line.qty ?? 0);
          const have = held.get(`${line.variantId}\n`) ?? 0;
          if (have < qty) {
            throw new PersonError(`За человеком числится меньше: требуется сдать ${qty}, числится ${have}`);
          }
          adjustQty(db, line.variantId, qty, 2);
          const [cat1, cat2] = pairFor(2, qty);
          const info = insertJournal.run(
            stamp(),
            "IN",
            line.variantId,
            qty,
            null,
            null,
            input.unitId,
            docName,
            null,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          const journalId = Number(info.lastInsertRowid);
          journalAudit(db, "JOURNAL_INSERT", journalId, `op=IN variant_id=${line.variantId} doc=${docName}`);
          addPersonIssue(db, input.personId, line.variantId, qty, null, docName, "RETURN", journalId, docDate);
        } else {
          const sn = (line.sn ?? "").trim();
          const have = held.get(`${line.variantId}\n${sn}`) ?? 0;
          if (have < 1) {
            throw new PersonError(`S/N «${sn}» не числится за человеком`);
          }
          if (serialExists(db, line.variantId, sn)) {
            throw new PersonError(`S/N «${sn}» уже на складе`);
          }
          const year = lastSerialYear(db, line.variantId, sn);
          db.prepare(
            "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
          ).run(line.variantId, sn, year, 2);
          const [cat1, cat2] = pairFor(2, 1);
          const info = insertJournal.run(
            stamp(),
            "IN",
            line.variantId,
            1,
            sn,
            year,
            input.unitId,
            docName,
            null,
            postingId,
            docDate,
            cat1,
            cat2,
          );
          const journalId = Number(info.lastInsertRowid);
          journalAudit(db, "JOURNAL_INSERT", journalId, `op=IN variant_id=${line.variantId} doc=${docName}`);
          addPersonIssue(db, input.personId, line.variantId, 1, sn, docName, "RETURN", journalId, docDate);
        }
      }
    })();
  } catch (error) {
    if (error instanceof PersonError) {
      throw error;
    }
    if (error instanceof Database.SqliteError) {
      throw new PersonError(sqlitePhrase(error));
    }
    throw error;
  }
}

const PERSON_KEYS: Record<string, string> = { p1: "П1", p2: "П2", p3: "П3" };

type MoveLine = { fullCode: string; qty?: number; sn?: string };

type PersonStep =
  | { op: "add"; person: PersonInput }
  | { op: "update"; personKey: string; person: PersonInput }
  | { op: "status"; personKey: string; status: string; orderExclude?: string | null }
  | { op: "archive"; personKey: string }
  | { op: "issue"; personKey: string; unitName?: string | null; docName: string; docDate?: string; workOrderNo?: string | null; lines: MoveLine[] }
  | { op: "post"; unitName?: string | null; docName: string; docDate?: string; lines: MoveLine[] }
  | { op: "issueCard"; personKey: string; docName: string; docDate?: string; lines: MoveLine[] }
  | { op: "return"; personKey: string; docName: string; docDate?: string; lines: MoveLine[] };

export type PersonnelCommand = {
  role: "учёт" | "просмотр" | null;
  steps: PersonStep[];
};

function personIdByKey(db: Database.Database, key: string): number {
  const name = PERSON_KEYS[key];
  if (!name) {
    throw new PersonError("Выберите человека.");
  }
  const row = db.prepare("SELECT id FROM personnel WHERE last_name = ? ORDER BY id LIMIT 1").get(name) as
    | { id: number }
    | undefined;
  if (!row) {
    throw new PersonError("Выберите человека.");
  }
  return Number(row.id);
}

function variantIdByCode(db: Database.Database, fullCode: string): number {
  const row = db.prepare("SELECT id FROM variants WHERE full_code = ? ORDER BY id LIMIT 1").get(fullCode) as
    | { id: number }
    | undefined;
  if (!row) {
    throw new PersonError("Выберите позицию.");
  }
  return Number(row.id);
}

function orderIdByNo(db: Database.Database, orderNo: string): number {
  const row = db.prepare("SELECT id FROM work_orders WHERE order_no = ? ORDER BY id LIMIT 1").get(orderNo) as
    | { id: number }
    | undefined;
  if (!row) {
    throw new PersonError("Выберите наряд из списка.");
  }
  return Number(row.id);
}

export function applyPersonnelSteps(db: Database.Database, steps: PersonStep[]): void {
  for (const step of steps) {
    if (step.op === "add") {
      addPerson(db, step.person);
    } else if (step.op === "update") {
      updatePerson(db, personIdByKey(db, step.personKey), step.person);
    } else if (step.op === "status") {
      setPersonStatus(db, personIdByKey(db, step.personKey), step.status, step.orderExclude ?? "");
    } else if (step.op === "archive") {
      archivePerson(db, personIdByKey(db, step.personKey));
    } else if (step.op === "post") {
      const unitId = findUnitId(db, step.unitName);
      postBasket(db, {
        opType: "OUT",
        docName: step.docName,
        docDate: step.docDate ?? "",
        unitId,
        workOrderId: null,
        lines: (step.lines ?? []).map((line) => ({
          variantId: variantIdByCode(db, line.fullCode),
          qty: line.qty,
          sn: line.sn,
        })),
      });
    } else if (step.op === "issue" || step.op === "issueCard" || step.op === "return") {
      const personId = personIdByKey(db, step.personKey);
      const unitId = step.op === "issue" ? findUnitId(db, step.unitName) : unitFromPerson(db, personId);
      const lines = (step.lines ?? []).map((line) => ({
        variantId: variantIdByCode(db, line.fullCode),
        qty: line.qty,
        sn: line.sn,
      }));
      if (step.op === "return") {
        returnFromPerson(db, { personId, docName: step.docName, docDate: step.docDate ?? "", unitId, lines });
      } else {
        const workOrderId = step.op === "issue" && step.workOrderNo ? orderIdByNo(db, step.workOrderNo) : null;
        issueToPerson(db, {
          personId,
          docName: step.docName,
          docDate: step.docDate ?? "",
          unitId,
          workOrderId,
          lines,
        });
      }
    }
  }
}
