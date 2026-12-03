import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { CommandRowView, SessionView } from "@durable-agents/contracts";
import { SessionViewSchema } from "@durable-agents/contracts";
import { Value } from "typebox/value";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@earendil-works/pi-ai";

import { tempDir, waitForExit, waitForStdout, waitUntil } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";
import { acquireDataDirLock, prepareDataDirectory } from "@durable-agents/host-storage";
import { openHostGeneration } from "./host.js";
import { createMockModels, type MockModelsOptions } from "./testing/mock-models.js";
import { scripted, toolTurn } from "./tools/test-harness.js";

async function reopenInterruptedView(dataDir: string, reply?: MockModelsOptions["reply"]) {
  await prepareDataDirectory(dataDir);
  const claim = await acquireDataDirLock(dataDir);
  const result = await openHostGeneration(
    {
      dataDir,
      runtime: createMockModels(reply === undefined ? {} : { reply }),
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    },
    claim,
    "00000000-0000-4000-8000-000000000017",
    {
      code: "HOST_UNCLEAN_SHUTDOWN",
      field: "dataDir.lock",
      diagnostic: "The previous backend ended unexpectedly.",
    },
    undefined,
    "00000000-0000-4000-8000-000000000016",
  );
  assert.equal(
    result.kind,
    "opened",
    result.kind === "failed" ? JSON.stringify(result.failure) : "",
  );
  if (result.kind !== "opened") throw new Error("recovery generation did not open");
  return {
    host: result.handle.host,
    close: async () => {
      const report = await result.handle.close();
      assert.equal(report.kind, "complete");
      await claim.release("clean");
    },
  };
}

function checkoutGit(root: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function checkoutViewRepository(): Promise<string> {
  const root = await tempDir();
  checkoutGit(root, "init", "-b", "main");
  checkoutGit(root, "config", "user.name", "Test");
  checkoutGit(root, "config", "user.email", "test@example.invalid");
  await writeFile(join(root, ".gitignore"), ".agents/\nsibling/\nother-repo/\n");
  await writeFile(join(root, "file.txt"), "base\n");
  checkoutGit(root, "add", ".");
  checkoutGit(root, "commit", "-m", "base");
  return root;
}

test("the real feed observes create_worktree and a return to root with each tree's branch and dirty count", async () => {
  const workspace = await checkoutViewRepository();
  const checkout = join(workspace, ".agents", "worktrees", "header-checkout");
  await writeFile(join(workspace, "root-only.txt"), "primary dirty work\n");
  const host = await openTestHost({
    dataDir: await tempDir(),
    workspace,
    reply: scripted([
      toolTurn("create_worktree", { name: "header-checkout" }, "view-create-worktree"),
      "created",
      toolTurn(
        "bash",
        {
          command: "printf 'checkout work\\n' >> file.txt",
          description: "Change the checkout file",
        },
        "view-checkout-write",
      ),
      "changed",
      toolTurn("working_directory", { cd: workspace }, "view-return-root"),
      "returned",
    ]),
  });
  const frames: SessionView[] = [];
  let stop: (() => void) | undefined;
  try {
    stop = await host.watchSession(host.rootSessionId, (frame) => frames.push(frame));
    const primary = await host.snapshot();
    assert.equal(primary.checkout, undefined);
    assert.equal(primary.git?.branch, "main");
    assert.equal(primary.git?.total, 1);
    await host.submit("create a checkout", "view-worktree-create");
    const clean = await host.snapshot();
    assert.deepEqual(clean.checkout, { path: checkout, branch: "header-checkout" });
    assert.equal(clean.git?.branch, "header-checkout");
    assert.equal(clean.git?.total, 0);
    assert.equal(Value.Check(SessionViewSchema, clean), true);
    await waitUntil("the clean checkout on the watched feed", () =>
      frames.some((frame) => frame.checkout?.path === checkout && frame.git?.total === 0),
    );
    await host.submit("change the checkout", "view-worktree-write");
    await waitUntil("the checkout's dirty reading on the watched feed", () =>
      frames.some((frame) => frame.checkout?.path === checkout && frame.git?.total === 1),
    );
    const dirty = await host.snapshot();
    assert.equal(dirty.git?.branch, "header-checkout");
    assert.deepEqual(
      dirty.git?.changes.map((change) => change.path),
      ["file.txt"],
    );
    await host.submit("return to the primary checkout", "view-worktree-return");
    await waitUntil("the primary reading restored on the watched feed", () => {
      const frame = frames.at(-1);
      return frame?.checkout === undefined && frame?.git?.branch === "main";
    });
    const returned = await host.snapshot();
    assert.equal(returned.checkout, undefined);
    assert.equal(returned.git?.branch, "main");
    assert.deepEqual(
      returned.git?.changes.map((change) => change.path),
      ["root-only.txt"],
    );
    stop();
    stop = undefined;
    const afterStop = frames.length;
    await host.submit("no watcher remains", "view-worktree-disposed");
    assert.equal(frames.length, afterStop);
  } finally {
    stop?.();
    await host.close();
  }
});

test("the real feed names manual and sibling worktrees, but not a plain pool directory or another repository", async () => {
  const workspace = await checkoutViewRepository();
  const manual = join(workspace, ".agents", "worktrees", "manual-dir");
  const sibling = join(workspace, "sibling");
  const plain = join(workspace, ".agents", "worktrees", "plain");
  const other = join(workspace, "other-repo");
  checkoutGit(workspace, "worktree", "add", "-b", "manual-observed", manual);
  checkoutGit(workspace, "worktree", "add", "-b", "sibling-observed", sibling);
  await mkdir(join(manual, "nested"));
  await mkdir(plain);
  await mkdir(other);
  checkoutGit(other, "init", "-b", "unrelated");
  const host = await openTestHost({
    dataDir: await tempDir(),
    workspace,
    reply: scripted([
      toolTurn("working_directory", { cd: join(manual, "nested") }, "view-manual"),
      "manual",
      toolTurn("working_directory", { cd: sibling }, "view-sibling"),
      "sibling",
      toolTurn("working_directory", { cd: plain }, "view-plain"),
      "plain",
      toolTurn("working_directory", { cd: other }, "view-other"),
      "other",
    ]),
  });
  const frames: SessionView[] = [];
  const stop = await host.watchSession(host.rootSessionId, (frame) => frames.push(frame));
  try {
    await host.submit("enter the manual checkout", "view-manual-enter");
    assert.deepEqual((await host.snapshot()).checkout, { path: manual, branch: "manual-observed" });
    await waitUntil(
      "the manual checkout on the feed",
      () => frames.at(-1)?.checkout?.path === manual,
    );
    // The explicit page refresh must re-read the branch, not infer it from manual-dir.
    checkoutGit(manual, "branch", "-m", "manual-renamed");
    assert.equal((await host.gitChanges(host.rootSessionId)).branch, "manual-renamed");
    assert.equal((await host.snapshot()).checkout?.branch, "manual-renamed");
    await host.submit("enter the sibling checkout", "view-sibling-enter");
    assert.deepEqual((await host.snapshot()).checkout, {
      path: sibling,
      branch: "sibling-observed",
    });
    await waitUntil(
      "the sibling checkout on the feed",
      () => frames.at(-1)?.checkout?.path === sibling,
    );
    await host.submit("enter a plain pool directory", "view-plain-enter");
    assert.equal((await host.snapshot()).checkout, undefined);
    await host.submit("enter another repository", "view-other-enter");
    assert.equal((await host.snapshot()).checkout, undefined);
    await waitUntil(
      "the other repository is absent on the feed",
      () => frames.at(-1)?.checkout === undefined,
    );
  } finally {
    stop();
    await host.close();
  }
});

test("an assistant entry keeps thinking beside text, and an error stays its own field", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    reply: () =>
      fauxAssistantMessage([
        fauxThinking("first thought"),
        fauxThinking("second thought"),
        fauxText("visible answer"),
        fauxToolCall("read", { path: "secret" }),
      ]),
  });
  try {
    await host.submit("hello", "think-1");
    const view = await host.snapshot();
    const answer = view.entries.find((entry) => entry.kind === "pi.assistant");
    assert.equal(answer?.text, "visible answer");
    assert.equal(answer?.thinking, "first thought\n\nsecond thought");
    assert.equal(answer?.text.includes("secret"), false);
    assert.equal(answer?.thinking?.includes("secret"), false);
    const call = answer?.tools?.find((tool) => tool.name === "read");
    assert.equal(call?.rowState, "running");
    assert.equal(call?.output, undefined);
    assert.equal(call?.input.includes("secret"), true);
    assert.equal(
      view.entries.some((entry) => entry.kind === "pi.tool-result"),
      false,
    );
  } finally {
    await host.close();
  }

  const failed = await openTestHost({
    dataDir: await tempDir(),
    reply: () => fauxAssistantMessage([fauxThinking("kept")], { errorMessage: "provider failed" }),
  });
  try {
    await failed.submit("hello", "think-error");
    const view = await failed.snapshot();
    const answer = view.entries.find((entry) => entry.kind === "pi.assistant");
    // The error is not folded into the text: a renderer has to be able to tell a
    // finished answer from a failed run and show both when both exist.
    assert.equal(answer?.text, "");
    assert.equal(answer?.error, "provider failed");
    assert.equal(answer?.thinking, "kept");
  } finally {
    await failed.close();
  }
});

test("a running view maps the committed partial instead of waiting for a finished reply", async () => {
  const dir = await tempDir();
  const marker = "committed-partial";
  const tail = "not-yet-committed-tail";
  const host = await openTestHost({
    dataDir: dir,
    tokensPerSecond: 8,
    reply: () =>
      fauxAssistantMessage([
        fauxThinking(`${marker}\n${"word ".repeat(4000)}${tail}`),
        fauxText("final-answer-text"),
      ]),
  });
  try {
    let seen = "";
    const stop = await host.watchSession(host.rootSessionId, (view) => {
      const thought = view.entries.find(
        (entry) => entry.thinking?.includes(marker) === true,
      )?.thinking;
      if (thought !== undefined) seen = thought;
    });
    const pending = host.submit("go", "partial-1");
    await waitUntil("committed partial", () => seen.includes(marker) && !seen.includes(tail));
    assert.equal(seen.includes("final-answer-text"), false);
    await host.abort(host.rootSessionId);
    await pending;
    const view = await host.snapshot();
    assert.equal(view.running, false);
    assert.equal(
      view.entries.some((entry) => entry.id.startsWith("partial:")),
      false,
    );
    assert.equal(
      view.entries.some((entry) => entry.thinking?.includes(marker) === true),
      true,
    );
    stop();
  } finally {
    await host.close();
  }
});

test(
  "paused recovery retains the last committed partial of a killed run",
  { timeout: 20_000 },
  async () => {
    const dir = await tempDir();
    const child = spawn(
      process.execPath,
      [
        "--import",
        "vite-plus/register",
        fileURLToPath(new URL("./partial-child.ts", import.meta.url)),
        dir,
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });

    try {
      await waitForStdout(child, "ready\n");
      await waitForStdout(child, "partial\n");
      child.kill("SIGKILL");
      await waitForExit(child);

      const recovered = await reopenInterruptedView(dir);
      const host = recovered.host;
      try {
        await host.settled();
        const view = await host.snapshot();
        const thought = view.entries.map((entry) => entry.thinking ?? "").join("\n");
        assert.equal(thought.includes("committed-partial"), true, stderr);
        assert.equal(thought.includes("not-yet-committed-tail"), false);
        assert.equal(
          view.entries.some((entry) => entry.text.includes("final-answer-text")),
          false,
        );
        assert.equal(
          view.entries.some((entry) => entry.id.startsWith("partial:")),
          false,
        );
      } finally {
        await recovered.close();
      }
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  },
);

test("a session is blank until its first turn, and never blank again once it has a title", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const fresh = await host.snapshot();
    assert.equal(fresh.blank, true);
    assert.equal(fresh.entries.length, 0);
    assert.equal(fresh.title, undefined);

    await host.submit("hello", "blank-1");
    const used = await host.snapshot();
    assert.equal(used.blank, false);
    assert.equal(used.title !== undefined, true);
    assert.equal(used.entries.length > 0, true);
  } finally {
    await host.close();
  }
});

test("a wired snapshot still matches the session view schema", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const fresh = await host.snapshot();
    assert.equal(Value.Check(SessionViewSchema, fresh), true);
    await host.submit("hello", "schema-1");
    const used = await host.snapshot();
    assert.equal(Value.Check(SessionViewSchema, used), true);
    assert.equal(
      used.entries.some((entry) => entry.text === "mock: hello"),
      true,
    );
  } finally {
    await host.close();
  }
});

test("only the entry the host publishes from pi.live carries partial", async () => {
  const dir = await tempDir();
  const marker = "committed-partial";
  const host = await openTestHost({
    dataDir: dir,
    tokensPerSecond: 8,
    reply: () =>
      fauxAssistantMessage([
        fauxThinking(`${marker}\n${"word ".repeat(4000)}`),
        fauxText("final-answer-text"),
      ]),
  });
  try {
    let flaggedDuringRun = -1;
    const stop = await host.watchSession(host.rootSessionId, (view) => {
      const flagged = view.entries.filter((entry) => entry.partial === true).length;
      if (flagged > 0) flaggedDuringRun = flagged;
    });
    const pending = host.submit("go", "partial-flag-1");
    await waitUntil("a partial-flagged entry", () => flaggedDuringRun > 0);
    assert.equal(flaggedDuringRun, 1);

    await host.abort(host.rootSessionId);
    await pending;
    const settled = await host.snapshot();
    assert.equal(
      settled.entries.some((entry) => entry.partial === true),
      false,
    );
    stop();
  } finally {
    await host.close();
  }
});

test("a foreground command never reaches the background-jobs roster", async () => {
  const dir = await tempDir();
  let calls = 0;
  const host = await openTestHost({
    dataDir: dir,
    // A real bash call long enough to outlive a frame, then the closing text so the run settles.
    reply: () => {
      calls += 1;
      return calls === 1
        ? fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                { command: "sleep 0.3; echo done", description: "sleep then echo done" },
                { id: "bash-foreground-1" },
              ),
            ],
            { stopReason: "toolUse" },
          )
        : "done";
    },
  });
  try {
    const frames: SessionView[] = [];
    const stop = await host.watchSession(host.rootSessionId, (frame) => frames.push(frame));
    try {
      await host.submit("run it", "job-foreground-1");
      await host.settled();
    } finally {
      stop();
    }
    // A foreground command is the awaited call behind the turn, not background work: no
    // frame carries its row while it runs or after it settles.
    assert.equal(
      frames.some((frame) => frame.jobs !== undefined),
      false,
    );
    assert.equal((await host.snapshot()).jobs, undefined);
  } finally {
    await host.close();
  }
});

test("a settled background job stays in the roster after it finishes", async () => {
  const dir = await tempDir();
  let calls = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      calls += 1;
      return calls === 1
        ? fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                {
                  command: "sleep 0.3; echo done",
                  description: "sleep then echo done",
                  run_in_background: true,
                },
                { id: "bash-background-1" },
              ),
            ],
            { stopReason: "toolUse" },
          )
        : "done";
    },
  });
  try {
    let settledSeen = false;
    const stop = await host.watchSession(host.rootSessionId, (frame) => {
      if ((frame.jobs ?? []).some((job) => job.status === "completed")) settledSeen = true;
    });
    try {
      await host.submit("run it", "job-background-1");
      await host.settled();
      await waitUntil("the settled background row", () => settledSeen);
    } finally {
      stop();
    }
    // Upstream keeps a settled background/promoted record in its roster and renders it under
    // "Finished", so the header control stays after the work ends; this host does the same.
    const view = await host.snapshot();
    const kept = view.jobs?.find((job) => job.status === "completed");
    assert.ok(kept !== undefined, "a settled background row stays in the roster");
    assert.equal(kept.origin, "background");
    assert.equal(kept.kind, "bash");
  } finally {
    await host.close();
  }
});

test("a restarted host paints a settled background job from the durable records", async () => {
  const dir = await tempDir();
  let calls = 0;
  const first = await openTestHost({
    dataDir: dir,
    reply: () => {
      calls += 1;
      return calls === 1
        ? fauxAssistantMessage(
            [
              fauxToolCall(
                "bash",
                {
                  command: "sleep 0.3; echo done",
                  description: "sleep then echo done",
                  run_in_background: true,
                },
                { id: "bash-restart-1" },
              ),
            ],
            { stopReason: "toolUse" },
          )
        : "done";
    },
  });
  try {
    await first.submit("run it", "job-restart-1");
    await first.settled();
    await waitUntil("the settled background row before the restart", async () => {
      const view = await first.snapshot();
      return view.jobs?.some((job) => job.status === "completed") === true;
    });
  } finally {
    await first.close();
  }

  // The new process owns an empty registry: the row can only come from the session log.
  const second = await openTestHost({ dataDir: dir });
  try {
    const view = await second.snapshot();
    const kept = view.jobs?.find((job) => job.status === "completed");
    assert.ok(kept !== undefined, "the settled background row survives the restart");
    assert.equal(kept.origin, "background");
    assert.equal(kept.kind, "bash");
    // The output ring died with the first process: the row carries no coordinates to
    // disclose, and the page draws it as a static finished line.
    assert.equal(kept.output.total, 0);
    assert.equal(kept.output.earliest, 0);
  } finally {
    await second.close();
  }
});

test("a committed compaction entry carries its manual flag and its shadowed counts", async () => {
  const dir = await tempDir();
  // The last assistant message must alone exceed the 20000-token keep-recent
  // window, or compaction finds nothing to summarize. The summarizer's own
  // prompt starts with `<conversation>`, so it answers with a short summary.
  const host = await openTestHost({
    dataDir: dir,
    reply: (prompt) =>
      prompt.startsWith("<conversation>") ? "a clean summary" : "word ".repeat(17_000),
  });
  try {
    // The persisted family reaches a live frame, not only a snapshot.
    let watched: readonly CommandRowView[] | undefined;
    const stop = await host.watchSession(host.rootSessionId, (frame) => {
      if ((frame.commands?.length ?? 0) > 0) watched = frame.commands;
    });
    try {
      await host.submit("compress me", "compact-1");
      const taskId = await host.compact(host.rootSessionId, "focus");
      assert.match(taskId, /^[0-9]+$/);
      await host.settled();
      await waitUntil("the settled compaction row", async () =>
        (await host.commands(host.rootSessionId)).every((row) => row.state !== "running"),
      );
      await waitUntil("the watched command row", () => watched?.[0]?.command === "compact");
    } finally {
      stop();
    }

    const view = await host.snapshot();
    const rows = view.entries.filter((entry) => entry.kind === "pi.compaction");
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.compaction?.manual, true);
    // The harness records no counts of its own; the host derives them from the
    // marker's `head` and the committed prefix it shadowed, so the marker prints
    // Upstream's copy instead of no counts.
    assert.equal(typeof row?.compaction?.shadowedCount, "number");
    assert.ok((row?.compaction?.shadowedCount ?? 0) > 0);
    assert.equal(typeof row?.compaction?.shadowedTokens, "number");
    assert.ok((row?.compaction?.shadowedTokens ?? 0) > 0);
    const reason = row?.compaction?.reason;
    assert.equal(reason, "manual");
    assert.deepEqual(Object.keys(row?.compaction ?? {}).sort(), [
      "manual",
      "reason",
      "shadowedCount",
      "shadowedTokens",
      "summary",
    ]);
    assert.equal(row?.compaction?.summary?.includes("a clean summary"), true);
    assert.equal(row?.compaction?.summary, row?.text);

    // A committed attempt keeps the checkpoint's own id, so the page draws one row.
    const commands = await host.commands(host.rootSessionId);
    assert.equal(commands.length, 1);
    assert.equal(commands[0]?.id, row?.id);
    assert.equal(commands[0]?.state, "done");
    assert.equal(commands[0]?.anchorEntryId, row?.id);
    assert.equal(view.commands?.[0]?.id, row?.id);
  } finally {
    await host.close();
  }
});

test("a compaction head marker presents the committed transcript, not the active context", async () => {
  const dir = await tempDir();
  // The oversized answer alone exceeds Pi's keep-recent window, so the manual
  // compaction really shadows the earlier entries.
  const host = await openTestHost({
    dataDir: dir,
    reply: (prompt) =>
      prompt.startsWith("<conversation>") ? "a clean summary" : "word ".repeat(17_000),
  });
  try {
    await host.submit("first question", "committed-transcript-1");
    await host.submit("second question", "committed-transcript-2");
    await host.compact(host.rootSessionId, "focus");
    await host.settled();
    await waitUntil("the settled compaction row", async () =>
      (await host.commands(host.rootSessionId)).every((row) => row.state !== "running"),
    );

    const view = await host.snapshot();
    // Commit order: the marker stays where the harness committed it, instead of being
    // hoisted to the front as the model's active context view would present it.
    assert.equal(view.entries.at(-1)?.kind, "pi.compaction");
    assert.notEqual(view.entries[0]?.kind, "pi.compaction");
    // Both human turns survive the compaction, because the page draws the committed log.
    assert.equal(view.entries.filter((entry) => entry.kind === "pi.user").length, 2);
    assert.deepEqual(
      view.turns?.map((turn) => turn.index),
      [1, 2],
    );
    // Whole-log statistics and requests fold the committed log, not the surviving tail.
    const assistants = view.entries.filter((entry) => entry.kind === "pi.assistant").length;
    assert.equal(view.sessionStats?.turns, 2);
    assert.equal(view.sessionStats?.steps, assistants);
    assert.equal(view.requests?.length, assistants);
    // The composition still prices the baseline prompt and the retained tool envelope
    // after the marker shadowed the entries that carried them.
    assert.ok((view.contextBreakdown?.systemTokens ?? 0) > 0);
    assert.ok((view.contextBreakdown?.toolsTokens ?? 0) > 0);
    assert.equal(
      (view.contextBreakdown?.systemTokens ?? 0) +
        (view.contextBreakdown?.toolsTokens ?? 0) +
        (view.contextBreakdown?.messageTokens ?? 0) >=
        (view.contextBreakdown?.systemTokens ?? 0) + (view.contextBreakdown?.toolsTokens ?? 0),
      true,
    );
    // Spend is the committed responses' recorded usage and agrees with the ledger of
    // requests the same transcript projects.
    const requestInput = (view.requests ?? []).reduce(
      (total, request) => total + (request.usage?.input ?? 0),
      0,
    );
    assert.equal(view.usage?.input ?? 0, requestInput);
  } finally {
    await host.close();
  }
});

test("a settled manual compaction reaches an open view feed", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    reply: (prompt) =>
      prompt.startsWith("<conversation>") ? "a clean summary" : "word ".repeat(17_000),
  });
  try {
    await host.submit("compress me", "compact-frame-1");
    let settledRow: CommandRowView | undefined;
    const stop = await host.watchSession(host.rootSessionId, (frame) => {
      const row = frame.commands?.find((candidate) => candidate.command === "compact");
      if (row?.state === "done") settledRow = row;
    });
    try {
      await host.compact(host.rootSessionId);
      await waitUntil("the settled command row on a frame", () => settledRow !== undefined);
      const view = await host.snapshot();
      const compaction = view.entries.find((entry) => entry.kind === "pi.compaction");
      assert.ok(settledRow);
      assert.ok(compaction);
      // The checkpoint owns the id, and the row only reaches the feed if the
      // terminal da.command write re-presented the refreshed cache.
      assert.equal(settledRow.id, compaction.id);
      assert.equal(settledRow.anchorEntryId, compaction.id);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test(
  "a compaction interrupted by a crash is stopped and its command row fails",
  { timeout: 30_000 },
  async () => {
    const dir = await tempDir();
    // Seed a transcript big enough that compaction has a range to summarize.
    const seed = await openTestHost({
      dataDir: dir,
      reply: (prompt) =>
        prompt.startsWith("<conversation>") ? "a clean summary" : "word ".repeat(17_000),
    });
    try {
      await seed.submit("seed the transcript", "seed-1");
    } finally {
      await seed.close();
    }

    const child = spawn(
      process.execPath,
      [
        "--import",
        "vite-plus/register",
        fileURLToPath(new URL("./crash-child.ts", import.meta.url)),
        dir,
        "compaction",
      ],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    try {
      // Printed after compact() returns, so the running row has its task id recorded
      // and the summarizer is held open by the child's 30 s scripted delay.
      await waitForStdout(child, "compaction-admitted\n");
      child.kill("SIGKILL");
      await waitForExit(child);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }

    const recovered = await reopenInterruptedView(dir, (prompt) =>
      prompt.startsWith("<conversation>") ? "a clean summary" : "done",
    );
    const host = recovered.host;
    try {
      await host.settled();
      // The read that reconciles the row is host.commands(); a frame read reconciles
      // through the same rememberCommands path.
      await waitUntil("the reconciled command row", async () => {
        const rows = await host.commands(host.rootSessionId);
        return rows.length === 1 && rows[0]?.state !== "running";
      });
      const rows = await host.commands(host.rootSessionId);
      const view = await host.snapshot();
      const compacted = view.entries.filter((entry) => entry.kind === "pi.compaction");
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.state, "failed", stderr);
      // Paused recovery aborts the unfinished summarizer rather than replaying it.
      // No summary marker is forged from a task the prior process never finished.
      assert.equal(compacted.length, 0);
    } finally {
      await recovered.close();
    }
  },
);

test("a compaction admitted during a run keeps one row with the checkpoint's id", async () => {
  const dir = await tempDir();
  let replies = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: (prompt) => {
      if (prompt.startsWith("<conversation>")) return "a clean summary";
      replies += 1;
      if (replies === 1) return "word ".repeat(17_000);
      if (replies === 2) {
        return fauxAssistantMessage(
          [fauxToolCall("bash", { command: "sleep 1", description: "sleep for one second" })],
          {
            stopReason: "toolUse",
          },
        );
      }
      return "second done";
    },
  });
  try {
    await host.submit("seed the transcript", "busy-1");
    const pending = host.submit("work while compacting", "busy-2");
    await waitUntil("the run", async () => (await host.snapshot()).running);
    // The conversation is busy, so the summary is placed through a write submission
    // at the run's next boundary; the row must adopt that entry's id when it lands.
    await host.compact(host.rootSessionId);
    await pending;
    await host.settled();
    await waitUntil("the settled compaction row", async () => {
      const rows = await host.commands(host.rootSessionId);
      return rows.length === 1 && rows[0]?.state === "done";
    });
    const rows = await host.commands(host.rootSessionId);
    const view = await host.snapshot();
    const compacted = view.entries.filter((entry) => entry.kind === "pi.compaction");
    assert.equal(rows.length, 1);
    assert.equal(compacted.length, 1);
    assert.equal(rows[0]?.id, compacted[0]?.id);
    assert.equal(rows[0]?.anchorEntryId, compacted[0]?.id);
  } finally {
    await host.close();
  }
});

test("a failed manual compaction surfaces on the session view", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    reply: (prompt) => {
      if (prompt.startsWith("<conversation>")) {
        // The summarizer's own failure, which the harness records on pi.live for the
        // view to name; a non-retryable text so the task fails on the first attempt.
        return fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "summarizer refused the request",
        });
      }
      return "word ".repeat(17_000);
    },
  });
  try {
    await host.submit("seed the transcript", "failure-seed");
    await host.compact(host.rootSessionId);
    await host.settled();
    await waitUntil("the recorded compaction failure", async () => {
      const view = await host.snapshot();
      return view.compactionRequests?.some((request) => request.status === "error") === true;
    });
    const view = await host.snapshot();
    const failed = view.compactionRequests?.find((request) => request.status === "error");
    assert.equal(failed?.reason, "manual");
    assert.equal(
      failed?.error?.includes("summarizer refused the request"),
      true,
      failed?.error ?? "",
    );
    // The durable command row is that request's own source, so one attempt is drawn
    // once; the entry record carries no timestamp, so no completion time is invented.
    const rows = await host.commands(host.rootSessionId);
    assert.equal(rows[0]?.state, "failed");
    assert.equal(failed?.completedAt, undefined);
  } finally {
    await host.close();
  }
});

test("the command seam merges a running and a failed row into every frame", async () => {
  const dir = await tempDir();
  const running: CommandRowView = {
    id: "cmp-running",
    command: "compact",
    state: "running",
    summary: "Running…",
    source: "command",
    createdAt: 10,
  };
  const failed: CommandRowView = {
    id: "cmp-failed",
    command: "compact",
    state: "failed",
    summary: "Compaction failed · model refused",
    outcome: "model refused",
    source: "command",
    createdAt: 20,
  };
  // Passed newest first; the host presents oldest first.
  const host = await openTestHost({ dataDir: dir, commandRows: [failed, running] });
  try {
    const view = await host.snapshot();
    assert.deepEqual(view.commands, [running, failed]);
    assert.deepEqual(await host.commands(host.rootSessionId), [running, failed]);

    let watched: readonly CommandRowView[] | undefined;
    const stop = await host.watchSession(host.rootSessionId, (frame) => {
      watched = frame.commands;
    });
    try {
      await waitUntil("the seam frame", () => watched?.length === 2);
      assert.deepEqual(watched, [running, failed]);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("the command family keeps its newest fifty members", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    for (let index = 0; index < 55; index += 1) await host.compact(host.rootSessionId);
    await host.settled();
    await waitUntil("the capped family", async () =>
      (await host.commands(host.rootSessionId)).every((row) => row.state !== "running"),
    );
    assert.equal((await host.commands(host.rootSessionId)).length, 50);
  } finally {
    await host.close();
  }
});

test("a todo_write call lands the plan on the snapshot and on a live frame", async () => {
  const dir = await tempDir();
  let turn = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      turn += 1;
      if (turn === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall("todo_write", {
              todos: [
                { content: "first step", status: "in_progress" },
                { content: "second step", status: "pending" },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      return "planned";
    },
  });
  try {
    // The document is read through the host's own reader: a conversation view mounts
    // only the built-in `pi.*` docs, so `view.docs["da.todos"]` is never populated.
    let fromFrame: SessionView["todos"];
    const stop = await host.watchSession(host.rootSessionId, (view) => {
      if (view.todos !== undefined) fromFrame = view.todos;
    });
    await host.submit("plan it", "todo-1");
    await waitUntil("the plan on a frame", () => fromFrame !== undefined);
    assert.deepEqual(fromFrame, [
      { content: "first step", status: "in_progress" },
      { content: "second step", status: "pending" },
    ]);
    stop();

    const view = await host.snapshot();
    assert.deepEqual(view.todos, [
      { content: "first step", status: "in_progress" },
      { content: "second step", status: "pending" },
    ]);
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "todo_write");
    assert.equal(call?.rowState, "ok");
  } finally {
    await host.close();
  }
});

test("a present call lands the declaration, and never a file's contents", async () => {
  const dir = await tempDir();
  const workspace = await tempDir();
  await writeFile(join(workspace, "report.md"), "# the report body\n", "utf8");
  await writeFile(join(workspace, "summary.md"), "# the summary body\n", "utf8");
  let turn = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace,
    reply: () => {
      turn += 1;
      if (turn === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall("present", {
              files: [{ path: "report.md", description: "the findings" }],
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (turn === 3) {
        return fauxAssistantMessage(
          [fauxToolCall("present", { files: [{ path: "summary.md" }] })],
          { stopReason: "toolUse" },
        );
      }
      return turn === 2 ? "presented" : "presented again";
    },
  });
  try {
    await host.submit("deliver it", "present-1");
    const view = await host.snapshot();
    assert.deepEqual(view.presented, {
      files: [{ path: "report.md", description: "the findings" }],
    });
    // The tool stats a file; the string it never read must not reach the page.
    assert.equal(JSON.stringify(view.presented).includes("the report body"), false);
    // Entry order alone places the declaration on its own Turn: no client derivation.
    assert.deepEqual(view.turns?.[0]?.delivered, [
      { path: "report.md", description: "the findings" },
    ]);
    assert.equal(view.turns?.[1], undefined);

    await host.submit("deliver another", "present-2");
    const second = await host.snapshot();
    assert.deepEqual(second.turns?.[0]?.delivered, [
      { path: "report.md", description: "the findings" },
    ]);
    assert.deepEqual(second.turns?.[1]?.delivered, [{ path: "summary.md" }]);
    // The session-level declaration is still the newest one, not a per-turn merge.
    assert.deepEqual(second.presented, { files: [{ path: "summary.md" }] });

    // The grouping survives a reload because it is re-derived from committed entries.
    await host.close();
    const reopened = await openTestHost({ dataDir: dir, workspace });
    try {
      const reloaded = await reopened.snapshot();
      assert.deepEqual(reloaded.turns?.[0]?.delivered, [
        { path: "report.md", description: "the findings" },
      ]);
      assert.deepEqual(reloaded.turns?.[1]?.delivered, [{ path: "summary.md" }]);
    } finally {
      await reopened.close();
    }
  } finally {
    await host.close().catch(() => {});
  }
});

test("a running bash call publishes its output as the row's live window", async () => {
  const dir = await tempDir();
  let turn = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      turn += 1;
      if (turn === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall("bash", {
              command: "echo streaming; sleep 1",
              description: "stream output then sleep",
            }),
          ],
          {
            stopReason: "toolUse",
          },
        );
      }
      return "ran it";
    },
  });
  try {
    // The live window is the only producer of running output: `pi.live.tools` while
    // the call holds the round, gone once its result commits.
    let live: { output: string } | undefined;
    let liveState: string | undefined;
    const stop = await host.watchSession(host.rootSessionId, (view) => {
      const call = view.entries
        .flatMap((entry) => entry.tools ?? [])
        .find((tool) => tool.name === "bash");
      if (call?.live !== undefined && call.live.output.includes("streaming")) {
        live = call.live;
        liveState = call.rowState;
      }
    });
    await host.submit("stream it", "live-1");
    await waitUntil("a live window on a frame", () => live !== undefined);
    assert.equal(liveState, "running");
    stop();
    const view = await host.snapshot();
    const settled = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "bash");
    assert.equal(settled?.rowState, "ok");
    assert.equal(settled?.live, undefined);
    assert.equal(settled?.output?.includes("streaming"), true);
  } finally {
    await host.close();
  }
});

test("a bash call commits its own structured result as the row's details", async () => {
  const dir = await tempDir();
  let turn = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      turn += 1;
      if (turn === 1) {
        return fauxAssistantMessage(
          [fauxToolCall("bash", { command: "echo hello", description: "say hello" })],
          {
            stopReason: "toolUse",
          },
        );
      }
      return "ran it";
    },
  });
  try {
    await host.submit("run it", "bash-1");
    const view = await host.snapshot();
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "bash");
    assert.equal(call?.rowState, "ok");
    // `bash` computes `{ output, truncated, exitCode }` and returns it as
    // `structuredOutput`, which the entry does not carry; the installed wrap
    // promotes it into `details`, which is what the row reads.
    const details = call?.details as { exitCode?: number; truncated?: boolean } | undefined;
    assert.equal(details?.exitCode, 0);
    assert.equal(typeof details?.truncated, "boolean");
    assert.equal(call?.output?.includes("hello"), true);
    assert.equal(typeof call?.durationMs, "number");
  } finally {
    await host.close();
  }
});

test("the open feed serves the tail page and loadEarlier widens it to the whole log", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const id = host.rootSessionId;
    // 26 turns commit 52 entries, so a 50-entry tail page omits exactly one turn.
    for (let turn = 1; turn <= 26; turn += 1) {
      const result = await host.submit(`turn ${turn}`, `window-${turn}`);
      assert.equal(result.status, "done");
    }
    const full = await host.snapshot();
    assert.ok(full.entries.length > 50, "the fixture must exceed one page");

    const frames: SessionView[] = [];
    const stop = await host.watchSession(id, (view) => frames.push(view));
    try {
      await waitUntil("the tail-page frame", () => frames.length > 0);
      const first = frames.at(-1);
      assert.ok(first !== undefined);
      // The page is a bounded tail aligned to a turn start; the widening rule can
      // make it longer than 50 but never the whole log.
      assert.ok(first.entries.length >= 50 && first.entries.length < full.entries.length);
      assert.equal(first.hasMoreEarlier, true);
      assert.equal(first.entries[0]?.kind, "pi.user");
      const firstId = first.entries[0]?.id;
      const before = full.entries.slice(
        0,
        full.entries.findIndex((entry) => entry.id === firstId),
      );
      assert.equal(first.omittedTurns, before.filter((entry) => entry.kind === "pi.user").length);
      assert.equal(first.entries.at(-1)?.id, full.entries.at(-1)?.id);

      // The window starts one turn in, so one earlier page reaches the first entry.
      const hasMore = await host.loadEarlier(id);
      assert.equal(hasMore, false);
      await waitUntil(
        "the whole-log frame",
        () => frames.at(-1)?.entries.length === full.entries.length,
      );
      const whole = frames.at(-1);
      assert.ok(whole !== undefined);
      assert.equal(whole.hasMoreEarlier, undefined);
      assert.equal(whole.omittedTurns, undefined);
      assert.equal(whole.turns?.length, full.turns?.length);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("a short session opens as the whole log with no earlier page", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    await host.submit("only turn", "short-1");
    const frames: SessionView[] = [];
    const stop = await host.watchSession(host.rootSessionId, (view) => frames.push(view));
    try {
      await waitUntil("the whole-log frame", () => frames.length > 0);
      const view = frames.at(-1);
      assert.ok(view !== undefined);
      assert.equal(view.hasMoreEarlier, undefined);
      assert.equal(view.omittedTurns, undefined);
      assert.equal(await host.loadEarlier(host.rootSessionId), false);
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("two consecutive committed frames after an append carry the same appended transcript", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, reply: (prompt) => `answer: ${prompt}` });
  try {
    const frames: SessionView[] = [];
    const stop = await host.watchSession(host.rootSessionId, (view) => frames.push(view));
    try {
      await host.submit("first question", "cache-append-1");
      await host.settled();
      await waitUntil("the committed answer frame", () =>
        frames.some((view) =>
          view.entries.some((entry) => entry.text === "answer: first question"),
        ),
      );
      // A title write publishes no committed entry of its own: the refreshed frame
      // re-presents the same committed log through the conversation's presentation memo.
      await host.renameSession(host.rootSessionId, "Renamed after the append");
      await waitUntil(
        "the refreshed frame",
        () => frames.at(-1)?.title === "Renamed after the append",
      );
    } finally {
      stop();
    }
    const withAnswer = frames.filter((view) =>
      view.entries.some((entry) => entry.text === "answer: first question"),
    );
    assert.ok(
      withAnswer.length >= 2,
      `expected two frames with the appended answer, got ${String(withAnswer.length)}`,
    );
    const before = withAnswer.at(-2);
    const after = withAnswer.at(-1);
    assert.ok(before !== undefined && after !== undefined);
    // The cached second frame states exactly the committed transcript the first did.
    assert.deepEqual(after.entries, before.entries);
    assert.equal(after.title, "Renamed after the append");
  } finally {
    await host.close();
  }
});
