import assert from "node:assert/strict";
import test from "node:test";
import { isSessionDeleteRefusal, SessionDeleteError, sessionDeleteFailure } from "./errors.js";

function refusal(): Error {
  return Object.assign(
    new Error('cannot delete session "session-1": session "session-2" still writes documents 7'),
    { name: "SessionDeleteBlockedError", code: "SESSION_DELETE_BLOCKED" },
  );
}

test("the store's hard-delete refusal crosses the admin port unchanged", () => {
  const source = refusal();
  assert.equal(isSessionDeleteRefusal(source), true);
  assert.equal(sessionDeleteFailure("session-1", source), source);
});

test("any other storage failure stays the host's generic delete failure", () => {
  const cause = new Error("disk full");
  const failure = sessionDeleteFailure("session-1", cause);
  assert.ok(failure instanceof SessionDeleteError);
  assert.equal(failure.cause, cause);
  assert.match(failure.message, /could not hard-delete session session-1/u);
});

test("the structural guard rejects a lookalike without the stable code", () => {
  const lookalike = Object.assign(new Error("nope"), { name: "SessionDeleteBlockedError" });
  assert.equal(isSessionDeleteRefusal(lookalike), false);
});
