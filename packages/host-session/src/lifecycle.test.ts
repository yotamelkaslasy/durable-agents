import assert from "node:assert/strict";
import test from "node:test";
import type { SessionSummary } from "@durable-agents/contracts";
import type {
  SessionIdentity,
  SessionRuntime,
  SessionSummaryFacts,
  SessionSummarySource,
} from "./definition.js";
import { SessionCursorError } from "./errors.js";
import {
  compareSessionRows,
  decodeSessionCursor,
  encodeSessionCursor,
  listSessionSummaries,
  pageSessionRows,
  pageSessionSummaries,
} from "./lifecycle.js";

function row(id: string, createdAt: number, refused = false): SessionSummary {
  return {
    id,
    role: "session",
    createdAt,
    ...(refused ? { refusal: { kind: "corrupt" as const } } : {}),
  };
}

/** The order the list projection commits to: served rows first, then the refused tail. */
function inListOrder(rows: readonly SessionSummary[]): readonly SessionSummary[] {
  return [...rows].sort((left, right) =>
    compareSessionRows(
      [left.refusal === undefined ? 0 : 1, left.createdAt, left.id],
      [right.refusal === undefined ? 0 : 1, right.createdAt, right.id],
    ),
  );
}

/** Walk every page from the first cursor to the absent one. */
function pageAll(rows: readonly SessionSummary[], size: number): readonly string[] {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 100; guard += 1) {
    const page = pageSessionRows(rows, cursor, size);
    seen.push(...page.sessions.map((summary) => summary.id));
    if (page.next === undefined) return seen;
    cursor = page.next;
  }
  throw new Error("paging did not terminate");
}

test("a cursor page serves rows in the list's own order, never an offset order", () => {
  // Same millisecond, and ids whose locale order is the reverse of their code-unit order:
  // "session-B" sorts before "session-a" by code unit but after it by collation. A cursor
  // written under one comparison and resumed under the other repeats or skips a row here.
  const rows = [row("session-a", 7), row("session-B", 7), row("session-a2", 8)];
  const ordered = inListOrder(rows);
  assert.deepEqual(
    ordered.map((summary) => summary.id),
    ["session-B", "session-a", "session-a2"],
  );
  for (const size of [1, 2, 3]) {
    assert.deepEqual(
      pageAll(ordered, size),
      ordered.map((summary) => summary.id),
    );
  }
});

test("a refused row keeps its own page position and still appears once", () => {
  const rows = [
    row("session-1", 1),
    row("session-2", 2, true),
    row("session-3", 3),
    row("session-4", 4, true),
  ];
  const ordered = inListOrder(rows);
  assert.deepEqual(
    ordered.map((summary) => summary.id),
    ["session-1", "session-3", "session-2", "session-4"],
  );
  assert.deepEqual(pageAll(ordered, 2), ["session-1", "session-3", "session-2", "session-4"]);
  assert.deepEqual(
    pageAll(ordered, 1),
    ordered.map((summary) => summary.id),
  );
});

test("a row added after a page was read lands on a later page, never before the cursor", () => {
  const rows = [row("session-1", 1), row("session-2", 2), row("session-3", 3)];
  const first = pageSessionRows(rows, undefined, 2);
  assert.deepEqual(
    first.sessions.map((summary) => summary.id),
    ["session-1", "session-2"],
  );
  assert.notEqual(first.next, undefined);
  // A row created after the first page was read, with a later createdAt than the cursor's.
  const next = pageSessionRows([...rows, row("session-4", 4)], first.next, 2);
  assert.deepEqual(
    next.sessions.map((summary) => summary.id),
    ["session-3", "session-4"],
  );
  assert.equal(next.next, undefined);
});

test("the last page carries no cursor, and a cursor at the end answers nothing", () => {
  const rows = [row("session-1", 1)];
  const only = pageSessionRows(rows, undefined, 50);
  assert.deepEqual(
    only.sessions.map((summary) => summary.id),
    ["session-1"],
  );
  assert.equal(only.next, undefined);
  assert.deepEqual(pageSessionRows(rows, encodeSessionCursor(rows[0] as SessionSummary), 50), {
    sessions: [],
  });
});

test("a cursor this host did not write is a typed refusal", () => {
  const written = encodeSessionCursor(row("session-1", 1));
  assert.equal(decodeSessionCursor(written).id, "session-1");
  for (const cursor of ["", "not-base64!", Buffer.from('{"version":2}').toString("base64url")]) {
    assert.throws(() => decodeSessionCursor(cursor), SessionCursorError);
  }
  assert.throws(() => pageSessionRows([row("session-1", 1)], "garbage", 10), SessionCursorError);
});

/** One document token, as far as the list's three reads touch it. */
type FakeDocToken = { readonly definition: { readonly kind: string } };

/**
 * The harness surface the list projection uses: one conversation scan plus the three
 * per-row document reads. Every read is recorded, so a test can assert the memo removed
 * them rather than trusting a call count it did not observe.
 */
class FakeRuntime {
  readonly reads: string[] = [];
  readonly titles = new Map<number, string>();
  /** Fires inside a document read, so a test can land a write mid-fill. */
  onSnapshot: ((kind: string) => void) | undefined;
  /** Makes the ledger read throw for one conversation, as a damaged document would. */
  failUsageFor: number | undefined;

  constructor(readonly ids: readonly number[]) {}

  async commit<T>(change: (tx: FakeTx) => T | Promise<T>): Promise<T> {
    return change({
      scanConversations: () =>
        Promise.resolve({
          items: this.ids.map((id) => ({ id, owner: undefined })),
        }),
    });
  }

  async snapshot(token: FakeDocToken, id: number): Promise<Record<string, unknown> | undefined> {
    this.reads.push(`${token.definition.kind}:${String(id)}`);
    this.onSnapshot?.(token.definition.kind);
    if (token.definition.kind === "da.title") {
      return {
        title: this.titles.get(id) ?? `title ${String(id)}`,
        source: "fallback",
        messageEntryIds: [],
      };
    }
    if (token.definition.kind === "da.session-status") {
      return { status: "idle", updatedAt: id };
    }
    if (token.definition.kind === "pi.usage") {
      if (this.failUsageFor === id) throw new Error("damaged pi.usage document");
      // One model row: the four counters sum to 18 for every fixture conversation.
      return {
        models: { "mock/mock-1": { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 } },
        tools: {},
      };
    }
    return { cwd: "/work" };
  }
}

type FakeTx = {
  scanConversations: () => Promise<{ readonly items: readonly { readonly id: number }[] }>;
};

function identityOf(runtime: FakeRuntime): SessionIdentity {
  return {
    sessionIdFor: (id) => `session-${String(id)}`,
    facts: () =>
      runtime.ids.map((id) => ({
        sessionId: `session-${String(id)}`,
        conversationId: String(id),
        createdAt: id,
      })),
    refusals: () => [],
  };
}

/** The memo the view cache owns, in memory: get/generation/set/forget over two maps. */
class FakeSource implements SessionSummarySource {
  readonly rows = new Map<string, SessionSummaryFacts>();
  readonly writes = new Map<string, number>();

  get(conversationId: string): SessionSummaryFacts | undefined {
    return this.rows.get(conversationId);
  }

  generation(conversationId: string): number {
    return this.writes.get(conversationId) ?? 0;
  }

  set(conversationId: string, facts: SessionSummaryFacts, observed: number): void {
    if (this.generation(conversationId) !== observed) return;
    this.rows.set(conversationId, facts);
  }

  forget(conversationId: string): void {
    this.bump(conversationId);
    this.rows.delete(conversationId);
  }

  /** One write path's push: the generation moves, and an existing row is updated. */
  write(conversationId: string, patch: Partial<SessionSummaryFacts>): void {
    this.bump(conversationId);
    const row = this.rows.get(conversationId);
    if (row !== undefined) this.rows.set(conversationId, { ...row, ...patch });
  }

  private bump(conversationId: string): void {
    this.writes.set(conversationId, this.generation(conversationId) + 1);
  }
}

const CTX = {} as never;

test("a cold list reads four documents per row and fills the memo", async () => {
  const runtime = new FakeRuntime([1, 2, 3]);
  const source = new FakeSource();
  const summaries = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.equal(summaries.length, 3);
  assert.equal(runtime.reads.length, 12);
  assert.deepEqual(new Set(source.rows.keys()), new Set(["1", "2", "3"]));
  assert.equal(source.rows.get("2")?.title, "title 2");
  assert.equal(source.rows.get("2")?.cwd, "/work");
  assert.equal(source.rows.get("2")?.status?.status, "idle");
  assert.equal(source.rows.get("2")?.usageTokens, 18);
  assert.equal(summaries.find((summary) => summary.id === "session-2")?.usageTokens, 18);
});

test("a throwing ledger leaves the row's total absent and the list intact", async () => {
  const runtime = new FakeRuntime([1, 2]);
  runtime.failUsageFor = 1;
  const source = new FakeSource();
  const summaries = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  // The failed read is a fact, not a page failure: both rows are listed, the damaged one
  // states no total, and the other conversation's ledger still parses.
  assert.equal(summaries.length, 2);
  assert.equal(summaries.find((summary) => summary.id === "session-1")?.usageTokens, undefined);
  assert.equal(summaries.find((summary) => summary.id === "session-1")?.title, "title 1");
  assert.equal(summaries.find((summary) => summary.id === "session-2")?.usageTokens, 18);
});

test("a warm list reads no per-row document and answers the same rows", async () => {
  const runtime = new FakeRuntime([1, 2, 3]);
  const source = new FakeSource();
  const cold = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  const reads = runtime.reads.length;
  const warm = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.equal(runtime.reads.length, reads);
  assert.deepEqual(warm, cold);
});

test("a written-back row changes alone and the rest stay memo-served", async () => {
  const runtime = new FakeRuntime([1, 2]);
  const source = new FakeSource();
  await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  const reads = runtime.reads.length;
  source.write("2", {
    title: "renamed",
    status: { status: "completed", updatedAt: 9, completionUnread: true },
    usageTokens: 42,
  });
  const after = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.equal(runtime.reads.length, reads);
  assert.equal(after.find((summary) => summary.id === "session-2")?.title, "renamed");
  assert.equal(after.find((summary) => summary.id === "session-2")?.runStatus, "completed");
  assert.equal(after.find((summary) => summary.id === "session-2")?.completionUnread, true);
  assert.equal(after.find((summary) => summary.id === "session-2")?.usageTokens, 42);
  assert.equal(after.find((summary) => summary.id === "session-1")?.title, "title 1");
  // A usage re-read is the same push: the memo row alone changes, and the next page
  // serves it without reading a document.
  source.write("2", { usageTokens: 64 });
  const afterUsage = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.equal(runtime.reads.length, reads);
  assert.equal(afterUsage.find((summary) => summary.id === "session-2")?.usageTokens, 64);
  assert.equal(afterUsage.find((summary) => summary.id === "session-1")?.usageTokens, 18);
});

test("a write landing during a cold fill is not overwritten by the older read", async () => {
  const runtime = new FakeRuntime([1]);
  const source = new FakeSource();
  // The rename's push lands while the fill is reading the third document: the title and
  // the status it has already read (or is about to) are older than the write. The push
  // is a no-op on a missing row, so only the fill's own generation guard can save it.
  runtime.onSnapshot = (kind) => {
    if (kind !== "da.session-status") return;
    runtime.onSnapshot = undefined;
    runtime.titles.set(1, "renamed during fill");
    source.write("1", {
      title: "renamed during fill",
      status: { status: "completed", updatedAt: 9, completionUnread: true },
    });
  };
  await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  // The stale read was not installed: the row stays absent so the next page re-reads it.
  assert.equal(source.get("1"), undefined);
  const second = await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.equal(second[0]?.title, "renamed during fill");
  assert.equal(source.get("1")?.title, "renamed during fill");
});

test("a forgotten row is read again and nothing else is", async () => {
  const runtime = new FakeRuntime([1, 2]);
  const source = new FakeSource();
  await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  const reads = runtime.reads.length;
  source.forget("2");
  await listSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identityOf(runtime),
    undefined,
    source,
  );
  assert.deepEqual(
    runtime.reads.slice(reads).map((read) => read.split(":")[1]),
    ["2", "2", "2", "2"],
  );
});

test("the cursor page is byte-identical with and without the memo", async () => {
  const runtime = new FakeRuntime([1, 2, 3, 4, 5]);
  const source = new FakeSource();
  const identity = identityOf(runtime);
  const without = await pageSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identity,
    undefined,
    undefined,
    2,
  );
  const withMemo = await pageSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identity,
    undefined,
    undefined,
    2,
    source,
  );
  assert.deepEqual(withMemo, without);
  const nextWithout = await pageSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identity,
    undefined,
    without.next,
    2,
  );
  const nextWith = await pageSessionSummaries(
    runtime as unknown as SessionRuntime,
    CTX,
    identity,
    undefined,
    withMemo.next,
    2,
    source,
  );
  assert.deepEqual(nextWith, nextWithout);
});
