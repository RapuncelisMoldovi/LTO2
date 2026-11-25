import assert from "node:assert/strict";
import test from "node:test";
import { assertCanWrite, clearSession, currentSession, establishSession, requireSession, SessionError } from "./session";

test("сессия живёт в процессе и закрывает запись без входа и для просмотра", () => {
  clearSession();
  assert.equal(currentSession(), null);
  assert.throws(() => requireSession(), SessionError);
  assert.throws(() => assertCanWrite(), (error: unknown) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /Недостаточно прав/);
    return true;
  });

  establishSession("просмотр");
  assert.equal(requireSession().role, "просмотр");
  assert.throws(() => assertCanWrite(), (error: unknown) => {
    assert.ok(error instanceof SessionError);
    assert.match(error.message, /просмотр/);
    return true;
  });

  establishSession("учёт");
  assert.doesNotThrow(() => assertCanWrite());
  clearSession();
  assert.equal(currentSession(), null);
});
