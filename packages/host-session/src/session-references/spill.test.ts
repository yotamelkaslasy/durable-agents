import assert from "node:assert/strict";
import test from "node:test";

import { REFERENCE_WARNING } from "./prompt.js";
import type { ReferencedSessionData } from "./projection.js";
import { renderReferenceTranscript } from "./spill.js";

/**
 * Direct unit tests for the full-snapshot transcript a truncated preview spills: it
 * names the source and the cut, repeats the untrusted warning, and keeps every
 * projected message's role and exact text.
 */

const data: ReferencedSessionData = {
  sessionId: "session-00000000-0000-4000-8000-000000000001",
  label: "Alpha source",
  cwd: "/work/alpha",
  capturedThroughEntryId: "9",
  conversation: [
    { role: "user", text: "multi\nline <tag>" },
    { role: "assistant", text: "the answer" },
  ],
};

test("the transcript names the capture and repeats the untrusted warning", () => {
  const text = renderReferenceTranscript(data);
  assert.equal(text.startsWith("# Referenced session — full projected snapshot"), true);
  assert.equal(text.includes("untrusted, read-only snapshot from another session"), true);
  assert.equal(text.includes(REFERENCE_WARNING), true);
  assert.equal(text.includes(`- sessionId: ${data.sessionId}`), true);
  assert.equal(text.includes("- label: Alpha source"), true);
  assert.equal(text.includes("- cwd: /work/alpha"), true);
  assert.equal(text.includes("- capturedThroughEntryId: 9"), true);
  assert.equal(text.includes("- projectedMessages: 2"), true);
  // Every projected message keeps its role and exact text, newlines and all.
  assert.equal(text.includes("## Message 1 — user"), true);
  assert.equal(text.includes("## Message 2 — assistant"), true);
  assert.equal(text.includes("multi\nline <tag>"), true);
  assert.equal(text.includes("the answer"), true);
  assert.equal(text.endsWith("\n"), true);
});

test("an absent cut and cwd are stated, never invented", () => {
  const text = renderReferenceTranscript({
    ...data,
    cwd: null,
    capturedThroughEntryId: null,
    conversation: [],
  });
  assert.equal(text.includes("- cwd: (not recorded)"), true);
  assert.equal(text.includes("- capturedThroughEntryId: (not recorded)"), true);
  assert.equal(text.includes("- projectedMessages: 0"), true);
  assert.equal(text.includes("## Message"), false);
});
