import assert from "node:assert/strict";
import test from "node:test";
import { loginKey } from "./loginKey";

/**
 * Эталон - результат str.strip().casefold() из прежней программы.
 * Значения зафиксированы, чтобы тест не зависел от посторонних программ.
 */
const cases: Array<[string, string]> = [
  [" ИВАНОВ ", "иванов"],
  ["VIEW", "view"],
  ["Кладовщик", "кладовщик"],
  ["Ёлкин", "ёлкин"],
  ["  ШТУРМАН  ", "штурман"],
  ["", ""],
];

test("ключ входа совпадает с эталоном", () => {
  for (const [sample, expected] of cases) {
    assert.equal(loginKey(sample), expected, `вход «${sample}»`);
  }
});

test("ключ входа обрезает края и не зависит от регистра", () => {
  assert.equal(loginKey("  ИВАНОВ  "), loginKey("иванов"));
  assert.equal(loginKey("  Иванов  "), loginKey("ИВАНОВ"));
});

test("пустой и отсутствующий вход дают пустой ключ", () => {
  assert.equal(loginKey(""), "");
  assert.equal(loginKey(null), "");
  assert.equal(loginKey(undefined), "");
});
