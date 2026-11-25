import type Database from "better-sqlite3";
import { addUnit, saveUnitClimate, setSupplyNorm } from "./directory";
import { addItem, addVariant } from "./nomenclature";
import {
  addPerson,
  archivePerson,
  issueToPerson,
  returnFromPerson,
  setPersonStatus,
  type PersonInput,
} from "./personnel";
import { addWorkOrder, addWorkOrderItem, postBasket } from "./posting";

/**
 * Подготовка баз для сверки.
 *
 * Набор данных повторяет прежнюю сверку с Python: те же изделия, те же
 * проводки, те же наряды, те же люди. Снимок состояния должен совпасть
 * с эталоном, который сняла прежняя программа.
 */

const UNIT = "Цех сверки";

/** Отметка времени в формате прежней программы. */
function stamp(): string {
  const date = new Date();
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())} ${part(date.getHours())}:${part(date.getMinutes())}:${part(date.getSeconds())}`;
}

/**
 * Запись в журнал аудита. Формат тот же, что у прежней программы.
 */
function audit(db: Database.Database, action: string, entityId: number, details: string): void {
  db.prepare(
    "INSERT INTO audit_log(ts, action, entity_type, entity_id, details, actor) VALUES (?, ?, ?, ?, ?, '')",
  ).run(stamp(), action, "personnel", entityId, details);
}

export function makeItem(
  db: Database.Database,
  name: string,
  code: string,
  itemType: "qty" | "serial",
): { itemId: number; variantId: number } {
  const itemId = addItem(db, name, code, "шт", itemType, "лётное снаряжение");
  const variantId = addVariant(db, itemId, "Без размера", code, itemType);
  return { itemId, variantId };
}

function post(
  db: Database.Database,
  variantId: number,
  qty: number,
  opType: "IN" | "OUT",
  unitId: number,
  docName: string,
  docDate = "2024-06-01",
  workOrderId: number | null = null,
  category: 1 | 2 = 1,
): void {
  postBasket(db, {
    opType,
    docName,
    docDate,
    unitId,
    workOrderId,
    lines: [{ variantId, qty, category }],
  });
}

function person(lastName: string, subdivision: string, supplyNorm = "44"): PersonInput {
  return {
    rank: "р",
    lastName,
    firstName: "Н",
    patronymic: "О",
    subdivision,
    supplyNorm,
    orderEnroll: "1",
    orderExclude: "",
    certificate: "",
    height: null,
    neck: null,
    chest: null,
    headwear: "",
    footwear: "",
    clothingSize: "",
  };
}

/**
 * Номенклатура: пустое изделие, изделие с остатком, изделие с историей,
 * изделие с размерами и занятый номер.
 */
export function nomenclatureBaseline(db: Database.Database): void {
  const unitId = addUnit(db, UNIT);
  const plain = makeItem(db, "Пустая куртка", "4400000201", "qty");
  const orderId = addWorkOrder(db, "НР-1", unitId, "");
  addWorkOrderItem(db, orderId, plain.variantId, 1);

  const stock = makeItem(db, "Складская куртка", "4400000202", "qty");
  post(db, stock.variantId, 2, "IN", unitId, "Приход остатка");

  const history = makeItem(db, "Журнальная куртка", "4400000203", "qty");
  post(db, history.variantId, 1, "IN", unitId, "Приход журнала");
  post(db, history.variantId, 1, "OUT", unitId, "Расход журнала", "2024-06-02");

  const row = makeItem(db, "Ряд размеров", "4400000204", "qty");
  const sized = addVariant(db, row.itemId, "48", "4400000248", "qty");
  post(db, sized, 1, "IN", unitId, "Приход размера");
  post(db, sized, 1, "OUT", unitId, "Расход размера", "2024-06-02");

  makeItem(db, "Занятый номер", "4400000205", "qty");
}

/** Справочники: изделие нормы, подразделение с проводкой и норма 45. */
export function directoryBaseline(db: Database.Database): void {
  const { itemId, variantId } = makeItem(db, "Куртка нормы", "4400000401", "qty");
  const unitId = addUnit(db, "Цех журнала");
  post(db, variantId, 1, "IN", unitId, "Приход цеха");
  setSupplyNorm(db, "45", itemId, "умеренный", 2, 3);
}

/**
 * Отмена проводки: разные виды проводок, старые строки без идентификатора
 * проводки, серийные номера и наряд.
 */
export function reverseBaseline(db: Database.Database): void {
  const unitId = addUnit(db, "Цех отмены");
  const qtyA = makeItem(db, "Приход общий А", "4400000501", "qty");
  const qtyB = makeItem(db, "Приход общий Б", "4400000502", "qty");
  const qtySplit = makeItem(db, "Расход с долями", "4400000503", "qty");
  const qtyOld = makeItem(db, "Старый расход", "4400000504", "qty");
  const qtyPerson = makeItem(db, "Старый приход", "4400000505", "qty");
  const snOut = makeItem(db, "Серийный расход", "4400000506", "serial");
  const snCat2 = makeItem(db, "Серийный б у", "4400000507", "serial");
  const snIn = makeItem(db, "Серийный приход", "4400000508", "serial");
  const snAlready = makeItem(db, "Серийный повтор", "4400000509", "serial");
  const qtyMix = makeItem(db, "Смешанное количество", "4400000510", "qty");
  const snMix = makeItem(db, "Смешанный номер", "4400000511", "serial");
  const qtyNone = makeItem(db, "Пустой остаток", "4400000512", "qty");
  const qtyOrder = makeItem(db, "Нарядная куртка", "4400000513", "qty");
  const qtyOldA = makeItem(db, "Строка без проводки", "4400000514", "qty");
  const qtyOldB = makeItem(db, "Сосед без проводки", "4400000515", "qty");

  const mark = (token: string): void => {
    const row = db.prepare("SELECT posting_id FROM journal ORDER BY id DESC LIMIT 1").get() as
      | { posting_id: string }
      | undefined;
    if (row) {
      db.prepare("UPDATE journal SET posting_id = ? WHERE posting_id = ?").run(token, row.posting_id);
    }
  };

  const postMarked = (
    variantId: number,
    qty: number,
    opType: "IN" | "OUT",
    docName: string,
    token: string,
    category: 1 | 2 = 1,
  ): void => {
    post(db, variantId, qty, opType, unitId, docName, "2024-06-01", null, category);
    mark(token);
  };

  postMarked(qtyA.variantId, 2, "IN", "Д-ОБЩ", "p-in-a");
  postMarked(qtyB.variantId, 4, "IN", "Д-ОБЩ", "p-in-b");
  postMarked(qtySplit.variantId, 2, "IN", "Д-ДОЛИ-1", "p-split-in1");
  postMarked(qtySplit.variantId, 2, "IN", "Д-ДОЛИ-2", "p-split-in2", 2);
  postMarked(qtySplit.variantId, 3, "OUT", "Д-ДОЛИ", "p-out-split");
  postMarked(qtyOld.variantId, 5, "IN", "Д-СТАРЫЙ-П", "p-old-in");
  postMarked(qtyOld.variantId, 3, "OUT", "Д-СТАРЫЙ", "p-out-old");
  db.prepare(
    "UPDATE journal SET qty_cat1 = NULL, qty_cat2 = NULL WHERE posting_id = ? AND op_type = 'OUT'",
  ).run("p-out-old");
  postMarked(qtyPerson.variantId, 2, "IN", "Д-ЛС", "p-in-person", 2);
  db.prepare("UPDATE journal SET qty_cat1 = NULL, qty_cat2 = NULL WHERE posting_id = ?").run(
    "p-in-person",
  );
  const personRow = db
    .prepare("SELECT id, variant_id FROM journal WHERE posting_id = ?")
    .get("p-in-person") as { id: number; variant_id: number };
  // Прежняя программа добавляла запись без проверки обязательных полей:
  // проверка жила в форме, а не в учёте. В сверке нужна именно такая запись.
  const personId = Number(
    db
      .prepare(
        `INSERT INTO personnel (
            rank, last_name, first_name, patronymic, subdivision, supply_norm,
            order_enroll, order_exclude, certificate,
            height, neck, chest, headwear, footwear, clothing_size,
            status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "",
        "Сверка",
        "Отмена",
        "",
        "",
        "44",
        "",
        "",
        "",
        null,
        null,
        null,
        "",
        "",
        "",
        "active",
        stamp(),
      ).lastInsertRowid,
  );
  audit(db, "PERSON_INSERT", personId, "Сверка norm=44");
  db.prepare(
    `INSERT INTO person_issues(
        person_id, variant_id, qty, factory_sn, issue_date, doc_name, op_type, journal_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(personId, personRow.variant_id, 2, null, "2024-06-01", "Д-ЛС", "RETURN", personRow.id);

  const postSerial = (
    variantId: number,
    sn: string,
    opType: "IN" | "OUT",
    docName: string,
    token: string,
    manufactureYear: number | null = null,
    category: 1 | 2 = 1,
  ): void => {
    postBasket(db, {
      opType,
      docName,
      docDate: "2024-06-01",
      unitId,
      workOrderId: null,
      lines: [{ variantId, qty: 1, sn, category, manufactureYear }],
    });
    mark(token);
  };

  postSerial(snOut.variantId, "СН-ВЫД", "IN", "Д-СН-П", "p-sn-out-in", 2020);
  postSerial(snOut.variantId, "СН-ВЫД", "OUT", "Д-СН", "p-sn-out");
  postSerial(snCat2.variantId, "СН-БУ", "IN", "Д-БУ-П", "p-sn-cat2-in", 2018, 2);
  postSerial(snCat2.variantId, "СН-БУ", "OUT", "Д-БУ", "p-sn-cat2");
  postSerial(snIn.variantId, "СН-ПРИХ", "IN", "Д-ПРИХ", "p-sn-in", 2022);
  postSerial(snAlready.variantId, "СН-УЖЕ", "IN", "Д-УЖЕ-П", "p-sn-already-in", 2019);
  postSerial(snAlready.variantId, "СН-УЖЕ", "OUT", "Д-УЖЕ", "p-sn-already");
  db.prepare(
    "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
  ).run(snAlready.variantId, "СН-УЖЕ", 2019, 1);

  // Проводка со смешанным составом, у которой снос не найден.
  postBasket(db, {
    opType: "IN",
    docName: "Д-НЕТ",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [
      { variantId: qtyMix.variantId, qty: 1, category: 1 },
      { variantId: snMix.variantId, qty: 1, sn: "СН-НЕТ", category: 1, manufactureYear: 2021 },
    ],
  });
  mark("p-sn-missing");
  db.prepare("DELETE FROM stock_serial WHERE variant_id = ? AND factory_sn = ?").run(
    snMix.variantId,
    "СН-НЕТ",
  );

  postMarked(qtyNone.variantId, 3, "IN", "Д-ПУСТО", "p-no-stock");
  db.prepare("DELETE FROM stock_qty WHERE variant_id = ?").run(qtyNone.variantId);

  const orderId = addWorkOrder(db, "НР-ОТМ", unitId, "");
  addWorkOrderItem(db, orderId, qtyOrder.variantId, 2);
  postMarked(qtyOrder.variantId, 2, "IN", "Д-НАР-П", "p-wo-in");
  postBasket(db, {
    opType: "OUT",
    docName: "Д-НАР",
    docDate: "2024-06-01",
    unitId,
    workOrderId: orderId,
    lines: [{ variantId: qtyOrder.variantId, qty: 2, category: 1 }],
  });
  mark("p-wo");

  postMarked(qtyOldA.variantId, 1, "IN", "Д-ПУСТО-1", "p-legacy-a");
  postMarked(qtyOldB.variantId, 1, "IN", "Д-ПУСТО-2", "p-legacy-b");
  db.prepare("UPDATE journal SET posting_id = '' WHERE posting_id IN ('p-legacy-a', 'p-legacy-b')").run();
}

/**
 * Личный состав: выдача, сдача, архив и наряд.
 */
export function personnelBaseline(db: Database.Database): void {
  const unitId = addUnit(db, "Цех состава");
  const qtySplit = makeItem(db, "Доли выдачи", "4400000701", "qty");
  const qtyHold = makeItem(db, "Остаток на руках", "4400000702", "qty");
  const snItem = makeItem(db, "Серийный человек", "4400000703", "serial");
  const snStock = makeItem(db, "Серийный склад", "4400000704", "serial");
  const qtyShort = makeItem(db, "Мало на складе", "4400000705", "qty");
  const qtyOrder = makeItem(db, "Наряд человеку", "4400000706", "qty");

  post(db, qtySplit.variantId, 5, "IN", unitId, "Д-Д1");
  post(db, qtySplit.variantId, 3, "IN", unitId, "Д-Д2", "2024-06-01", null, 2);
  post(db, qtyHold.variantId, 10, "IN", unitId, "Д-Р");
  post(db, qtyShort.variantId, 1, "IN", unitId, "Д-М");
  post(db, qtyOrder.variantId, 2, "IN", unitId, "Д-Н");
  postBasket(db, {
    opType: "IN",
    docName: "Д-С",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [
      { variantId: snItem.variantId, qty: 1, sn: "СН-ГОД", category: 1, manufactureYear: 2019 },
      { variantId: snItem.variantId, qty: 1, sn: "СН-СКЛ", category: 1, manufactureYear: 2018 },
    ],
  });
  postBasket(db, {
    opType: "IN",
    docName: "Д-НВ",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [{ variantId: snStock.variantId, qty: 1, sn: "СН-НОВ", category: 1, manufactureYear: 2021 }],
  });

  // Прежняя программа добавляла запись без проверки обязательных полей:
  // проверка жила в форме, а не в учёте. В сверке нужны именно такие записи.
  const addHuman = (lastName: string, subdivision: string): number => {
    const info = db
      .prepare(
        `INSERT INTO personnel (
            rank, last_name, first_name, patronymic, subdivision, supply_norm,
            order_enroll, order_exclude, certificate,
            height, neck, chest, headwear, footwear, clothing_size,
            status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "р",
        lastName,
        "Н",
        "О",
        subdivision,
        "44",
        "1",
        "",
        "",
        null,
        null,
        null,
        "",
        "",
        "",
        "active",
        stamp(),
      );
    const personId = Number(info.lastInsertRowid);
    audit(db, "PERSON_INSERT", personId, `${lastName} norm=44`);
    return personId;
  };

  const personId = addHuman("П1", "Цех состава");
  addHuman("П2", "Цех состава");
  addHuman("П3", "Вне списка");

  issueToPerson(db, {
    personId,
    docName: "Д-РУК",
    docDate: "2024-06-01",
    unitId,
    lines: [{ variantId: qtyHold.variantId, qty: 5 }],
  });
  issueToPerson(db, {
    personId,
    docName: "Д-СН",
    docDate: "2024-06-01",
    unitId,
    lines: [
      { variantId: snItem.variantId, qty: 1, sn: "СН-ГОД" },
      { variantId: snItem.variantId, qty: 1, sn: "СН-СКЛ" },
    ],
  });
  db.prepare(
    "INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)",
  ).run(snItem.variantId, "СН-СКЛ", 2018, 1);

  const orderId = addWorkOrder(db, "НР-ЛС", unitId, "");
  addWorkOrderItem(db, orderId, qtyOrder.variantId, 2);
}

/**
 * Сводная карточка: нормы, остатки, выдача и сдача с разными датами.
 */
export function summaryBaseline(db: Database.Database): void {
  saveUnitClimate(db, "умеренный");
  const unitId = addUnit(db, "Цех сводной");
  const itemA = makeItem(db, "Куртка сводной", "4400000801", "qty");
  const itemB = makeItem(db, "Брюки сводной", "4400000802", "qty");
  const itemC = makeItem(db, "Вне нормы", "4400000803", "qty");
  const itemE = makeItem(db, "Край срока", "4400000804", "qty");

  setSupplyNorm(db, "44", itemA.itemId, "умеренный", 1, 1);
  setSupplyNorm(db, "44", itemA.itemId, "холодный", 7, 1);
  setSupplyNorm(db, "44", itemB.itemId, "умеренный", 2, 1.5);
  setSupplyNorm(db, "44", itemE.itemId, "умеренный", 1, 1 + 1 / 12);
  setSupplyNorm(db, "45", itemA.itemId, "умеренный", 3, 1);

  post(db, itemA.variantId, 4, "IN", unitId, "Д-СВ", "2000-01-15");
  post(db, itemB.variantId, 2, "IN", unitId, "Д-СВ", "2000-01-15");
  post(db, itemC.variantId, 2, "IN", unitId, "Д-СВ", "2000-01-15");
  post(db, itemE.variantId, 2, "IN", unitId, "Д-СВ", "2000-01-15");

  const addHuman = (lastName: string, subdivision: string, supplyNorm: string): number => {
    const info = db
      .prepare(
        `INSERT INTO personnel (
            rank, last_name, first_name, patronymic, subdivision, supply_norm,
            order_enroll, order_exclude, certificate,
            height, neck, chest, headwear, footwear, clothing_size,
            status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "р",
        lastName,
        "Н",
        "О",
        subdivision,
        supplyNorm,
        "1",
        "",
        "",
        null,
        null,
        null,
        "",
        "",
        "",
        "active",
        stamp(),
      );
    const personId = Number(info.lastInsertRowid);
    audit(db, "PERSON_INSERT", personId, `${lastName} norm=${supplyNorm}`);
    return personId;
  };

  const first = addHuman("П1", "Цех-1", "44");
  const second = addHuman("П2", "Цех-2", "44");
  const excluded = addHuman("П3", "Цех-1", "44");
  const archived = addHuman("П4", "Цех-1", "44");
  addHuman("П5", "Цех-1", "45");

  issueToPerson(db, {
    personId: first,
    docName: "Д-1",
    docDate: "2000-01-15",
    unitId,
    lines: [{ variantId: itemA.variantId, qty: 2 }],
  });
  returnFromPerson(db, {
    personId: first,
    docName: "Д-2",
    docDate: "2001-01-01",
    unitId,
    lines: [{ variantId: itemA.variantId, qty: 1 }],
  });
  issueToPerson(db, {
    personId: first,
    docName: "Д-3",
    docDate: "2090-01-01",
    unitId,
    lines: [{ variantId: itemB.variantId, qty: 1 }],
  });
  issueToPerson(db, {
    personId: first,
    docName: "Д-4",
    docDate: "2000-01-15",
    unitId,
    lines: [{ variantId: itemC.variantId, qty: 1 }],
  });
  issueToPerson(db, {
    personId: second,
    docName: "Д-5",
    docDate: "2020-01-31",
    unitId,
    lines: [{ variantId: itemE.variantId, qty: 1 }],
  });
  issueToPerson(db, {
    personId: excluded,
    docName: "Д-6",
    docDate: "2000-01-15",
    unitId,
    lines: [{ variantId: itemA.variantId, qty: 1 }],
  });
  setPersonStatus(db, excluded, "excluded", "1");
  archivePerson(db, archived);
}

/**
 * Выгрузки: два подразделения, количественное и серийное имущество, наряд
 * и документ, название которого начинается со знака равенства.
 */
export function exportBaseline(db: Database.Database): void {
  const unitA = addUnit(db, "Цех-А");
  const unitB = addUnit(db, "Цех-Б");
  const qty = makeItem(db, "Куртка выгрузки", "4400000901", "qty");
  const serial = makeItem(db, "Шлем выгрузки", "4400000902", "serial");
  const orderId = addWorkOrder(db, "НР-1", unitA, "");

  postBasket(db, {
    opType: "IN",
    docName: "Д-1",
    docDate: "2024-06-01",
    unitId: unitA,
    workOrderId: orderId,
    lines: [{ variantId: qty.variantId, qty: 4, category: 1 }],
  });
  postBasket(db, {
    opType: "OUT",
    docName: "Д-3",
    docDate: "2024-06-03",
    unitId: unitB,
    workOrderId: null,
    lines: [{ variantId: qty.variantId, qty: 1, category: 1 }],
  });
  postBasket(db, {
    opType: "OUT",
    docName: "Д-старый",
    docDate: "2023-01-15",
    unitId: unitA,
    workOrderId: null,
    lines: [{ variantId: qty.variantId, qty: 1, category: 1 }],
  });

  // Название документа со знаком равенства: в выгрузке это должно остаться
  // текстом, а не стать формулой.
  db.prepare(
    `INSERT INTO journal (
        date, op_type, variant_id, quantity, factory_sn, manufacture_year,
        unit_id, doc_name, posting_id, doc_date
     ) VALUES (?, 'OUT', ?, NULL, 'СН-1', 2019, ?, '=1+1', 'p-serial', '2024-06-02')`,
  ).run("2024-06-02 12:00:00", serial.variantId, unitA);
}

/**
 * Остатки: изделия с остатком, без остатка, с названием-формулой и
 * архивное. С остатком или без - зависит от сценария.
 */
export function stockBaseline(db: Database.Database, withStock: boolean): void {
  const qty = makeItem(db, "Куртка склада", "4400000801", "qty");
  const serial = makeItem(db, "Шлем склада", "4400000802", "serial");
  makeItem(db, "Пустой склад", "4400000803", "qty");
  makeItem(db, "=1+1", "4400000804", "qty");
  makeItem(db, "Архив склада", "4400000805", "qty");
  if (!withStock) {
    return;
  }
  db.prepare("UPDATE stock_qty SET quantity = 4 WHERE variant_id = ? AND category = 1").run(
    qty.variantId,
  );
  db.prepare(
    `INSERT INTO stock_serial(variant_id, factory_sn, manufacture_year, category) VALUES (?, ?, ?, ?)`,
  ).run(serial.variantId, "СН-СКЛ", 2019, 1);
}

/**
 * Выгрузка за пределом лимита: строк на одну больше, чем допускает выгрузка.
 */
export function exportLimitBaseline(db: Database.Database, rowLimit: number): void {
  const unitId = addUnit(db, "Цех-лимит");
  const item = makeItem(db, "Строка лимита", "4400000903", "qty");
  const insert = db.prepare(
    `INSERT INTO journal (
        date, op_type, variant_id, quantity, unit_id, doc_name, posting_id, doc_date, qty_cat1, qty_cat2
     ) VALUES (?, 'IN', ?, 1, ?, ?, 'batch', ?, 1, 0)`,
  );
  const start = Date.UTC(2020, 0, 1);
  db.transaction(() => {
    for (let index = 0; index <= rowLimit; index += 1) {
      const day = new Date(start + index * 86_400_000).toISOString().slice(0, 10);
      insert.run(`${day} 08:00:00`, item.variantId, unitId, `D${index}`, day);
    }
  })();
}

/**
 * Карточки учёта: люди с выдачей, сдачей, исключённый и архивный.
 * Вид задаёт, какие карточки попадут в выгрузку.
 */
export function cardsBaseline(db: Database.Database, kind: "full" | "plain" | "archived"): void {
  const card = (lastName: string, norm: string, status: "active" | "excluded"): number => {
    const marked = lastName.endsWith("А");
    const info = db
      .prepare(
        `INSERT INTO personnel (
            rank, last_name, first_name, patronymic, subdivision, supply_norm,
            order_enroll, order_exclude, certificate,
            height, neck, chest, headwear, footwear, clothing_size,
            status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "ряд",
        lastName,
        "Имя",
        "Отч",
        "Цех",
        norm,
        "пр-1",
        status === "active" ? "" : "пр-иск",
        marked ? "справка-1" : "",
        marked ? 180 : null,
        null,
        marked ? 96 : null,
        "",
        marked ? "42" : "",
        "",
        status,
        stamp(),
      );
    const personId = Number(info.lastInsertRowid);
    audit(db, "PERSON_INSERT", personId, `${lastName} norm=${norm}`);
    return personId;
  };

  if (kind === "archived") {
    const archived = card("Карта-Г", "44", "active");
    db.prepare("UPDATE personnel SET archived = 1 WHERE id = ?").run(archived);
    return;
  }
  if (kind === "plain") {
    card("Карта-П", "44", "active");
    return;
  }

  const unitId = addUnit(db, "Цех-карт");
  const qty = makeItem(db, "Куртка карты", "4400000701", "qty");
  const serial = makeItem(db, "Шлем карты", "4400000702", "serial");
  post(db, qty.variantId, 4, "IN", unitId, "Д-П", "2024-06-01");
  postBasket(db, {
    opType: "IN",
    docName: "Д-С",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [{ variantId: serial.variantId, qty: 1, sn: "СН-К1", category: 1, manufactureYear: 2019 }],
  });

  const first = card("Карта-А", "44", "active");
  card("Карта-Б", "45", "active");
  card("Карта-В", "44", "excluded");
  const archived = card("Карта-Г", "44", "active");

  issueToPerson(db, {
    personId: first,
    docName: "Д-К",
    docDate: "2024-06-02",
    unitId,
    lines: [{ variantId: qty.variantId, qty: 2 }],
  });
  issueToPerson(db, {
    personId: first,
    docName: "Д-СН",
    docDate: "2024-06-02",
    unitId,
    lines: [{ variantId: serial.variantId, qty: 1, sn: "СН-К1" }],
  });
  returnFromPerson(db, {
    personId: first,
    docName: "Д-СД",
    docDate: "2024-06-03",
    unitId,
    lines: [{ variantId: qty.variantId, qty: 1 }],
  });
  returnFromPerson(db, {
    personId: first,
    docName: "Д-СД2",
    docDate: "2024-06-03",
    unitId,
    lines: [{ variantId: serial.variantId, qty: 1, sn: "СН-К1" }],
  });
  db.prepare("UPDATE personnel SET archived = 1 WHERE id = ?").run(archived);
}

/**
 * База для сверки импорта номенклатуры: одно изделие, номер которого
 * встречается в тестовых книгах.
 */
export function importBaseline(db: Database.Database): void {
  const item = makeItem(db, "Запас", "4400000601", "qty");
  db.prepare(
    "INSERT INTO variants(item_id, size_name, full_code) VALUES (?, 'Без размера', '4400000601')",
  ).run(item.itemId);
}

/** База для сверки импорта серийных остатков. */
export function stockImportBaseline(db: Database.Database): { unitId: number; docName: string } {
  const unitId = addUnit(db, "Цех");
  const serial = makeItem(db, "Куртка", "1000000001", "serial");
  db.prepare(
    "INSERT INTO variants(item_id, size_name, full_code) VALUES (?, 'без размера', '1000000001')",
  ).run(serial.itemId);
  const qty = makeItem(db, "Ведро", "1000000002", "qty");
  db.prepare(
    "INSERT INTO variants(item_id, size_name, full_code) VALUES (?, 'без размера', '1000000002')",
  ).run(qty.itemId);
  return { unitId, docName: "Импорт остатков" };
}

export function postingBaseline(db: Database.Database): void {
  const unitId = addUnit(db, "Цех проведения");
  const main = makeItem(db, "Приход общий", "4400000601", "qty");
  const short = makeItem(db, "Короткий остаток", "4400000602", "qty");
  const serial = makeItem(db, "Серийный основной", "4400000603", "serial");
  makeItem(db, "Серийный пустой", "4400000604", "serial");
  const mix = makeItem(db, "Смешанная корзина", "4400000605", "qty");
  const order = makeItem(db, "Нарядная выдача", "4400000606", "qty");
  const split = makeItem(db, "Расход по долям", "4400000607", "qty");

  post(db, main.variantId, 5, "IN", unitId, "Д-ОСНОВА-1");
  post(db, main.variantId, 3, "IN", unitId, "Д-ОСНОВА-2", "2024-06-01", null, 2);
  post(db, short.variantId, 1, "IN", unitId, "Д-МАЛО-П");
  postBasket(db, {
    opType: "IN",
    docName: "Д-ПАРА",
    docDate: "2024-06-01",
    unitId,
    workOrderId: null,
    lines: [{ variantId: serial.variantId, qty: 1, sn: "СН-ПАРА", category: 1, manufactureYear: 2019 }],
  });
  post(db, mix.variantId, 4, "IN", unitId, "Д-СМЕСЬ");
  post(db, order.variantId, 2, "IN", unitId, "Д-НАР-П");
  post(db, split.variantId, 5, "IN", unitId, "Д-ДОЛИ-1");
  post(db, split.variantId, 3, "IN", unitId, "Д-ДОЛИ-2", "2024-06-01", null, 2);

  const free = addWorkOrder(db, "НР-СВОБ", unitId, "свободный");
  addWorkOrderItem(db, free, main.variantId, 1);
  const issue = addWorkOrder(db, "НР-ВЫД", unitId, "выдача");
  addWorkOrderItem(db, issue, order.variantId, 2);
  const linked = addWorkOrder(db, "НР-ЖУРН", unitId, "журнал");
  addWorkOrderItem(db, linked, main.variantId, 1);
  post(db, main.variantId, 1, "IN", unitId, "Д-ЖУРН", "2024-06-01", linked);
  addWorkOrder(db, "НР-ПРАВ", unitId, "правка");
}
