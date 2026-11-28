import assert from "node:assert/strict";
import test from "node:test";
import { lowerText } from "./lowerText";

test("кириллица переводится в нижний регистр", () => {
  assert.equal(lowerText("Склад"), "склад");
  assert.equal(lowerText(null), "");
  assert.equal(lowerText(Buffer.from("Журнал", "utf8")), "журнал");
});
