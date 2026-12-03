import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionRequestKey } from "@durable-agents/contracts";
import type {
  CommandRowView,
  GitSummaryView,
  PermissionView,
  PresentedView,
  SessionModel,
  SessionRunStatus,
  ThinkingLevel,
  TodoItemView,
} from "@durable-agents/contracts";
import {
  createPresentationMemo,
  earlierPageStartId,
  presentSessionView,
  presentSessionViewWithMemo,
  tailPageStartId,
  type PresentationMemo,
  type PresenterEntry,
  type RequestOptionsFacts,
  type RequestTimingFacts,
  type SessionViewPresenter,
} from "./index.js";

/**
 * Differential tests for the presentation memo.
 *
 * Every frame the host composes with presentSessionViewWithMemo must be exactly the
 * frame the pure presentSessionView folds. The fixtures are the same facts the host
 * feeds the presenter (committed entries, pi.live, pi.inbox and the durable maps), and
 * the assertions compare whole frames rather than the fields a memo happens to touch.
 */

const SESSION_ID = "session-1";

test("memo projects changed bounded recovery facts without retaining old pages", () => {
  const memo = createPresentationMemo();
  const base: SessionViewPresenter = {
    sessionId: SESSION_ID,
    entries: [],
    model: null,
    ...THINKING,
  };
  const first = {
    items: [{ id: "5", text: "first", source: "user", attachmentCount: 1 }],
    total: 2,
    nextCursor: "cursor-5",
  };
  const initial = presentSessionViewWithMemo({ ...base, recoveredInputs: first }, memo);
  assert.deepEqual(initial, presentSessionView({ ...base, recoveredInputs: first }));
  const next = {
    items: [{ id: "8", text: "second", source: "user", attachmentCount: 0 }],
    total: 1,
  };
  const changed = presentSessionViewWithMemo({ ...base, recoveredInputs: next }, memo);
  assert.deepEqual(changed, presentSessionView({ ...base, recoveredInputs: next }));
  assert.deepEqual(initial.recoveredInputs, first.items);
  assert.deepEqual(changed.recoveredInputs, next.items);
  assert.equal("recoveredInputsNextCursor" in changed, false);
});

const THINKING: {
  readonly thinkingLevel: ThinkingLevel;
  readonly thinkingLevels: readonly ThinkingLevel[];
} = { thinkingLevel: "off", thinkingLevels: ["off"] };

const MODEL: SessionModel = {
  provider: "mock",
  modelId: "mock-1",
  name: "Mock",
  contextWindow: 1_000_000,
};

type SessionView = ReturnType<typeof presentSessionView>;

/** One response's recorded usage, shaped like pi-ai's Usage. */
function usage(
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite = 0,
  fromProvider?: boolean,
) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      ...(fromProvider === undefined ? {} : { totalFromProvider: fromProvider }),
    },
  };
}

/** One committed user submission. */
function userEntry(id: number, text: string): PresenterEntry {
  return { id, kind: "pi.user", model: [{ role: "user", content: text, timestamp: id }] };
}

/** One committed assistant response, with the route facts pi-ai records on it. */
function assistantEntry(
  id: number,
  text: string,
  recorded?: ReturnType<typeof usage>,
): PresenterEntry {
  return {
    id,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [{ type: "text", text }],
        stopReason: "stop",
        timestamp: id,
        provider: "mock",
        model: "mock-1",
        ...(recorded === undefined ? {} : { usage: recorded }),
      },
    ],
  };
}

/** One committed assistant step that only requests a tool. */
function toolCallAssistantEntry(
  id: number,
  callId: string,
  name: string,
  args: Record<string, unknown>,
  recorded?: ReturnType<typeof usage>,
): PresenterEntry {
  return {
    id,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [{ type: "toolCall", id: callId, name, arguments: args }],
        stopReason: "toolUse",
        timestamp: id,
        provider: "mock",
        model: "mock-1",
        ...(recorded === undefined ? {} : { usage: recorded }),
      },
    ],
  };
}

/** One committed tool result, which the projection merges onto its call row. */
function toolResultEntry(
  id: number,
  callId: string,
  name: string,
  output: string,
  options: {
    readonly durationMs?: number;
    readonly details?: unknown;
    readonly isError?: boolean;
    readonly timestamp?: number;
  } = {},
): PresenterEntry {
  return {
    id,
    kind: "pi.tool-result",
    model: [
      {
        role: "toolResult",
        content: output,
        toolCallId: callId,
        toolName: name,
        ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
        ...(options.details === undefined ? {} : { details: options.details }),
        ...(options.isError === undefined ? {} : { isError: options.isError }),
        ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
      },
    ],
  };
}

/** One committed system render, with the prompt sections and tool envelope it declared. */
function systemEntry(
  id: number,
  sections: Record<string, string | null>,
  toolsAdded?: readonly { name: string; description?: string; parameters?: unknown }[],
): PresenterEntry {
  return {
    id,
    kind: "pi.system",
    model: [
      {
        role: "system",
        content: "",
        sections,
        ...(toolsAdded === undefined ? {} : { toolsAdded }),
        timestamp: id,
      },
    ],
  };
}

/** One committed compaction head marker. */
function compactionEntry(
  id: number,
  head: number,
  options: { readonly byTaskId?: string; readonly reason?: string } = {},
): PresenterEntry {
  return {
    id,
    kind: "pi.compaction",
    head,
    ...(options.byTaskId === undefined ? {} : { byTaskId: options.byTaskId }),
    data: { reason: options.reason ?? "manual" },
    model: [{ role: "user", content: "sum", timestamp: id }],
  };
}

/** One committed sourced context entry (da.context). */
function contextEntry(id: number, data: Record<string, unknown>, text: string): PresenterEntry {
  return {
    id,
    kind: "da.context",
    data,
    model: [{ role: "user", content: text, timestamp: id }],
  };
}

/** One committed skill invocation (/name submit) the next user row decorates from. */
function skillInvocationEntry(id: number, name: string): PresenterEntry {
  return {
    id,
    kind: "da.skill-invocation",
    data: { name, source: "skill", producer: "user-invocation", form: "instructions" },
    model: [{ role: "user", content: "<skill_content>", timestamp: id }],
  };
}

/** A content block list for a live assistant partial. */
function textBlocks(text: string): Record<string, unknown>[] {
  return text.length === 0 ? [] : [{ type: "text", text }];
}

/** One pi.live.tools slot, the harness's running-output record for a call. */
function liveSlotOf(
  callId: string,
  status: string,
  output: string,
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { callId, status, output, ...extra };
}

/**
 * One pi.live document. A null generation means no partial; running false clears the
 * run so the document is the harness's settled empty-object shape.
 */
function liveOf(
  generation: { readonly blocks: readonly Record<string, unknown>[] } | null,
  slots?: readonly Record<string, unknown>[],
  options: { readonly running?: boolean; readonly taskId?: number } = {},
): unknown {
  const running = options.running !== false;
  return {
    ...(running ? { run: { taskId: options.taskId ?? 7, inputs: [] } } : {}),
    ...(generation === null
      ? {}
      : { generation: { message: { role: "assistant", content: generation.blocks } } }),
    ...(slots === undefined ? {} : { tools: slots }),
  };
}

/** One pi.inbox document. */
function inboxOf(items: readonly unknown[]): unknown {
  return { items };
}

/** One admitted input waiting for a boundary. */
function inboxInput(
  id: number,
  mode: "steer" | "followUp",
  content: string | readonly Record<string, unknown>[],
): Record<string, unknown> {
  return { id, mode, content };
}

type PresenterExtras = Omit<Partial<SessionViewPresenter>, "sessionId" | "entries">;

/**
 * The presenter input, assembled the way the host assembles it: fields it has no fact
 * for stay absent rather than becoming undefined-valued.
 */
function presenter(
  entries: readonly PresenterEntry[],
  extras: PresenterExtras = {},
): SessionViewPresenter {
  return {
    sessionId: SESSION_ID,
    entries,
    model: extras.model === undefined ? MODEL : extras.model,
    thinkingLevel:
      extras.thinkingLevel === undefined ? THINKING.thinkingLevel : extras.thinkingLevel,
    thinkingLevels:
      extras.thinkingLevels === undefined ? THINKING.thinkingLevels : extras.thinkingLevels,
    ...(extras.contextEntries === undefined ? {} : { contextEntries: extras.contextEntries }),
    ...(extras.fromEntryId === undefined ? {} : { fromEntryId: extras.fromEntryId }),
    ...(extras.live === undefined ? {} : { live: extras.live }),
    ...(extras.inbox === undefined ? {} : { inbox: extras.inbox }),
    ...(extras.cwd === undefined ? {} : { cwd: extras.cwd }),
    ...(extras.title === undefined ? {} : { title: extras.title }),
    ...(extras.commands === undefined ? {} : { commands: extras.commands }),
    ...(extras.git === undefined ? {} : { git: extras.git }),
    ...(extras.gitError === undefined ? {} : { gitError: extras.gitError }),
    ...(extras.todos === undefined ? {} : { todos: extras.todos }),
    ...(extras.presented === undefined ? {} : { presented: extras.presented }),
    ...(extras.runStatus === undefined ? {} : { runStatus: extras.runStatus }),
    ...(extras.runOpenedAt === undefined ? {} : { runOpenedAt: extras.runOpenedAt }),
    ...(extras.permission === undefined ? {} : { permission: extras.permission }),
    ...(extras.planMode === undefined ? {} : { planMode: extras.planMode }),
    ...(extras.goal === undefined ? {} : { goal: extras.goal }),
    ...(extras.approval === undefined ? {} : { approval: extras.approval }),
    ...(extras.question === undefined ? {} : { question: extras.question }),
    ...(extras.planReview === undefined ? {} : { planReview: extras.planReview }),
    ...(extras.jobs === undefined ? {} : { jobs: extras.jobs }),
    ...(extras.messageTimes === undefined ? {} : { messageTimes: extras.messageTimes }),
    ...(extras.turnTimes === undefined ? {} : { turnTimes: extras.turnTimes }),
    ...(extras.requestTimings === undefined ? {} : { requestTimings: extras.requestTimings }),
    ...(extras.requestOptions === undefined ? {} : { requestOptions: extras.requestOptions }),
    ...(extras.requestRetries === undefined ? {} : { requestRetries: extras.requestRetries }),
    ...(extras.compactionStartedAt === undefined
      ? {}
      : { compactionStartedAt: extras.compactionStartedAt }),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first JSON path whose values differ, for a compact mismatch report. */
function firstDifferingPath(left: unknown, right: unknown, path = "$"): string | undefined {
  if (Object.is(left, right)) return undefined;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return path + ".length";
    for (let index = 0; index < left.length; index += 1) {
      const difference = firstDifferingPath(
        left[index],
        right[index],
        path + "[" + String(index) + "]",
      );
      if (difference !== undefined) return difference;
    }
    return undefined;
  }
  if (isRecord(left) && isRecord(right)) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const difference = firstDifferingPath(left[key], right[key], path + "." + key);
      if (difference !== undefined) return difference;
    }
    return undefined;
  }
  return path;
}

/**
 * Compose one frame through the memo, compose the same frame freshly, and require them
 * to be deep-equal. Returns the memoized frame for follow-up assertions.
 */
function differential(
  input: SessionViewPresenter,
  memo: PresentationMemo,
  label: string,
): SessionView {
  const cached = presentSessionViewWithMemo(input, memo);
  const fresh = presentSessionView(input);
  try {
    assert.deepEqual(cached, fresh);
  } catch {
    const path = firstDifferingPath(cached, fresh) ?? "$";
    throw new assert.AssertionError({
      message: label + ": the memoized frame differs from the fresh frame at " + path,
      actual: cached,
      expected: fresh,
      operator: "deepEqual",
      stackStartFn: differential,
    });
  }
  return cached;
}

// ---------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------

/** One committed Turn. */
function oneTurnLog(): PresenterEntry[] {
  return [
    systemEntry(1, { prompt: "You are a test agent." }, [
      { name: "read", description: "Read a file", parameters: { type: "object" } },
    ]),
    userEntry(2, "Hello"),
    assistantEntry(3, "Hi there", usage(120, 12, 8, 0)),
  ];
}

/** A transcript whose newest head marker shadowed the prefix before it. */
function compactionLog(): PresenterEntry[] {
  return [
    systemEntry(1, { prompt: "dddd" }, [
      { name: "read", description: "read a file", parameters: { type: "object" } },
    ]),
    userEntry(2, "aaaaaa"),
    assistantEntry(3, "cc", usage(100, 10, 20, 0)),
    userEntry(4, "bbb"),
    assistantEntry(5, "cc", usage(200, 10, 10, 0)),
    compactionEntry(6, 5),
  ];
}

/**
 * A log that exercises every projection at once: sourced context, a skill invocation
 * and its decorated user row, committed responses with usage, two settled tool calls
 * (one of them a successful present), a pending call for the live overlay, and a
 * second Turn.
 */
function kitchenSinkLog(): PresenterEntry[] {
  return [
    systemEntry(1, { prompt: "You are a test agent with a long-lived prompt." }, [
      {
        name: "read",
        description: "Read a file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
      { name: "present", description: "Present files", parameters: { type: "object" } },
      { name: "bash", description: "Run a command", parameters: { type: "object" } },
    ]),
    contextEntry(
      2,
      {
        source: "agent-instructions",
        producer: "host",
        timestamp: 2,
        form: "baseline",
        baseline: true,
        changes: [{ action: "set", path: "AGENTS.md", scope: "project" }],
      },
      "instructions",
    ),
    skillInvocationEntry(3, "office"),
    userEntry(4, "Use the skill"),
    assistantEntry(5, "Starting", usage(80, 8, 4, 0)),
    toolCallAssistantEntry(6, "call-read-1", "read", { path: "README.md" }, usage(90, 9, 4, 0)),
    toolResultEntry(7, "call-read-1", "read", "# Project" + "\n" + "contents", {
      durationMs: 12,
      timestamp: 7,
      details: { path: "README.md", lines: 2 },
    }),
    toolCallAssistantEntry(
      8,
      "call-present-1",
      "present",
      { files: ["docs/report.md"] },
      usage(40, 4),
    ),
    toolResultEntry(9, "call-present-1", "present", "Presented docs/report.md", {
      durationMs: 3,
      timestamp: 9,
      details: { files: [{ path: "docs/report.md", description: "The report" }] },
    }),
    userEntry(10, "Thanks"),
    assistantEntry(11, "Done", usage(30, 3)),
    toolCallAssistantEntry(12, "call-bash-1", "bash", { command: "pnpm test" }),
  ];
}

/**
 * The synthetic long log: one system render and then four entries per Turn (user,
 * answer, a tool call and its result) so the whole-log projections have thousands of
 * committed rows. Built once per process, and sliced for the 3k case.
 */
function buildSyntheticLog(turns: number): PresenterEntry[] {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "You are a synthetic test agent. ".repeat(8) }, [
      {
        name: "read",
        description: "Read a file from the workspace",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
      { name: "write", description: "Write a file", parameters: { type: "object" } },
    ]),
  ];
  let id = 2;
  for (let turn = 0; turn < turns; turn += 1) {
    const turnNumber = turn + 1;
    entries.push(userEntry(id, "Question " + String(turnNumber)));
    id += 1;
    entries.push(
      assistantEntry(
        id,
        "Answer " + String(turnNumber),
        usage(100 + (turn % 7) * 10, 10 + (turn % 3), 20, turn % 5),
      ),
    );
    id += 1;
    entries.push(
      toolCallAssistantEntry(
        id,
        "call-" + String(turnNumber),
        "read",
        { path: "notes/" + String(turnNumber) + ".md" },
        usage(60, 6),
      ),
    );
    id += 1;
    entries.push(
      toolResultEntry(
        id,
        "call-" + String(turnNumber),
        "read",
        "contents of notes/" + String(turnNumber) + ".md",
        {
          durationMs: turn % 9,
          timestamp: id,
          details: { path: "notes/" + String(turnNumber) + ".md", lines: turn % 4 },
        },
      ),
    );
    id += 1;
  }
  return entries;
}

let syntheticSixK: readonly PresenterEntry[] | undefined;
let syntheticThreeK: readonly PresenterEntry[] | undefined;

function sixKLog(): readonly PresenterEntry[] {
  syntheticSixK ??= buildSyntheticLog(1500);
  return syntheticSixK;
}

function threeKLog(): readonly PresenterEntry[] {
  syntheticThreeK ??= sixKLog().slice(0, 3001);
  return syntheticThreeK;
}

/** Append committed Turns with fresh ids, for the window and append sequence. */
function appendBulkTurns(
  entries: readonly PresenterEntry[],
  firstId: number,
  count: number,
): PresenterEntry[] {
  const appended: PresenterEntry[] = [];
  let id = firstId;
  for (let turn = 0; turn < count; turn += 1) {
    appended.push(userEntry(id, "bulk question " + String(turn)));
    id += 1;
    appended.push(assistantEntry(id, "bulk answer " + String(turn), usage(40, 4)));
    id += 1;
  }
  return [...entries, ...appended];
}

const TODOS: TodoItemView[] = [
  { content: "write the differential suite", status: "in_progress" },
  { content: "run it", status: "pending" },
];

const PERMISSION: PermissionView = {
  preset: "ask",
  presets: [
    { key: "read-only", label: "Read only", description: "No writes" },
    { key: "ask", label: "Ask", description: "Ask first" },
    { key: "auto", label: "Auto", description: "Run everything" },
  ],
  source: "session",
};

const GIT: GitSummaryView = {
  branch: "main",
  changes: [
    {
      path: "packages/host-session-view/src/present.ts",
      status: "modified",
      added: 12,
      deleted: 3,
      binary: false,
      modeOnly: false,
    },
  ],
  total: 1,
  omitted: 0,
  truncated: false,
};

const PRESENTED: PresentedView = {
  files: [{ path: "docs/report.md", description: "The report" }],
};

const COMPACTION_COMMAND: CommandRowView = {
  id: "command-1",
  command: "compact",
  state: "running",
  summary: "Compacting history",
  createdAt: 6_500,
  anchorEntryId: "12",
};

// ---------------------------------------------------------------------------------------
// Matrix: cached vs fresh across the presenter's input surface
// ---------------------------------------------------------------------------------------

interface MatrixCase {
  readonly name: string;
  readonly inputs: readonly SessionViewPresenter[];
}

function matrixCases(): readonly MatrixCase[] {
  const oneTurn = oneTurnLog();
  const compaction = compactionLog();
  const windowLog = buildSyntheticLog(40);
  const kitchen = kitchenSinkLog();
  const pendingTool: PresenterEntry[] = [
    systemEntry(1, { prompt: "pending tool fixtures" }),
    userEntry(2, "run it"),
    toolCallAssistantEntry(3, "call-1", "bash", { command: "sleep 1" }, usage(10, 1)),
  ];
  const tailStart = tailPageStartId(windowLog) ?? "2";
  const earlierStart = earlierPageStartId(windowLog, tailStart) ?? "2";

  const allExtras: PresenterExtras = {
    title: "Memo differential",
    todos: TODOS,
    permission: PERMISSION,
    git: GIT,
    presented: PRESENTED,
    cwd: "/home/user/project",
    runStatus: "running",
    messageTimes: { "4": 1_000, "10": 5_000 },
    turnTimes: {
      "4": { openedAt: 1_000, closedAt: 2_500 },
      "10": { openedAt: 5_000, closedAt: 6_000 },
    },
    requestTimings: {
      [sessionRequestKey("5", 0)]: { startedAt: 1_000, firstChunkAt: 1_100, settledAt: 1_500 },
      [sessionRequestKey("11", 0)]: { startedAt: 5_000, firstChunkAt: 5_050, settledAt: 5_900 },
    },
    requestOptions: { [sessionRequestKey("5", 0)]: { maxTokens: 4_096 } },
    compactionStartedAt: { "31": 7_000 },
    commands: [COMPACTION_COMMAND],
    live: liveOf({ blocks: textBlocks("Streaming answer") }, [
      liveSlotOf("call-bash-1", "running", "partial output"),
    ]),
    inbox: inboxOf([
      inboxInput(1, "followUp", "queued next"),
      inboxInput(2, "steer", [
        { type: "text", text: "steer" },
        { type: "image", data: "AAAA", mimeType: "image/png" },
      ]),
    ]),
  };

  const changedExtras: PresenterExtras = {
    ...allExtras,
    title: "Memo differential v2",
    todos: [{ content: "write the differential suite", status: "completed" }],
    permission: { preset: "read-only", presets: PERMISSION.presets },
    git: {
      ...GIT,
      branch: "feature/memo",
      total: 2,
      changes: [
        ...GIT.changes,
        { path: "docs/report.md", status: "untracked", binary: false, modeOnly: false },
      ],
    },
    presented: {
      files: [
        { path: "docs/report.md", description: "Updated report" },
        { path: "docs/chart.png" },
      ],
    },
    cwd: "/home/user/other-project",
    runStatus: "idle",
    messageTimes: { "4": 1_500, "10": 5_500 },
    turnTimes: {
      "4": { openedAt: 1_500, closedAt: 3_000 },
      "10": { openedAt: 5_500, closedAt: 7_000 },
    },
    requestTimings: {
      [sessionRequestKey("5", 0)]: { startedAt: 1_500, firstChunkAt: 1_620, settledAt: 2_100 },
      [sessionRequestKey("11", 0)]: { startedAt: 5_500, firstChunkAt: 5_570, settledAt: 6_400 },
    },
    requestOptions: { [sessionRequestKey("5", 0)]: { maxTokens: 8_192 } },
    compactionStartedAt: { "31": 7_500 },
    commands: [{ ...COMPACTION_COMMAND, state: "failed", outcome: "cancelled" }],
    live: liveOf({ blocks: textBlocks("Streaming answer, still growing") }, [
      liveSlotOf("call-bash-1", "running", "partial output grows", {
        droppedBytes: 64,
        droppedLines: 2,
      }),
    ]),
    inbox: inboxOf([inboxInput(3, "followUp", "different queue")]),
  };

  return [
    {
      name: "empty session",
      inputs: [presenter([]), presenter([])],
    },
    {
      name: "one committed turn",
      inputs: [presenter(oneTurn), presenter(oneTurn)],
    },
    {
      name: "3k synthetic log",
      inputs: [presenter(threeKLog()), presenter(threeKLog())],
    },
    {
      name: "6k synthetic log",
      inputs: [presenter(sixKLog()), presenter(sixKLog())],
    },
    {
      name: "compaction shadow and the active context surface",
      inputs: [
        presenter(compaction),
        presenter(compaction, { contextEntries: compaction.slice(4) }),
        presenter(compaction.slice(4)),
        presenter([compaction[5]!]),
        presenter(compaction, { contextEntries: compaction.slice(4) }),
      ],
    },
    {
      name: "running session with a growing pi.live partial",
      inputs: [
        presenter(oneTurn, { live: liveOf(null) }),
        presenter(oneTurn, { live: liveOf({ blocks: textBlocks("Hel") }) }),
        presenter(oneTurn, { live: liveOf({ blocks: textBlocks("Hello world") }) }),
        presenter(oneTurn, { live: liveOf(null, undefined, { running: false }) }),
      ],
    },
    {
      name: "pi.live tool slots on a committed call",
      inputs: [
        presenter(pendingTool, { live: liveOf(null, [liveSlotOf("call-1", "running", "")]) }),
        presenter(pendingTool, {
          live: liveOf(null, [liveSlotOf("call-1", "running", "first line" + "\n")]),
        }),
        presenter(pendingTool, {
          live: liveOf(null, [
            liveSlotOf("call-1", "running", "first line" + "\n" + "second line" + "\n", {
              droppedBytes: 40,
              droppedLines: 2,
            }),
          ]),
        }),
      ],
    },
    {
      name: "pi.live partial with its own tool call and slot",
      inputs: [
        presenter(oneTurn, {
          live: liveOf(
            {
              blocks: [
                { type: "toolCall", id: "call-live", name: "read", arguments: { path: "x" } },
              ],
            },
            [liveSlotOf("call-live", "running", "")],
          ),
        }),
        presenter(oneTurn, {
          live: liveOf(
            {
              blocks: [
                { type: "toolCall", id: "call-live", name: "read", arguments: { path: "x" } },
              ],
            },
            [liveSlotOf("call-live", "running", "growing output")],
          ),
        }),
      ],
    },
    {
      name: "queued inbox rows and attachments",
      inputs: [
        presenter([], { inbox: inboxOf([]) }),
        presenter([], {
          inbox: inboxOf([
            inboxInput(1, "followUp", "queued"),
            { id: 2, mode: "write", entry: { kind: "app.note", data: "opened" } },
            inboxInput(3, "steer", [
              { type: "text", text: "steer " },
              { type: "text", text: "prompt" },
              { type: "image", data: "AAAA", mimeType: "image/png" },
            ]),
          ]),
        }),
      ],
    },
    {
      name: "windowed transcript: whole log, tail page, earlier page",
      inputs: [
        presenter(windowLog),
        presenter(windowLog, { fromEntryId: tailStart }),
        presenter(windowLog, { fromEntryId: earlierStart }),
        // A raw window id can name a tool-result entry that merged onto its call.
        presenter(windowLog, { fromEntryId: String(windowLog[4]?.id ?? "") }),
        presenter(windowLog),
      ],
    },
    {
      name: "title, todos, permission, git, workspace and run status",
      inputs: [
        presenter(oneTurn),
        presenter(oneTurn, {
          title: "Refactor presenter",
          todos: TODOS,
          permission: PERMISSION,
          git: GIT,
          cwd: "/home/user/project",
          runStatus: "running",
        }),
        presenter(oneTurn, {
          title: "Refactor presenter v2",
          todos: [{ content: "done", status: "completed" }],
          permission: { preset: "auto", presets: PERMISSION.presets },
          git: { ...GIT, branch: "feature/x" },
          cwd: "/home/user/other",
          gitError: "git status failed",
        }),
      ],
    },
    {
      name: "durable fact maps replaced wholesale",
      inputs: [
        presenter(oneTurn, {
          messageTimes: { "2": 1_000 },
          turnTimes: { "2": { openedAt: 1_000, closedAt: 1_400 } },
          requestTimings: {
            [sessionRequestKey("3", 0)]: {
              startedAt: 1_000,
              firstChunkAt: 1_060,
              settledAt: 1_400,
            },
          },
          requestOptions: { [sessionRequestKey("3", 0)]: { maxTokens: 2_048 } },
        }),
        presenter(oneTurn, {
          messageTimes: { "2": 1_100 },
          turnTimes: { "2": { openedAt: 1_100, closedAt: 1_900 } },
          requestTimings: {
            [sessionRequestKey("3", 0)]: {
              startedAt: 1_100,
              firstChunkAt: 1_180,
              settledAt: 1_900,
            },
          },
          requestOptions: { [sessionRequestKey("3", 0)]: { maxTokens: 4_096 } },
        }),
      ],
    },
    {
      name: "presented files and inbox attachments",
      inputs: [
        presenter(kitchen, {
          presented: PRESENTED,
          inbox: inboxOf([
            inboxInput(1, "followUp", "queued"),
            inboxInput(2, "steer", [
              { type: "text", text: "steer" },
              { type: "image", data: "AAAA", mimeType: "image/png" },
            ]),
          ]),
        }),
        presenter(kitchen, {
          presented: {
            files: [{ path: "docs/report.md", description: "Updated" }, { path: "docs/chart.png" }],
          },
        }),
      ],
    },
    {
      name: "forked log (non-append array)",
      inputs: [presenter(kitchen), presenter(kitchen.map((entry) => ({ ...entry })))],
    },
    {
      name: "everything at once, then its inputs replaced",
      inputs: [
        presenter(kitchen, allExtras),
        presenter(kitchen, changedExtras),
        presenter(kitchen),
      ],
    },
  ];
}

test("matrix: every memoized frame equals the fresh frame across the input surface", async (t) => {
  for (const matrixCase of matrixCases()) {
    await t.test(matrixCase.name, () => {
      const memo = createPresentationMemo();
      matrixCase.inputs.forEach((input, index) => {
        differential(input, memo, matrixCase.name + " (step " + String(index + 1) + ")");
      });
    });
  }
});

// ---------------------------------------------------------------------------------------
// Deterministic mutation sequence
// ---------------------------------------------------------------------------------------

interface SequenceState {
  entries: readonly PresenterEntry[];
  fromEntryId?: string;
  live?: unknown;
  inbox?: unknown;
  contextEntries?: readonly PresenterEntry[];
  title?: string;
  todos?: TodoItemView[];
  permission?: PermissionView;
  git?: GitSummaryView;
  presented?: PresentedView;
  cwd?: string;
  runStatus?: SessionRunStatus;
  runOpenedAt?: number;
  commands?: readonly CommandRowView[];
  compactionStartedAt?: Readonly<Record<string, number>>;
  messageTimes?: Readonly<Record<string, number>>;
  turnTimes?: Readonly<Record<string, { readonly openedAt: number; readonly closedAt: number }>>;
  requestTimings?: Readonly<Record<string, RequestTimingFacts>>;
  requestOptions?: Readonly<Record<string, RequestOptionsFacts>>;
  model: SessionModel;
  thinkingLevel: ThinkingLevel;
  thinkingLevels: readonly ThinkingLevel[];
}

function inputOfState(state: SequenceState): SessionViewPresenter {
  return presenter(state.entries, {
    ...(state.fromEntryId === undefined ? {} : { fromEntryId: state.fromEntryId }),
    ...(state.live === undefined ? {} : { live: state.live }),
    ...(state.inbox === undefined ? {} : { inbox: state.inbox }),
    ...(state.contextEntries === undefined ? {} : { contextEntries: state.contextEntries }),
    ...(state.title === undefined ? {} : { title: state.title }),
    ...(state.todos === undefined ? {} : { todos: state.todos }),
    ...(state.permission === undefined ? {} : { permission: state.permission }),
    ...(state.git === undefined ? {} : { git: state.git }),
    ...(state.presented === undefined ? {} : { presented: state.presented }),
    ...(state.cwd === undefined ? {} : { cwd: state.cwd }),
    ...(state.runStatus === undefined ? {} : { runStatus: state.runStatus }),
    ...(state.runOpenedAt === undefined ? {} : { runOpenedAt: state.runOpenedAt }),
    ...(state.commands === undefined ? {} : { commands: state.commands }),
    ...(state.compactionStartedAt === undefined
      ? {}
      : { compactionStartedAt: state.compactionStartedAt }),
    ...(state.messageTimes === undefined ? {} : { messageTimes: state.messageTimes }),
    ...(state.turnTimes === undefined ? {} : { turnTimes: state.turnTimes }),
    ...(state.requestTimings === undefined ? {} : { requestTimings: state.requestTimings }),
    ...(state.requestOptions === undefined ? {} : { requestOptions: state.requestOptions }),
    model: state.model,
    thinkingLevel: state.thinkingLevel,
    thinkingLevels: state.thinkingLevels,
  });
}

test("deterministic differential: every step of a 41-step mutation sequence matches fresh", () => {
  const state: SequenceState = {
    entries: [],
    model: MODEL,
    thinkingLevel: THINKING.thinkingLevel,
    thinkingLevels: THINKING.thinkingLevels,
  };
  const memo = createPresentationMemo();
  let step = 0;
  const check = (label: string): SessionView => {
    step += 1;
    const frame = differential(inputOfState(state), memo, "step " + String(step) + ": " + label);
    assert.equal(frame.sessionId, SESSION_ID);
    return frame;
  };

  check("empty session");

  state.entries = [
    systemEntry(1, { prompt: "You are the deterministic differential agent." }, [
      { name: "read", description: "Read a file", parameters: { type: "object" } },
    ]),
  ];
  check("append the system render");

  state.entries = [...state.entries, userEntry(2, "go")];
  state.messageTimes = { "2": 1_000 };
  check("append the first user row and its submission time");

  state.entries = [...state.entries, assistantEntry(3, "working", usage(400, 40, 20, 0))];
  state.turnTimes = { "2": { openedAt: 1_000, closedAt: 1_400 } };
  check("append the answer and its Turn bracket");

  state.entries = [...state.entries, userEntry(4, "read the README")];
  state.messageTimes = { "2": 1_000, "4": 2_000 };
  check("append a second user row");

  state.entries = [
    ...state.entries,
    toolCallAssistantEntry(5, "call-read", "read", { path: "README.md" }, usage(300, 30, 10, 0)),
  ];
  check("append a committed tool call with no result yet");

  state.entries = [
    ...state.entries,
    toolResultEntry(6, "call-read", "read", "# README", { durationMs: 15, timestamp: 6 }),
  ];
  check("append the tool result, which merges onto the call row");

  state.entries = [
    ...state.entries,
    toolCallAssistantEntry(7, "call-present", "present", { files: ["docs/a.md"] }, usage(200, 20)),
  ];
  check("append a present call");
  state.entries = [
    ...state.entries,
    toolResultEntry(8, "call-present", "present", "Presented", {
      durationMs: 4,
      timestamp: 8,
      details: { files: [{ path: "docs/a.md", description: "Doc A" }] },
    }),
  ];
  check("append the successful present result and its delivered file");

  state.live = liveOf(null);
  state.runOpenedAt = 2_600;
  check("admit a live run");
  state.runOpenedAt = 2_650;
  check("replace the host's observed run open time");

  state.live = liveOf({ blocks: [] });
  check("start an empty live generation");
  state.live = liveOf({ blocks: textBlocks("Thinking") });
  check("grow the live partial");
  state.live = liveOf({
    blocks: [...textBlocks("Thinking about it"), { type: "thinking", thinking: "plan the write" }],
  });
  check("grow the live partial with a thinking block");

  state.entries = [...state.entries, userEntry(9, "write it")];
  check("append a user row while the run is live");
  state.entries = [
    ...state.entries,
    toolCallAssistantEntry(10, "call-write", "write", { path: "out.txt" }, usage(100, 10)),
  ];
  check("append a pending write call");

  state.live = liveOf(
    {
      blocks: [
        ...textBlocks("Thinking about it"),
        { type: "thinking", thinking: "plan the write" },
      ],
    },
    [liveSlotOf("call-write", "running", "")],
  );
  check("add a live tool slot for the committed call");
  state.live = liveOf({ blocks: textBlocks("Writing the file") }, [
    liveSlotOf("call-write", "running", "line one" + "\n"),
  ]);
  check("grow the slot output and replace the partial");
  state.live = liveOf(null, [
    liveSlotOf("call-write", "running", "line one" + "\n" + "line two" + "\n", {
      droppedBytes: 12,
      droppedLines: 1,
    }),
  ]);
  check("grow the slot output with drop counts and clear the partial");
  state.live = liveOf(null, undefined, { running: false });
  check("clear pi.live while the committed rows stay");

  state.entries = [
    ...state.entries,
    toolResultEntry(11, "call-write", "write", "wrote out.txt", { durationMs: 9, timestamp: 11 }),
  ];
  check("append the write result after the live document cleared");

  state.inbox = inboxOf([inboxInput(1, "followUp", "next task")]);
  check("queue one inbox row");
  state.inbox = inboxOf([
    inboxInput(1, "followUp", "next task"),
    { id: 2, mode: "write", entry: { kind: "app.note", data: "opened" } },
    inboxInput(3, "steer", [
      { type: "text", text: "steer " },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ]),
  ]);
  check("queue an attachment row; the display-only write is not a row");
  state.inbox = undefined;
  check("clear the inbox");

  state.messageTimes = { "2": 1_100, "4": 2_100, "9": 3_100 };
  check("replace the message-times map");
  state.turnTimes = {
    "2": { openedAt: 1_100, closedAt: 1_500 },
    "4": { openedAt: 2_100, closedAt: 2_600 },
    "9": { openedAt: 3_100, closedAt: 3_900 },
  };
  check("replace the turn-times map");
  state.requestTimings = {
    [sessionRequestKey("3", 0)]: { startedAt: 1_000, firstChunkAt: 1_060, settledAt: 1_400 },
    [sessionRequestKey("5", 0)]: { startedAt: 2_000, firstChunkAt: 2_100, settledAt: 2_500 },
    [sessionRequestKey("7", 0)]: { startedAt: 2_600, firstChunkAt: 2_640, settledAt: 2_900 },
    [sessionRequestKey("10", 0)]: { startedAt: 3_000, firstChunkAt: 3_090, settledAt: 3_600 },
  };
  check("replace the request-timings map");
  state.requestOptions = {
    [sessionRequestKey("3", 0)]: { maxTokens: 4_096 },
    [sessionRequestKey("7", 0)]: { maxTokens: 8_192 },
  };
  check("replace the request-options map");

  state.title = "Memo differential";
  check("set the session title");
  state.todos = TODOS;
  state.permission = PERMISSION;
  state.git = GIT;
  state.cwd = "/home/user/project";
  state.runStatus = "running";
  check("set todos, permission, git, workspace and run status");

  state.entries = [...state.entries, compactionEntry(12, 6, { byTaskId: "31" })];
  state.contextEntries = state.entries.slice(-3);
  check("append a compaction head marker and replace the active context surface");
  state.commands = [COMPACTION_COMMAND];
  state.compactionStartedAt = { "31": 9_500 };
  check("add a running compact command row and the observed compaction start");

  state.live = {
    run: { taskId: 7, inputs: [] },
    compactions: [
      {
        taskId: 31,
        trigger: "threshold",
        blocking: true,
        attempt: 1,
        retry: { at: 10_000, error: "threshold exceeded" },
      },
    ],
  };
  check("add a live automatic compaction task");
  state.compactionStartedAt = { "31": 9_900 };
  check("replace the observed compaction starts");

  state.entries = appendBulkTurns(state.entries, 500, 20);
  check("append 20 Turns so the log outgrows the first history page");

  const windowStart = tailPageStartId(state.entries);
  assert.ok(windowStart !== undefined, "the sequence log must outgrow one history page");
  state.fromEntryId = windowStart;
  check("move the window to the tail page");
  state.entries = appendBulkTurns(state.entries, 900, 40);
  check("append committed Turns while the window is loaded");
  const laterWindowStart = tailPageStartId(state.entries);
  assert.ok(laterWindowStart !== undefined, "the appended log still has a tail page");
  assert.notEqual(laterWindowStart, windowStart);
  state.fromEntryId = laterWindowStart;
  check("move the window to the new tail page");
  const earlierStart = earlierPageStartId(state.entries, laterWindowStart);
  assert.ok(earlierStart !== undefined, "a loaded tail page has an earlier page");
  state.fromEntryId = earlierStart;
  check("move the window one page earlier");
  delete state.fromEntryId;
  check("return the window to the whole log");

  const rewriteIndex = 2;
  const rewritten = assistantEntry(3, "working (rewritten)", usage(500, 50, 20, 0));
  state.entries = state.entries.map((entry, index) => (index === rewriteIndex ? rewritten : entry));
  check("non-append rewrite of an earlier committed row");

  state.entries = [...state.entries, userEntry(1_500, "after the rewrite")];
  check("append after a non-append rewrite");

  state.entries = state.entries.map((entry) => ({ ...entry }));
  check("fork: an all-new entry array");

  state.model = { provider: "mock", modelId: "mock-2", name: "Mock 2", contextWindow: 200_000 };
  state.thinkingLevel = "medium";
  state.thinkingLevels = ["off", "medium"];
  check("change the model route and the thinking level");

  assert.ok(step >= 30, "the differential sequence must cover the memo's mutation surface");
});

// ---------------------------------------------------------------------------------------
// One-entry-at-a-time append stream
// ---------------------------------------------------------------------------------------

test("deterministic differential: each single-entry append stays equal to the fresh fold", () => {
  const memo = createPresentationMemo();
  let entries: readonly PresenterEntry[] = [];
  let step = 0;
  const append = (entry: PresenterEntry, label: string): void => {
    entries = [...entries, entry];
    step += 1;
    const frame = differential(presenter(entries), memo, "append " + String(step) + ": " + label);
    // A tool result merges onto its call row, so it adds no row of its own.
    if (entry.kind !== "pi.tool-result") {
      assert.equal(frame.entries.at(-1)?.id, String(entry.id));
    }
  };

  append(
    systemEntry(1, { prompt: "append stream" }, [
      { name: "read", description: "read a file", parameters: { type: "object" } },
    ]),
    "system render",
  );

  const multiMessageEntry: PresenterEntry = {
    id: 7,
    kind: "pi.assistant",
    model: [
      {
        role: "assistant",
        content: [{ type: "text", text: "first" }],
        stopReason: "stop",
        timestamp: 7,
        provider: "mock",
        model: "mock-1",
        usage: usage(10, 1),
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "second" }],
        stopReason: "stop",
        timestamp: 8,
        provider: "mock",
        model: "mock-1",
        usage: usage(20, 2),
      },
    ],
  };
  const goalRoundEntry: PresenterEntry = {
    id: 11,
    kind: "da.goal-round",
    model: [{ role: "user", content: "<goal_round>" + "\n" + "Round: 1/4", timestamp: 11 }],
  };
  const jobNoticeEntry: PresenterEntry = {
    id: 15,
    kind: "da.job-notice",
    data: { source: "job", producer: "host", form: "notice", timestamp: 15, jobId: "job-1" },
    model: [{ role: "user", content: "job settled", timestamp: 15 }],
  };
  const stream: PresenterEntry[] = [
    userEntry(2, "turn one"),
    assistantEntry(3, "answer one", usage(120, 12, 8, 0)),
    toolCallAssistantEntry(4, "call-4", "read", { path: "a.md" }, usage(60, 6)),
    toolResultEntry(5, "call-4", "read", "a", { durationMs: 4, timestamp: 5 }),
    userEntry(6, "turn two"),
    multiMessageEntry,
    userEntry(8, "turn three"),
    toolCallAssistantEntry(9, "call-present", "present", { files: ["docs/a.md"] }, usage(30, 3)),
    toolResultEntry(10, "call-present", "present", "Presented", {
      durationMs: 2,
      timestamp: 10,
      details: { files: [{ path: "docs/a.md" }] },
    }),
    goalRoundEntry,
    assistantEntry(12, "round answer", usage(40, 4)),
    userEntry(13, "turn five"),
    assistantEntry(14, "answer five", usage(50, 5)),
    jobNoticeEntry,
    assistantEntry(16, "notice answer", usage(60, 6)),
  ];
  for (const [index, entry] of stream.entries()) {
    append(entry, String(entry.kind) + " " + String(index + 1));
  }

  // Turn brackets are a reference; replacing the map leaves the append path and the
  // frames that follow it must stay fresh.
  const brackets = {
    "2": { openedAt: 1_000, closedAt: 1_500 },
    "6": { openedAt: 2_000, closedAt: 2_500 },
  };
  step += 1;
  differential(presenter(entries, { turnTimes: brackets }), memo, "replace the turn brackets");
  append(userEntry(17, "turn six"), "user after the bracket replacement");
  append(assistantEntry(18, "answer six", usage(70, 7)), "answer after the bracket replacement");

  assert.ok(step >= 18);
  assert.equal(entries.length, 18);
});

// ---------------------------------------------------------------------------------------
// Invalidation: each input change repaints the frame that reads it
// ---------------------------------------------------------------------------------------

test("invalidation: an appended committed entry is projected into the memoized frame", () => {
  const base = oneTurnLog();
  const memo = createPresentationMemo();
  const before = differential(presenter(base), memo, "before append");
  const appended = [...base, userEntry(4, "one more")];
  const after = differential(presenter(appended), memo, "after append");

  assert.equal(after.entries.length, before.entries.length + 1);
  assert.equal(after.entries.at(-1)?.id, "4");
  assert.equal(after.entries.at(-1)?.text, "one more");
  assert.equal(after.turns?.length, (before.turns?.length ?? 0) + 1);
  assert.equal(after.entries[0]?.id, before.entries[0]?.id);
});

test("invalidation: replacing da.message-times restamps the user rows", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "hi"),
    assistantEntry(3, "hello", usage(10, 2)),
    userEntry(4, "again"),
    assistantEntry(5, "sure", usage(10, 2)),
  ];
  const memo = createPresentationMemo();
  const first = differential(
    presenter(entries, { messageTimes: { "2": 1_000 } }),
    memo,
    "first map",
  );
  assert.equal(first.entries.find((entry) => entry.id === "2")?.time, 1_000);
  assert.equal(first.entries.find((entry) => entry.id === "4")?.time, undefined);

  const second = differential(
    presenter(entries, { messageTimes: { "2": 2_500, "4": 2_800 } }),
    memo,
    "replaced map",
  );
  assert.equal(second.entries.find((entry) => entry.id === "2")?.time, 2_500);
  assert.equal(second.entries.find((entry) => entry.id === "4")?.time, 2_800);

  const third = differential(presenter(entries), memo, "map removed");
  assert.equal(third.entries.find((entry) => entry.id === "2")?.time, undefined);
});

test("invalidation: replacing da.turn-times moves the Turn brackets", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "one"),
    assistantEntry(3, "answer", usage(100, 10)),
    userEntry(4, "two"),
    assistantEntry(5, "answer", usage(200, 20)),
  ];
  const memo = createPresentationMemo();
  const first = differential(
    presenter(entries, { turnTimes: { "2": { openedAt: 1_000, closedAt: 1_400 } } }),
    memo,
    "first brackets",
  );
  assert.equal(first.turns?.[0]?.openedAt, 1_000);
  assert.equal(first.turns?.[0]?.closedAt, 1_400);
  assert.equal(first.turns?.[0]?.ranMs, 400);
  assert.equal(first.turns?.[1]?.openedAt, undefined);

  const second = differential(
    presenter(entries, {
      turnTimes: {
        "2": { openedAt: 1_100, closedAt: 1_600 },
        "4": { openedAt: 2_000, closedAt: 2_300 },
      },
    }),
    memo,
    "replaced brackets",
  );
  assert.equal(second.turns?.[0]?.openedAt, 1_100);
  assert.equal(second.turns?.[0]?.closedAt, 1_600);
  assert.equal(second.turns?.[0]?.ranMs, 500);
  assert.equal(second.turns?.[1]?.openedAt, 2_000);
  assert.equal(second.turns?.[1]?.ranMs, 300);
  // The committed responses still price the Turn: a bracket replacement moves no counts.
  assert.equal(second.turns?.[0]?.steps, first.turns?.[0]?.steps);
});

test("invalidation: replacing request timings and options moves the request fields", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "one"),
    assistantEntry(3, "answer", usage(100, 10)),
    userEntry(4, "two"),
    assistantEntry(5, "answer", usage(200, 20)),
  ];
  const memo = createPresentationMemo();
  const first = differential(
    presenter(entries, {
      requestTimings: {
        [sessionRequestKey("3", 0)]: { startedAt: 1_000, firstChunkAt: 1_050, settledAt: 1_400 },
      },
    }),
    memo,
    "first timings",
  );
  assert.equal(first.requests?.[0]?.ttftMs, 50);
  assert.equal(first.requests?.[0]?.generationMs, 350);
  assert.equal(first.requests?.[1]?.ttftMs, undefined);
  assert.equal(first.sessionStats?.ttftSteps, 1);
  assert.equal(first.sessionStats?.decodeTokens, 10);

  const second = differential(
    presenter(entries, {
      requestTimings: {
        [sessionRequestKey("3", 0)]: { startedAt: 1_000, firstChunkAt: 1_080, settledAt: 1_500 },
        [sessionRequestKey("5", 0)]: { startedAt: 2_000, firstChunkAt: 2_040, settledAt: 2_400 },
      },
    }),
    memo,
    "replaced timings",
  );
  assert.equal(second.requests?.[0]?.ttftMs, 80);
  assert.equal(second.requests?.[0]?.generationMs, 420);
  assert.equal(second.requests?.[1]?.ttftMs, 40);
  assert.equal(second.sessionStats?.ttftSteps, 2);

  const third = differential(
    presenter(entries, {
      requestTimings: {
        [sessionRequestKey("3", 0)]: { startedAt: 1_000, firstChunkAt: 1_080, settledAt: 1_500 },
        [sessionRequestKey("5", 0)]: { startedAt: 2_000, firstChunkAt: 2_040, settledAt: 2_400 },
      },
      requestOptions: { [sessionRequestKey("5", 0)]: { maxTokens: 8_192 } },
    }),
    memo,
    "replaced options",
  );
  assert.equal(third.requests?.[0]?.maxTokens, undefined);
  assert.equal(third.requests?.[1]?.maxTokens, 8_192);
});

test("invalidation: a model or thinking change repaints context, token and thinking", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "You are a memo test agent." }, [
      { name: "read", description: "Read a file", parameters: { type: "object" } },
    ]),
    userEntry(2, "hello"),
    assistantEntry(3, "hi", usage(10_000, 10)),
  ];
  const memo = createPresentationMemo();
  const first = differential(
    presenter(entries, { model: MODEL, thinkingLevel: "off", thinkingLevels: ["off"] }),
    memo,
    "before the model change",
  );
  assert.equal(first.thinkingLevel, "off");
  assert.equal(first.model?.modelId, "mock-1");
  assert.equal(first.contextPressure?.contextWindow, 1_000_000);
  assert.equal(first.tokenMeasurement?.baseline, "usage");

  const second = differential(
    presenter(entries, {
      model: { provider: "mock", modelId: "mock-2", name: "Mock 2", contextWindow: 200_000 },
      thinkingLevel: "medium",
      thinkingLevels: ["off", "medium"],
    }),
    memo,
    "after the model change",
  );
  assert.equal(second.thinkingLevel, "medium");
  assert.deepEqual(second.thinkingLevels, ["off", "medium"]);
  assert.equal(second.model?.modelId, "mock-2");
  assert.equal(second.contextPressure?.contextWindow, 200_000);
  assert.equal(second.tokenMeasurement?.baseline, "estimated");
  assert.notDeepEqual(second.tokenMeasurement, first.tokenMeasurement);
  assert.notDeepEqual(second.contextPressure, first.contextPressure);
});

test("invalidation: pi.live changes repaint the live rows and leave committed rows alone", () => {
  const entries = oneTurnLog();
  const memo = createPresentationMemo();
  const running = differential(presenter(entries, { live: liveOf(null) }), memo, "run admitted");
  assert.equal(running.running, true);
  assert.equal(running.entries.length, entries.length);

  const started = differential(
    presenter(entries, { live: liveOf({ blocks: textBlocks("Hel") }) }),
    memo,
    "partial starts",
  );
  assert.equal(started.running, true);
  assert.equal(started.entries.length, running.entries.length + 1);
  assert.equal(started.entries.at(-1)?.partial, true);
  assert.equal(started.entries.at(-1)?.text, "Hel");
  // The committed rows are the same objects; a streaming token never refolds them.
  assert.deepEqual(started.entries.slice(0, -1), running.entries);
  assert.equal(started.entries[0], running.entries[0]);

  const grown = differential(
    presenter(entries, { live: liveOf({ blocks: textBlocks("Hello world") }) }),
    memo,
    "partial grows",
  );
  assert.equal(grown.entries.at(-1)?.text, "Hello world");
  assert.deepEqual(grown.entries.slice(0, -1), running.entries);

  const cleared = differential(
    presenter(entries, { live: liveOf(null, undefined, { running: false }) }),
    memo,
    "live cleared",
  );
  assert.equal(cleared.running, false);
  assert.equal(cleared.entries.length, running.entries.length);
  assert.equal(
    cleared.entries.some((entry) => entry.partial === true),
    false,
  );
  assert.deepEqual(cleared.entries, running.entries);
});

test("invalidation: pi.live tool slots and the run open time repaint their rows", () => {
  const entries: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "run it"),
    toolCallAssistantEntry(3, "call-bash", "bash", { command: "ls" }, usage(10, 1)),
  ];
  const memo = createPresentationMemo();
  const empty = differential(
    presenter(entries, { live: liveOf(null, [liveSlotOf("call-bash", "running", "")]) }),
    memo,
    "slot with no output",
  );
  assert.equal(empty.entries.at(-1)?.tools?.[0]?.rowState, "running");
  assert.equal(empty.entries.at(-1)?.tools?.[0]?.live, undefined);

  const started = differential(
    presenter(entries, {
      live: liveOf(null, [liveSlotOf("call-bash", "running", "first line" + "\n")]),
    }),
    memo,
    "slot output starts",
  );
  assert.equal(started.entries.at(-1)?.tools?.[0]?.live?.output, "first line" + "\n");
  assert.equal(started.entries.at(-1)?.tools?.[0]?.rowState, "running");

  const grown = differential(
    presenter(entries, {
      live: liveOf(null, [
        liveSlotOf("call-bash", "running", "first line" + "\n" + "second line" + "\n", {
          droppedBytes: 64,
          droppedLines: 2,
        }),
      ]),
    }),
    memo,
    "slot output grows",
  );
  const grownTool = grown.entries.at(-1)?.tools?.[0];
  assert.equal(grownTool?.live?.output, "first line" + "\n" + "second line" + "\n");
  assert.equal(grownTool?.live?.droppedBytes, 64);
  assert.equal(grownTool?.live?.droppedLines, 2);

  const cleared = differential(presenter(entries, { live: liveOf(null) }), memo, "live cleared");
  assert.equal(cleared.entries.at(-1)?.tools?.[0]?.live, undefined);

  const settledEntries = [
    ...entries,
    toolResultEntry(4, "call-bash", "bash", "committed output", {
      durationMs: 20,
      timestamp: 100,
    }),
  ];
  const settled = differential(presenter(settledEntries), memo, "result commits");
  const settledTool = settled.entries.at(-1)?.tools?.[0];
  assert.equal(settledTool?.rowState, "ok");
  assert.equal(settledTool?.output, "committed output");
  assert.equal(settledTool?.live, undefined);
  assert.equal(settled.sessionStats?.toolMs, (empty.sessionStats?.toolMs ?? 0) + 20);

  // A live partial's own tool call is preparing until its slot starts it.
  const partialCallEntries = oneTurnLog();
  const partialMemo = createPresentationMemo();
  const partialCall = differential(
    presenter(partialCallEntries, {
      live: liveOf({
        blocks: [{ type: "toolCall", id: "call-live", name: "read", arguments: { path: "x" } }],
      }),
    }),
    partialMemo,
    "partial tool call without a slot",
  );
  assert.equal(partialCall.entries.at(-1)?.tools?.[0]?.rowState, "preparing");
  const partialRunning = differential(
    presenter(partialCallEntries, {
      live: liveOf(
        { blocks: [{ type: "toolCall", id: "call-live", name: "read", arguments: { path: "x" } }] },
        [liveSlotOf("call-live", "running", "")],
      ),
    }),
    partialMemo,
    "partial tool call with a running slot",
  );
  assert.equal(partialRunning.entries.at(-1)?.tools?.[0]?.rowState, "running");

  // The run bracket's observed open time fills the live Turn only.
  const runEntries: PresenterEntry[] = [userEntry(1, "start"), assistantEntry(2, "answer")];
  const runMemo = createPresentationMemo();
  const open = differential(
    presenter(runEntries, { live: liveOf(null), runOpenedAt: 9_000 }),
    runMemo,
    "running with a host-observed open time",
  );
  assert.equal(open.turns?.[0]?.openedAt, 9_000);
  const reopened = differential(
    presenter(runEntries, { live: liveOf(null), runOpenedAt: 9_500 }),
    runMemo,
    "replaced open time",
  );
  assert.equal(reopened.turns?.[0]?.openedAt, 9_500);
});

test("invalidation: moving the window changes the visible slice and keeps whole-log facts", () => {
  const entries = buildSyntheticLog(40);
  const memo = createPresentationMemo();
  const whole = differential(presenter(entries), memo, "whole log");
  const tailStart = tailPageStartId(entries);
  assert.ok(tailStart !== undefined, "a 161-entry log has a tail page");

  const tail = differential(presenter(entries, { fromEntryId: tailStart }), memo, "tail page");
  assert.equal(tail.entries[0]?.id, tailStart);
  assert.notEqual(tail.entries[0]?.id, whole.entries[0]?.id);
  assert.ok(tail.entries.length < whole.entries.length);
  assert.ok((tail.omittedTurns ?? 0) > 0);
  assert.equal(tail.hasMoreEarlier, true);
  assert.deepEqual(tail.sessionStats, whole.sessionStats);
  assert.deepEqual(tail.usage, whole.usage);

  const earlierStart = earlierPageStartId(entries, tailStart);
  assert.ok(earlierStart !== undefined, "the tail page has an earlier page");
  const earlier = differential(
    presenter(entries, { fromEntryId: earlierStart }),
    memo,
    "earlier page",
  );
  assert.ok(earlier.entries.length > tail.entries.length);
  assert.ok((earlier.omittedTurns ?? 0) < (tail.omittedTurns ?? 0));

  // A raw id that named a tool-result entry starts at the next projected row.
  const mergedStart = String(entries[4]?.id ?? "");
  const merged = differential(
    presenter(entries, { fromEntryId: mergedStart }),
    memo,
    "window from a merged-away raw id",
  );
  assert.equal(merged.entries[0]?.id, "6");

  const wholeAgain = differential(presenter(entries), memo, "whole log again");
  assert.deepEqual(wholeAgain, whole);
});

test("invalidation: a non-append rewrite is re-folded, never served from the old memo", () => {
  const base: PresenterEntry[] = [
    systemEntry(1, { prompt: "p" }),
    userEntry(2, "hi"),
    assistantEntry(3, "first answer", usage(10, 2)),
  ];
  const memo = createPresentationMemo();
  const first = differential(presenter(base), memo, "before the rewrite");
  assert.equal(first.entries.at(-1)?.text, "first answer");

  const rewritten = base.map((entry, index) =>
    index === base.length - 1 ? assistantEntry(3, "second answer", usage(20, 2)) : entry,
  );
  const second = differential(presenter(rewritten), memo, "after the rewrite");
  assert.equal(second.entries.at(-1)?.text, "second answer");
  assert.notDeepEqual(second.usage, first.usage);

  // A fork is a fresh array of fresh entry objects: the old memo must not answer it.
  const forked = base.map((entry) => ({ ...entry }));
  const third = differential(presenter(forked), memo, "forked log");
  assert.deepEqual(third, first);
});

test("invalidation: the presented declaration and delivered files move together", () => {
  const entries = kitchenSinkLog();
  const memo = createPresentationMemo();
  const first = differential(
    presenter(entries, { presented: PRESENTED }),
    memo,
    "first declaration",
  );
  assert.deepEqual(first.presented, PRESENTED);
  assert.deepEqual(first.turns?.[0]?.delivered, [
    { path: "docs/report.md", description: "The report" },
  ]);

  const second = differential(
    presenter(entries, {
      presented: {
        files: [{ path: "docs/report.md", description: "Updated" }, { path: "docs/chart.png" }],
      },
    }),
    memo,
    "replaced declaration",
  );
  assert.deepEqual(second.presented?.files, [
    { path: "docs/report.md", description: "Updated" },
    { path: "docs/chart.png" },
  ]);
  // The delivered files are the committed records, not the declaration.
  assert.deepEqual(second.turns?.[0]?.delivered, first.turns?.[0]?.delivered);

  const appended = [
    ...entries,
    userEntry(13, "another turn"),
    toolCallAssistantEntry(14, "call-present-2", "present", { files: ["docs/chart.png"] }),
    toolResultEntry(15, "call-present-2", "present", "Presented", {
      durationMs: 2,
      timestamp: 15,
      details: { files: [{ path: "docs/chart.png" }] },
    }),
  ];
  const third = differential(presenter(appended), memo, "appended declaration result");
  assert.deepEqual(third.turns?.[2]?.delivered, [{ path: "docs/chart.png" }]);
});

// ---------------------------------------------------------------------------------------
// Published frames stay immutable
// ---------------------------------------------------------------------------------------

test("a later memoized frame never mutates a frame the memo already returned", () => {
  const memo = createPresentationMemo();
  const recorded: { readonly input: SessionViewPresenter; readonly frame: SessionView }[] = [];
  let entries: readonly PresenterEntry[] = oneTurnLog();
  const record = (): SessionView => {
    const input = presenter(entries, { live: liveOf(null) });
    const frame = differential(input, memo, "recorded frame " + String(recorded.length + 1));
    recorded.push({ input, frame });
    return frame;
  };

  record();
  entries = [...entries, userEntry(4, "next")];
  record();
  entries = [...entries, toolCallAssistantEntry(5, "call-x", "bash", { command: "ls" })];
  record();
  entries = [
    ...entries,
    toolResultEntry(6, "call-x", "bash", "out", { durationMs: 5, timestamp: 6 }),
  ];
  record();
  entries = [...entries, userEntry(7, "and again")];
  record();

  // A frame returned earlier must still be exactly what a fresh fold of its own input
  // produces: a fold stage the memo keeps must never be mutated in place.
  for (const [index, saved] of recorded.entries()) {
    assert.deepEqual(
      saved.frame,
      presentSessionView(saved.input),
      "recorded frame " + String(index + 1) + " changed after later memoized frames",
    );
  }
});

// ---------------------------------------------------------------------------------------
// The pure path, input immutability and folded-stage reuse
// ---------------------------------------------------------------------------------------

test("the pure path stays deterministic and neither path mutates the caller's input", () => {
  const entries = kitchenSinkLog();
  const input = presenter(entries, {
    title: "Deterministic",
    messageTimes: { "4": 1_000 },
    inbox: inboxOf([inboxInput(1, "followUp", "queued")]),
    live: liveOf({ blocks: textBlocks("streaming") }),
    presented: PRESENTED,
  });
  const snapshot = JSON.stringify(input);
  const first = presentSessionView(input);
  const second = presentSessionView(input);
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(input), snapshot);

  const memo = createPresentationMemo();
  assert.deepEqual(presentSessionViewWithMemo(input, memo), first);
  assert.equal(JSON.stringify(input), snapshot);
  // The memo's own second read is the same answer again.
  assert.deepEqual(presentSessionViewWithMemo(input, memo), first);
  assert.equal(JSON.stringify(input), snapshot);
});

test("performance guard: an unchanged 3k input reuses every folded stage instead of refolding", () => {
  const entries = threeKLog();
  const input = presenter(entries);
  const memo = createPresentationMemo();
  const first = presentSessionViewWithMemo(input, memo);
  assert.deepEqual(presentSessionView(input), first);

  const second = presentSessionViewWithMemo(input, memo);
  assert.deepEqual(presentSessionView(input), second);
  assert.deepEqual(second, first);
  // The derived stages are the ones the memo folded: shared references prove the read
  // returned the cached projections rather than allocating them again.
  assert.equal(second.entries, first.entries);
  assert.equal(second.promptSnapshots, first.promptSnapshots);
  assert.equal(second.turns, first.turns);
  assert.equal(second.sessionStats, first.sessionStats);
  assert.equal(second.usage, first.usage);
  assert.equal(second.tokenMeasurement, first.tokenMeasurement);
  assert.equal(second.contextPressure, first.contextPressure);
  assert.equal(second.contextBreakdown, first.contextBreakdown);
  assert.equal(second.requests?.[0], first.requests?.[0]);

  // An append is still folded: the cached frame must not go stale.
  const appended = [...entries, userEntry(9_999, "after the performance guard")];
  const third = differential(presenter(appended), memo, "append after the 3k guard");
  assert.equal(third.entries.length, first.entries.length + 1);
  assert.equal(third.entries.at(-1)?.id, "9999");
  assert.equal(third.turns?.length, (first.turns?.length ?? 0) + 1);
  assert.equal(third.requests?.length, first.requests?.length);
});
