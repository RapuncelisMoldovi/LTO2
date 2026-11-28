import assert from "node:assert/strict";
import test from "node:test";
import {
  JOURNAL_EXPORT_ROW_LIMIT,
  appliedJournalLimit,
  groupJournal,
  journalHint,
  journalLineVisible,
  type JournalRecord,
} from "./journal";

function row(patch: Partial<JournalRecord>): JournalRecord {
  return {
    id: 1,
    date: "2026-11-24 10:00:00",
    docDate: "2024-06-01",
    postingId: "p-1",
    opType: "IN",
    docName: "Приход куртки",
    variantId: 1,
    workOrderId: null,
    workOrderNo: "",
    sizeName: "48",
    fullCode: "4400000048",
    itemName: "Куртка зимняя",
    itemType: "qty",
    quantity: 3,
    qtyCat1: 3,
    qtyCat2: 0,
    factorySn: "",
    manufactureYear: null,
    unitName: "Цех сверки",
    ...patch,
  };
}

test("лимит журнала не поднимается выше 10000", () => {
  assert.equal(appliedJournalLimit(2), 2);
  assert.equal(appliedJournalLimit(100_001), JOURNAL_EXPORT_ROW_LIMIT);
  assert.equal(appliedJournalLimit(0), 1);
});

test("проводка склеивается, серийная строка считается одной единицей", () => {
  const lines = groupJournal([
    row({ id: 1, postingId: "p-1", itemType: "qty", quantity: 3, itemName: "Куртка зимняя" }),
    row({
      id: 2,
      postingId: "p-1",
      itemType: "serial",
      quantity: 1,
      itemName: "Шлем защитный",
      manufactureYear: 2020,
      factorySn: "СН-100",
    }),
    row({ id: 3, postingId: "", docName: "Старая", opType: "OUT", quantity: 1 }),
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].positions, 2);
  assert.equal(lines[0].units, 4);
  assert.equal(lines[0].opText, "Приход");
  assert.equal(lines[0].dateText, "01.06.2024");
  assert.equal(lines[1].key, "row-3");
  assert.equal(lines[1].opText, "Выдача");
});

test("пустая дата документа берётся из даты проведения", () => {
  const lines = groupJournal([row({ docDate: "", date: "2023-12-01 08:00:00" })]);
  assert.equal(lines[0].dateIso, "2023-12-01");
  assert.equal(lines[0].dateText, "01.12.2023");
});

test("поиск журнала находит кириллическое название и год", () => {
  const line = groupJournal([
    row({ itemName: "Куртка зимняя", manufactureYear: 2020 }),
  ])[0];
  assert.equal(journalLineVisible(line, "КУРТ"), true);
  assert.equal(journalLineVisible(line, "2020"), true);
  assert.equal(journalLineVisible(line, "шлем"), false);
});

test("подсказка прямо говорит, что период обрезан", () => {
  const hint = journalHint("2024-06-01", "2024-06-30", 10001, JOURNAL_EXPORT_ROW_LIMIT);
  assert.equal(
    hint,
    "Показан период 01.06.2024 - 30.06.2024. В периоде 10001 строк. На экране 10000 самых новых. Сузьте даты.",
  );
});

test("пустой диапазон не требует поясняющей подписи", () => {
  assert.equal(journalHint(null, null, 3, JOURNAL_EXPORT_ROW_LIMIT), "");
});
