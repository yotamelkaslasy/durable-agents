import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { tempDir, waitUntil } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";

const MARKER = "[Compaction fell back to a deterministic summary";

test("a blocking compaction commits the deterministic fallback instead of failing the run", async () => {
  const dir = await tempDir();
  const prompts: string[] = [];
  const host = await openTestHost({
    dataDir: dir,
    // A one-token window puts every prepared request over the blocking threshold; a
    // zero-token retention keeps only the newest entry, so each run after the first
    // replaces a non-empty range.
    contextWindow: 1,
    settingsEnv: {
      DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS: "0",
      DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS: "0",
    },
    reply: (prompt) => {
      prompts.push(prompt);
      // The summarizer would fail if it were asked at all; the fallback supplies the
      // summary before that route runs, so the run never reaches `model_error`.
      if (prompt.startsWith("<conversation>")) {
        return fauxAssistantMessage("", {
          stopReason: "error",
          errorMessage: "scripted summary failure",
        });
      }
      // A constant answer: after a compaction the guard re-injects the required runtime
      // context after the prompt, so the scripted model must not echo the last user text.
      return "mock: still here";
    },
  });
  try {
    assert.equal((await host.submit("first message", "fallback-1")).status, "done");
    const second = await host.submit("second message", "fallback-2");
    assert.equal(second.status, "done");
    assert.equal(second.answerText, "mock: still here");
    const third = await host.submit("third message", "fallback-3");
    assert.equal(third.status, "done");
    assert.equal(third.answerText, "mock: still here");

    const view = await host.snapshot();
    const compactions = view.entries.filter((entry) => entry.kind === "pi.compaction");
    assert.equal(
      compactions.length,
      3,
      "one compaction per exhausted run, never a second on the same range",
    );
    const secondRun = compactions[1];
    const thirdRun = compactions[2];
    assert.ok(secondRun !== undefined && thirdRun !== undefined);

    // The entries are Pi's wrapped summaries; the view unwraps them to the hook's text.
    for (const compaction of compactions) {
      const firstLine = compaction.text.split("\n")[0] ?? "";
      assert.match(
        firstLine,
        /^\[Compaction fell back to a deterministic summary: \d+ entries, \d+ messages, reason threshold\]$/,
      );
      assert.equal(
        compaction.text.includes(
          "The full range remains in the session log; ask for a file or entry by name if it is missing.",
        ),
        true,
      );
    }
    assert.equal(secondRun.text.includes("first message"), true);

    // The third range opens with the second summary. A previous summary is never quoted as
    // the user's words, so the newest replaced user message is the earliest text.
    assert.ok(thirdRun.text.startsWith(MARKER), thirdRun.text);
    assert.equal(thirdRun.text.includes("second message"), true);
    assert.equal(thirdRun.text.includes("first message"), false);

    // The summarizer was never called: the fallback preempts the model route.
    assert.equal(
      prompts.some((prompt) => prompt.startsWith("<conversation>")),
      false,
      "no summarization request reached the model",
    );
    // The run answered rather than failing: the settled status is not a model error.
    assert.equal(
      (await host.listSessions()).find((session) => session.id === host.rootSessionId)?.runStatus,
      "completed",
    );
  } finally {
    await host.close();
  }
});

test("a manual compaction keeps the model summary and its focus instruction", async () => {
  const dir = await tempDir();
  const prompts: string[] = [];
  const host = await openTestHost({
    dataDir: dir,
    // Zero retention gives the manual compaction a range; the window stays large enough
    // that the threshold never fires, so this is the manual route alone.
    settingsEnv: { DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS: "0" },
    reply: (prompt) => {
      prompts.push(prompt);
      if (prompt.startsWith("<conversation>")) return "MODEL SUMMARY";
      return "mock: still here";
    },
  });
  try {
    assert.equal((await host.submit("first message", "manual-1")).status, "done");
    await host.compact(host.rootSessionId, "focus on the parser");
    await waitUntil("the manual compaction summary", async () =>
      (await host.snapshot()).entries.some((entry) => entry.kind === "pi.compaction"),
    );

    const compaction = (await host.snapshot()).entries.find(
      (entry) => entry.kind === "pi.compaction",
    );
    assert.ok(compaction);
    // A manual compaction is not blocking: the host supplies no summary, the model does.
    assert.equal(compaction.text, "MODEL SUMMARY");
    assert.equal(compaction.text.includes(MARKER), false);
    const summarizer = prompts.find((prompt) => prompt.startsWith("<conversation>"));
    assert.ok(summarizer);
    assert.ok(summarizer.includes("Additional focus: focus on the parser"));
  } finally {
    await host.close();
  }
});
