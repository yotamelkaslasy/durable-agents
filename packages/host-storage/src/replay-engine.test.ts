import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ConversationId, DocumentId, Seq, StorageWrite } from "@earendil-works/pi-durable";
import {
  cacheOperationalFailure,
  CACHE_CAUSE_LIMIT,
  CACHE_PATH_MAX_CHARS,
  CACHE_REASON_MAX_CHARS,
  MemoryReplayEngine,
  sqliteErrcode,
  type ReplayContext,
} from "./replay-engine.js";

/** The engine never inspects the context; the pinned memory adapter ignores it. */
const CONTEXT = {
  value: () => undefined,
  toString: () => "replay-engine-test",
} as unknown as ReplayContext;

const seq = (value: number): Seq => value as unknown as Seq;

const conversation = (id: number): StorageWrite => ({
  type: "conversation",
  value: { id: id as unknown as ConversationId },
});

const unknownDocumentChange = (): StorageWrite => ({
  type: "document.change",
  id: 99 as unknown as DocumentId,
  content: { version: 1, kind: "delta", ops: [] },
});

describe("MemoryReplayEngine", () => {
  test("an accepted batch is readable at its sequence", async () => {
    const engine = new MemoryReplayEngine(CONTEXT);
    const result = await engine.stage(seq(1), [conversation(7)]);
    assert.equal(result.kind, "accepted");
    const page = await engine.read.scanConversations(
      { order: "ascending" },
      10,
      undefined,
      CONTEXT,
    );
    assert.deepEqual(
      page.items.map((item) => Number(item.id)),
      [7],
    );
    await engine.close();
  });

  test("a refused batch leaves no state and the next batch still stages", async () => {
    const engine = new MemoryReplayEngine(CONTEXT);
    const refused = await engine.stage(seq(1), [unknownDocumentChange()]);
    assert.equal(refused.kind, "refused");
    const accepted = await engine.stage(seq(2), [conversation(8)]);
    assert.equal(accepted.kind, "accepted");
    const page = await engine.read.scanConversations(
      { order: "ascending" },
      10,
      undefined,
      CONTEXT,
    );
    assert.deepEqual(
      page.items.map((item) => Number(item.id)),
      [8],
    );
    await engine.close();
  });

  test("close is idempotent and a closed engine refuses to stage", async () => {
    const engine = new MemoryReplayEngine(CONTEXT);
    await engine.close();
    await engine.close();
    await assert.rejects(async () => engine.stage(seq(3), [conversation(9)]));
  });
});

describe("cache operational failures", () => {
  const withErrcode = (errcode: number): Error =>
    Object.assign(new Error("driver failure"), { errcode });

  test("every recognized primary result code maps to its low eight bits", () => {
    for (const primary of [5, 6, 7, 8, 10, 11, 13, 14, 26]) {
      const driver = withErrcode(primary);
      const failure = cacheOperationalFailure(driver, "stage");
      assert.equal(failure?.sqliteCode, primary);
      assert.equal(failure?.name, "CacheOperationalError");
      assert.equal(failure?.code, "SESSION_CACHE_OPERATIONAL");
      assert.equal(failure?.cause, driver);
    }
  });

  test("an extended result code keeps its primary code and original cause", () => {
    const driver = withErrcode(5 | (2 << 8));
    const failure = cacheOperationalFailure(driver, "stage");
    assert.equal(failure?.sqliteCode, 5);
    assert.equal(failure?.cause, driver);
  });

  test("a constraint violation and a plain error are defects, not refusals", () => {
    assert.equal(cacheOperationalFailure(withErrcode(19), "stage"), undefined);
    assert.equal(cacheOperationalFailure(new Error("plain"), "stage"), undefined);
    assert.equal(cacheOperationalFailure(undefined, "stage"), undefined);
    assert.equal(cacheOperationalFailure("text", "stage"), undefined);
  });

  test("the errcode is read from a bounded cause chain, never from message text", () => {
    assert.equal(sqliteErrcode({ cause: { cause: { errcode: 13 } } }), 13);
    assert.equal(sqliteErrcode({ cause: { cause: { cause: { errcode: 13 } } } }), undefined);
    assert.equal(sqliteErrcode({ errcode: "5" }), undefined);
    assert.equal(sqliteErrcode(new Error("errcode 5")), undefined);
  });

  test("the diagnostic bounds are the design numbers", () => {
    assert.equal(CACHE_REASON_MAX_CHARS, 1024);
    assert.equal(CACHE_CAUSE_LIMIT, 3);
    assert.equal(CACHE_PATH_MAX_CHARS, 4096);
  });
});
