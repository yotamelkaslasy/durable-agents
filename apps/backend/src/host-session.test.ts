import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { test } from "node:test";

import type { SessionView, SubmitAttachment } from "@durable-agents/contracts";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import {
  AttachmentLimitError,
  UnknownModelError,
  UnsupportedThinkingLevelError,
} from "@durable-agents/host-session";

import { openHost } from "./host.js";
import { DEFAULT_OPENROUTER_MODEL_ID, createOpenRouterModels } from "./openrouter.js";
import {
  committedAgentValue,
  committedSessionStatuses,
  committedTurnBrackets,
  committedUsageValue,
  journalText,
  tempDir,
  waitUntil,
} from "./testing/host-suite.js";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./testing/mock-models.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

test("abort ends a delayed run and the same requestId stays that submission", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 60_000 });
  try {
    const id = host.rootSessionId;
    let running = false;
    const stopWatch = await host.watchSession(id, (view) => {
      running = view.running;
    });
    const pending = host.submit("hello", "abort-1");
    await waitUntil("running", () => running);
    await host.abort(id);
    const settled = await pending;
    assert.equal(settled.status, "unanswered");
    assert.equal(settled.reason, "aborted");
    const view = await host.snapshot();
    assert.equal(view.running, false);
    assert.equal(
      view.entries.some((entry) => entry.text.includes("mock:")),
      false,
    );

    const again = await host.submit("not sent", "abort-1");
    assert.equal(again.submissionId, settled.submissionId);
    assert.equal(again.status, "unanswered");
    const after = await host.snapshot();
    assert.equal(after.running, false);
    assert.equal(after.entries.filter((entry) => entry.kind === "pi.user").length, 1);
    assert.equal(
      after.entries.some((entry) => entry.text.includes("not sent")),
      false,
    );
    await host.abort(id);
    stopWatch();
  } finally {
    await host.close();
  }
});

test("cancelling a submit wait rejects promptly but the durable run still answers", async () => {
  const dir = await tempDir();
  const host = await openTestHost({
    dataDir: dir,
    replyDelayMs: 2_000,
    reply: (prompt) => `answer: ${prompt}`,
  });
  try {
    const held = withCancel(BACKGROUND_CONTEXT);
    const pending = host.submit("slow question", "cancel-wait-1", [], held.context);
    await waitUntil("the run", async () => (await host.snapshot()).running);

    // The caller's context is the wait's: cancelling it must reject the waiter with
    // the caller's own reason, well before the delayed reply arrives.
    const started = Date.now();
    held.cancel(new Error("caller closed"));
    const outcome = await Promise.race([
      pending.then(
        () => "resolved" as const,
        (error: unknown) => error,
      ),
      new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 2_000)),
    ]);
    assert.notEqual(outcome, "timeout");
    assert.notEqual(outcome, "resolved");
    assert.ok(outcome instanceof Error);
    assert.equal(outcome.message, "caller closed");
    assert.ok(Date.now() - started < 1_000, "the wait did not reject promptly");

    // A cancelled wait never cancels the work: the run reaches its committed answer.
    await host.settled();
    const view = await host.snapshot();
    assert.equal(
      view.entries.some(
        (entry) => entry.kind === "pi.assistant" && entry.text === "answer: slow question",
      ),
      true,
    );
    // The settled submission is reachable by its request id, not left unanswered.
    const replay = await host.submit("slow question", "cancel-wait-1");
    assert.equal(replay.status, "done");
  } finally {
    await host.close();
  }
});

test("a model that cannot think exposes only off and refuses any other level", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const view = await host.snapshot();
    assert.equal(view.thinkingLevel, "off");
    assert.deepEqual(view.thinkingLevels, ["off"]);
    await assert.rejects(
      () => host.setThinking(host.rootSessionId, "medium"),
      UnsupportedThinkingLevelError,
    );
    assert.equal((await host.snapshot()).thinkingLevel, "off");
  } finally {
    await host.close();
  }
});

test("the root session records the host default thinking level", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, sessionStorage: { compression: "none" } });
  const rootId = host.rootSessionId;
  try {
    // `SessionView.thinkingLevel` answers `off` for an absent key too; the committed
    // document is what proves this host's own recorded default.
    assert.equal((await host.snapshot()).thinkingLevel, "off");
  } finally {
    await host.close();
  }
  assert.equal((await committedAgentValue(dir, rootId))["thinkingLevel"], "off");
});

test("a supported thinking level survives reopen and an unsupported level is refused", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir, reasoning: true });
  const id = first.rootSessionId;
  try {
    const before = await first.snapshot();
    assert.equal(before.thinkingLevel, "off");
    assert.deepEqual(before.thinkingLevels, ["off", "minimal", "low", "medium", "high"]);
    await assert.rejects(() => first.setThinking(id, "xhigh"), UnsupportedThinkingLevelError);
    await assert.rejects(() => first.setThinking(id, "nope"), UnsupportedThinkingLevelError);
    assert.equal((await first.snapshot()).thinkingLevel, "off");
    assert.equal(await first.setThinking(id, "medium"), "medium");
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir: dir, reasoning: true });
  try {
    const view = await second.snapshot();
    assert.equal(view.thinkingLevel, "medium");
    assert.deepEqual(view.thinkingLevels, ["off", "minimal", "low", "medium", "high"]);
    assert.equal(view.model?.modelId, MOCK_MODEL_ID);
  } finally {
    await second.close();
  }
});

test("a mock session reports its catalog name and refuses an unknown id", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    assert.deepEqual(host.listModels(), [
      { id: MOCK_MODEL_ID, name: "Mock", contextWindow: 128000, reasoning: false },
    ]);
    const view = await host.snapshot();
    assert.deepEqual(view.model, {
      provider: MOCK_PROVIDER_ID,
      modelId: MOCK_MODEL_ID,
      name: "Mock",
      contextWindow: 128000,
    });
    assert.equal(view.title, undefined);
    await assert.rejects(() => host.setModel(host.rootSessionId, "nope"), UnknownModelError);
    assert.deepEqual(await host.sessionModel(host.rootSessionId), {
      provider: MOCK_PROVIDER_ID,
      modelId: MOCK_MODEL_ID,
    });
  } finally {
    await host.close();
  }
});

test("the first prompt writes a title document and a later prompt does not rewrite it", async () => {
  const dir = await tempDir();
  const first = await openTestHost({ dataDir: dir });
  const id = first.rootSessionId;
  const long = "a".repeat(130);
  try {
    assert.equal(
      (await first.listSessions()).find((session) => session.id === id)?.title,
      undefined,
    );
    await first.submit(long, "title-1");
    const titled = (await first.snapshot()).title;
    assert.equal(titled, `${"a".repeat(117)}…`);
    assert.equal((await first.listSessions()).find((session) => session.id === id)?.title, titled);
    await first.submit("second prompt", "title-2");
    assert.equal((await first.snapshot()).title, titled);
  } finally {
    await first.close();
  }

  const second = await openTestHost({ dataDir: dir });
  try {
    assert.equal((await second.snapshot()).title, `${"a".repeat(117)}…`);
    assert.equal(
      (await second.listSessions()).find((session) => session.id === id)?.title,
      `${"a".repeat(117)}…`,
    );
  } finally {
    await second.close();
  }
});

test("setModel rewrites only the named session and lists the host provider", async () => {
  const dir = await tempDir();
  const documents = await realpath(await tempDir());
  const runtime = createOpenRouterModels({ apiKey: "test-key" });
  // This test opens a fresh store with the real runtime shape, so it passes the first-use
  // Documents directory itself instead of going through `openTestHost`; no test may write
  // to the account's own Documents folder.
  const host = await openHost({ dataDir: dir, documentsDirectory: documents, runtime });
  try {
    const catalog = host.listModels();
    assert.equal(
      catalog.some((model) => model.id === MOCK_MODEL_ID),
      false,
    );
    assert.equal(
      catalog.some((model) => model.id === DEFAULT_OPENROUTER_MODEL_ID),
      true,
    );
    assert.equal(
      catalog.every((model) => Object.keys(model).join(",") === "id,name,contextWindow,reasoning"),
      true,
    );
    const other = await host.createSession(await firstWorkspaceId(host));
    const moved = await host.setModel(host.rootSessionId, "anthropic/claude-haiku-4.5");
    assert.equal(moved.provider, "openrouter");
    assert.equal(moved.modelId, "anthropic/claude-haiku-4.5");
    assert.equal(moved.name.length > 0, true);
    assert.equal(moved.contextWindow > 0, true);
    assert.deepEqual(await host.sessionModel(other), {
      provider: "openrouter",
      modelId: DEFAULT_OPENROUTER_MODEL_ID,
    });
    await assert.rejects(() => host.setModel(host.rootSessionId, "not-a-model"), UnknownModelError);
    assert.equal(
      (await host.sessionModel(host.rootSessionId))?.modelId,
      "anthropic/claude-haiku-4.5",
    );
  } finally {
    await host.close();
  }
});

test("turns is one per committed pi.user entry and each settled run records its bracket", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const fresh = await host.snapshot();
    assert.equal(fresh.turns, undefined);
    assert.equal(fresh.commands, undefined);

    await host.submit("first", "turn-1");
    await host.submit("second", "turn-2");
    const view = await host.snapshot();
    assert.equal(view.entries.filter((entry) => entry.kind === "pi.user").length, 2);
    assert.deepEqual(
      (view.turns ?? []).map((turn) => ({ index: turn.index, kind: turn.kind })),
      [
        { index: 1, kind: "human" },
        { index: 2, kind: "human" },
      ],
    );
    // Each settled run records the bracket it observed; a Turn's steps are its
    // committed responses. An unrecorded fact would stay absent - see the projector
    // test for that state; here the runs really happened.
    for (const turn of view.turns ?? []) {
      assert.equal(typeof turn.openedAt, "number", `turn ${turn.index} openedAt`);
      assert.equal(typeof turn.closedAt, "number", `turn ${turn.index} closedAt`);
      assert.equal(typeof turn.ranMs, "number", `turn ${turn.index} ranMs`);
      assert.equal(turn.steps, 1, `turn ${turn.index} steps`);
    }
    assert.equal(view.commands, undefined);
    assert.deepEqual(await host.commands(host.rootSessionId), []);
  } finally {
    await host.close();
  }
});

test("settled waits for the root conversation, not for another session's run", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 1_500 });
  try {
    const other = await host.createSession(await firstWorkspaceId(host));
    let otherRunning = false;
    const stop = await host.watchSession(other, (view) => {
      otherRunning = view.running;
    });
    try {
      const pending = host.submitSession(other, "slow elsewhere", "other-slow");
      await waitUntil("the other session's run", () => otherRunning);
      // The documented contract is the root conversation; a busy other session does
      // not hold this barrier.
      const started = Date.now();
      await host.settled();
      assert.ok(Date.now() - started < 1_000, "settled waited for another session's work");
      await pending;
    } finally {
      stop();
    }
  } finally {
    await host.close();
  }
});

test("a text attachment folds into a fenced block and the typed text still titles the session", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const result = await host.submit("look at this", "attach-text", [
      { kind: "text", name: "notes.txt", text: "hello attachment" },
    ]);
    assert.equal(result.status, "done");
    const view = await host.snapshot();
    const user = view.entries.find((entry) => entry.kind === "pi.user");
    // The parts flatten into one entry text, so the block follows the typed text.
    assert.equal(user?.text, "look at thisAttached file: notes.txt\n```\nhello attachment\n```");
    // The title comes from the typed text, never from an attachment label.
    assert.equal(view.title, "look at this");
  } finally {
    await host.close();
  }
});

test("an image attachment folds into an image part in the durable input", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
    await host.submit("see this", "attach-image", [
      { kind: "image", name: "shot.png", mimeType: "image/png", data: png },
    ]);
    const view = await host.snapshot();
    const user = view.entries.find((entry) => entry.kind === "pi.user");
    assert.equal(user?.text, "see thisAttached image: shot.png");
    // The durable entry records the image part itself, not only its label.
    const durable = await journalText(dir);
    assert.equal(durable.includes('"type":"image"'), true);
    assert.equal(durable.includes(`"data":"${png}"`), true);
    assert.equal(durable.includes('"mimeType":"image/png"'), true);
  } finally {
    await host.close();
  }
});

test("an over-limit attachment is refused before anything is written", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    const one = (name: string): SubmitAttachment => ({ kind: "text", name, text: "x" });
    await assert.rejects(
      () =>
        host.submit("hi", "over-files", [
          one("a.txt"),
          one("b.txt"),
          one("c.txt"),
          one("d.txt"),
          one("e.txt"),
          one("f.txt"),
        ]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "Attachment limit reached: 6 files (limit 5)",
    );
    await assert.rejects(
      () =>
        host.submit("hi", "over-image", [
          {
            kind: "image",
            name: "big.png",
            mimeType: "image/png",
            // Past the decoded per-image cap (ATTACHMENT_MAX_IMAGE_BYTES).
            data: Buffer.alloc(1_100_000).toString("base64"),
          },
        ]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "big.png: too large (1074KB > 977KB limit)",
    );
    await assert.rejects(
      () =>
        host.submit("hi", "over-text", [
          { kind: "text", name: "big.txt", text: "x".repeat(60_000) },
        ]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "big.txt: too large (59KB > 49KB limit)",
    );
    await assert.rejects(
      () => host.submit("hi", "empty-name", [{ kind: "text", name: "  ", text: "x" }]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "Attachment name must not be empty",
    );

    // Nothing was written: no title, no user entry.
    const view = await host.snapshot();
    assert.equal(view.entries.length, 0);
    assert.equal(
      view.entries.some((entry) => entry.kind === "pi.user"),
      false,
    );
    assert.equal(view.title, undefined);
  } finally {
    await host.close();
  }
});

test("a malformed image attachment is refused before anything is written", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    // Lenient base64 decoding would keep going here; the contract says base64, so a
    // hand-built call that is not wired at all is refused with nothing written.
    await assert.rejects(
      () =>
        host.submit("look", "bad-base64", [
          { kind: "image", name: "broken.png", mimeType: "image/png", data: "not base64!" },
        ]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "Image data is not base64: broken.png",
    );
    // The contract splits attachments by MIME; an image kind over non-image bytes lies.
    await assert.rejects(
      () =>
        host.submit("look", "bad-mime", [
          {
            kind: "image",
            name: "notes.png",
            mimeType: "text/plain",
            data: Buffer.from("hello").toString("base64"),
          },
        ]),
      (error: unknown) =>
        error instanceof AttachmentLimitError &&
        error.message === "Unsupported image type: text/plain",
    );
    const refused = await host.snapshot();
    assert.equal(refused.entries.length, 0);
    assert.equal(refused.title, undefined);

    // A canonical image passes both checks and folds into the durable input.
    const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
    await host.submit("see this", "valid-image", [
      { kind: "image", name: "shot.png", mimeType: "image/png", data: png },
    ]);
    assert.equal(
      (await host.snapshot()).entries.some((entry) => entry.kind === "pi.user"),
      true,
    );
  } finally {
    await host.close();
  }
});

test("a submit with no attachments stays the plain string it has always been", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  try {
    await host.submit("plain text", "no-attach");
    const durable = await journalText(dir);
    assert.equal(durable.includes('"content":"plain text"'), true);
    const view = await host.snapshot();
    assert.equal(view.entries.find((entry) => entry.kind === "pi.user")?.text, "plain text");
  } finally {
    await host.close();
  }
});

test("a submission time is recorded durably against the user entry", async () => {
  const dir = await tempDir();
  const before = Date.now();
  const host = await openTestHost({ dataDir: dir });
  let recorded: number | undefined;
  let conversationId = "";
  try {
    await host.submit("what time is it", "time-1");
    const view = await host.snapshot();
    const user = view.entries.find((entry) => entry.kind === "pi.user");
    const assistant = view.entries.find((entry) => entry.kind === "pi.assistant");
    recorded = user?.time;
    assert.equal(typeof recorded, "number");
    assert.ok(recorded !== undefined && recorded >= before && recorded <= Date.now());
    // Only the reader's own message carries a submission time.
    assert.equal(assistant?.time, undefined);
    conversationId = host.rootSessionId;
  } finally {
    await host.close();
  }
  const reopened = await openTestHost({ dataDir: dir });
  try {
    assert.equal(reopened.rootSessionId, conversationId);
    const view = await reopened.snapshot();
    const user = view.entries.find((entry) => entry.kind === "pi.user");
    assert.equal(user?.time, recorded);
  } finally {
    await reopened.close();
  }
});

test("a settled run records a durable Turn bracket that survives a reopen", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir });
  let recorded: { openedAt?: number; closedAt?: number; ranMs?: number; steps?: number } = {};
  try {
    await host.submit("time the turn", "turn-time-1");
    const view = await host.snapshot();
    const turn = view.turns?.[0];
    assert.ok(turn !== undefined);
    assert.equal(typeof turn.openedAt, "number");
    assert.equal(typeof turn.closedAt, "number");
    assert.equal(typeof turn.ranMs, "number");
    assert.ok(turn.ranMs !== undefined && turn.ranMs >= 0);
    assert.ok(turn.closedAt !== undefined && turn.openedAt !== undefined);
    assert.ok(turn.closedAt >= turn.openedAt);
    // The Turn's steps are its committed responses, recorded with the run.
    assert.equal(turn.steps, 1);
    recorded = {
      openedAt: turn.openedAt,
      closedAt: turn.closedAt,
      ranMs: turn.ranMs,
      steps: turn.steps,
    };
  } finally {
    await host.close();
  }
  const reopened = await openTestHost({ dataDir: dir });
  try {
    const turn = (await reopened.snapshot()).turns?.[0];
    assert.equal(turn?.openedAt, recorded.openedAt);
    assert.equal(turn?.closedAt, recorded.closedAt);
    assert.equal(turn?.ranMs, recorded.ranMs);
    assert.equal(turn?.steps, recorded.steps);
  } finally {
    await reopened.close();
  }
});

test("a settled run's ledger total reaches the session list and grows on the next settle", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, sessionStorage: { compression: "none" } });
  const id = host.rootSessionId;
  let settledTotal = 0;
  try {
    // A conversation that never called a model has no ledger row, so it states no total.
    const fresh = await host.createSession(await firstWorkspaceId(host));
    const freshRow = (await host.listSessions()).find((session) => session.id === fresh);
    assert.equal(freshRow?.usageTokens, undefined);

    await host.submit("first recorded turn", "usage-total-1");
    const firstRow = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(typeof firstRow?.usageTokens, "number");
    assert.ok((firstRow?.usageTokens ?? 0) > 0);

    await host.submit("second recorded turn", "usage-total-2");
    const secondRow = (await host.listSessions()).find((session) => session.id === id);
    // The settle re-read the ledger: the row now states the grown total.
    assert.ok((secondRow?.usageTokens ?? 0) > (firstRow?.usageTokens ?? 0));
    settledTotal = secondRow?.usageTokens ?? 0;
  } finally {
    await host.close();
  }
  // The row's figure is the ledger's model buckets summed over the four counters; the
  // scripted provider overwrites every response's usage, so the committed document is the
  // fact under test rather than the scripted response.
  const models = (await committedUsageValue(dir, id))["models"] as Record<
    string,
    { input: number; output: number; cacheRead: number; cacheWrite: number }
  >;
  const rows = Object.values(models);
  assert.ok(rows.length > 0, "the settled run recorded a model bucket");
  const ledgerTotal = rows.reduce(
    (sum, bucket) => sum + bucket.input + bucket.output + bucket.cacheRead + bucket.cacheWrite,
    0,
  );
  assert.equal(settledTotal, ledgerTotal);
});

test("a settled request records durable TTFT, generation and options facts that survive a reopen", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, tokensPerSecond: 1_000 });
  let recorded: {
    ttftMs?: number;
    generationMs?: number;
    maxTokens?: number;
    thinkingLevel?: string;
    stats?: SessionView["sessionStats"];
  } = {};
  try {
    await host.submit("time the request", "request-time-1");
    const view = await host.snapshot();
    const request = view.requests?.[0];
    assert.ok(request !== undefined);
    // The producer observed this stream: both boundaries are measured facts.
    assert.equal(typeof request.ttftMs, "number");
    assert.equal(typeof request.generationMs, "number");
    assert.ok((request.ttftMs ?? -1) >= 0);
    assert.ok((request.generationMs ?? -1) >= 0);
    // The host observed the stream's effective output ceiling, and the agent loop
    // recorded the level it requested. Both are durable request facts.
    assert.equal(typeof request.maxTokens, "number");
    assert.ok((request.maxTokens ?? 0) > 0);
    assert.equal(request.thinkingLevel, "off");
    // The whole-log statistics fold the same request's boundaries.
    const stats = view.sessionStats;
    assert.ok(stats !== undefined);
    assert.equal(stats.turns, 1);
    assert.equal(stats.steps, 1);
    assert.equal(stats.toolMs, 0);
    assert.equal(stats.ttftSteps, 1);
    assert.equal(stats.ttftMs, request.ttftMs);
    assert.equal(stats.decodeMs, request.generationMs);
    assert.equal(stats.decodeTokens, request.usage?.output);
    recorded = {
      ...(request.ttftMs === undefined ? {} : { ttftMs: request.ttftMs }),
      ...(request.generationMs === undefined ? {} : { generationMs: request.generationMs }),
      ...(request.maxTokens === undefined ? {} : { maxTokens: request.maxTokens }),
      ...(request.thinkingLevel === undefined ? {} : { thinkingLevel: request.thinkingLevel }),
      stats,
    };
  } finally {
    await host.close();
  }
  // Reopen: the facts are durable session facts, not this process's memory.
  const reopened = await openTestHost({ dataDir: dir });
  try {
    const view = await reopened.snapshot();
    assert.equal(view.requests?.[0]?.ttftMs, recorded.ttftMs);
    assert.equal(view.requests?.[0]?.generationMs, recorded.generationMs);
    assert.equal(view.requests?.[0]?.maxTokens, recorded.maxTokens);
    assert.equal(view.requests?.[0]?.thinkingLevel, recorded.thinkingLevel);
    assert.deepEqual(view.sessionStats, recorded.stats);
  } finally {
    await reopened.close();
  }
});

test("a busy submit is admitted as queued and claims no run bracket", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 1_000 });
  try {
    const first = host.submit("first prompt", "queued-claim-1");
    // The first run is live; its observed start is the clock the frame carries.
    await waitUntil("the first run", async () => (await host.snapshot()).running);
    const runOpenedAt = (await host.snapshot()).turns?.[0]?.openedAt;
    assert.equal(typeof runOpenedAt, "number");

    const result = await host.submit("second prompt", "queued-claim-2");
    assert.equal(result.status, "queued");
    const during = await host.snapshot();
    // Admitted without waiting for the live run: it is still running.
    assert.equal(during.running, true);
    // The queued row is on the view with its id, mode and text, oldest first.
    assert.deepEqual(during.queue, [
      { id: result.submissionId, mode: "followUp", text: "second prompt" },
    ]);
    // The queued submit never claimed the live run's start: the observed Turn bracket
    // is still the first input's.
    assert.equal(during.turns?.[0]?.openedAt, runOpenedAt);
    // The queued input has no entry yet: only its row exists.
    assert.equal(
      during.entries.some((entry) => entry.kind === "pi.user" && entry.text === "second prompt"),
      false,
    );

    await first;
    await host.settled();
    const after = await host.snapshot();
    // Placed by the boundary: the row left the queue and the entry is committed.
    assert.equal(after.queue, undefined);
    assert.equal(
      after.entries.some((entry) => entry.kind === "pi.user" && entry.text === "second prompt"),
      true,
    );
  } finally {
    await host.close();
  }
});

test("a queued follow-up's run gets a run status, reminder and Turn bracket", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 1_500 });
  try {
    const first = host.submit("first prompt", "follow-up-run-1");
    await waitUntil("the first run", async () => (await host.snapshot()).running);
    // The host-admitted run's observed start: the pending footer's clock and the durable
    // Turn bracket's opening instant (the existing B11 test reads the same field).
    const firstOpenedAt = (await host.snapshot()).turns?.[0]?.openedAt;
    assert.equal(typeof firstOpenedAt, "number");

    const second = await host.submit("second prompt", "follow-up-run-2");
    assert.equal(second.status, "queued");
    // Awaiting the first submit ends at the boundary that places the queued input and
    // starts the follow-up run in one commit.
    await first;

    // The follow-up run is live: its user entry is committed and a run is active. The
    // test host holds no Chord watch subscription, so snapshot() is the presented frame
    // that drives the run observer.
    await waitUntil("the live follow-up run", async () => {
      const view = await host.snapshot();
      return (
        view.running &&
        view.entries.some((entry) => entry.kind === "pi.user" && entry.text === "second prompt")
      );
    });
    const duringRow = (await host.listSessions()).find(
      (session) => session.id === host.rootSessionId,
    );
    // The regression: the first run's settle must not leave its own end on the rail
    // while the successor it handed the live run to is working.
    assert.equal(duringRow?.runStatus, "running");
    assert.equal(duringRow?.completionUnread, undefined);
    // No bracket before the follow-up settles: the observer writes it at the end.
    assert.equal((await host.snapshot()).turns?.[1]?.closedAt, undefined);

    // The follow-up ends with no successor. Only the frame-driven observer writes its
    // end status, the completed reminder and its own Turn bracket.
    await host.settled();
    await waitUntil("the follow-up run's completed reminder", async () => {
      // The snapshot is the presented frame that drives the observer; the list is the
      // durable read of what it wrote.
      await host.snapshot();
      const row = (await host.listSessions()).find((session) => session.id === host.rootSessionId);
      return row?.runStatus === "completed" && row?.completionUnread === true;
    });
    await waitUntil("the follow-up Turn bracket", async () => {
      const turn = (await host.snapshot()).turns?.[1];
      return typeof turn?.openedAt === "number" && typeof turn.closedAt === "number";
    });
    const after = await host.snapshot();
    const turns = after.turns ?? [];
    assert.equal(turns.length, 2);
    const followUpTurn = turns[1];
    assert.ok(followUpTurn !== undefined);
    assert.equal(typeof followUpTurn.openedAt, "number");
    assert.equal(typeof followUpTurn.closedAt, "number");
    assert.equal((followUpTurn.closedAt ?? 0) >= (followUpTurn.openedAt ?? 0), true);
    // The first run's host-admitted bracket is untouched by the follow-up's settlement.
    assert.equal(turns[0]?.openedAt, firstOpenedAt);
    assert.equal(typeof turns[0]?.closedAt, "number");
    // The follow-up's bracket opens at its own run's start, not the first run's.
    assert.equal(followUpTurn.openedAt !== firstOpenedAt, true);
  } finally {
    await host.close();
  }
});

test("two queued follow-ups each get their own Turn bracket", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 1_000 });
  try {
    const first = host.submit("first prompt", "handover-chain-1");
    await waitUntil("the first run", async () => (await host.snapshot()).running);
    const second = await host.submit("second prompt", "handover-chain-2");
    const third = await host.submit("third prompt", "handover-chain-3");
    assert.equal(second.status, "queued");
    assert.equal(third.status, "queued");
    // The first run ends and the second starts in the commit that places input 2; the
    // second ends and the third starts in the commit that places input 3. No submit waits
    // on either successor, so only the frame-driven observer can bracket them. The poll
    // must run through both handovers: a blind wait for idle would let a successor start
    // and finish between presented frames, and the observer would never see it live.
    await first;
    await waitUntil("both follow-up Turn brackets", async () => {
      const turns = (await host.snapshot()).turns ?? [];
      return (
        turns.length === 3 &&
        turns
          .slice(1)
          .every((turn) => typeof turn.openedAt === "number" && typeof turn.closedAt === "number")
      );
    });
    await waitUntil("the chain's completed reminder", async () => {
      // The snapshot drives the observer; the list is the durable read of its writes.
      await host.snapshot();
      const row = (await host.listSessions()).find((session) => session.id === host.rootSessionId);
      return row?.runStatus === "completed" && row?.completionUnread === true;
    });
    const view = await host.snapshot();
    const turns = view.turns ?? [];
    assert.equal(turns.length, 3);
    const secondTurn = turns[1];
    const thirdTurn = turns[2];
    assert.ok(secondTurn !== undefined && thirdTurn !== undefined);
    // Each successor's bracket is its own run's: the third run did not inherit the second
    // run's opening instant, and each close follows its own open.
    assert.equal(secondTurn.openedAt !== thirdTurn.openedAt, true);
    assert.equal((secondTurn.closedAt ?? 0) >= (secondTurn.openedAt ?? 0), true);
    assert.equal((thirdTurn.closedAt ?? 0) >= (thirdTurn.openedAt ?? 0), true);
  } finally {
    await host.close();
  }
});

test("a follow-up run is not written twice by the submit path", async () => {
  const dir = await tempDir();
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 2_000 });
  try {
    const first = host.submit("first prompt", "not-rewritten-1");
    await waitUntil("the first run", async () => (await host.snapshot()).running);
    const during = await host.snapshot();
    const runOpenedAt = during.turns?.[0]?.openedAt;
    assert.equal(typeof runOpenedAt, "number");
    const firstUser = during.entries.find(
      (entry) => entry.kind === "pi.user" && entry.text === "first prompt",
    );
    assert.ok(firstUser !== undefined);

    const second = await host.submit("second prompt", "not-rewritten-2");
    assert.equal(second.status, "queued");
    await first;
    // The host-admitted Turn's bracket, captured before the follow-up settles: the
    // follow-up's own settle must leave it unchanged.
    const firstSettled = await host.snapshot();
    const firstTurnOpenedAt = firstSettled.turns?.[0]?.openedAt;
    const firstTurnClosedAt = firstSettled.turns?.[0]?.closedAt;
    assert.equal(firstTurnOpenedAt, runOpenedAt);
    assert.equal(typeof firstTurnClosedAt, "number");
    // The host-admitted run's wait ended at the boundary that started the follow-up. Its
    // settle must state the successor's `running`, not its own end, and its Turn bracket
    // must keep the instant the submit path observed. The durable journal states both.
    const statuses = await committedSessionStatuses(dir);
    assert.equal(statuses.includes("completed"), false);
    assert.equal(statuses.at(-1), "running");
    const brackets = (await committedTurnBrackets(dir)).filter(
      (bracket) => bracket.entryId === firstUser.id,
    );
    assert.equal(brackets.length > 0, true);
    for (const bracket of brackets) {
      assert.equal(bracket.openedAt, runOpenedAt, "only the host-admitted run's observed start");
      assert.equal(typeof bracket.closedAt, "number");
    }

    // The live follow-up keeps the rail, and the view still opens the first Turn at the
    // host-admitted instant rather than the successor's own start.
    await waitUntil("the live follow-up run", async () => {
      const view = await host.snapshot();
      return (
        view.running &&
        view.entries.some((entry) => entry.kind === "pi.user" && entry.text === "second prompt")
      );
    });
    const row = (await host.listSessions()).find((session) => session.id === host.rootSessionId);
    assert.equal(row?.runStatus, "running");
    const afterStart = await host.snapshot();
    assert.equal(afterStart.turns?.[0]?.openedAt, runOpenedAt);
    const followUpOpenedAt = afterStart.turns?.[1]?.openedAt;
    if (typeof followUpOpenedAt === "number") {
      assert.equal(followUpOpenedAt !== runOpenedAt, true);
    }
    // Finish the handover so the host closes with no write in flight.
    await host.settled();
    await waitUntil("the follow-up Turn bracket", async () => {
      const turn = (await host.snapshot()).turns?.[1];
      return typeof turn?.openedAt === "number" && typeof turn.closedAt === "number";
    });
    await waitUntil("the follow-up settlement", async () => {
      await host.snapshot();
      const finalRow = (await host.listSessions()).find(
        (session) => session.id === host.rootSessionId,
      );
      return finalRow?.runStatus === "completed";
    });
    // After the follow-up's run, the first Turn's bracket is the one the submit path
    // recorded: neither settle rewrote it with the successor's clock.
    const final = await host.snapshot();
    assert.equal(final.turns?.[0]?.openedAt, firstTurnOpenedAt);
    assert.equal(final.turns?.[0]?.closedAt, firstTurnClosedAt);
  } finally {
    await host.close();
  }
});
