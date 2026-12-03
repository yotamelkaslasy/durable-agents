import assert from "node:assert/strict";
import test from "node:test";

import { normalizeReferences, parseSessionMentions } from "./mention.js";

/**
 * Direct unit tests for the local `@session:<id>` mention (PLAN P7, deviation 4).
 * The token shape must match the composer's own session grammar, so a text the
 * composer can produce is parsed here.
 */

const UUID = "00000000-0000-4000-8000-000000000042";

test("both id spellings parse: session-<uuid> and the raw subagent uuid", () => {
  assert.deepEqual(parseSessionMentions(`see @session:session-${UUID} now`), [
    { sessionId: `session-${UUID}`, index: 0 },
  ]);
  assert.deepEqual(parseSessionMentions(`see @session:${UUID} now`), [
    { sessionId: UUID, index: 0 },
  ]);
});

test("mentions keep first-mention order and duplicates", () => {
  assert.deepEqual(parseSessionMentions("@session:a then @session:b and @session:a"), [
    { sessionId: "a", index: 0 },
    { sessionId: "b", index: 1 },
    { sessionId: "a", index: 2 },
  ]);
});

test("plain text and other @ tokens parse nothing", () => {
  assert.deepEqual(parseSessionMentions("no mentions here @src/a.ts @"), []);
  assert.deepEqual(parseSessionMentions("mail me at user@example.com"), []);
});

test("normalization keeps first-mention order, dedupes, and drops self", () => {
  const mentions = parseSessionMentions("@session:a @session:me @session:b @session:a");
  assert.deepEqual(normalizeReferences("me", mentions), [
    { sessionId: "a", index: 0 },
    { sessionId: "b", index: 1 },
  ]);
});

test("the fourth distinct reference is ignored, not rejected", () => {
  const mentions = parseSessionMentions("@session:a @session:b @session:c @session:d @session:e");
  assert.deepEqual(
    normalizeReferences("me", mentions).map((reference) => reference.sessionId),
    ["a", "b", "c"],
  );
});

test("a message citing only itself normalizes to no references", () => {
  assert.deepEqual(normalizeReferences("me", parseSessionMentions("@session:me")), []);
});
