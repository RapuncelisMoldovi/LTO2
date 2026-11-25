import assert from "node:assert/strict";
import test from "node:test";
import { sortFnRu } from "./data-table-features";

function row(value: string) {
  return { getValue: () => value } as never;
}

test("кириллица сортируется по русскому алфавиту, без учёта регистра", () => {
  const names = ["Яковлев", "арбуз", "Ёлкин", "иванов", "Иванова"];
  const sorted = [...names].sort((left, right) => sortFnRu(row(left), row(right), "name"));
  assert.deepEqual(sorted, ["арбуз", "Ёлкин", "иванов", "Иванова", "Яковлев"]);
});
