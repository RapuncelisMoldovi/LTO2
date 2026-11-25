import assert from "node:assert/strict";
import test from "node:test";
import type { JournalOperation, WorkOrderItemRow } from "../../shared/ipc";
import {
  basketClearingText,
  itemArchiveText,
  normRemovalText,
  personArchiveText,
  reverseOperationText,
  sizeText,
  unitRemovalText,
  variantArchiveText,
  workOrderItemRemovalText,
  workOrderRemovalText,
} from "./confirm-text";

const item: WorkOrderItemRow = {
  id: 7,
  variantId: 11,
  fullCode: "ШТУРМАН-50",
  sizeName: "50",
  itemName: "Штурманский костюм",
  itemType: "qty",
  quantity: 3,
};

const operation: JournalOperation = {
  opType: "OUT",
  docName: "Накладная 12",
  workOrderNo: "Н-003",
  units: 4,
  positions: 2,
  rows: [],
};

test("название размера приводится к понятному виду", () => {
  assert.equal(sizeText("50"), "50");
  assert.equal(sizeText("  "), "Без размера");
  assert.equal(sizeText("uni"), "Без размера");
  assert.equal(sizeText("UNI"), "Без размера");
});

test("подтверждение удаления позиции наряда называет объект и последствие", () => {
  const text = workOrderItemRemovalText(item);
  assert.match(text, /Штурманский костюм/);
  assert.match(text, /50/);
  assert.match(text, /3 шт/);
  assert.match(text, /необратимо/);
});

test("подтверждение удаления наряда объясняет отказ учёта", () => {
  const text = workOrderRemovalText("Н-003");
  assert.match(text, /Н-003/);
  assert.match(text, /безвозвратно/);
  assert.match(text, /отклонено учётом/);
});

test("подтверждение очистки корзины считает позиции и упоминает отсутствие проведения", () => {
  assert.equal(basketClearingText(0), "В корзине нет позиций.");
  const text = basketClearingText(5);
  assert.match(text, /5 поз/);
  assert.match(text, /Проведения не будет/);
});

test("подтверждение архива человека называет последствие", () => {
  const text = personArchiveText("Иванов Иван Иванович");
  assert.match(text, /Иванов Иван Иванович/);
  assert.match(text, /Карточка выдачи сохранится/);
});

test("подтверждения справочников называют объект и последствие", () => {
  assert.match(unitRemovalText("Склад 1"), /Склад 1/);
  assert.match(unitRemovalText("Склад 1"), /отклонено учётом/);
  assert.match(normRemovalText(), /Изделие останется в номенклатуре/);
  assert.match(itemArchiveText("Штурманский костюм"), /Штурманский костюм/);
  assert.match(itemArchiveText("Штурманский костюм"), /Журнал и карточки/);
  assert.match(variantArchiveText("50"), /50/);
  assert.match(variantArchiveText("50"), /Журнал сохранится/);
});

test("подтверждение отмены проводки содержит реквизиты и последствие", () => {
  const text = reverseOperationText(operation);
  assert.match(text, /ВЫДАЧА/);
  assert.match(text, /Накладная 12/);
  assert.match(text, /Н-003/);
  assert.match(text, /4 ед/);
  assert.match(text, /необратимо/);
});

test("подтверждение отмены прихода называет ПРИХОД и списание", () => {
  const text = reverseOperationText({ ...operation, opType: "IN", docName: "  ", workOrderNo: "" });
  assert.match(text, /ПРИХОД/);
  assert.match(text, /документ «—»/);
  assert.match(text, /списаны/);
});

test("тексты подтверждений не спрашивают «Вы уверены?»", () => {
  const all = [
    workOrderRemovalText("Н-003"),
    workOrderItemRemovalText(item),
    basketClearingText(1),
    personArchiveText("Тестов Тест Тестович"),
    unitRemovalText("Склад 1"),
    normRemovalText(),
    itemArchiveText("Изделие"),
    variantArchiveText("50"),
    reverseOperationText(operation),
  ];
  for (const text of all) {
    assert.doesNotMatch(text, /Вы уверены\?/i, text);
    assert.ok(text.trim().length > 0);
  }
});
