import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPACTION_FAILURE_REASONS,
  type SessionView,
  type ThinkingLevel,
  type TranscriptEntry,
} from "@durable-agents/contracts";
import {
  earlierPageStartId,
  HISTORY_PAGE_ENTRIES,
  HISTORY_PAGE_TURNS,
  presentSessionView,
  recoveredRunEndStatus,
  storedCwd,
  tailPageStartId,
  workspaceOf,
  type PresenterEntry,
  type SessionViewPresenter,
} from "@durable-agents/host-session-view";
import { PERMISSION_REFUSAL_CODE } from "@durable-agents/host-tools";

const THINKING: { thinkingLevel: ThinkingLevel; thinkingLevels: ThinkingLevel[] } = {
  thinkingLevel: "off",
  thinkingLevels: ["off"],
};

type FixtureView = {
  readonly conversation: { readonly id: number };
  readonly entries: readonly PresenterEntry[];
  readonly docs: Readonly<Record<string, unknown>>;
};

/** A minimal view: only the agent document and the empty transcript matter here. */
function viewWith(agent: Record<string, unknown> | undefined): FixtureView {
  return {
    conversation: { id: 1 },
    entries: [],
    docs: agent === undefined ? {} : { "pi.agent": agent },
  };
}

/** One assistant message that asked for a tool call. */
function callMessage(id: string, name = "read", args: Record<string, unknown> = { path: "a" }) {
  return {
    role: "assistant",
    content: [{ type: "toolCall", id, name, arguments: args }],
    stopReason: "toolUse",
  };
}

/** One committed tool-result message. */
function resultMessage(
  id: string,
  options: {
    name?: string;
    text?: string;
    isError?: boolean;
    details?: unknown;
    durationMs?: number;
    timestamp?: number;
  } = {},
) {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: options.name ?? "read",
    content: [{ type: "text", text: options.text ?? "ok" }],
    isError: options.isError ?? false,
    timestamp: options.timestamp ?? 1,
    ...(options.details === undefined ? {} : { details: options.details }),
    ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
  };
}

function viewOf(input: {
  entries: readonly unknown[];
  docs?: Record<string, unknown>;
}): FixtureView {
  return {
    conversation: { id: 1 },
    entries: input.entries.map((entry, index) => ({
      id: index + 1,
      ...(entry as object),
    })) as PresenterEntry[],
    docs: input.docs ?? {},
  };
}

/** The package boundary: fixture facts in, `SessionView` out. */
function toSessionView(
  view: FixtureView,
  model: SessionViewPresenter["model"],
  thinking: {
    readonly thinkingLevel: ThinkingLevel;
    readonly thinkingLevels: readonly ThinkingLevel[];
  },
  extras: Omit<
    SessionViewPresenter,
    | "sessionId"
    | "entries"
    | "live"
    | "inbox"
    | "usage"
    | "cwd"
    | "model"
    | "thinkingLevel"
    | "thinkingLevels"
  > = {},
): SessionView {
  const cwd = storedCwd(view.docs["pi.agent"]);

  const live = view.docs["pi.live"];
  const inbox = view.docs["pi.inbox"];
  return presentSessionView({
    sessionId: String(view.conversation.id),
    entries: view.entries,
    model,
    thinkingLevel: thinking.thinkingLevel,
    thinkingLevels: thinking.thinkingLevels,
    ...(live === undefined ? {} : { live }),
    ...(inbox === undefined ? {} : { inbox }),
    ...(cwd === undefined ? {} : { cwd }),
    ...extras,
  });
}

function toolsOf(view: FixtureView) {
  return toSessionView(view, null, THINKING).entries.flatMap(
    (entry: TranscriptEntry) => entry.tools ?? [],
  );
}

test("the presenter recognizes the permission gate's refusal code", () => {
  assert.equal(PERMISSION_REFUSAL_CODE, "permission_denied");
});

test("the workspace is the agent's own cwd and nothing else", () => {
  assert.equal(storedCwd(undefined), undefined);
  assert.equal(workspaceOf(undefined), undefined);
  // The registry title is joined rail-side; the view states only the fixed path.
  assert.deepEqual(workspaceOf({ cwd: "/a" }), { path: "/a" });
  assert.deepEqual(workspaceOf({ cwd: "/b" }), { path: "/b" });
});

test("toSessionView carries workspace and git only when it has them", () => {
  const thinking: { thinkingLevel: ThinkingLevel; thinkingLevels: ThinkingLevel[] } = {
    thinkingLevel: "off",
    thinkingLevels: ["off"],
  };

  const bare = toSessionView(viewWith({ cwd: "/a" }), null, thinking);
  assert.deepEqual(bare.workspace, { path: "/a" });
  assert.equal(bare.git, undefined);

  const git = { branch: "main", changes: [], total: 0, omitted: 0, truncated: false };
  const full = toSessionView(viewWith({ cwd: "/a" }), null, thinking, { git });
  assert.deepEqual(full.workspace, { path: "/a" });
  assert.deepEqual(full.git, git);
  assert.equal(toSessionView(viewWith(undefined), null, thinking).workspace, undefined);
});

test("a committed result carries its own details and duration onto the call", () => {
  const details = { diff: "--- a\n+++ b\n", patch: "p", firstChangedLine: 3 };
  const view = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "edit", { path: "a.ts" })] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { name: "edit", text: "edited", details, durationMs: 12 })],
      },
    ],
  });
  const [tool] = toolsOf(view);
  assert.equal(tool?.rowState, "ok");
  assert.deepEqual(tool?.details, details);
  assert.equal(tool?.durationMs, 12);
  assert.equal(tool?.outcome, undefined);
});

test("a blocked result is a neutral stop that names the denial", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash")] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { name: "bash", text: "blocked", isError: true })],
        data: {
          diagnostics: [{ severity: "error", code: "blocked", message: "Tool call blocked" }],
        },
      },
    ],
  });
  const [tool] = toolsOf(view);
  // A denial is `stopped` in the row vocabulary and names itself through `outcome`,
  // so the row reads "Denied" rather than inventing a failure from the message text.
  assert.equal(tool?.rowState, "stopped");
  assert.equal(tool?.outcome, "denied");
  assert.equal(tool?.diagnostics?.[0]?.code, "blocked");
});

test("an aborted result is a stop, and an ordinary failure is an error", () => {
  const aborted = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash")] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { name: "bash", text: "stopped", isError: true })],
        data: { diagnostics: [{ severity: "error", code: "aborted", message: "was aborted" }] },
      },
    ],
  });
  assert.equal(toolsOf(aborted)[0]?.rowState, "stopped");
  assert.equal(toolsOf(aborted)[0]?.outcome, "cancelled");

  const failed = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash")] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { name: "bash", text: "boom", isError: true })],
        data: { diagnostics: [{ severity: "error", code: "exit_code", message: "exited 1" }] },
      },
    ],
  });
  assert.equal(toolsOf(failed)[0]?.rowState, "error");
  assert.equal(toolsOf(failed)[0]?.outcome, undefined);
});

test("a permission-gate refusal maps to the denied outcome, a plain failure stays an error", () => {
  const refused = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash")] },
      {
        kind: "pi.tool-result",
        model: [
          resultMessage("e1", {
            name: "bash",
            text: "Cannot bash: this session is read-only",
            isError: true,
            details: {
              code: "permission_denied",
              error: "Cannot bash: this session is read-only",
            },
          }),
        ],
      },
    ],
  });
  const [denied] = toolsOf(refused);
  // The gate's refusal is a neutral `stopped` row that names itself through
  // `outcome`; the page never infers a denial from the message text.
  assert.equal(denied?.rowState, "stopped");
  assert.equal(denied?.outcome, "denied");
  assert.deepEqual(denied?.details, {
    code: "permission_denied",
    error: "Cannot bash: this session is read-only",
  });

  // A plain failure is not a denial: only the gate's own details code maps.
  const failed = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash")] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { name: "bash", text: "boom", isError: true })],
      },
    ],
  });
  const [error] = toolsOf(failed);
  assert.equal(error?.rowState, "error");
  assert.equal(error?.outcome, undefined);
});

test("a call with no result is running, and preparing inside the live partial", () => {
  const committed = viewOf({
    entries: [{ kind: "pi.assistant", model: [callMessage("e1", "bash")] }],
  });
  assert.equal(toolsOf(committed)[0]?.rowState, "running");

  const live = viewOf({
    entries: [],
    docs: {
      "pi.live": {
        run: { taskId: 7, inputs: [] },
        generation: { attempt: 1, message: callMessage("L1", "bash") },
      },
    },
  });
  // Arguments are still arriving: the harness has listed no slot for the call yet.
  assert.equal(toolsOf(live)[0]?.rowState, "preparing");
  assert.equal(toolsOf(live)[0]?.live, undefined);
});

test("running output comes from the live slot and is gone once the result commits", () => {
  const docs = {
    "pi.live": {
      run: { taskId: 7, inputs: [] },
      generation: { attempt: 1, message: callMessage("L1", "bash", { command: "ls" }) },
      tools: [
        {
          callId: "L1",
          name: "bash",
          status: "running",
          output: "one\ntwo\n",
          droppedBytes: 4,
          droppedLines: 1,
          details: { exitCode: 0 },
        },
      ],
    },
  };
  const running = viewOf({ entries: [], docs });
  const tool = toolsOf(running)[0];
  assert.equal(tool?.rowState, "running");
  assert.deepEqual(tool?.live, { output: "one\ntwo\n", droppedBytes: 4, droppedLines: 1 });
  assert.deepEqual(tool?.details, { exitCode: 0 });

  // The same call, now committed: the result owns the row and the live window is
  // dropped, because the harness drops the slot when the result lands.
  const committed = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("L1", "bash", { command: "ls" })] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("L1", { name: "bash", text: "one\ntwo\n" })],
      },
    ],
    docs: { "pi.live": { tools: [] } },
  });
  const settled = toolsOf(committed)[0];
  assert.equal(settled?.rowState, "ok");
  assert.equal(settled?.live, undefined);
  assert.equal(settled?.output, "one\ntwo\n");
});

test("Code Mode activity is the nested calls whose parent is the codemode tool", () => {
  const built = toSessionView(
    viewOf({
      entries: [],
      docs: {
        "pi.live": {
          run: { taskId: 7, inputs: [] },
          generation: { attempt: 1, message: callMessage("C1", "codemode") },
          tools: [{ callId: "C1", name: "codemode", status: "running" }],
          nestedTools: [
            {
              callId: "C1/k1",
              parentCallId: "C1",
              parentTaskId: 9,
              taskId: 10,
              name: "read",
              arguments: { path: "a.txt" },
              status: "running",
            },
            {
              callId: "C1/k2",
              parentCallId: "C1",
              parentTaskId: 9,
              taskId: 11,
              name: "bash",
              arguments: { command: "ls" },
              status: "done",
              summary: { isError: false, durationMs: 12 },
            },
            {
              callId: "C1/k3",
              parentCallId: "C1",
              parentTaskId: 9,
              taskId: 12,
              name: "edit",
              arguments: {},
              status: "done",
              summary: { isError: true, error: "denied by policy", durationMs: 3 },
            },
            // The extension's own globals are not script-visible tool calls.
            {
              callId: "C1/k4",
              parentCallId: "C1",
              parentTaskId: 9,
              taskId: 13,
              name: "pi.codemode.store",
              arguments: {},
              status: "running",
            },
            // A nested call of some other running tool is not Code Mode activity.
            {
              callId: "X1/k1",
              parentCallId: "X1",
              parentTaskId: 20,
              taskId: 21,
              name: "read",
              arguments: {},
              status: "running",
            },
          ],
        },
      },
    }),
    null,
    THINKING,
  );
  assert.deepEqual(built.codeModeActivity, [
    { callId: "C1/k1", name: "read", status: "running" },
    { callId: "C1/k2", name: "bash", status: "done", isError: false, durationMs: 12 },
    {
      callId: "C1/k3",
      name: "edit",
      status: "done",
      isError: true,
      error: "denied by policy",
      durationMs: 3,
    },
  ]);

  // Absent, not empty: a session with no running script draws no activity strip.
  assert.equal(toSessionView(viewOf({ entries: [] }), null, THINKING).codeModeActivity, undefined);
});

test("a slot that outlives its result cannot overwrite the committed call", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "bash", { command: "echo hi" })] },
      { kind: "pi.tool-result", model: [resultMessage("e1", { name: "bash", text: "hi\n" })] },
    ],
    // The harness strips a done slot's progress, but a slot left behind must not
    // repaint a result the entry already carries.
    docs: {
      "pi.live": {
        tools: [
          {
            callId: "e1",
            name: "bash",
            status: "running",
            output: "stale",
            details: { exitCode: 9 },
          },
        ],
      },
    },
  });
  const [tool] = toolsOf(view);
  assert.equal(tool?.rowState, "ok");
  assert.equal(tool?.output, "hi\n");
  assert.equal(tool?.live, undefined);
  assert.equal(tool?.details, undefined);
});

test("the page's tool object carries the contract and no bookkeeping", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "read", { path: "a.ts" })] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { text: "hello", details: { truncation: {} }, durationMs: 3 })],
      },
    ],
  });
  const [tool] = toolsOf(view);
  assert.deepEqual(Object.keys(tool ?? {}).sort(), [
    "details",
    "durationMs",
    "id",
    "input",
    "name",
    "output",
    "rowState",
    "startedAt",
  ]);
});

test("a committed tool call carries its own start, measured back from the result instant", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "read")] },
      {
        kind: "pi.tool-result",
        model: [resultMessage("e1", { durationMs: 250, timestamp: 1_700_000_000_500 })],
      },
    ],
  });
  const [tool] = toolsOf(view);
  assert.equal(tool?.startedAt, 1_700_000_000_250);
  assert.equal(tool?.durationMs, 250);

  // A legacy result with no measurement records no start; the canvas omits the span
  // rather than inventing a position.
  const legacy = viewOf({
    entries: [
      { kind: "pi.assistant", model: [callMessage("e1", "read")] },
      { kind: "pi.tool-result", model: [resultMessage("e1", { timestamp: 1_700_000_000_500 })] },
    ],
  });
  assert.equal(toolsOf(legacy)[0]?.startedAt, undefined);
});

test("the plan and the presented files are view fields with an absent state", () => {
  const bare = toSessionView(viewWith(undefined), null, THINKING, {});
  assert.equal(bare.todos, undefined);
  assert.equal(bare.presented, undefined);

  const withPlan = toSessionView(viewWith(undefined), null, THINKING, {
    todos: [{ content: "ship it", status: "in_progress" }],
    presented: { files: [{ path: "out/report.md", description: "the report" }] },
  });
  assert.deepEqual(withPlan.todos, [{ content: "ship it", status: "in_progress" }]);
  assert.deepEqual(withPlan.presented, {
    files: [{ path: "out/report.md", description: "the report" }],
  });
});

test("a recorded automatic compaction failure becomes an error request", () => {
  // The failure document names an automatic attempt; a manual failure is its durable
  // command row's request, so this projection does not read the same attempt twice.
  for (const reason of COMPACTION_FAILURE_REASONS) {
    const view = toSessionView(
      viewOf({
        entries: [],
        docs: {
          "pi.live": {
            compactionFailure: {
              taskId: 7,
              trigger: reason,
              error: "provider refused the summary",
            },
          },
        },
      }),
      null,
      THINKING,
    );
    assert.deepEqual(
      view.compactionRequests,
      reason === "manual"
        ? undefined
        : [
            {
              id: "failure:7",
              reason,
              status: "error",
              blocking: false,
              error: "provider refused the summary",
            },
          ],
    );
  }

  // No recorded failure is the absent state, never false or a zero count.
  const none = toSessionView(viewOf({ entries: [], docs: { "pi.live": {} } }), null, THINKING);
  assert.equal("compactionRequests" in none, false);
  const noLive = toSessionView(viewOf({ entries: [] }), null, THINKING);
  assert.equal("compactionRequests" in noLive, false);

  // A malformed record is absent, not an invented reason or message.
  const malformed = [
    { trigger: "later", error: "x" },
    { trigger: "manual", error: 7 },
    { taskId: 7, trigger: "threshold" },
    { taskId: 7, trigger: "threshold", error: "   " },
    "not-a-record",
  ];
  for (const compactionFailure of malformed) {
    const view = toSessionView(
      viewOf({ entries: [], docs: { "pi.live": { compactionFailure } } }),
      null,
      THINKING,
    );
    assert.equal("compactionRequests" in view, false);
  }
});

test("user message times attach only to the committed user entries the host recorded", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [{ role: "assistant", content: [{ type: "text", text: "hi" }] }],
      },
    ],
  });
  const stamped = toSessionView(view, null, THINKING, {
    messageTimes: { "1": 1_700_000_000_000, "9": 1_700_000_000_001 },
  });
  assert.equal(stamped.entries[0]?.time, 1_700_000_000_000);
  // Never on an assistant entry, and never a key the transcript does not hold.
  assert.equal(stamped.entries[1]?.time, undefined);
  assert.equal("time" in (stamped.entries[1] ?? {}), false);

  // No document is the absent state: the row renders no clock.
  const none = toSessionView(view, null, THINKING);
  assert.equal("time" in (none.entries[0] ?? {}), false);
});

test("a Turn's delivered files are derived from its successful present results, in entry order", () => {
  const presentCall = (id: string, files: readonly { path: string; description?: string }[]) => [
    {
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "toolCall", id, name: "present", arguments: { files } }],
          stopReason: "toolUse",
        },
      ],
    },
    {
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId: id,
          toolName: "present",
          content: [{ type: "text", text: "Presented the files." }],
          isError: false,
          timestamp: 1,
          details: {
            files: files.map((file) => ({ path: file.path, description: file.description ?? "" })),
            summary: "Presented the files.",
          },
        },
      ],
    },
  ];
  const failedPresent = [
    {
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "toolCall", id: "present-failed", name: "present", arguments: {} }],
          stopReason: "toolUse",
        },
      ],
    },
    {
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId: "present-failed",
          toolName: "present",
          content: [{ type: "text", text: "No such file" }],
          isError: true,
          timestamp: 1,
          details: { files: [], code: "PRESENT_NOT_FOUND" },
        },
      ],
    },
  ];
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "turn one", timestamp: 1 }] },
      ...presentCall("present-1", [
        { path: "reports/q3.pdf", description: "Quarterly report" },
        { path: "dist/app.zip" },
      ]),
      ...presentCall("present-2", [{ path: "reports/q3.pdf" }, { path: "out/extra.md" }]),
      ...failedPresent,
      { kind: "pi.user", model: [{ role: "user", content: "turn two", timestamp: 2 }] },
      ...presentCall("present-3", [{ path: "later.md", description: "second turn" }]),
    ],
  });
  const turns = toSessionView(view, null, THINKING).turns ?? [];
  // Entry order is the membership rule: each successful declaration belongs to the
  // turn that was open when its entry committed, deduped by path in first-seen order.
  assert.deepEqual(turns[0]?.delivered, [
    { path: "reports/q3.pdf", description: "Quarterly report" },
    { path: "dist/app.zip" },
    { path: "out/extra.md" },
  ]);
  assert.deepEqual(turns[1]?.delivered, [{ path: "later.md", description: "second turn" }]);
  // A Turn that declared nothing renders the absent state, never an empty list.
  const bare = viewOf({
    entries: [{ kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] }],
  });
  assert.equal("delivered" in (toSessionView(bare, null, THINKING).turns?.[0] ?? {}), false);
});

test("usage sums the committed responses and ignores the session ledger", () => {
  const both = toSessionView(
    viewOf({
      entries: [
        {
          kind: "pi.assistant",
          model: [assistantMessage({ timestamp: 1, usage: fullUsage })],
        },
        {
          kind: "pi.assistant",
          model: [
            assistantMessage({
              timestamp: 2,
              usage: {
                ...fullUsage,
                input: 20,
                output: 5,
                cost: { ...fullUsage.cost, total: 0.2 },
              },
            }),
          ],
        },
      ],
      // The ledger is not the source: its extra summarize/tool spend must not leak in.
      docs: {
        "pi.usage": {
          models: { "mock/mock-1": { input: 100, output: 40, cost: { total: 5 } } },
          tools: { bash: { input: 3, output: 2, cost: { total: 0.25 } } },
        },
      },
    }),
    null,
    THINKING,
  );
  assert.deepEqual(both.usage, {
    input: 120,
    output: 30,
    cacheRead: 80,
    cacheWrite: 16,
    reasoning: 10,
    cost: 0.5,
    // `fullUsage` carries `totalFromProvider`, so the summed total is billed spend.
    costFromProvider: true,
  });

  // The committed counters cross too, but only when a response recorded them: a
  // missing counter reads as absent, never as a zeroed row.
  const bare = toSessionView(
    viewOf({
      entries: [
        {
          kind: "pi.assistant",
          model: [
            assistantMessage({
              timestamp: 1,
              usage: {
                input: 10,
                output: 4,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 14,
                cost: { input: 0.1, output: 0.2, cacheRead: 0, cacheWrite: 0, total: 0.3 },
              },
            }),
          ],
        },
      ],
    }),
    null,
    THINKING,
  );
  assert.deepEqual(bare.usage, {
    input: 10,
    output: 4,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0.3,
    // This response records no `totalFromProvider`, so its total is an estimate.
    costFromProvider: false,
  });

  // No committed response recorded usage: absent, not a zeroed summary.
  const empty = toSessionView(
    viewOf({
      entries: [
        { kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
        { kind: "pi.assistant", model: [assistantMessage({ timestamp: 2 })] },
      ],
      docs: { "pi.usage": { models: {}, tools: {} } },
    }),
    null,
    THINKING,
  );
  assert.equal(empty.usage, null);
});

test("run status, permission, waiting decisions and jobs are view fields", () => {
  const bare = toSessionView(viewWith(undefined), null, THINKING, {});
  for (const field of ["runStatus", "permission", "approval", "question", "planReview", "jobs"]) {
    assert.equal(field in bare, false, `${field} is absent, not an empty value`);
  }

  const permission = {
    preset: "ask" as const,
    presets: [{ key: "ask" as const, label: "Ask", description: "Waits for you." }],
    source: "session" as const,
  };
  const view = toSessionView(viewWith(undefined), null, THINKING, {
    runStatus: "interrupted",
    permission,
    approval: {
      id: "apv-1",
      toolName: "bash",
      callId: "call-1",
      summary: "Run: rm -rf dist",
      createdAt: 1,
    },
    question: {
      id: "qst-1",
      prompt: "Which?",
      options: [{ id: "opt-1", label: "Fast" }],
      multiple: false,
      index: 1,
      total: 1,
    },
    planReview: { id: "pln-1", markdown: "# Plan", status: "pending" },
    jobs: [
      {
        id: "job-1",
        kind: "bash",
        label: "sleep 5",
        origin: "foreground",
        status: "running",
        startedAt: 1,
        output: { total: 0, earliest: 0 },
      },
    ],
  });
  assert.equal(view.runStatus, "interrupted");
  assert.deepEqual(view.permission, permission);
  assert.equal(view.approval?.summary, "Run: rm -rf dist");
  assert.equal(view.question?.index, 1);
  assert.deepEqual(view.planReview, { id: "pln-1", markdown: "# Plan", status: "pending" });
  assert.deepEqual(view.jobs, [
    {
      id: "job-1",
      kind: "bash",
      label: "sleep 5",
      origin: "foreground",
      status: "running",
      startedAt: 1,
      output: { total: 0, earliest: 0 },
    },
  ]);
});

test("the run clock attaches only to the last turn while the run is live", () => {
  const running = viewOf({
    entries: [
      {
        kind: "pi.user",
        model: [{ role: "user", content: "first", timestamp: 1 }],
      },
      {
        kind: "pi.user",
        model: [{ role: "user", content: "second", timestamp: 2 }],
      },
    ],
    docs: { "pi.live": { run: { taskId: 1, inputs: [] } } },
  });
  const view = toSessionView(running, null, THINKING, { runOpenedAt: 1_700_000_000_000 });
  assert.deepEqual(view.turns, [
    { index: 1, kind: "human" },
    { index: 2, kind: "human", openedAt: 1_700_000_000_000 },
  ]);

  // The same observation on a settled conversation is not carried: a finished turn
  // does not claim a clock the host stopped tracking.
  const settled = viewOf({
    entries: [
      {
        kind: "pi.user",
        model: [{ role: "user", content: "first", timestamp: 1 }],
      },
    ],
  });
  assert.deepEqual(toSessionView(settled, null, THINKING, { runOpenedAt: 5 }).turns, [
    { index: 1, kind: "human" },
  ]);
  // No observation at all leaves the turn shape unchanged.
  assert.deepEqual(toSessionView(settled, null, THINKING).turns, [{ index: 1, kind: "human" }]);
});

test("a settled Turn carries its durable bracket and its responses' recorded totals", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 1_100, usage: fullUsage })],
      },
      {
        kind: "pi.assistant",
        model: [
          assistantMessage({
            timestamp: 2_000,
            usage: { ...fullUsage, input: 20, output: 5, cost: { ...fullUsage.cost, total: 0.2 } },
          }),
        ],
      },
      { kind: "pi.user", model: [{ role: "user", content: "two", timestamp: 3 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 3_100 })] },
    ],
  });
  const turns =
    toSessionView(view, null, THINKING, {
      turnTimes: {
        // The bracket is keyed by the opening user entry, not the Turn index.
        "1": { openedAt: 900, closedAt: 2_500 },
      },
    }).turns ?? [];
  assert.deepEqual(turns[0], {
    index: 1,
    kind: "human",
    openedAt: 900,
    closedAt: 2_500,
    ranMs: 1_600,
    steps: 2,
    inputTokens: 120,
    outputTokens: 30,
    // The Turn's recorded cache counters cross too (2026-10-25): fullUsage carries
    // cacheRead 40 / cacheWrite 8 and both responses recorded it.
    cacheRead: 80,
    cacheWrite: 16,
    cost: 0.5,
  });
  // A Turn with no observed settlement and no recorded usage keeps every fact absent:
  // its response still counts a step and nothing is stated as a zero.
  assert.deepEqual(turns[1], { index: 2, kind: "human", steps: 1 });
});

test("the live run's observed start does not override a recorded Turn bracket", () => {
  const settled = viewOf({
    entries: [{ kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] }],
    docs: { "pi.live": { run: { taskId: 1, inputs: [] } } },
  });
  const turns =
    toSessionView(settled, null, THINKING, {
      runOpenedAt: 5,
      turnTimes: { "1": { openedAt: 900, closedAt: 950 } },
    }).turns ?? [];
  assert.equal(turns[0]?.openedAt, 900);
  assert.equal(turns[0]?.closedAt, 950);
  assert.equal(turns[0]?.ranMs, 50);
});

test("compaction requests project the committed entries, command rows and live tasks", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "seed", timestamp: 1 }] },
      {
        kind: "pi.compaction",
        byTaskId: 9,
        data: { reason: "manual" },
        model: [{ role: "user", content: "the summary", timestamp: 2 }],
      },
    ],
    docs: {
      "pi.live": {
        run: { taskId: 3, inputs: [], turns: 0 },
        compactions: [
          {
            taskId: 10,
            trigger: "threshold",
            blocking: false,
            attempt: 2,
            retry: { at: 3_000, error: "summarizer timed out" },
          },
          { taskId: 11, trigger: "manual", blocking: true, attempt: 1 },
          // A malformed entry is skipped, never guessed at.
          { taskId: 12, trigger: "later", blocking: true, attempt: 1 },
        ],
      },
    },
  });
  const commands = [
    {
      id: "cmp-running",
      command: "compact" as const,
      state: "running" as const,
      summary: "Running…",
      createdAt: 100,
      anchorEntryId: "1",
    },
    {
      id: "cmp-failed",
      command: "compact" as const,
      state: "failed" as const,
      summary: "Compaction failed · summarizer refused the request",
      outcome: "summarizer refused the request",
      createdAt: 200,
    },
    // A committed `/compact` row is the checkpoint entry's request, not a second one.
    {
      id: "cmp-done",
      command: "compact" as const,
      state: "done" as const,
      summary: "Compacted.",
      createdAt: 50,
      anchorEntryId: "1",
    },
  ];
  const built = toSessionView(view, null, THINKING, {
    commands,
    compactionStartedAt: { "9": 1_000, "10": 2_000 },
  });
  assert.deepEqual(built.compactionRequests, [
    {
      id: "entry:2",
      reason: "manual",
      status: "complete",
      blocking: false,
      startedAt: 1_000,
      summary: "the summary",
      checkpointEntryId: "2",
      anchorEntryId: "2",
    },
    {
      id: "command:cmp-running",
      reason: "manual",
      status: "running",
      blocking: false,
      startedAt: 100,
      anchorEntryId: "1",
    },
    {
      id: "command:cmp-failed",
      reason: "manual",
      status: "error",
      blocking: false,
      startedAt: 200,
      error: "summarizer refused the request",
    },
    // The live manual task is the command row's attempt, so the live document is not
    // read twice for it; only the automatic task has no other host fact.
    {
      id: "live:10",
      reason: "threshold",
      status: "running",
      blocking: false,
      attempt: 2,
      retry: { at: 3_000, error: "summarizer timed out" },
      startedAt: 2_000,
    },
  ]);

  // A committed compaction's summary is unwrapped from pi-durable's envelope, and the
  // entry's own text is the same stored message.
  const wrapped = toSessionView(
    viewOf({
      entries: [
        {
          kind: "pi.compaction",
          data: { reason: "threshold" },
          model: [
            {
              role: "user",
              content:
                "The conversation history before this point was compacted into the following summary:\n\n<summary>\n## Summary\n\nKept the plan.\n</summary>",
              timestamp: 1,
            },
          ],
        },
      ],
    }),
    null,
    THINKING,
  );
  assert.deepEqual(wrapped.compactionRequests, [
    {
      id: "entry:1",
      reason: "threshold",
      status: "complete",
      blocking: false,
      summary: "## Summary\n\nKept the plan.",
      checkpointEntryId: "1",
      anchorEntryId: "1",
    },
  ]);
  assert.equal(wrapped.entries[0]?.text, "## Summary\n\nKept the plan.");

  // No committed compaction, no live task and no command row is the absent state.
  const none = toSessionView(viewOf({ entries: [] }), null, THINKING);
  assert.equal("compactionRequests" in none, false);
});

/** One pi-ai-shaped assistant response, carrying the facts the request projection reads. */
function assistantMessage(
  options: {
    text?: string;
    timestamp?: number;
    durationMs?: number;
    stopReason?: string;
    errorMessage?: string;
    provider?: string;
    model?: string;
    responseModel?: string;
    thinkingLevel?: ThinkingLevel;
    providerThinkingLevel?: string;
    usage?: Record<string, unknown>;
  } = {},
) {
  return {
    role: "assistant",
    content: [{ type: "text", text: options.text ?? "answer" }],
    provider: options.provider ?? "mock",
    model: options.model ?? "mock-1",
    ...(options.responseModel === undefined ? {} : { responseModel: options.responseModel }),
    ...(options.thinkingLevel === undefined ? {} : { thinkingLevel: options.thinkingLevel }),
    ...(options.providerThinkingLevel === undefined
      ? {}
      : { providerThinkingLevel: options.providerThinkingLevel }),
    ...(options.usage === undefined ? {} : { usage: options.usage }),
    stopReason: options.stopReason ?? "stop",
    ...(options.errorMessage === undefined ? {} : { errorMessage: options.errorMessage }),
    ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
    ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
  };
}

const fullUsage = {
  input: 100,
  output: 25,
  cacheRead: 40,
  cacheWrite: 8,
  cacheWrite1h: 3,
  reasoning: 5,
  totalTokens: 125,
  cost: {
    input: 0.1,
    output: 0.2,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0.3,
    totalFromProvider: true,
  },
};

test("requests number every committed assistant message in entry then message order", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      { kind: "pi.assistant", model: [assistantMessage({ text: "first" })] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ text: "second" }), assistantMessage({ text: "third" })],
      },
      // A compaction request is the other projection: it consumes no request number.
      {
        kind: "pi.compaction",
        data: { reason: "threshold" },
        model: [{ role: "user", content: "summary", timestamp: 2 }],
      },
      { kind: "pi.user", model: [{ role: "user", content: "two", timestamp: 3 }] },
      { kind: "pi.assistant", model: [assistantMessage({ text: "fourth" })] },
    ],
  });
  const requests = toSessionView(view, null, THINKING).requests ?? [];
  assert.deepEqual(
    requests.map((request: NonNullable<SessionView["requests"]>[number]) => ({
      index: request.index,
      id: request.id,
      entryId: request.entryId,
      messageIndex: request.messageIndex,
      turnIndex: request.turnIndex,
    })),
    [
      { index: 1, id: "request:2:0", entryId: "2", messageIndex: 0, turnIndex: 1 },
      { index: 2, id: "request:3:0", entryId: "3", messageIndex: 0, turnIndex: 1 },
      { index: 3, id: "request:3:1", entryId: "3", messageIndex: 1, turnIndex: 1 },
      { index: 4, id: "request:6:0", entryId: "6", messageIndex: 0, turnIndex: 2 },
    ],
  );
});

test("a request copies the response's recorded usage, timing and identity exactly", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [
          assistantMessage({
            timestamp: 1_000,
            durationMs: 420,
            stopReason: "error",
            errorMessage: "provider refused",
            responseModel: "mock-1-2026",
            providerThinkingLevel: "high",
            usage: fullUsage,
          }),
        ],
      },
    ],
  });
  const [request] = toSessionView(view, null, THINKING).requests ?? [];
  assert.deepEqual(request, {
    index: 1,
    id: "request:2:0",
    entryId: "2",
    messageIndex: 0,
    turnIndex: 1,
    startedAt: 1_000,
    durationMs: 420,
    stopReason: "error",
    error: "provider refused",
    usage: {
      input: 100,
      output: 25,
      cacheRead: 40,
      cacheWrite: 8,
      cacheWrite1h: 3,
      reasoning: 5,
      totalTokens: 125,
      cost: 0.3,
      costFromProvider: true,
    },
    provider: "mock",
    model: "mock-1",
    responseModel: "mock-1-2026",
    providerThinkingLevel: "high",
  });
});

test("a request's absent facts stay absent, never zero", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 500 })] },
      // A handler response with no usage object at all: not a zeroed one.
      {
        kind: "pi.assistant",
        model: [{ role: "assistant", content: [], stopReason: "aborted" }],
      },
    ],
  });
  const [timed, bare] = toSessionView(view, null, THINKING).requests ?? [];
  assert.equal(timed?.startedAt, 500);
  assert.equal("durationMs" in (timed ?? {}), false);
  assert.equal("usage" in (timed ?? {}), false);
  assert.equal("providerThinkingLevel" in (timed ?? {}), false);
  assert.equal("startedAt" in (bare ?? {}), false);
  assert.equal("usage" in (bare ?? {}), false);
});

test("a recorded host stream surfaces as TTFT and generation on its request", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 1_000, durationMs: 2_500, usage: fullUsage })],
      },
    ],
  });
  const [request] =
    toSessionView(view, null, THINKING, {
      requestTimings: {
        // The wrapper's call start, first content event and terminal message.
        "request:2:0": { startedAt: 990, firstChunkAt: 1_150, settledAt: 3_200 },
      },
    }).requests ?? [];
  assert.equal(request?.ttftMs, 160);
  assert.equal(request?.generationMs, 2_050);
  // The message's own total stays the authoritative duration.
  assert.equal(request?.durationMs, 2_500);
});

test("a recorded request carries its Pi thinking level and observed max tokens", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 1_000, thinkingLevel: "high" })],
      },
    ],
  });
  const [request] =
    toSessionView(view, null, THINKING, {
      requestOptions: { "request:2:0": { maxTokens: 8_192 } },
    }).requests ?? [];
  assert.equal(request?.thinkingLevel, "high");
  assert.equal(request?.maxTokens, 8_192);
  // Both are recorded facts: the projection neither reads the session's current level
  // nor invents a ceiling the host did not observe.
  const [unobserved] = toSessionView(view, null, THINKING).requests ?? [];
  assert.equal("maxTokens" in (unobserved ?? {}), false);
});

test("a request this host did not observe streaming keeps its timing absent, never zero", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 1_000, durationMs: 420 })] },
    ],
  });
  const [unrecorded] = toSessionView(view, null, THINKING).requests ?? [];
  assert.equal("ttftMs" in (unrecorded ?? {}), false);
  assert.equal("generationMs" in (unrecorded ?? {}), false);
  // A stream that ended before content: the boundaries exist but no token did.
  const [noContent] =
    toSessionView(view, null, THINKING, {
      requestTimings: { "request:2:0": { startedAt: 990, settledAt: 1_500 } },
    }).requests ?? [];
  assert.equal("ttftMs" in (noContent ?? {}), false);
  assert.equal("generationMs" in (noContent ?? {}), false);
});

test("sessionStats folds the whole committed transcript and stays absent without requests", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "one", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 1_000, durationMs: 1_500, usage: fullUsage })],
      },
      {
        kind: "pi.assistant",
        model: [
          assistantMessage({
            timestamp: 2_000,
            durationMs: 500,
            usage: { ...fullUsage, output: 5 },
          }),
        ],
      },
      { kind: "pi.user", model: [{ role: "user", content: "two", timestamp: 3 }] },
      { kind: "pi.assistant", model: [callMessage("call-1")] },
      { kind: "pi.tool-result", model: [resultMessage("call-1", { durationMs: 12 })] },
    ],
  });
  const stats = toSessionView(view, null, THINKING, {
    requestTimings: {
      "request:2:0": { startedAt: 990, firstChunkAt: 1_150, settledAt: 2_500 },
      "request:3:0": { startedAt: 1_990, firstChunkAt: 2_050, settledAt: 2_500 },
    },
  }).sessionStats;
  assert.deepEqual(stats, {
    turns: 2,
    steps: 3,
    llmMs: 2_000,
    toolMs: 12,
    ttftMs: 220,
    ttftSteps: 2,
    decodeMs: 1_800,
    decodeTokens: 30,
  });
  assert.equal(
    "sessionStats" in
      toSessionView(
        viewOf({
          entries: [{ kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] }],
        }),
        null,
        THINKING,
      ),
    false,
  );
});

test("no committed assistant message is an absent requests field, not an empty list", () => {
  const userOnly = toSessionView(
    viewOf({
      entries: [{ kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] }],
    }),
    null,
    THINKING,
  );
  assert.equal("requests" in userOnly, false);
});

test("the live partial is not a request until it commits", () => {
  const view = viewOf({
    entries: [{ kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] }],
    docs: {
      "pi.live": {
        run: { id: "run-1" },
        generation: { message: assistantMessage({ text: "streaming", timestamp: 9_000 }) },
      },
    },
  });
  assert.equal("requests" in toSessionView(view, null, THINKING), false);

  const committed = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
      { kind: "pi.assistant", model: [assistantMessage({ text: "done" })] },
    ],
    docs: {
      "pi.live": {
        run: { id: "run-2" },
        generation: { message: assistantMessage({ text: "streaming", timestamp: 9_000 }) },
      },
    },
  });
  const requests = toSessionView(committed, null, THINKING).requests ?? [];
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.entryId, "2");
});

test("a request committed before any visible user entry has no turn index", () => {
  const view = viewOf({
    entries: [{ kind: "pi.assistant", model: [assistantMessage({ text: "early" })] }],
  });
  const [request] = toSessionView(view, null, THINKING).requests ?? [];
  assert.equal("turnIndex" in (request ?? {}), false);
});

/** One committed assistant entry, as the transcript stores it. */
function recoveredAssistantEntry(stopReason: string) {
  return {
    kind: "pi.assistant",
    model: [{ role: "assistant", content: [{ type: "text", text: "answer" }], stopReason }],
  };
}

/** One committed user entry; only its presence matters here. */
function recoveredUserEntry(text: string) {
  return { kind: "pi.user", model: [{ role: "user", content: text, timestamp: 1 }] };
}

test("recoveredRunEndStatus states an end only from a committed tail answer", () => {
  const status = (entries: readonly unknown[]) =>
    recoveredRunEndStatus(toSessionView(viewOf({ entries }), null, THINKING));

  // No assistant entry at all: no end fact exists, and absence stays absent.
  assert.equal(status([]), "idle");
  assert.equal(status([recoveredUserEntry("hello")]), "idle");

  // The final answer's own stop reason is the end fact.
  assert.equal(
    status([recoveredUserEntry("hello"), recoveredAssistantEntry("end_turn")]),
    "completed",
  );
  assert.equal(status([recoveredAssistantEntry("aborted")]), "aborted");
  assert.equal(status([recoveredAssistantEntry("error")]), "failed");

  // A tool call waiting on its result is not an end; neither is a queued next turn
  // after the assistant, because the transcript tail is then something else.
  assert.equal(status([recoveredAssistantEntry("toolUse")]), "idle");
  assert.equal(status([recoveredAssistantEntry("end_turn"), recoveredUserEntry("again")]), "idle");
});

/** Committed user entries, ids ascending from 1, one turn each. */
function windowedUserEntries(count: number) {
  return Array.from({ length: count }, (_, index) => recoveredUserEntry(`message ${index + 1}`));
}

/** A user/assistant pair per turn: two committed entries and one request each. */
function alternatingTurnEntries(turns: number) {
  const entries: unknown[] = [];
  for (let turn = 1; turn <= turns; turn += 1) {
    entries.push(recoveredUserEntry(`user ${turn}`));
    entries.push({
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: `answer ${turn}` }],
          stopReason: "end_turn",
          timestamp: turn,
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { total: 0.01 },
          },
        },
      ],
    });
  }
  return entries;
}

test("the window serves a 50-entry tail page and counts the turns before it", () => {
  const view = viewOf({ entries: windowedUserEntries(120) });
  assert.equal(tailPageStartId(view.entries), "71");

  const page = toSessionView(view, null, THINKING, { fromEntryId: "71" });
  assert.equal(page.entries.length, HISTORY_PAGE_ENTRIES);
  assert.equal(page.entries[0]?.id, "71");
  assert.equal(page.entries.at(-1)?.id, "120");
  assert.equal(page.hasMoreEarlier, true);
  assert.equal(page.omittedTurns, 70);
  // Turns keep their durable numbers: the first loaded turn is turn 71, not 1.
  assert.equal(page.turns?.length, 50);
  assert.equal(page.turns?.[0]?.index, 71);
});

test("load earlier pages back to the 100-turn floor, not past it", () => {
  const view = viewOf({ entries: windowedUserEntries(120) });
  assert.equal(earlierPageStartId(view.entries, "71"), "21");

  const second = toSessionView(view, null, THINKING, { fromEntryId: "21" });
  assert.equal(second.entries.length, 100);
  assert.equal(second.entries[0]?.id, "21");
  assert.equal(second.omittedTurns, 20);
  assert.equal(second.turns?.[0]?.index, 21);
  // The window already holds the 100-turn limit: the next request answers its own
  // start, so the session's first 20 turns stay out of the window.
  assert.equal(earlierPageStartId(view.entries, "21"), "21");
  assert.equal(second.hasMoreEarlier, undefined);
  const whole = toSessionView(view, null, THINKING, {});
  assert.equal(whole.entries.length, 120);
  assert.equal("hasMoreEarlier" in whole, false);
  assert.equal("omittedTurns" in whole, false);
});

test("a tail page widens until it holds two turns and starts on a turn boundary", () => {
  // 70 turns, then 50 assistant entries: the last 50 entries contain one turn only.
  const entries = [
    ...windowedUserEntries(70),
    ...Array.from({ length: 50 }, (_, index) => ({
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: `late ${index}` }],
          stopReason: "end_turn",
        },
      ],
    })),
  ];
  const view = viewOf({ entries });
  const start = tailPageStartId(view.entries);
  assert.equal(start, "69");

  const page = toSessionView(view, null, THINKING, { fromEntryId: start });
  assert.equal(page.entries.length, 52);
  assert.equal(page.entries[0]?.kind, "pi.user");
  assert.equal(page.omittedTurns, 68);
  assert.ok(page.entries.filter((entry) => entry.kind === "pi.user").length >= HISTORY_PAGE_TURNS);
});

test("requests keep their durable numbers inside a window", () => {
  const view = viewOf({ entries: alternatingTurnEntries(60) });
  const start = tailPageStartId(view.entries);
  assert.equal(start, "71");

  const page = toSessionView(view, null, THINKING, { fromEntryId: start });
  assert.equal(page.entries.length, 50);
  assert.equal(page.omittedTurns, 35);
  assert.equal(page.turns?.length, 25);
  assert.equal(page.turns?.[0]?.index, 36);
  assert.equal(page.requests?.length, 25);
  assert.equal(page.requests?.[0]?.index, 36);
  assert.equal(page.requests?.[0]?.turnIndex, 36);
});

test("context pressure anchors prompt usage and estimates only the loaded suffix", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.system", model: [{ role: "system", content: "guide", timestamp: 1 }] },
      { kind: "pi.user", model: [{ role: "user", content: "question", timestamp: 2 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 3, usage: fullUsage })],
      },
      { kind: "pi.user", model: [{ role: "user", content: "follow-up", timestamp: 4 }] },
    ],
  });

  const projected = toSessionView(
    view,
    {
      provider: "mock",
      modelId: "mock-1",
      name: "Mock",
      contextWindow: 128_000,
    },
    THINKING,
  );

  // The provider sample anchors the reading (100 + 40 + 8), repriced by the surface
  // movement since the request it priced: the surface carries 10 heuristic tokens, and
  // 5 of them were the prompt the sample already counted.
  assert.deepEqual(projected.contextPressure, {
    pressureTokens: 148,
    projectedTokens: 153,
    contextWindow: 128_000,
  });
  assert.deepEqual(projected.contextBreakdown, {
    systemTokens: 2,
    messageTokens: 8,
  });
});

test("context pressure adds a system-message estimate after its provider anchor", () => {
  const view = viewOf({
    entries: [
      { kind: "pi.user", model: [{ role: "user", content: "abcdefgh", timestamp: 1 }] },
      {
        kind: "pi.assistant",
        model: [assistantMessage({ timestamp: 2, usage: fullUsage })],
      },
      { kind: "pi.system", model: [{ role: "system", content: "abcdefghijk", timestamp: 3 }] },
    ],
  });

  const projected = toSessionView(view, null, THINKING);

  assert.deepEqual(projected.contextPressure, {
    pressureTokens: 148,
    projectedTokens: 154,
  });
  assert.deepEqual(projected.contextBreakdown, {
    systemTokens: 4,
    messageTokens: 5,
  });
});

test("requests expose the system sections and tool declarations active at that point", () => {
  const view = viewOf({
    entries: [
      {
        kind: "pi.system",
        model: [
          {
            role: "system",
            content: "base",
            sections: { workspace: "root guidance", clock: "time guidance" },
            toolsAdded: [
              {
                name: "read",
                description: "Read a workspace file",
                parameters: {
                  type: "object",
                  properties: { path: { type: "string" } },
                  required: ["path"],
                },
              },
              {
                name: "edit",
                description: "Edit a workspace file",
                parameters: { type: "object", properties: { path: { type: "string" } } },
              },
            ],
            timestamp: 1,
          },
        ],
      },
      { kind: "pi.user", model: [{ role: "user", content: "first", timestamp: 2 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 3 })] },
      {
        kind: "pi.system",
        model: [
          {
            role: "system",
            content: "",
            sections: { workspace: "updated guidance", clock: null },
            toolsAdded: [
              {
                name: "search",
                description: "Search workspace files",
                parameters: { type: "object", properties: { query: { type: "string" } } },
              },
            ],
            toolsRemoved: [{ name: "read" }],
            timestamp: 4,
          },
        ],
      },
      { kind: "pi.user", model: [{ role: "user", content: "second", timestamp: 5 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 6 })] },
    ],
  });

  const projected = toSessionView(view, null, THINKING);
  assert.deepEqual(
    projected.requests?.map((request) =>
      request.promptVersion === undefined
        ? undefined
        : projected.promptSnapshots?.[request.promptVersion],
    ),
    [
      {
        sections: [
          { key: "workspace", text: "root guidance" },
          { key: "clock", text: "time guidance" },
        ],
        toolDeclarationCount: 2,
        tools: [
          {
            name: "read",
            description: "Read a workspace file",
            parameters: {
              type: "object",
              properties: { path: { type: "string" } },
              required: ["path"],
            },
          },
          {
            name: "edit",
            description: "Edit a workspace file",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
        ],
      },
      {
        sections: [{ key: "workspace", text: "updated guidance" }],
        toolDeclarationCount: 2,
        tools: [
          {
            name: "edit",
            description: "Edit a workspace file",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
          {
            name: "search",
            description: "Search workspace files",
            parameters: { type: "object", properties: { query: { type: "string" } } },
          },
        ],
      },
    ],
  );
  assert.equal(projected.promptSnapshots?.length, 2);
});

test("sourced context stays user-role history without opening a turn", () => {
  const view = viewOf({
    entries: [
      {
        kind: "da.context",
        model: [{ role: "user", content: "time context", timestamp: 1 }],
        data: { source: "time", producer: "browser-submit", timestamp: 1 },
      },
      { kind: "pi.user", model: [{ role: "user", content: "what time?", timestamp: 2 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 3 })] },
    ],
  });

  const projected = toSessionView(view, null, THINKING);
  assert.equal(projected.entries[0]?.kind, "da.context");
  assert.deepEqual(projected.entries[0]?.context, {
    source: "time",
    producer: "browser-submit",
    timestamp: 1,
  });
  assert.equal(projected.turns?.length, 1);
  assert.equal(projected.requests?.[0]?.turnIndex, 1);
});

/** One sourced context entry followed by the human turn it belongs to. */
function contextView(data: Record<string, unknown>) {
  return viewOf({
    entries: [
      {
        kind: "da.context",
        model: [{ role: "user", content: "sourced context", timestamp: 1 }],
        data,
      },
      { kind: "pi.user", model: [{ role: "user", content: "go", timestamp: 2 }] },
      { kind: "pi.assistant", model: [assistantMessage({ timestamp: 3 })] },
    ],
  });
}

test("an instructions entry projects its baseline provenance into the context fact", () => {
  const projected = toSessionView(
    contextView({
      source: "agent-instructions",
      producer: "workspace",
      form: "instructions",
      baseline: true,
      baselineIdentity: "chain-identity",
      changes: [
        { action: "set", scope: ".\u0000AGENTS.md", path: "AGENTS.md", digest: "sha1-hex" },
        { action: "remove", scope: "docs\u0000CLAUDE.md", path: "docs/CLAUDE.md" },
      ],
      timestamp: 10,
    }),
    null,
    THINKING,
  );

  assert.equal(projected.entries[0]?.kind, "da.context");
  assert.deepEqual(projected.entries[0]?.context, {
    source: "agent-instructions",
    producer: "workspace",
    timestamp: 10,
    form: "instructions",
    baseline: true,
    changes: [
      { action: "set", path: "AGENTS.md", scope: ".\u0000AGENTS.md" },
      { action: "remove", path: "docs/CLAUDE.md", scope: "docs\u0000CLAUDE.md" },
    ],
  });
  // digest and baselineIdentity are log-only: the wire view never carries them.
  assert.equal(projected.entries[0]?.context?.changes?.[0]?.action, "set");
  assert.equal("digest" in (projected.entries[0]?.context?.changes?.[0] ?? {}), false);
  assert.equal("baselineIdentity" in (projected.entries[0]?.context ?? {}), false);
  // The sourced entry is still user-role history, not a turn.
  assert.equal(projected.turns?.length, 1);
});

test("a runtime-context entry projects its snapshot sections", () => {
  const projected = toSessionView(
    contextView({
      source: "runtime-context",
      producer: "host",
      form: "snapshot",
      sections: [{ name: "working-directory" }, { name: "time" }],
      timestamp: 11,
    }),
    null,
    THINKING,
  );

  assert.deepEqual(projected.entries[0]?.context, {
    source: "runtime-context",
    producer: "host",
    timestamp: 11,
    form: "snapshot",
    sections: [{ name: "working-directory" }, { name: "time" }],
  });
});

test("provenance is read only from the source that owns it", () => {
  // A foreign or hand-edited entry can carry any keys; they stay out of the view.
  const projected = toSessionView(
    contextView({
      source: "time",
      producer: "browser-submit",
      form: "snapshot",
      baseline: true,
      changes: [{ action: "set", path: "AGENTS.md" }],
      sections: [{ name: "time" }],
      timestamp: 12,
      browserTimeZone: null,
    }),
    null,
    THINKING,
  );

  assert.deepEqual(projected.entries[0]?.context, {
    source: "time",
    producer: "browser-submit",
    timestamp: 12,
  });
});

test("an unreadable provenance list is absent rather than partially invented", () => {
  const projected = toSessionView(
    contextView({
      source: "agent-instructions",
      producer: "workspace",
      form: "instructions",
      baseline: true,
      // One unreadable action poisons the list: a partial file list would lie.
      changes: [
        { action: "set", path: "AGENTS.md" },
        { action: "delete", path: "CLAUDE.md" },
      ],
      timestamp: 13,
    }),
    null,
    THINKING,
  );

  assert.deepEqual(projected.entries[0]?.context, {
    source: "agent-instructions",
    producer: "workspace",
    timestamp: 13,
    form: "instructions",
    baseline: true,
  });

  const malformed = toSessionView(
    contextView({
      source: "agent-instructions",
      producer: "workspace",
      form: "",
      baseline: "true",
      changes: "AGENTS.md",
      timestamp: 14,
    }),
    null,
    THINKING,
  );
  assert.deepEqual(malformed.entries[0]?.context, {
    source: "agent-instructions",
    producer: "workspace",
    timestamp: 14,
  });

  const snapshot = toSessionView(
    contextView({
      source: "runtime-context",
      producer: "host",
      form: "snapshot",
      sections: [{ name: "" }],
      timestamp: 15,
    }),
    null,
    THINKING,
  );
  assert.deepEqual(snapshot.entries[0]?.context, {
    source: "runtime-context",
    producer: "host",
    timestamp: 15,
    form: "snapshot",
  });
});

test("every old journal sourced context projects as the same three fields", () => {
  const oldEntries = [
    { source: "time", producer: "browser-submit", timestamp: 1 },
    { source: "time", producer: "browser-submit", timestamp: 2, browserTimeZone: null },
    { source: "skill", producer: "user-invocation", timestamp: 3, name: "demo" },
  ];
  for (const data of oldEntries) {
    const projected = toSessionView(contextView(data), null, THINKING);
    assert.deepEqual(projected.entries[0]?.context, {
      source: data.source,
      producer: data.producer,
      timestamp: data.timestamp,
    });
  }

  // No context fact is invented when an entry misses the writer's base trio.
  const noTimestamp = toSessionView(
    contextView({ source: "time", producer: "browser-submit" }),
    null,
    THINKING,
  );
  assert.equal(noTimestamp.entries[0]?.context, undefined);
});

test("context pressure omits an absent window and an empty transcript estimate", () => {
  const empty = toSessionView(viewOf({ entries: [] }), null, THINKING);
  assert.equal("contextPressure" in empty, false);
  assert.equal("contextBreakdown" in empty, false);

  const emptyWithWindow = toSessionView(
    viewOf({ entries: [] }),
    {
      provider: "mock",
      modelId: "mock-1",
      name: "Mock",
      contextWindow: 128_000,
    },
    THINKING,
  );
  assert.deepEqual(emptyWithWindow.contextPressure, { contextWindow: 128_000 });
  assert.equal("contextBreakdown" in emptyWithWindow, false);

  const noWindow = toSessionView(
    viewOf({
      entries: [{ kind: "pi.user", model: [{ role: "user", content: "question", timestamp: 1 }] }],
    }),
    null,
    THINKING,
  );
  assert.deepEqual(noWindow.contextPressure, { projectedTokens: 3 });
  assert.deepEqual(noWindow.contextBreakdown, { systemTokens: 0, messageTokens: 3 });
});

test("the view carries the harness inbox rows and omits an empty queue", () => {
  const queued = toSessionView(
    viewOf({
      entries: [],
      docs: {
        "pi.inbox": {
          items: [
            { id: 3, mode: "followUp", content: "queued prompt" },
            // A display-only write is never a queued row.
            { id: 4, mode: "write", entry: { kind: "app.note" } },
          ],
        },
      },
    }),
    null,
    THINKING,
  );
  assert.deepEqual(queued.queue, [{ id: "3", mode: "followUp", text: "queued prompt" }]);

  const empty = toSessionView(
    viewOf({ entries: [], docs: { "pi.inbox": { items: [] } } }),
    null,
    THINKING,
  );
  assert.equal("queue" in empty, false);
});
