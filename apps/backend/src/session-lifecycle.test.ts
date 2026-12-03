import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionSummary, SessionView } from "@durable-agents/contracts";
import { DEFAULT_SESSION_PAGE_SIZE, SessionCursorError } from "@durable-agents/host-session";
import { WorkspaceActiveSessionError } from "@durable-agents/host-workspace";

import type { Host } from "./host.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";
import { committedAgentValue, tempDir, waitUntil } from "./testing/host-suite.js";

/** One session's current frame through the same open-feed call the page uses. */
async function readView(host: Host, id: string): Promise<SessionView> {
  let view: SessionView | undefined;
  const stop = await host.watchSession(id, (next) => {
    view = next;
  });
  stop();
  assert.ok(view !== undefined, `no frame for ${id}`);
  return view;
}

/** The id of one user entry, by its own committed text. */
function userEntryId(view: SessionView, text: string): string {
  const found = view.entries.find((entry) => entry.kind === "pi.user" && entry.text === text);
  assert.ok(found !== undefined, `no user entry ${JSON.stringify(text)}`);
  return found.id;
}

test("fork at head copies the committed prefix, the model, the cwd and the parent link", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const rootId = host.rootSessionId;
    await host.submit("hello root", "fork-head-1");
    const childId = await host.forkSession(rootId);
    assert.notEqual(childId, rootId);

    const sessions = await host.listSessions();
    const child = sessions.find((session) => session.id === childId);
    assert.ok(child !== undefined);
    assert.equal(child.parentId, rootId);
    assert.equal(child.origin, undefined);
    assert.equal(child.runStatus, "idle");
    assert.equal(child.title, "hello root");

    const childView = await readView(host, childId);
    assert.deepEqual(
      childView.entries.filter((entry) => entry.kind === "pi.user").map((entry) => entry.text),
      ["hello root"],
    );
    assert.equal(childView.entries.at(-1)?.kind, "pi.assistant");

    // The child is an ordinary session: a new prompt runs there and leaves the parent alone.
    await host.submitSession(childId, "hello child", "fork-head-2");
    const parentAfter = await host.snapshot();
    assert.equal(parentAfter.entries.filter((entry) => entry.kind === "pi.user").length, 1);
  } finally {
    await host.close();
  }
});

test("a fork persists across reopen and keeps its inherited entries readable", async () => {
  const dataDir = await tempDir();
  const first = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  const rootId = first.rootSessionId;
  let childId: string;
  try {
    await first.submit("persist this", "fork-reopen-1");
    childId = await first.forkSession(rootId);
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const child = (await second.listSessions()).find((session) => session.id === childId);
    assert.ok(child !== undefined);
    assert.equal(child.parentId, rootId);
    const view = await readView(second, childId);
    assert.equal(
      view.entries.some((entry) => entry.kind === "pi.user" && entry.text === "persist this"),
      true,
    );
  } finally {
    await second.close();
  }
});

test("per-message branch cuts at the named user entry, not at the head", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    await host.submit("first question", "branch-1");
    const firstView = await host.snapshot();
    const cut = userEntryId(firstView, "first question");
    await host.submit("second question", "branch-2");

    const childId = await host.forkSession(host.rootSessionId, cut);
    const childView = await readView(host, childId);
    assert.deepEqual(
      childView.entries.filter((entry) => entry.kind === "pi.user").map((entry) => entry.text),
      ["first question"],
    );
    assert.equal(
      childView.entries.some((entry) => entry.text === "second question"),
      false,
    );
    await assert.rejects(
      () => host.forkSession(host.rootSessionId, "99999999"),
      (error: unknown) => error instanceof Error,
    );
  } finally {
    await host.close();
  }
});

test("a fork of a High session continues at High and leaves the source unchanged", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({
    dataDir,
    reasoning: true,
    sessionStorage: { compression: "none" },
    reply: (prompt) => `answer: ${prompt}`,
  });
  const rootId = host.rootSessionId;
  let childId: string | undefined;
  try {
    await host.submit("first question", "fork-level-1");
    assert.equal(await host.setThinking(rootId, "high"), "high");
    childId = await host.forkSession(rootId);
  } finally {
    await host.close();
  }

  // The raw documents, not `SessionView.thinkingLevel`, which answers `off` for an absent key.
  assert.ok(childId !== undefined, "the fork created a branch session");
  assert.equal((await committedAgentValue(dataDir, rootId))["thinkingLevel"], "high");
  assert.equal((await committedAgentValue(dataDir, childId))["thinkingLevel"], "high");
});

test("a session with no committed entry refuses a fork", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    await assert.rejects(
      () => host.forkSession(id),
      (error: unknown) => error instanceof Error && /no committed entry/u.test(error.message),
    );
  } finally {
    await host.close();
  }
});

test("hard delete removes the lineage, the registry slots, and its search rows", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const parent = await host.createSession(workspaceId);
    await host.submitSession(parent, "delete the needle", "delete-1");
    const child = await host.forkSession(parent);
    assert.equal(
      (await host.listWorkspaces()).workspaces.some((row) => row.sessionIds.includes(child)),
      true,
    );
    assert.equal(
      (await host.searchSessions("needle")).some((hit) => hit.sessionId === parent),
      true,
    );

    const deleted = await host.deleteSession(parent);
    assert.deepEqual(new Set(deleted), new Set([parent, child]));
    const remaining = await host.listSessions();
    assert.equal(
      remaining.some((session) => session.id === parent || session.id === child),
      false,
    );
    const registry = await host.listWorkspaces();
    assert.equal(
      registry.workspaces.some(
        (row) => row.sessionIds.includes(parent) || row.sessionIds.includes(child),
      ),
      false,
    );
    assert.deepEqual(await host.searchSessions("needle"), []);
  } finally {
    await host.close();
  }
});

test("a deleted session stays gone after reopen and cannot be opened", async () => {
  const dataDir = await tempDir();
  const first = await openTestHost({ dataDir });
  let id: string;
  try {
    const workspaceId = await firstWorkspaceId(first);
    id = await first.createSession(workspaceId);
    await first.deleteSession(id);
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir });
  try {
    assert.equal(
      (await second.listSessions()).some((session) => session.id === id),
      false,
    );
    await assert.rejects(async () => second.watchSession(id, () => {}));
  } finally {
    await second.close();
  }
});

test("a delete refuses a live lineage and the stop-and-delete path ends it first", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, replyDelayMs: 60_000 });
  try {
    const id = await host.createSession(await firstWorkspaceId(host));
    const pending = host.submitSession(id, "slow", "delete-active-1");
    await waitUntil("the running turn", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === id);
      return summary?.runStatus === "running";
    });
    assert.deepEqual(await host.sessionActivity(id), [{ kind: "turn" }]);
    await assert.rejects(
      () => host.deleteSession(id),
      (error: unknown) => error instanceof WorkspaceActiveSessionError,
    );
    assert.equal(
      (await host.listSessions()).some((session) => session.id === id),
      true,
    );

    await host.deleteSession(id, true);
    const settled = await pending;
    assert.equal(settled.status, "unanswered");
    assert.equal(
      (await host.listSessions()).some((session) => session.id === id),
      false,
    );
  } finally {
    await host.close();
  }
});

test("search ranks entry text and includes a title-only match", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const textSession = await host.createSession(workspaceId);
    await host.submitSession(textSession, "the tungsten needle is here", "search-1");
    const titleSession = await host.createSession(workspaceId);
    await host.renameSession(titleSession, "Quartz Harbour");
    const other = await host.createSession(workspaceId);
    await host.submitSession(other, "nothing relevant", "search-2");

    const hits = await host.searchSessions("tungsten");
    assert.equal(hits[0]?.sessionId, textSession);
    assert.equal((hits[0]?.matches.length ?? 0) >= 1, true);
    assert.match(hits[0]?.matches[0]?.snippet ?? "", /tungsten/u);

    const titled = await host.searchSessions("quartz");
    assert.equal(titled[0]?.sessionId, titleSession);
    assert.equal(titled[0]?.titleMatched, true);
    assert.deepEqual(titled[0]?.matches, []);

    assert.deepEqual(await host.searchSessions("   "), []);
  } finally {
    await host.close();
  }
});

test("a search with one absent term still finds the rows carrying the others", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const session = await host.createSession(workspaceId);
    await host.submitSession(session, "the tungsten needle is here", "relax-1");
    const other = await host.createSession(workspaceId);
    await host.submitSession(other, "nothing relevant", "relax-2");

    // "absentword" occurs nowhere; the exact AND misses and the store retries the terms
    // ORed, so the row that carries the other term still answers.
    const hits = await host.searchSessions("tungsten absentword");
    assert.equal(hits[0]?.sessionId, session);
    assert.match(hits[0]?.matches[0]?.snippet ?? "", /tungsten/u);
    // The relaxation is the store's internal pass: the wire match carries no flag.
    assert.equal(Object.hasOwn(hits[0]?.matches[0] ?? {}, "relaxed"), false);

    // An exact query is unchanged: it answers only the row that carries both terms.
    assert.deepEqual(
      (await host.searchSessions("tungsten needle")).map((hit) => hit.sessionId),
      [session],
    );
  } finally {
    await host.close();
  }
});

test("a warm rail page follows a rename, a status change and a delete", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const kept = await host.createSession(workspaceId);
    const removed = await host.createSession(workspaceId);
    // The first page fills the list memo for both rows; every read after it is served
    // from the memo until a write path re-reads the fact it owns.
    const warm = await host.pageSessions(undefined, 50);
    assert.deepEqual(
      warm.sessions.filter((row) => row.id === kept || row.id === removed).map((row) => row.id),
      [kept, removed],
    );

    await host.renameSession(kept, "Renamed while warm");
    const renamed = await host.pageSessions(undefined, 50);
    assert.equal(renamed.sessions.find((row) => row.id === kept)?.title, "Renamed while warm");
    // The rail draws the list feed, not the cursor page; both read the same memo.
    const listed = await host.listSessions();
    assert.equal(listed.find((row) => row.id === kept)?.title, "Renamed while warm");

    await host.submitSession(kept, "a warm run", "warm-1");
    const settled = await host.pageSessions(undefined, 50);
    const keptRow = settled.sessions.find((row) => row.id === kept);
    assert.equal(keptRow?.runStatus, "completed");
    assert.equal(keptRow?.completionUnread, true);

    await host.deleteSession(removed);
    const afterDelete = await host.pageSessions(undefined, 50);
    assert.equal(
      afterDelete.sessions.some((row) => row.id === removed),
      false,
    );
    assert.equal(
      afterDelete.sessions.some((row) => row.id === kept),
      true,
    );
  } finally {
    await host.close();
  }
});

test("session-list cursor pagination round-trips every row in the full list's order", async () => {
  const dataDir = await tempDir();
  const host = await openTestHost({ dataDir });
  try {
    const workspaceId = await firstWorkspaceId(host);
    for (let index = 0; index < 5; index += 1) await host.createSession(workspaceId);
    const all = await host.listSessions();
    const collected: SessionSummary[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await host.pageSessions(cursor, 2);
      collected.push(...page.sessions);
      if (page.next === undefined) break;
      cursor = page.next;
    }
    assert.deepEqual(
      collected.map((session) => session.id),
      all.map((session) => session.id),
    );

    const firstPage = await host.pageSessions(undefined, 2);
    assert.equal(firstPage.sessions.length, 2);
    assert.ok(firstPage.next !== undefined);
    await assert.rejects(() => host.pageSessions("not-a-cursor", 2), SessionCursorError);
    assert.equal(DEFAULT_SESSION_PAGE_SIZE >= 2, true);
  } finally {
    await host.close();
  }
});
