import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { FauxContentBlock } from "@earendil-works/pi-ai";
import type { GoalJudge, GoalJudgeInput } from "@durable-agents/host-goal";
import { isRecord, journalText } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";
import { scripted, toolTurn, waitUntil } from "./tools/test-harness.js";

/**
 * The goal capability end to end: the `/goal` command and its durable view, the three
 * model tools through the real registry, and the round driver that continues an armed
 * goal from one quiescent settle to the next.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function dataDir(): Promise<string> {
  return tempDir("da-goal-data-");
}

/** A reply that keeps ordinary turns short and answers goal rounds cheaply. */
function quietReply(): string | readonly FauxContentBlock[] {
  return "done";
}

/**
 * A judge that always continues. These suites are about the round loop, so the judge must
 * answer without spending a scripted model reply (the mock provider answers every request
 * from the same script the rounds read).
 */
function continueJudge(): { goalJudge: GoalJudge; inputs: GoalJudgeInput[] } {
  const inputs: GoalJudgeInput[] = [];
  return {
    goalJudge: {
      async judge(input) {
        inputs.push(input);
        return { verdict: "continue" };
      },
    },
    inputs,
  };
}

/** Every committed `da.goal-verdict` entry's data, in commit order, read from the journal. */
async function committedGoalVerdicts(dataDir: string): Promise<Record<string, unknown>[]> {
  const verdicts: Record<string, unknown>[] = [];
  for (const line of (await journalText(dataDir)).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(record) || record["type"] !== "commit" || !Array.isArray(record["writes"])) {
      continue;
    }
    for (const write of record["writes"] as readonly unknown[]) {
      if (!isRecord(write) || write["type"] !== "entry") continue;
      const value = write["value"];
      if (!isRecord(value) || value["kind"] !== "da.goal-verdict") continue;
      const data = value["data"];
      if (isRecord(data)) verdicts.push(data);
    }
  }
  return verdicts;
}

test("/goal creates, shows, pauses, resumes, edits and clears the durable goal", async () => {
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-goal-"),
    goalJudge: continueJudge().goalJudge,
    reply: quietReply,
  });
  const session = host.rootSessionId;
  try {
    // No document: the view states nothing rather than an empty goal.
    assert.equal((await host.snapshot()).goal, undefined);

    const created = await host.goalCommand(session, "Ship the release");
    assert.equal(created.ok, true);
    assert.match(created.text, /Status: active/);
    assert.match(created.text, /Rounds: 0\/256/);
    assert.match(created.text, /Activation: armed/);
    // A created goal starts working: stop the loop at once so the state assertions are
    // about the command surface, not the rounds.
    assert.equal((await host.goalCommand(session, "pause")).ok, true);

    const view = await host.snapshot();
    assert.equal(view.goal?.phase, "paused");
    assert.equal(view.goal?.objective, "Ship the release");
    assert.equal(view.goal?.activation, "disarmed");

    const duplicate = await host.goalCommand(session, "another goal");
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.text, /A goal is already paused/);

    const resumed = await host.goalCommand(session, "resume");
    assert.equal(resumed.ok, true);
    assert.match(resumed.text, /Status: active/);
    assert.equal((await host.snapshot()).goal?.activation, "armed");
    assert.equal((await host.goalCommand(session, "pause")).ok, true);

    const edited = await host.goalCommand(session, "edit Ship the release today");
    assert.equal(edited.ok, true);
    assert.match(edited.text, /Goal updated/);
    assert.equal((await host.snapshot()).goal?.objective, "Ship the release today");

    const invalid = await host.goalCommand(session, "edit");
    assert.equal(invalid.ok, false);

    const cleared = await host.goalCommand(session, "clear");
    assert.equal(cleared.text, "Goal cleared.");
    assert.equal((await host.snapshot()).goal, undefined);
  } finally {
    await host.close();
  }
});

test("create_goal starts a goal and the round driver continues it until the cap", async () => {
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-goal-"),
    goalJudge: continueJudge().goalJudge,
    reply: scripted([
      toolTurn("create_goal", { objective: "Reach the summit", max_goal_rounds: 1 }, "goal-create"),
      "started",
      "finished the first round",
    ]),
  });
  try {
    const result = await host.submit("start a long-running goal", "goal-1");
    assert.equal(result.status, "done");
    const created = await host.snapshot();
    assert.equal(created.goal?.objective, "Reach the summit");
    assert.equal(created.goal?.phase, "active");
    assert.equal(created.goal?.activation, "armed");

    // The settle admits one automatic round; the round is a committed entry whose
    // text is the model-visible instruction and whose data keeps the provenance.
    await waitUntil(async () => (await host.snapshot()).goal?.roundsStarted === 1, 10_000);
    const roundView = await host.snapshot();
    const round = roundView.entries.find((entry) => entry.text.includes("<goal_round>"));
    assert.ok(round !== undefined, "the round prompt is a committed transcript entry");
    assert.match(round.text, /Round: 1\/1/);
    assert.match(round.text, /Reach the summit/);

    // The cap is the loop's bound: the next drive blocks the goal instead of admitting.
    await waitUntil(async () => {
      const view = await host.snapshot();
      return view.goal?.phase === "blocked" && view.goal.blockedReason?.code === "round-limit";
    }, 10_000);
    assert.equal(
      (await host.snapshot()).goal?.blockedReason?.message,
      "Goal reached its configured limit of 1 rounds.",
    );
  } finally {
    await host.close();
  }
});

test("a goal round cannot block early, and the exact round may complete", async () => {
  let ref: { id: string; revision: number } | undefined;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-goal-"),
    goalJudge: continueJudge().goalJudge,
    // The create command starts the first round at once; the script plays the round's
    // first request (an early block, refused), its continuation, then the next round's
    // completion. A function step reads the ref the test learns after create. The group
    // commit publishes the drive's first request before the test's own snapshot may have
    // resolved, so if the ref is not yet known the round answers in words and the driver's
    // next round carries the block; the assertion holds either way.
    reply: scripted([
      () =>
        ref === undefined
          ? "waiting for the goal"
          : toolTurn(
              "update_goal",
              {
                action: "blocked",
                blocked_reason: "stuck",
                goal_id: ref.id,
                revision: ref.revision,
              },
              "goal-block",
            ),
      "still going",
      () =>
        toolTurn(
          "update_goal",
          { action: "complete", goal_id: ref?.id ?? "", revision: ref?.revision ?? 0 },
          "goal-complete",
        ),
      "done",
    ]),
  });
  try {
    assert.equal((await host.goalCommand(host.rootSessionId, "Reach the summit")).ok, true);
    const created = (await host.snapshot()).goal;
    assert.ok(created !== undefined);
    ref = { id: created.id, revision: created.revision };

    // The first automatic round reports blocked after one round: the policy's threshold
    // refuses it, and the tool result carries the stable code.
    await waitUntil(async () => {
      const view = await host.snapshot();
      return view.entries
        .flatMap((entry) => entry.tools ?? [])
        .some((tool) => tool.name === "update_goal");
    }, 10_000);
    const refused = await host.snapshot();
    const blockedCall = refused.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "update_goal");
    assert.ok(blockedCall !== undefined);
    assert.equal(
      (blockedCall.details as { code?: string } | undefined)?.code,
      "GOAL_TOOL_BLOCK_THRESHOLD",
    );
    assert.equal(refused.goal?.phase, "active");

    // The next round may complete the goal: its round is the exact current one.
    await waitUntil(async () => (await host.snapshot()).goal?.phase === "complete", 15_000);
    assert.equal((await host.snapshot()).goal?.activation, "disarmed");
  } finally {
    await host.close();
  }
});

test("a human turn may complete a blocked goal", async () => {
  let ref: { id: string; revision: number } | undefined;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-goal-"),
    goalJudge: continueJudge().goalJudge,
    reply: scripted([
      toolTurn("create_goal", { objective: "Reach the summit", max_goal_rounds: 1 }, "goal-create"),
      "started",
      "finished the first round",
      () =>
        toolTurn(
          "update_goal",
          { action: "complete", goal_id: ref?.id ?? "", revision: ref?.revision ?? 0 },
          "goal-complete-human",
        ),
      "done",
    ]),
  });
  try {
    await host.submit("start a long-running goal", "goal-human-1");
    // The single-round cap blocks the goal at the next drive; a blocked goal still
    // accepts a direct-human completion.
    await waitUntil(async () => {
      const view = await host.snapshot();
      return view.goal?.phase === "blocked" && view.goal.blockedReason?.code === "round-limit";
    }, 10_000);
    const blocked = (await host.snapshot()).goal;
    assert.ok(blocked !== undefined);
    ref = { id: blocked.id, revision: blocked.revision };

    await host.submit("record the completion", "goal-human-2");
    await waitUntil(async () => (await host.snapshot()).goal?.phase === "complete", 10_000);
    assert.equal((await host.snapshot()).goal?.activation, "disarmed");
  } finally {
    await host.close();
  }
});

test("the judge's done verdict completes the goal and is recorded once", async () => {
  const dir = await dataDir();
  const judges: GoalJudgeInput[] = [];
  const host = await openTestHost({
    dataDir: dir,
    workspace: await tempDir("da-goal-"),
    reply: quietReply,
    goalJudge: {
      async judge(input) {
        judges.push(input);
        return { verdict: "done", reason: "the release is published" };
      },
    },
  });
  try {
    assert.equal((await host.goalCommand(host.rootSessionId, "Publish the release")).ok, true);
    // The first round runs unjudged (the turn that created the goal is no evidence about
    // it); the round's own settle is the first judged one.
    await waitUntil(async () => (await host.snapshot()).goal?.phase === "complete", 15_000);
    const view = await host.snapshot();
    assert.equal(view.goal?.activation, "disarmed");
    assert.equal(view.goal?.roundsStarted, 1);
    // One judge call on the round that settled, one committed record, and the record names
    // the verdict, the revision it was about, and the objective the judge read.
    assert.equal(judges.length, 1);
    assert.equal(judges[0]?.round, 1);
    assert.equal(judges[0]?.goal.objective, "Publish the release");
    assert.equal((judges[0]?.lastAssistantText ?? "").trim().length > 0, true);
    const verdicts = await committedGoalVerdicts(dir);
    assert.equal(verdicts.length, 1);
    // The record cites the committed assistant entry it judged, so the call is attributable.
    const judgedEntry = view.entries.filter((entry) => entry.kind === "pi.assistant").at(-1);
    assert.ok(judgedEntry !== undefined);
    assert.deepEqual(verdicts[0], {
      goalId: view.goal?.id,
      revision: 1,
      round: 1,
      verdict: "done",
      objective: "Publish the release",
      reason: "the release is published",
      entryId: judgedEntry.id,
    });
    // The record is log-only: the page receives no row for it.
    assert.equal(
      view.entries.some((entry) => entry.kind === "da.goal-verdict"),
      false,
    );
  } finally {
    await host.close();
  }
});
