import assert from "node:assert/strict";
import test from "node:test";
import { pyLower } from "./pyLower";

test("кириллица переводится в нижний регистр как py_lower", () => {
  assert.equal(pyLower("Склад"), "склад");
  assert.equal(pyLower(null), "");
  assert.equal(pyLower(Buffer.from("Журнал", "utf8")), "журнал");
});
