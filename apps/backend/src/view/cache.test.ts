import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { MemoryStorage, type ConversationId, type SubmissionId } from "@earendil-works/pi-durable";
import { DEFAULT_FILE_REFERENCE_SETTINGS } from "@durable-agents/contracts";
import type { SessionRuntime } from "@durable-agents/host-session";
import { createViewCache } from "./cache.js";

const ID = 1 as ConversationId;
const OTHER = 2 as ConversationId;
const RECEIPT = { requestId: "request-1", submissionId: "42" };

function fixture(t: TestContext) {
  let reads = 0;
  const cache = createViewCache({
    runtime: {
      snapshot: async () => {
        reads += 1;
      },
    } as unknown as SessionRuntime,
    context: BACKGROUND_CONTEXT,
    storage: new MemoryStorage(),
    readCommandRows: async () => [],
    plan: { view: async () => ({ enabled: false }) },
    goal: { view: async () => undefined },
    defaultPermission: () => "auto",
    planWaitAlive: () => false,
    dataDir: "/unused-data",
    fileReferences: DEFAULT_FILE_REFERENCE_SETTINGS,
  });
  t.after(() => cache.dispose());
  return { cache, reads: () => reads };
}

for (const phase of ["queued", "placed"] as const) {
  test(`${phase} owns a receipt without a document or frame read`, (t) => {
    const { cache, reads } = fixture(t);
    assert.equal(cache.facts(ID).submission, undefined);
    cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
    cache.noteSubmitAdmission(ID, { phase, ...RECEIPT });
    assert.deepEqual(cache.facts(ID).submission, RECEIPT);
    assert.deepEqual(cache.facts(ID).submission, RECEIPT);
    assert.equal(cache.facts(OTHER).submission, undefined);
    assert.equal(cache.isHostRun(ID, [42 as SubmissionId]), phase === "placed");
    assert.equal(reads(), 0);
  });
}

test("interleaved admitting clears only its own receipt and refused stores nothing", (t) => {
  const { cache } = fixture(t);
  cache.rememberSubmission(ID, RECEIPT);
  cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: "request-2" });
  assert.deepEqual(cache.facts(ID).submission, RECEIPT);
  cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
  assert.equal(cache.facts(ID).submission, undefined);
  const newer = { requestId: "request-2", submissionId: "43" };
  cache.noteSubmitAdmission(ID, { phase: "queued", ...newer });
  cache.noteSubmitAdmission(ID, { phase: "refused" });
  assert.deepEqual(cache.facts(ID).submission, newer);
  assert.equal(cache.isHostRun(ID, []), false);
  cache.noteSubmitAdmission(OTHER, { phase: "refused" });
  assert.equal(cache.facts(OTHER).submission, undefined);
});

test("an open seed cannot overtake live admission or resurrect a cleared matching receipt", (t) => {
  const { cache } = fixture(t);
  const observed = cache.submissionWrites(ID);
  cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
  cache.noteSubmitAdmission(ID, { phase: "queued", ...RECEIPT });
  cache.rememberSubmission(ID, { requestId: "old", submissionId: "41" }, observed);
  assert.deepEqual(cache.facts(ID).submission, RECEIPT);
  const retryObserved = cache.submissionWrites(ID);
  cache.noteSubmitAdmission(ID, { phase: "admitting", requestId: RECEIPT.requestId });
  cache.rememberSubmission(ID, RECEIPT, retryObserved);
  assert.equal(cache.facts(ID).submission, undefined);
});

test("a seed without a keyed input clears an older memo and settlement keeps the receipt", (t) => {
  const { cache, reads } = fixture(t);
  cache.rememberSubmission(ID, RECEIPT, cache.submissionWrites(ID));
  cache.noteRunStarted(ID, 123);
  cache.noteRunSettled(ID, 123);
  assert.deepEqual(cache.facts(ID).submission, RECEIPT);
  cache.rememberSubmission(ID, undefined, cache.submissionWrites(ID));
  assert.equal(cache.facts(ID).submission, undefined);
  assert.equal(reads(), 0);
});

test("closing a registered feed retains the receipt and removes its refresh callback", (t) => {
  const { cache } = fixture(t);
  cache.rememberSubmission(ID, RECEIPT);
  let refreshes = 0;
  const release = cache.registerRefresh(ID, () => {
    refreshes += 1;
  });
  cache.refreshSession(ID);
  assert.equal(refreshes, 1);
  release();
  cache.refreshSession(ID);
  assert.equal(refreshes, 1);
  assert.deepEqual(cache.facts(ID).submission, RECEIPT);
});
