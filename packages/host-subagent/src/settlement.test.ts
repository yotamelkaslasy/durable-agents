import assert from "node:assert/strict";
import { test } from "node:test";
import { settlementNotice, toResult } from "./settlement.js";
import type { SubagentResult, SubagentStopReason } from "./types.js";

const CHILD = "11111111-2222-3333-4444-555555555555";

function result(overrides: Partial<SubagentResult> = {}): SubagentResult {
  return { output: "", stopReason: "completed", ...overrides };
}

test("each stop reason gets upstream's summary line", () => {
  const cases: readonly (readonly [SubagentStopReason, string])[] = [
    [
      "completed",
      `Background subagent ${CHILD} finished and will do no further work unless you send it more.`,
    ],
    ["aborted", `Background subagent ${CHILD} was stopped before it finished.`],
    ["max-tokens", `Background subagent ${CHILD} ran out of room before it finished.`],
    ["refusal", `Background subagent ${CHILD} declined the task.`],
    ["error", `Background subagent ${CHILD} failed before it finished.`],
  ];
  for (const [stopReason, summary] of cases) {
    assert.equal(settlementNotice(CHILD, result({ stopReason })).summary, summary);
  }
});

test("the closing text follows upstream's 'Its closing message:' line", () => {
  const notice = settlementNotice(CHILD, result({ output: "Found the bug." }));
  assert.equal(
    notice.text,
    `Background subagent ${CHILD} finished and will do no further work unless you send it more.` +
      "\nIts closing message:\nFound the bug.",
  );
});

test("a child with no closing text reports it, and the diagnostic follows", () => {
  const notice = settlementNotice(
    CHILD,
    result({ stopReason: "error", diagnostic: "model_error" }),
  );
  assert.equal(
    notice.text,
    `Background subagent ${CHILD} failed before it finished.` +
      "\nIt left no closing message.\nmodel_error",
  );
});

test("a completed result never renders the interrupt reason line, even when one is set", () => {
  const notice = settlementNotice(
    CHILD,
    result({ stopReason: "completed", interruptReason: "free the slot", output: "finished" }),
  );
  assert.equal(notice.text.includes("Interrupt reason"), false);
  assert.equal(
    notice.text,
    `Background subagent ${CHILD} finished and will do no further work unless you send it more.` +
      "\nIts closing message:\nfinished",
  );
});

test("an aborted result's interrupt reason follows the unchanged summary line", () => {
  const notice = settlementNotice(
    CHILD,
    result({
      stopReason: "aborted",
      interruptReason: "the slot is needed",
      output: "partial answer",
    }),
  );
  assert.equal(notice.summary, `Background subagent ${CHILD} was stopped before it finished.`);
  assert.equal(
    notice.text,
    `Background subagent ${CHILD} was stopped before it finished.` +
      "\nInterrupt reason: the slot is needed\nIts closing message:\npartial answer",
  );
});

test("toResult maps a done run to completed with its answer", () => {
  assert.deepEqual(toResult({ answer: "the result", status: "done" }), {
    output: "the result",
    stopReason: "completed",
  });
});

test("toResult maps a stopped run to aborted without a closing message", () => {
  assert.deepEqual(
    toResult({ answer: "partial", status: "unanswered", reason: "aborted", aborted: true }),
    { output: "", stopReason: "aborted" },
  );
});

test("toResult carries the caller's interrupt reason on an aborted run", () => {
  assert.deepEqual(
    toResult(
      { answer: "", status: "unanswered", reason: "aborted", aborted: true },
      "free the slot",
    ),
    { output: "", stopReason: "aborted", interruptReason: "free the slot" },
  );
});

test("toResult drops an interrupt reason from a run that completed in the interrupt race", () => {
  // The reason is recorded before the stop request so an abort never misses it; a child
  // that finished instead completed, and its result must not claim it was stopped.
  assert.deepEqual(toResult({ answer: "finished anyway", status: "done" }, "free the slot"), {
    output: "finished anyway",
    stopReason: "completed",
  });
});

test("toResult honors the named terminal reasons a done run still carries", () => {
  assert.deepEqual(toResult({ answer: "", status: "done", reason: "max-tokens" }), {
    output: "",
    stopReason: "max-tokens",
  });
  assert.deepEqual(toResult({ answer: "", status: "done", reason: "refusal" }), {
    output: "",
    stopReason: "refusal",
  });
  assert.deepEqual(toResult({ answer: "", status: "unanswered", reason: "error" }), {
    output: "",
    stopReason: "error",
  });
});

test("toResult reports an unnamed failure as an error carrying the run reason", () => {
  assert.deepEqual(toResult({ answer: "", status: "unanswered", reason: "model_error" }), {
    output: "",
    stopReason: "error",
    diagnostic: "model_error",
  });
});

test("toResult treats an unanswered or queued run with no named reason as a failure", () => {
  assert.deepEqual(toResult({ answer: "", status: "unanswered" }), {
    output: "",
    stopReason: "error",
  });
  assert.deepEqual(toResult({ answer: "", status: "queued" }), {
    output: "",
    stopReason: "error",
  });
});

test("a known child name replaces the session id in the summary and the text", () => {
  const notice = settlementNotice(CHILD, result({ output: "Found the bug." }), "reviewer");

  assert.equal(
    notice.summary,
    "Background subagent reviewer finished and will do no further work unless you send it more.",
  );
  assert.equal(
    notice.text,
    "Background subagent reviewer finished and will do no further work unless you send it more." +
      "\nIts closing message:\nFound the bug.",
  );
});
