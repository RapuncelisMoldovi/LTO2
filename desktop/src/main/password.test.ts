import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, passwordMatches } from "./password";

/**
 * Эталон - результат Python hashlib.pbkdf2_hmac("sha256", ..., 200000)
 * из database.py. Значение зафиксировано, чтобы тест не зависел от
 * Python в среде.
 */
const saltHex = "00112233445566778899aabbccddeeff";
const expectedHex = "e81cf043e0228ca2a2382685862797e8926259a7a898b567f561755268211afe";

test("PBKDF2 совпадает с hashlib Python", () => {
  const actual = hashPassword("parol-1234", Buffer.from(saltHex, "hex"));
  assert.equal(actual, expectedHex);
});

test("пароль сверяется со своим хэшем и не с чужим", () => {
  assert.equal(passwordMatches("parol-1234", saltHex, expectedHex), true);
  assert.equal(passwordMatches("wrong-pass", saltHex, expectedHex), false);
});

test("битая соль и битый хэш не проходят сверку", () => {
  assert.equal(passwordMatches("parol-1234", "zz", expectedHex), false);
  assert.equal(passwordMatches("parol-1234", "", expectedHex), false);
  assert.equal(passwordMatches("parol-1234", saltHex, "не hex"), false);
  assert.equal(passwordMatches("parol-1234", saltHex, expectedHex.slice(0, 16)), false);
});
