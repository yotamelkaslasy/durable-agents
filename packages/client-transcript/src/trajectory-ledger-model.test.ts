import type { RequestView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TrajectoryRecord } from "./trajectory-record.js";
import {
  recordRowAriaLabel,
  summaryRowLabel,
  trajectoryFolds,
  trajectoryLedgerRows,
} from "./trajectory-ledger-model.js";

const record = (recordId: string, overrides: Partial<TrajectoryRecord> = {}): TrajectoryRecord => ({
  recordId,
  entryId: "",
  index: 1,
  kind: "compacted",
  itemKind: "compacted",
  turn: 1,
  step: 0,
  group: "step",
  preview: "",
  inputDetail: null,
  outputDetail: null,
  thinkingDetail: null,
  facts: { ranMs: null, steps: null, inputTokens: null, outputTokens: null },
  ...overrides,
});

const userRecord = (recordId: string, turn: number): TrajectoryRecord =>
  record(recordId, { kind: "user", itemKind: "user", turn, group: "message", preview: "prompt" });

const request = (overrides: Partial<RequestView> = {}): RequestView => ({
  index: 1,
  id: "request:e1:0",
  entryId: "e1",
  messageIndex: 0,
  turnIndex: 1,
  startedAt: 1_000,
  stopReason: "stop",
  ...overrides,
});

const build = (records: readonly TrajectoryRecord[], turns: number[] = [], calls: string[] = []) =>
  trajectoryLedgerRows({
    records,
    folds: trajectoryFolds(records, new Set(turns), new Set(calls)),
  });

describe("trajectoryLedgerRows turn rail contract", () => {
  it("marks each turn's last kept row so the rail stops at the turn boundary", () => {
    const rows = build([userRecord("u1", 1), record("t1", { turn: 1 }), userRecord("u2", 2)]);
    const recordRows = rows.filter((row) => row.kind === "record");

    expect(recordRows.map((row) => row.turnEnd)).toEqual([false, true, true]);
  });

  it("gives a folded turn's summary row the rail end instead of its kept row", () => {
    const rows = build(
      [
        userRecord("u1", 1),
        record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2 }),
        userRecord("u2", 2),
      ],
      [1],
    );

    expect(rows.map((row) => row.kind)).toEqual(["record", "summary", "record"]);
    expect(rows[0]?.turnEnd).toBe(false);
    expect(rows[1]?.turnEnd).toBe(true);
    expect(rows[2]?.turnEnd).toBe(true);
    expect(rows[1]?.kind === "summary" ? rows[1].turn : undefined).toBe(1);
  });

  it("ends the null-turn section at its last row", () => {
    const rows = build([
      userRecord("u1", 1),
      record("c1", { turn: -1, betweenTurns: true }),
      record("c2", { turn: -1, betweenTurns: true }),
    ]);
    const recordRows = rows.filter((row) => row.kind === "record");

    expect(recordRows.map((row) => row.turnEnd)).toEqual([true, false, true]);
  });
});

describe("trajectoryLedgerRows request boundaries", () => {
  it("anchors the boundary on the message-group row of the entry, with upstream's label", () => {
    const rows = build([
      record("m1", {
        kind: "message",
        itemKind: "reply",
        group: "message",
        entryId: "e1",
        requests: [request()],
      }),
      record("t1", {
        kind: "tool",
        itemKind: "tool",
        group: "step",
        entryId: "e1",
        requests: [request()],
      }),
    ]);
    const recordRows = rows.filter((row) => row.kind === "record");

    expect(recordRows[0]?.requests).toEqual([
      {
        number: 1,
        label: "Request #1",
        requestId: "request:e1:0",
        status: "complete",
      },
    ]);
    // Only the entry's first row draws the dot; a continuation row draws none.
    expect(recordRows[1]?.requests).toEqual([]);
  });

  it("marks a failed request's boundary with upstream's error status", () => {
    const rows = build([
      record("m1", {
        kind: "message",
        itemKind: "reply",
        group: "message",
        entryId: "e1",
        requests: [request({ stopReason: "error", error: "provider failed" })],
      }),
    ]);

    expect(rows[0]?.kind === "record" ? rows[0].requests[0]?.status : undefined).toBe("error");
  });

  it("draws no boundary on a user, context or system cell", () => {
    const rows = build([
      record("u1", {
        kind: "user",
        itemKind: "user",
        group: "message",
        requests: [request()],
      }),
    ]);

    expect(rows[0]?.kind === "record" ? rows[0].requests : undefined).toEqual([]);
  });

  it("suppresses the boundary on a folded turn, as upstream does", () => {
    const rows = build(
      [
        userRecord("u1", 1),
        record("m1", {
          kind: "message",
          itemKind: "reply",
          group: "message",
          entryId: "e1",
          requests: [request()],
        }),
      ],
      [1],
    );

    expect(rows[0]?.kind === "record" ? rows[0].requests : undefined).toEqual([]);
  });
});

describe("trajectoryLedgerRows fold summaries", () => {
  it("summarizes a folded turn with upstream's step and tool-call counts", () => {
    const rows = build(
      [
        userRecord("u1", 1),
        record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2, toolName: "shell" }),
        record("t2", { kind: "tool", itemKind: "tool", turn: 1, step: 3, toolName: "read" }),
      ],
      [1],
    );
    const summary = rows.find((row) => row.kind === "summary");

    expect(summary).toMatchObject({
      kind: "summary",
      summaryKind: "turn",
      summary: "2 steps · 2 tool calls",
    });
  });

  it("counts a sub-call as an execution, not as a step of its own", () => {
    // The sub-calls share the parent's step, so the turn's step count stays one; the call
    // count is executions — the honest count (question 3 of the session plan).
    const rows = build(
      [
        userRecord("u1", 1),
        record("code", {
          kind: "tool",
          itemKind: "tool",
          turn: 1,
          step: 2,
          toolName: "codemode",
        }),
        record("code/c1", {
          kind: "subtool",
          itemKind: "tool",
          turn: 1,
          step: 2,
          toolName: "read",
          parentRecordId: "code",
        }),
        record("code/c2", {
          kind: "subtool",
          itemKind: "tool",
          turn: 1,
          step: 2,
          toolName: "bash",
          parentRecordId: "code",
        }),
      ],
      [1],
    );
    const summary = rows.find((row) => row.kind === "summary");

    expect(summary).toMatchObject({ summaryKind: "turn", summary: "1 step · 3 tool calls" });
  });

  it("counts a sub-call in a folded assistant run and hides it with the run", () => {
    const rows = build(
      [
        record("m1", {
          kind: "message",
          itemKind: "reply",
          group: "message",
          entryId: "e1",
          preview: "working",
        }),
        record("code", {
          kind: "tool",
          itemKind: "tool",
          entryId: "e1",
          step: 2,
          toolName: "codemode",
        }),
        record("code/c1", {
          kind: "subtool",
          itemKind: "tool",
          entryId: "e1",
          step: 2,
          toolName: "read",
          parentRecordId: "code",
        }),
      ],
      [],
      ["m1"],
    );
    const summary = rows.find((row) => row.kind === "summary");

    expect(summary).toMatchObject({
      summaryKind: "assistant",
      summary: "2 tool calls · codemode, read",
    });
    // The message row stays; the parent and its sub-call are the hidden run.
    expect(rows.filter((row) => row.kind === "record")).toHaveLength(1);
  });

  it("summarizes a folded assistant run with its unique tool names", () => {
    const rows = build(
      [
        record("tool-call-only", {
          kind: "message",
          itemKind: "tool-call-only",
          group: "message",
          entryId: "e1",
          toolCallOnly: true,
        }),
        record("t1", {
          kind: "tool",
          itemKind: "tool",
          group: "step",
          entryId: "e1",
          step: 2,
          toolName: "shell",
        }),
        record("t2", {
          kind: "tool",
          itemKind: "tool",
          group: "step",
          entryId: "e1",
          step: 3,
          toolName: "read",
        }),
      ],
      [],
      ["tool-call-only"],
    );
    const summary = rows.find((row) => row.kind === "summary");

    expect(summary).toMatchObject({
      summaryKind: "assistant",
      summary: "2 tool calls · shell, read",
    });
    // The message row stays visible; the tool rows are replaced by the summary.
    expect(rows.filter((row) => row.kind === "record").map((row) => row.key)).toEqual([
      "tool-call-only",
    ]);
  });
});

describe("ledger row aria copy", () => {
  it("uses upstream's `Request {n}, {KIND}, {content}` row aria", () => {
    const rows = build([
      record("m1", {
        kind: "message",
        itemKind: "reply",
        group: "message",
        entryId: "e1",
        preview: "answer",
        requests: [
          request({ index: 3, id: "request:e1:0", entryId: "e1", messageIndex: 0, turnIndex: 1 }),
        ],
      }),
    ]);
    const row = rows[0];

    expect(row?.kind).toBe("record");
    if (row?.kind !== "record") return;
    expect(recordRowAriaLabel(row, "answer")).toBe("Request 3, ASSISTANT, answer");
  });

  it("drops the request prefix when the row anchors no request", () => {
    const rows = build([userRecord("u1", 1)]);
    const row = rows[0];

    if (row?.kind !== "record") throw new Error("expected a record row");
    expect(recordRowAriaLabel(row, "prompt")).toBe("USER, prompt");
  });

  it("states `no content` when the row's list text is empty", () => {
    const rows = build([record("s1", { kind: "system", itemKind: "system-prompt:initial" })]);
    const row = rows[0];

    if (row?.kind !== "record") throw new Error("expected a record row");
    expect(recordRowAriaLabel(row, "")).toBe("SYSTEM, no content");
  });

  it("keeps upstream's collapsed summary aria copy", () => {
    const rows = build(
      [userRecord("u1", 1), record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2 })],
      [1],
    );
    const summary = rows.find((row) => row.kind === "summary");

    if (summary?.kind !== "summary") throw new Error("expected a summary row");
    expect(summaryRowLabel(summary)).toBe("Collapsed turn summary, 1 step · 1 tool call");
  });
});
