import { pbkdf2Sync, timingSafeEqual } from "node:crypto";

const ITERATIONS = 200_000;
const DIGEST = "sha256";
const KEY_BYTES = 32;

/** PBKDF2-HMAC-SHA256, 200000 итераций. Соль - байты из users.salt (hex). */
export function hashPassword(password: string, salt: Buffer): string {
  return pbkdf2Sync(password, salt, ITERATIONS, KEY_BYTES, DIGEST).toString("hex");
}

export function passwordMatches(password: string, saltHex: string, expectedHex: string): boolean {
  let salt: Buffer;
  try {
    if (!/^[0-9a-fA-F]+$/.test(saltHex) || saltHex.length % 2 !== 0) {
      return false;
    }
    salt = Buffer.from(saltHex, "hex");
  } catch {
    return false;
  }
  const digest = hashPassword(password ?? "", salt);
  const actual = Buffer.from(digest, "utf8");
  const expected = Buffer.from(expectedHex, "utf8");
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}
