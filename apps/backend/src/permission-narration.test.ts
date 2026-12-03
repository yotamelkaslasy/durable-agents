import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { SessionView } from "@durable-agents/contracts";
import { permissionPresetText, permissionSwitchNotice } from "@durable-agents/host-tools";
import { type CapturedRequestMessage, captureRequestMessages } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";
import { toolTurn, waitUntil } from "./tools/test-harness.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-permission-narration-"));
  dirs.push(dir);
  return dir;
}

function contextTexts(view: SessionView, source: string): string[] {
  return view.entries
    .filter((entry) => entry.kind === "da.context" && entry.context?.source === source)
    .map((entry) => entry.text);
}

/** The runtime-context snapshots in one captured request, in model order. */
function requestSnapshots(request: readonly CapturedRequestMessage[]): string[] {
  return request
    .map((message) => message.text)
    .filter((text) => text.startsWith("Current runtime context."));
}

/** Wait for the run to park on a question, then return the question view. */
async function waitForQuestion(host: Awaited<ReturnType<typeof openTestHost>>) {
  let question: SessionView["question"];
  await waitUntil(async () => {
    question = (await host.snapshot()).question;
    return question !== undefined;
  });
  if (question === undefined) throw new Error("the run never parked on a question");
  return question;
}

/** The non-mutating hold: a question parks a live run under every preset. */
function holdTurn(id: string): ReturnType<typeof toolTurn> {
  return toolTurn(
    "ask_user_question",
    {
      questions: [
        {
          id: "hold",
          question: "Hold the run open?",
          options: [{ label: "Continue" }],
        },
      ],
    },
    id,
  );
}

/** Answer the parked question, releasing the run to its next model request. */
async function answerParkedQuestion(
  host: Awaited<ReturnType<typeof openTestHost>>,
  question: NonNullable<SessionView["question"]>,
): Promise<void> {
  await host.answerQuestion(host.rootSessionId, question.id, [question.options[0]?.id ?? ""]);
}

test("the first snapshot states the default preset and a change admits a notice", async () => {
  const host = await openTestHost({ dataDir: await tempDir(), reply: () => "done" });
  try {
    await host.submit("hello", "permission-narration-1");
    const first = await host.snapshot();
    const snapshots = contextTexts(first, "runtime-context");
    assert.equal(
      snapshots.some((text) => text.includes(permissionPresetText("auto"))),
      true,
    );
    assert.equal(contextTexts(first, "permission").length, 0);

    await host.setPermission(host.rootSessionId, "read-only");
    const changed = await host.snapshot();
    assert.deepEqual(contextTexts(changed, "permission"), [
      'The user changed the permission preset from "Auto" to "Read-only".',
    ]);
    const latest = contextTexts(changed, "runtime-context").at(-1) ?? "";
    assert.equal(latest.includes(permissionPresetText("read-only")), true);

    await host.setPermission(host.rootSessionId, "read-only");
    const same = await host.snapshot();
    assert.equal(contextTexts(same, "permission").length, 1);
  } finally {
    await host.close();
  }
});

test("a default-permission change narrates a session with no document and skips one that has one", async () => {
  const workspace = await tempDir();
  const child = join(workspace, "child");
  await mkdir(child);
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir(),
    workspace,
    reply: () => {
      step += 1;
      return step === 2
        ? toolTurn("working_directory", { cd: "child" }, "permission-default-cd")
        : "done";
    },
  });
  try {
    await host.submit("prime the root", "permission-narration-default");
    await host.snapshot();
    await host.updateSettings({ general: { defaultPermission: "read-only" } });
    const changed = await host.snapshot();
    assert.equal(
      contextTexts(changed, "permission").includes(
        'The user changed the permission preset from "Auto" to "Read-only".',
      ),
      true,
    );
    const changedSnapshot = contextTexts(changed, "runtime-context").at(-1) ?? "";
    assert.equal(
      changedSnapshot.includes(permissionPresetText("read-only")),
      true,
      "the superseding snapshot names the new default",
    );

    await host.setPermission(host.rootSessionId, "ask");
    await host.updateSettings({ general: { defaultPermission: "auto" } });
    const kept = await host.snapshot();
    const notices = contextTexts(kept, "permission");
    assert.equal(
      notices.includes('The user changed the permission preset from "Read-only" to "Ask".'),
      true,
    );
    assert.equal(
      notices.some((text) => text.includes('from "Read-only" to "Auto"')),
      false,
    );
    const keptSnapshot = contextTexts(kept, "runtime-context").at(-1) ?? "";
    assert.equal(
      keptSnapshot.includes(permissionPresetText("ask")),
      true,
      "a stored document keeps its own sentence when the default moves",
    );
    assert.equal(
      keptSnapshot.includes(permissionPresetText("auto")),
      false,
      "the session document does not follow the new default",
    );

    // A later assembly must read the stored document, not the default that just moved.
    // The working-directory change is the superseding snapshot this half needs.
    await host.submit("move after the default moved", "permission-default-move");
    const movedSnapshot = contextTexts(await host.snapshot(), "runtime-context").at(-1) ?? "";
    assert.equal(
      movedSnapshot.includes(permissionPresetText("ask")),
      true,
      "a fresh assembly still names the stored preset",
    );
    assert.equal(
      movedSnapshot.includes(permissionPresetText("auto")),
      false,
      "the fresh assembly does not pick up the new default",
    );
  } finally {
    await host.close();
  }
});

test("changing ask to read-only during a run reaches the next step as a notice and a read-only snapshot", async () => {
  const requests: CapturedRequestMessage[][] = [];
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir(),
    reply: (_prompt, context) => {
      requests.push(captureRequestMessages(context));
      step += 1;
      return step === 1 ? holdTurn("hold-the-run") : "done";
    },
  });
  try {
    await host.setPermission(host.rootSessionId, "ask");
    const run = host.submit("change it mid-run", "permission-mid-run");
    // A question parks a genuinely live run; a mutating hold would be refused after
    // the preset changes, which could let the run settle before the change lands.
    const question = await waitForQuestion(host);
    await host.setPermission(host.rootSessionId, "read-only");
    await answerParkedQuestion(host, question);
    await run;

    const view = await host.snapshot();
    assert.equal(
      contextTexts(view, "permission").includes(permissionSwitchNotice("ask", "read-only")),
      true,
    );
    assert.equal(requests.length >= 2, true, "the change reaches a second model request");
    const next = requests[1] ?? [];
    const texts = next.map((message) => message.text);
    const noticeAt = texts.indexOf(permissionSwitchNotice("ask", "read-only"));
    const readOnlyAt = texts.findIndex(
      (text) =>
        text.startsWith("Current runtime context.") &&
        text.includes(permissionPresetText("read-only")),
    );
    assert.equal(noticeAt >= 0, true, "the next step sees the switch notice");
    assert.equal(readOnlyAt >= 0, true, "the next step sees the read-only snapshot");
    assert.equal(noticeAt < readOnlyAt, true, "the notice precedes the superseding snapshot");
    assert.equal(
      requestSnapshots(next).at(-1)?.includes(permissionPresetText("read-only")),
      true,
      "the newest snapshot is the read-only one",
    );
    assert.equal(
      (requests[0] ?? []).some((message) =>
        message.text.includes(permissionPresetText("read-only")),
      ),
      false,
      "the first request predates the change",
    );
  } finally {
    await host.close();
  }
});

test("two changes in one queued window coalesce to the last notice and snapshot", async () => {
  const requests: CapturedRequestMessage[][] = [];
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir(),
    reply: (_prompt, context) => {
      requests.push(captureRequestMessages(context));
      step += 1;
      return step === 1 ? holdTurn("hold-the-run") : "done";
    },
  });
  try {
    await host.setPermission(host.rootSessionId, "ask");
    const run = host.submit("queue two changes", "permission-two-changes");
    // Both writes land while the question parks the run, before either queued draft
    // reaches the next boundary: the second must withdraw and replace the first.
    const question = await waitForQuestion(host);
    await host.setPermission(host.rootSessionId, "read-only");
    await host.setPermission(host.rootSessionId, "auto");
    await answerParkedQuestion(host, question);
    await run;

    const view = await host.snapshot();
    const notices = contextTexts(view, "permission");
    assert.deepEqual(notices, [
      permissionSwitchNotice("auto", "ask"),
      permissionSwitchNotice("read-only", "auto"),
    ]);
    const snapshots = contextTexts(view, "runtime-context");
    assert.equal(
      snapshots.filter((text) => text.includes(permissionPresetText("ask"))).length,
      1,
      "the ask snapshot was admitted before the run",
    );
    assert.equal(
      snapshots.filter((text) => text.includes(permissionPresetText("auto"))).length,
      1,
      "the coalesced auto snapshot is the only one admitted during the run",
    );
    assert.equal(
      snapshots.some((text) => text.includes(permissionPresetText("read-only"))),
      false,
      "the replaced read-only snapshot never reaches the surface",
    );
    assert.equal(requests.length >= 2, true, "the changes reach a second model request");
    const next = requests[1] ?? [];
    const texts = next.map((message) => message.text);
    assert.equal(texts.includes(permissionSwitchNotice("read-only", "auto")), true);
    assert.equal(texts.includes(permissionSwitchNotice("ask", "read-only")), false);
    assert.equal(requestSnapshots(next).at(-1)?.includes(permissionPresetText("auto")), true);
  } finally {
    await host.close();
  }
});

test("a mid-run permission change survives a compaction through the request fallback", async () => {
  const requests: CapturedRequestMessage[][] = [];
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir(),
    reply: (_prompt, context) => {
      requests.push(captureRequestMessages(context));
      step += 1;
      if (step === 1) {
        // The oversized answer alone exceeds Pi's keep-recent window, so the manual
        // compaction cuts the earlier context entries at the next boundary.
        return fauxAssistantMessage(
          [
            fauxText("word ".repeat(17_000)),
            fauxToolCall(
              "ask_user_question",
              {
                questions: [
                  {
                    id: "hold",
                    question: "Hold the run open?",
                    options: [{ label: "Continue" }],
                  },
                ],
              },
              { id: "hold-for-compaction" },
            ),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (step === 2) return "a clean summary";
      return "final answer";
    },
  });
  try {
    await host.setPermission(host.rootSessionId, "ask");
    const run = host.submit("change then compact", "permission-compaction");
    const question = await waitForQuestion(host);
    await host.setPermission(host.rootSessionId, "read-only");
    await host.compact(host.rootSessionId, "focus");
    await answerParkedQuestion(host, question);
    await run;
    await host.settled();

    const view = await host.snapshot();
    const markerAt = view.entries.findIndex((entry) => entry.kind === "pi.compaction");
    assert.equal(markerAt >= 0, true, "the manual compaction committed its marker");
    const activeSnapshots = view.entries
      .slice(markerAt + 1)
      .filter(
        (entry) => entry.kind === "da.context" && entry.context?.source === "runtime-context",
      );
    assert.equal(
      activeSnapshots.some((entry) => entry.text.includes(permissionPresetText("read-only"))),
      false,
      "the compaction removed the durable read-only snapshot, so the guard supplied it",
    );

    assert.equal(requests.length >= 2, true, "the run continues after the held tool");
    // The compaction's own summarization request may carry no runtime snapshot at all;
    // the finding is about the next agent request after the compaction.
    const last = requests.at(-1) ?? [];
    assert.equal(
      requestSnapshots(last).at(-1)?.includes(permissionPresetText("read-only")),
      true,
      "the post-compaction request carries the refreshed read-only snapshot, not the stale ask one",
    );
    assert.equal(
      last.some(
        (message) =>
          message.text.startsWith("Current runtime context.") &&
          message.text.includes(permissionPresetText("ask")),
      ),
      false,
      "the stale ask snapshot is gone from the post-compaction request",
    );
  } finally {
    await host.close();
  }
});
