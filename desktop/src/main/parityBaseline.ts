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
 * Проведение и наряды: несколько приходов, серийный номер, смешанная
 * корзина и три наряда - свободный, с выдачей и с проводкой.
 */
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
