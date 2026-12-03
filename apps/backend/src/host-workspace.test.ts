import assert from "node:assert/strict";
import { mkdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { AttachmentLimitError } from "@durable-agents/host-session";
import {
  BrowsePathError,
  WorkspacePathError,
  SessionCheckoutError,
} from "@durable-agents/host-workspace";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import type { SessionView } from "@durable-agents/contracts";

import {
  fileReferenceEventually,
  firstView,
  runGit,
  tempDir,
  waitUntil,
  journalText,
  committedSessionStatuses,
} from "./testing/host-suite.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

test("the host's own data directory is refused as a workspace, a browse target and a tree row", async () => {
  const parent = await tempDir();
  const store = join(parent, "store");
  const host = await openTestHost({ dataDir: store, workspace: parent });
  try {
    await assert.rejects(() => host.browse(store), BrowsePathError);
    await assert.rejects(() => host.createWorkspace(store), WorkspacePathError);
    // A directory the picker cannot enter and a session cannot be created into is
    // also not a row the tree offers as a place to work.
    const tree = await host.workspaceTree(host.rootSessionId);
    assert.equal(
      tree.entries.some((entry) => entry.path === "store"),
      false,
    );
  } finally {
    await host.close();
  }
});

test("a read tool reads a file only inside its temp directory", async () => {
  const dataDir = await tempDir();
  const workspace = await tempDir();
  const name = "note.txt";
  const marker = "temp-only-marker";
  await writeFile(join(workspace, name), marker, "utf8");
  let turns = 0;
  const host = await openTestHost({
    dataDir,
    workspace,
    reply: () => {
      turns += 1;
      if (turns === 1) {
        return fauxAssistantMessage([fauxToolCall("read", { path: name }, { id: "read-note" })], {
          stopReason: "toolUse",
        });
      }
      return "saw the note";
    },
  });
  try {
    const settled = await host.submit("read the note", "tool-read");
    assert.equal(settled.status, "done");
    assert.equal(settled.answerText, "saw the note");
    const view = await host.snapshot();
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.id === "read-note");
    assert.ok(call);
    assert.equal(call.name, "read");
    assert.equal(call.rowState, "ok");
    assert.equal(call.input, JSON.stringify({ path: name }));
    assert.equal(call.output?.includes(marker), true);
    assert.equal(call.output?.includes(workspace), false);
    // The committed result's own clock reaches the page: pi-ai timestamps the result and
    // measures the call, so the host projects a start the trajectory trail can place.
    assert.equal(typeof call.startedAt, "number");
    assert.deepEqual(Object.keys(call).sort(), [
      "details",
      "durationMs",
      "id",
      "input",
      "name",
      "output",
      "rowState",
      "startedAt",
    ]);
    // The read row carries the host's line envelope; the untrailed marker is one line.
    assert.deepEqual(call.details, {
      lines: [{ number: 1, text: "temp-only-marker" }],
      totalLines: 1,
    });
    assert.equal(
      view.entries.some((entry) => entry.kind === "pi.tool-result"),
      false,
    );
    assert.equal(
      view.entries.some((entry) => entry.text.includes(marker)),
      false,
    );
    assert.equal(await readFile(join(workspace, name), "utf8"), marker);
  } finally {
    await host.close();
  }
});

test("a created session's workspace is fixed by its registry row and never moved", async () => {
  const dir = await tempDir();
  const workspace = await realpath(await tempDir());
  const second = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, workspace });
  try {
    const fresh = await host.snapshot();
    // The root's cwd is the first-use row's canonical path.
    assert.deepEqual(fresh.workspace, { path: workspace });
    // The wire contract has no binding methods to move a session afterwards.
    assert.equal("setWorkspace" in host, false);
    assert.equal("clearWorkspace" in host, false);

    const row = await host.createWorkspace(second);
    assert.equal(row.created, true);
    const created = await host.createSession(row.workspace.workspaceId);
    assert.match(created, /^session-/);
    const frame = await firstView(host, created);
    assert.equal(frame.sessionId, created);
    assert.deepEqual(frame.workspace, { path: second });

    // Membership is the registry's fact, in creation order.
    const state = await host.listWorkspaces();
    const secondRow = state.workspaces.find(
      (candidate) => candidate.workspaceId === row.workspace.workspaceId,
    );
    assert.deepEqual(secondRow?.sessionIds, [created]);
    assert.deepEqual(
      state.workspaces.find((candidate) => candidate.path === workspace)?.sessionIds,
      [host.rootSessionId],
    );
  } finally {
    await host.close();
  }
});

test("createWorkspace refuses a missing path, a file path and a relative path with the host's words", async () => {
  const dir = await tempDir();
  const workspace = await realpath(await tempDir());
  const file = join(workspace, "a.txt");
  await writeFile(file, "x", "utf8");
  const host = await openTestHost({ dataDir: dir, workspace });
  try {
    await assert.rejects(
      () => host.createWorkspace(join(workspace, "missing")),
      /Workspace path does not exist/,
    );
    await assert.rejects(() => host.createWorkspace(file), /Workspace path must be a directory/);
    await assert.rejects(
      () => host.createWorkspace("relative/path"),
      /Workspace path must be absolute/,
    );
    // A refused create writes nothing; the registry still holds only the root's row.
    assert.equal((await host.listWorkspaces()).workspaces.length, 1);
    assert.deepEqual((await host.snapshot()).workspace, { path: workspace });
  } finally {
    await host.close();
  }
});

test("the tree lists root-relative paths and skips dot-names", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  await mkdir(join(root, "src", "nested"), { recursive: true });
  await mkdir(join(root, ".agents"), { recursive: true });
  await mkdir(join(root, ".hidden"), { recursive: true });
  await mkdir(join(root, "node_modules"), { recursive: true });
  await writeFile(join(root, "src", "a.ts"), "a", "utf8");
  await writeFile(join(root, "src", "nested", "b.ts"), "b", "utf8");
  await writeFile(join(root, "README.md"), "r", "utf8");
  await writeFile(join(root, ".env.example"), "k", "utf8");
  const host = await openTestHost({ dataDir: dir, workspace: root });
  try {
    const tree = await host.workspaceTree(host.rootSessionId);
    assert.deepEqual(
      tree.entries.map((entry) => entry.path),
      [".agents", ".env.example", "README.md", "src", "src/a.ts", "src/nested", "src/nested/b.ts"],
    );
    assert.equal(
      tree.entries.every((entry) => !entry.path.startsWith("/")),
      true,
    );
    assert.equal(tree.total, 7);
    assert.equal(tree.truncated, false);
    assert.equal(tree.omitted, undefined);
    assert.equal(tree.entries.find((entry) => entry.path === "src/nested")?.kind, "dir");
    assert.equal(tree.entries.find((entry) => entry.path === "src/a.ts")?.kind, "file");

    // A subdirectory walk still emits root-relative paths.
    const nested = await host.workspaceTree(host.rootSessionId, "src");
    assert.deepEqual(
      nested.entries.map((entry) => entry.path),
      ["src/a.ts", "src/nested", "src/nested/b.ts"],
    );

    // A start outside the root is refused, not read as an empty directory.
    await assert.rejects(
      () => host.workspaceTree(host.rootSessionId, "../elsewhere"),
      /path is outside the session workspace/,
    );
    // A start inside the root that does not exist is an empty listing.
    assert.deepEqual(await host.workspaceTree(host.rootSessionId, "missing"), {
      entries: [],
      total: 0,
      truncated: false,
    });
  } finally {
    await host.close();
  }
});

test("a capped tree keeps 400 entries and states its cap", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  await Promise.all(
    Array.from({ length: 405 }, (_value, index) =>
      writeFile(join(root, `f${index}.txt`), "x", "utf8"),
    ),
  );
  const host = await openTestHost({ dataDir: dir, workspace: root });
  try {
    const tree = await host.workspaceTree(host.rootSessionId);
    assert.equal(tree.entries.length, 400);
    assert.equal(tree.total, 405);
    assert.equal(tree.truncated, true);
    assert.equal(tree.omitted, 5);
  } finally {
    await host.close();
  }
});

test("a fresh store without a workspace option creates the first-use default under Documents", async () => {
  const dir = await tempDir();
  const documents = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, documentsDirectory: documents });
  const expected = join(documents, "durable-agents", "default-workspace");
  try {
    const state = await host.listWorkspaces();
    assert.equal(state.workspaces.length, 1);
    const row = state.workspaces[0];
    assert.equal(row?.path, expected);
    assert.equal(row?.title, "default-workspace");
    assert.deepEqual(row?.sessionIds, [host.rootSessionId]);
    // The directory exists on disk and is the root session's fixed cwd.
    assert.equal((await stat(expected)).isDirectory(), true);
    assert.deepEqual((await host.snapshot()).workspace, { path: expected });
    const tree = await host.workspaceTree(host.rootSessionId);
    assert.equal(Array.isArray(tree.entries), true);
    // A created session targets the same row, so it gets the same fixed cwd.
    const created = await host.createSession(await firstWorkspaceId(host));
    const frame = await firstView(host, created);
    assert.deepEqual(frame.workspace, { path: expected });
  } finally {
    await host.close();
  }
});

test("gitChanges reports the branch, a modified file's lines and an untracked file", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "changed.txt"), "one\ntwo\n", "utf8");
  await runGit(["-c", "user.email=test@example.com", "-c", "user.name=Test", "add", "."], root);
  await runGit(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "init"],
    root,
  );
  await writeFile(join(root, "changed.txt"), "one\nTWO\nthree\n", "utf8");
  await writeFile(join(root, "fresh.txt"), "new\n", "utf8");

  const host = await openTestHost({ dataDir: dir, workspace: root });
  try {
    const summary = await host.gitChanges(host.rootSessionId);
    assert.equal(summary.branch, "main");
    assert.equal(summary.total, 2);
    assert.equal(summary.omitted, 0);
    assert.equal(summary.truncated, false);
    const changed = summary.changes.find((change) => change.path === "changed.txt");
    assert.equal(changed?.status, "modified");
    assert.equal(changed?.added, 2);
    assert.equal(changed?.deleted, 1);
    assert.equal(changed?.binary, false);
    const fresh = summary.changes.find((change) => change.path === "fresh.txt");
    assert.equal(fresh?.status, "untracked");
    assert.equal(fresh?.added, undefined);
    // The same reading reaches the presented frame.
    assert.equal((await host.snapshot()).git?.branch, "main");
  } finally {
    await host.close();
  }
});

test("a non-repository root is the empty summary, never an error", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, workspace: root });
  try {
    assert.deepEqual(await host.gitChanges(host.rootSessionId), {
      repository: false,
      changes: [],
      total: 0,
      omitted: 0,
      truncated: false,
    });
    const view = await host.snapshot();
    assert.equal(view.git?.branch, undefined);
    // Not a repository renders nothing; it is not the failed state.
    assert.equal(view.gitError, undefined);
  } finally {
    await host.close();
  }
});

test("the session list carries each session's fixed workspace and UUID identity", async () => {
  const dir = await tempDir();
  const first = await realpath(await tempDir());
  const second = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, workspace: first });
  try {
    const secondRow = await host.createWorkspace(second);
    const other = await host.createSession(secondRow.workspace.workspaceId);
    assert.match(other, /^session-/);
    const listed = await host.listSessions();
    // The view states the session's own fixed path; the registry title is joined
    // rail-side. The rows carry the UUID identity and the store's creation time.
    assert.deepEqual(listed.find((session) => session.id === host.rootSessionId)?.workspace, {
      path: first,
    });
    assert.deepEqual(listed.find((session) => session.id === other)?.workspace, {
      path: second,
    });
    const row = listed.find((session) => session.id === other);
    assert.equal(row?.role, "session");
    assert.equal(typeof row?.createdAt, "number");
    assert.equal(row?.parentId, undefined);
    assert.equal(row?.origin, undefined);
    // The list is ordered by creation time because a UUID carries no order.
    const times = listed.map((session) => session.createdAt);
    assert.deepEqual(
      times,
      [...times].sort((left, right) => left - right),
    );
  } finally {
    await host.close();
  }
});

test("creating a session notifies the session list subscription", async () => {
  const dir = await tempDir();
  const workspaceId = await (async () => {
    const host = await openTestHost({ dataDir: dir, workspace: await realpath(await tempDir()) });
    try {
      return await firstWorkspaceId(host);
    } finally {
      await host.close();
    }
  })();
  const host = await openTestHost({ dataDir: dir });
  try {
    let changes = 0;
    const stop = host.watchSessionsChanged(() => {
      changes += 1;
    });
    await host.createSession(workspaceId);
    assert.equal(changes, 1);
    await host.createSession(workspaceId);
    assert.equal(changes, 2);
    stop();
    await host.createSession(workspaceId);
    assert.equal(changes, 2);
  } finally {
    await host.close();
  }
});

test("session-list hints count title writes and run-status transitions", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    let changes = 0;
    const stop = host.watchSessionsChanged(() => {
      changes += 1;
    });
    try {
      // An accepted attachment-only submit writes no title, but its run still has two
      // status transitions, and each is a session-list fact.
      await host.submit("", "title-attachment-only", [
        { kind: "text", name: "notes.txt", text: "hello" },
      ]);
      assert.equal(changes, 2);
      // A refused submission writes nothing at all, so it wakes no list feed either.
      await assert.rejects(
        () =>
          host.submit("", "title-refused", [
            { kind: "text", name: "big.txt", text: "x".repeat(60_000) },
          ]),
        AttachmentLimitError,
      );
      assert.equal(changes, 2);
      // The first accepted text submit generates the title the list row shows: one
      // title hint plus the run's two status transitions.
      await host.submit("first prompt", "title-hint-1");
      assert.equal(changes, 5);
      // A later submit does not rewrite the title, but its run's two status
      // transitions still update the row.
      await host.submit("second prompt", "title-hint-2");
      assert.equal(changes, 7);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("a bound directory removed after binding is a gitError", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, workspace: root });
  try {
    assert.equal((await host.snapshot()).gitError, undefined);

    await rm(root, { recursive: true, force: true });
    const view = await host.snapshot();
    // The binding survives; the read is what fails, and it says why.
    assert.equal(view.workspace?.path, root);
    assert.equal(view.git, undefined);
    assert.equal(view.gitError, "workspace directory no longer exists");
    // The method's own shape has no error field, so it stays the empty summary.
    assert.deepEqual(await host.gitChanges(host.rootSessionId), {
      changes: [],
      total: 0,
      omitted: 0,
      truncated: false,
    });
  } finally {
    await host.close();
  }
});

test("an unavailable git binary is a gitError, not the empty summary", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  const host = await openTestHost({ dataDir: dir, workspace: root });
  const savedPath = process.env.PATH;
  try {
    // A PATH with no git on it is the reference's own failure case.
    process.env.PATH = await tempDir();
    const view = await host.snapshot();
    assert.equal(view.git, undefined);
    assert.equal(view.gitError, "git is unavailable");
  } finally {
    process.env.PATH = savedPath;
    await host.close();
  }
});

test("browse lists subdirectories only, sorted, and echoes its resolved path", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  await mkdir(join(root, "beta"), { recursive: true });
  await mkdir(join(root, "alpha"), { recursive: true });
  await mkdir(join(root, ".hidden"), { recursive: true });
  await writeFile(join(root, "file.txt"), "x", "utf8");
  const host = await openTestHost({ dataDir: dir });
  try {
    const result = await host.browse(join(root, "."));
    assert.equal(result.path, root);
    assert.deepEqual(result.entries, [
      { name: "alpha", path: join(root, "alpha") },
      { name: "beta", path: join(root, "beta") },
    ]);
    assert.equal(result.truncated, false);
    await assert.rejects(
      () => host.browse(join(root, "file.txt")),
      /Browse path is not a directory/,
    );
    await assert.rejects(() => host.browse(join(root, "missing")), /Browse path does not exist/);
  } finally {
    await host.close();
  }
});

test("a tool call outside the bound workspace is refused by the jail", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  const outside = await tempDir();
  await writeFile(join(root, "inside.txt"), "inside-marker\n", "utf8");
  await writeFile(join(outside, "outside.txt"), "outside-marker\n", "utf8");
  await symlink(join(outside, "outside.txt"), join(root, "escape.txt"));
  const escapes = ["../outside.txt", join(outside, "outside.txt"), "escape.txt"];
  const ids = ["escape", "absolute", "symlink"];
  let reply = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      reply += 1;
      const index = reply - 1;
      if (index < escapes.length) {
        return fauxAssistantMessage(
          [fauxToolCall("read", { path: escapes[index] ?? "" }, { id: ids[index] ?? "" })],
          { stopReason: "toolUse" },
        );
      }
      if (reply === escapes.length + 1) {
        return fauxAssistantMessage(
          [fauxToolCall("read", { path: "inside.txt" }, { id: "inside" })],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    await host.submit("read outside", "jail-1");
    const view = await host.snapshot();
    const calls = view.entries.flatMap((entry) => entry.tools ?? []);
    for (const id of ids) {
      const call = calls.find((candidate) => candidate.id === id);
      assert.equal(call?.rowState, "error", id);
      assert.equal(call?.output?.includes("path is outside the session workspace"), true, id);
    }
    const inside = calls.find((call) => call.id === "inside");
    assert.equal(inside?.rowState, "ok");
    assert.equal(
      inside?.output,
      "<path>inside.txt</path>\n<type>file</type>\n<content>\n1: inside-marker\n\n(End of file - total 1 lines)\n</content>",
    );
  } finally {
    await host.close();
  }
});

test("a landed write-class tool result invalidates the cached tree", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  let reply = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      reply += 1;
      // The file gate needs a current observation before a write-class call lands;
      // reading the missing path records it absent, the way the agent would.
      if (reply === 1) {
        return fauxAssistantMessage([fauxToolCall("read", { path: "made.txt" }, { id: "r1" })], {
          stopReason: "toolUse",
        });
      }
      if (reply === 2) {
        return fauxAssistantMessage(
          [fauxToolCall("write", { path: "made.txt", content: "x" }, { id: "w1" })],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    assert.deepEqual((await host.workspaceTree(host.rootSessionId)).entries, []);
    await host.submit("write it", "tree-write");
    const after = await host.workspaceTree(host.rootSessionId);
    assert.equal(
      after.entries.some((entry) => entry.path === "made.txt"),
      true,
    );
  } finally {
    await host.close();
  }
});

test("the tree cache is used again once a dirty read has refreshed it", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  let reply = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      reply += 1;
      // Each submit scripts the observation its write-class call needs: the gate
      // refuses a write/edit whose path this session has not read.
      if (reply === 1 || reply === 4) {
        const name = reply === 1 ? "first.txt" : "second.txt";
        return fauxAssistantMessage([fauxToolCall("read", { path: name }, { id: `r${reply}` })], {
          stopReason: "toolUse",
        });
      }
      if (reply === 2 || reply === 5) {
        const name = reply === 2 ? "first.txt" : "second.txt";
        return fauxAssistantMessage(
          [fauxToolCall("write", { path: name, content: "x" }, { id: `w${reply}` })],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    assert.deepEqual((await host.workspaceTree(host.rootSessionId)).entries, []);
    // A write-class result marks the tree dirty; the read refreshes and caches it.
    await host.submit("write the first file", "tree-cache-1");
    const refreshed = await host.workspaceTree(host.rootSessionId);
    assert.equal(
      refreshed.entries.some((entry) => entry.path === "first.txt"),
      true,
    );
    // The refreshing read cleared the flag: a file made out of band is not listed
    // because the cached listing answered, not the filesystem.
    await writeFile(join(root, "out-of-band.txt"), "x", "utf8");
    const cached = await host.workspaceTree(host.rootSessionId);
    assert.equal(
      cached.entries.some((entry) => entry.path === "out-of-band.txt"),
      false,
    );
    // Another write-class result marks it dirty again, so the next read re-lists.
    await host.submit("write the second file", "tree-cache-2");
    const reRead = await host.workspaceTree(host.rootSessionId);
    assert.equal(
      reRead.entries.some((entry) => entry.path === "out-of-band.txt"),
      true,
    );
    assert.equal(
      reRead.entries.some((entry) => entry.path === "second.txt"),
      true,
    );
  } finally {
    await host.close();
  }
});

test("an unbound session's jail is rooted at the process directory", async () => {
  const dir = await tempDir();
  const outside = join(await tempDir(), "outside.txt");
  await writeFile(outside, "outside-marker\n", "utf8");
  let reply = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      reply += 1;
      if (reply === 1) {
        return fauxAssistantMessage([fauxToolCall("read", { path: outside }, { id: "outside" })], {
          stopReason: "toolUse",
        });
      }
      return "done";
    },
  });
  try {
    await host.submit("read outside", "unbound-jail");
    const view = await host.snapshot();
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.id === "outside");
    assert.equal(call?.rowState, "error");
    assert.equal(call?.output?.includes("path is outside the session workspace"), true);
  } finally {
    await host.close();
  }
});

async function checkoutRepository(): Promise<string> {
  const root = await realpath(await tempDir());
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, ".gitignore"), ".agents/worktrees/\n");
  await writeFile(join(root, "note.txt"), "committed HEAD\n");
  await runGit(["add", "."], root);
  await runGit(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-qm", "initial"],
    root,
  );
  return root;
}

for (const target of ["root", "created"] as const) {
  test(`checkout admission isolates the ${target} first turn and recovers its receipt after reopen`, async () => {
    const dataDir = await tempDir();
    const root = await checkoutRepository();
    await writeFile(join(root, "note.txt"), "dirty primary\n");
    await writeFile(join(root, "untracked.txt"), "only at root\n");
    let turns = 0;
    const host = await openTestHost({
      dataDir,
      workspace: root,
      reply: () =>
        ++turns === 1
          ? fauxAssistantMessage(
              [
                fauxToolCall("working_directory", {}, { id: "first-cwd" }),
                fauxToolCall("read", { path: "note.txt" }, { id: "head-note" }),
              ],
              { stopReason: "toolUse" },
            )
          : "isolated",
    });
    const id =
      target === "root"
        ? host.rootSessionId
        : await host.createSession(await firstWorkspaceId(host));
    const branch = `wt-${id.slice("session-".length, "session-".length + 8)}`;
    const path = join(root, ".agents", "worktrees", branch);
    let submissionId: string;
    try {
      const initial = await firstView(host, id);
      assert.equal(initial.blank, true);
      assert.equal(initial.git?.repository, true);
      assert.equal(initial.git?.workspaceIsRoot, true);
      assert.equal(initial.git?.head, "attached");
      const result =
        target === "root"
          ? await host.submit(
              "start isolated",
              `checkout-${target}`,
              [],
              undefined,
              undefined,
              true,
            )
          : await host.submitSession(
              id,
              "start isolated",
              `checkout-${target}`,
              [],
              undefined,
              undefined,
              true,
            );
      submissionId = result.submissionId;
      assert.equal(result.status, "done");
      const view = await firstView(host, id);
      assert.deepEqual(view.checkout, { path, branch });
      assert.deepEqual(view.workspace, { path: root });
      assert.deepEqual(view.submission, { requestId: `checkout-${target}`, submissionId });
      const calls = view.entries.flatMap((entry) => entry.tools ?? []);
      assert.ok(calls.find((call) => call.id === "first-cwd")?.output?.includes(path));
      assert.ok(calls.find((call) => call.id === "head-note")?.output?.includes("committed HEAD"));
      assert.equal(
        calls.some((call) => call.name === "create_worktree"),
        false,
      );
      assert.equal(await readFile(join(path, "note.txt"), "utf8"), "committed HEAD\n");
      await assert.rejects(stat(join(path, "untracked.txt")), { code: "ENOENT" });
      assert.equal(await readFile(join(root, "note.txt"), "utf8"), "dirty primary\n");
      assert.equal(await readFile(join(path, ".gitignore"), "utf8"), ".agents/worktrees/\n");
      assert.match(await journalText(dataDir), /da\.working-directory/);
    } finally {
      await host.close();
    }
    const reopened = await openTestHost({ dataDir, workspace: root });
    try {
      const frame = await firstView(reopened, id);
      assert.deepEqual(frame.checkout, { path, branch });
      assert.deepEqual(frame.submission, { requestId: `checkout-${target}`, submissionId });
      const retry = await reopened.submitSession(id, "start isolated", `checkout-${target}`);
      assert.equal(retry.submissionId, submissionId);
      assert.equal(
        (await firstView(reopened, id)).entries.filter((entry) => entry.kind === "pi.user").length,
        1,
      );
    } finally {
      await reopened.close();
    }
  });
}

test("a refused checkout leaves no user journal or receipt and an unchecked submit stays at root", async () => {
  const dataDir = await tempDir();
  const root = await checkoutRepository();
  const host = await openTestHost({
    dataDir,
    workspace: root,
    settingsEnv: { DURABLE_AGENTS_DEFAULT_PERMISSION: "read-only" },
  });
  try {
    await assert.rejects(
      host.submit("do not journal", "checkout-refused", [], undefined, undefined, true),
      (error: unknown) =>
        error instanceof SessionCheckoutError && error.code === "CHECKOUT_READ_ONLY",
    );
    const refused = await host.snapshot();
    assert.equal(refused.entries.length, 0);
    assert.equal(refused.submission, undefined);
    assert.equal(refused.checkout, undefined);
    await assert.rejects(stat(join(root, ".agents", "worktrees")), { code: "ENOENT" });
    await host.submit("ordinary", "checkout-unchecked", [], undefined, undefined, false);
    const ordinary = await host.snapshot();
    assert.equal(ordinary.checkout, undefined);
    assert.equal(ordinary.submission?.requestId, "checkout-unchecked");
  } finally {
    await host.close();
  }
});

test("cancelling the call-bound checkout approval forgets the card and admits no input", async () => {
  const dataDir = await tempDir();
  const root = await checkoutRepository();
  const host = await openTestHost({
    dataDir,
    workspace: root,
    settingsEnv: { DURABLE_AGENTS_DEFAULT_PERMISSION: "ask" },
  });
  const caller = withCancel(BACKGROUND_CONTEXT);
  let current: SessionView | undefined;
  const stop = await host.watchSession(host.rootSessionId, (view) => {
    current = view;
  });
  try {
    const initialStatuses = await committedSessionStatuses(dataDir);
    const pending = host.submit(
      "kept in browser outbox",
      "cancelled-checkout",
      [],
      caller.context,
      undefined,
      true,
    );
    const refused = assert.rejects(pending);
    await waitUntil("checkout approval", () => current?.approval !== undefined);
    assert.equal(current?.approval?.toolName, "create_worktree");
    assert.equal(current?.submission, undefined);
    await assert.rejects(
      host.submit("ordinary competing send", "during-checkout"),
      (error: unknown) =>
        error instanceof SessionCheckoutError && error.code === "CHECKOUT_IN_PROGRESS",
    );
    assert.equal(current?.approval?.toolName, "create_worktree");
    assert.deepEqual(await committedSessionStatuses(dataDir), initialStatuses);
    caller.cancel();
    await refused;
    await waitUntil("forgotten checkout approval", () => current?.approval === undefined);
    const frame = await host.snapshot();
    assert.equal(frame.entries.length, 0);
    assert.equal(frame.submission, undefined);
    await assert.rejects(stat(join(root, ".agents", "worktrees")), { code: "ENOENT" });
    // Retry drops the page-local checkbox intent and sends once at the fixed root.
    await host.submit("kept in browser outbox", "cancelled-checkout");
    assert.equal((await host.snapshot()).checkout, undefined);
  } finally {
    caller.cancel();
    stop();
    await host.close();
  }
});

test("a later submit refusal publishes the retained checkout to the live page before another send", async () => {
  const dataDir = await tempDir();
  const root = await checkoutRepository();
  const host = await openTestHost({ dataDir, workspace: root });
  let current: SessionView | undefined;
  const stop = await host.watchSession(host.rootSessionId, (view) => {
    current = view;
  });
  try {
    await assert.rejects(
      host.submit(
        "too large",
        "checkout-attachment-refusal",
        [{ kind: "text", name: "huge.txt", text: "x".repeat(60_000) }],
        undefined,
        undefined,
        true,
      ),
      AttachmentLimitError,
    );
    await waitUntil("retained checkout on live feed", () => current?.checkout !== undefined);
    const view = current;
    assert.ok(view?.checkout);
    assert.equal(view.entries.length, 0);
    assert.equal(view.submission, undefined);
    await host.submit("try again", "after-checkout-refusal");
    assert.deepEqual((await host.snapshot()).checkout, view.checkout);
  } finally {
    stop();
    await host.close();
  }
});

test("a landed tool result invalidates the file-reference index; stale entries answer first", async () => {
  const dir = await tempDir();
  const root = await realpath(await tempDir());
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "keep.ts"), "keep", "utf8");
  let reply = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: root,
    reply: () => {
      reply += 1;
      if (reply === 1) {
        return fauxAssistantMessage([fauxToolCall("read", { path: "made.ts" }, { id: "r1" })], {
          stopReason: "toolUse",
        });
      }
      if (reply === 2) {
        return fauxAssistantMessage(
          [fauxToolCall("write", { path: "made.ts", content: "x" }, { id: "w1" })],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    // The host answers path-only candidates under the fixed root, ranked.
    assert.deepEqual(
      (await host.listFileReferences(host.rootSessionId, "")).map((candidate) => [
        candidate.kind,
        candidate.path,
      ]),
      [["directory", "src"]],
    );
    assert.deepEqual(
      (await host.listFileReferences(host.rootSessionId, "src/")).map(
        (candidate) => candidate.path,
      ),
      ["src/keep.ts"],
    );
    assert.deepEqual(await host.listFileReferences(host.rootSessionId, "made"), []);

    await host.submit("write it", "file-references-write");

    // Every landed tool result invalidated the index. The covering read still answers the
    // stale entries while the rebuild runs, so the caret is never blocked; the first read
    // after the rebuild sees the new file.
    assert.deepEqual(await host.listFileReferences(host.rootSessionId, "made"), []);
    await fileReferenceEventually(host, "made", "made.ts");
    assert.deepEqual(
      (await host.listFileReferences(host.rootSessionId, "made")).map(
        (candidate) => candidate.path,
      ),
      ["made.ts"],
    );
  } finally {
    await host.close();
  }
});
