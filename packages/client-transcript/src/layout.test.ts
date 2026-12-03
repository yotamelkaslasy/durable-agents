import { describe, expect, it } from "vite-plus/test";
import type { ToolCallView, TranscriptEntry } from "@durable-agents/contracts";
import {
  assignTurns,
  buildGroupSummaries,
  buildTranscriptLayout,
  groupSummarySignature,
  latestExchangeStart,
  planTurnFolds,
  transcriptStructureKey,
  type TranscriptItem,
  type TranscriptItemKind,
  type TranscriptLayout,
  type TranscriptLayoutEntry,
} from "./layout.js";

function assistant(
  id: string,
  input: { thinking?: string; tools?: ToolCallView[]; text?: string; partial?: boolean } = {},
): TranscriptEntry {
  return {
    id,
    kind: "pi.assistant",
    text: input.text ?? "",
    ...(input.thinking === undefined ? {} : { thinking: input.thinking }),
    ...(input.tools === undefined ? {} : { tools: input.tools }),
    ...(input.partial === undefined ? {} : { partial: input.partial }),
  };
}

function user(id: string, text = "go"): TranscriptEntry {
  return { id, kind: "pi.user", text };
}

function tool(
  id: string,
  name: string,
  rowState: ToolCallView["rowState"] = "ok",
  input = '{"path":"src/a.ts"}',
): ToolCallView {
  return { id, name, rowState, input };
}

function compaction(id: string, manual = true): TranscriptEntry {
  return { id, kind: "pi.compaction", text: "summary", compaction: { manual, summary: "summary" } };
}

function skillInvocation(id: string, name = "demo"): TranscriptEntry {
  return {
    id,
    kind: "da.skill-invocation",
    text: '<skill_content name="' + name + '">\nbody\n</skill_content>',
    skillInvocation: { name },
    context: { source: "skill", producer: "user-invocation", timestamp: 1 },
  };
}

/**
 * A non-human message the host presenter mapped to a user-role entry: the entry kind
 * is the human Turn's, the attached context form is what it really is.
 */
function sourcedUser(
  id: string,
  form: "notice" | "relay",
  text = "the model-facing body",
): TranscriptEntry {
  return {
    id,
    kind: "pi.user",
    text,
    context: {
      source: form === "relay" ? "agent" : "subagent",
      producer: "host",
      timestamp: 1_700_000_000_000,
      form,
    },
  };
}

/** B6b's durable time reading: a sourced context committed inside its Turn. */
function timeReading(id: string, timestamp = 1_700_000_500_000): TranscriptEntry {
  return {
    id,
    kind: "da.context",
    text: "Turn 1 · Step 1\n2026-10-26T06:37:29+02:00[Asia/Jerusalem]\nElapsed: 0s",
    context: { source: "time", producer: "browser-submit", timestamp },
  };
}

/** A sourced context record in any form: Chat titles its quiet row by the recorded source. */
function sourcedContext(
  id: string,
  source: string,
  form?: string,
  text = "the model-facing body",
): TranscriptEntry {
  return {
    id,
    kind: "da.context",
    text,
    context: {
      source,
      producer: "host",
      timestamp: 1_700_000_000_000,
      ...(form === undefined ? {} : { form }),
    },
  };
}

function keysOf(layout: TranscriptLayout): string[] {
  return layout.entries.map((entry) => entry.key);
}

function itemKeys(layout: TranscriptLayout): string[] {
  return layout.entries.flatMap((entry) =>
    entry.kind === "item" ? [entry.item.key] : entry.group.members.map((member) => member.key),
  );
}

function kindsOf(layout: TranscriptLayout): TranscriptItemKind[] {
  return layout.entries.flatMap((entry) =>
    entry.kind === "item" ? [entry.item.kind] : entry.group.members.map((member) => member.kind),
  );
}

function groupsOf(layout: TranscriptLayout) {
  return layout.entries.flatMap((entry) => (entry.kind === "group" ? [entry.group] : []));
}

describe("assignTurns", () => {
  it("opens a turn on every user entry", () => {
    expect(
      assignTurns([user("u1"), assistant("a1"), user("u2"), assistant("a2"), user("u3")]),
    ).toEqual([1, 1, 2, 2, 3]);
  });

  it("places sourced context before its user entry without opening a turn", () => {
    expect(
      assignTurns([
        { id: "ctx", kind: "da.context", text: "context" },
        user("u1"),
        assistant("a1"),
      ]),
    ).toEqual([1, 1, 1]);
  });

  it("places a user-invoked skill before the user entry it precedes", () => {
    expect(assignTurns([skillInvocation("s1"), user("u1"), assistant("a1")])).toEqual([1, 1, 1]);
  });

  it("places a time reading committed after its user entry in that same turn", () => {
    // B6b (D3): the reading is committed at request preparation, after the Turn's
    // `pi.user` entry and before the assistant message; it belongs to that Turn.
    expect(assignTurns([user("u1"), timeReading("r1"), assistant("a1")])).toEqual([1, 1, 1]);
  });

  it("keeps an earlier turn's reading with that turn when a later turn follows", () => {
    // The backward walk may only hand a sourced context row to the next human Turn
    // when it is part of that submission's batch. A reading inside a Turn stays there
    // even when the next Turn's user entry is the nearest one ahead.
    expect(
      assignTurns([
        user("u1"),
        timeReading("r1"),
        assistant("a1"),
        user("u2"),
        timeReading("r2"),
        assistant("a2"),
      ]),
    ).toEqual([1, 1, 1, 2, 2, 2]);
  });

  it("keeps a mid-run sourced row in the turn whose stream it belongs to", () => {
    // A job/subagent notice, an adjacent-agent relay and an instruction update are
    // admitted during a live run: they are committed inside the Turn's stream, not in
    // the submission batch that opens the later Turn's `pi.user` entry.
    expect(
      assignTurns([
        user("u1"),
        assistant("a1"),
        sourcedContext("ctx-notice", "subagent", "notice"),
        sourcedContext("ctx-relay", "agent", "relay"),
        sourcedContext("ctx-instructions", "agent-instructions", "instructions"),
        assistant("a2"),
        user("u2"),
        assistant("a3"),
      ]),
    ).toEqual([1, 1, 1, 1, 1, 1, 2, 2]);
  });

  it("keeps a mid-run notice in its turn even at the next submission's batch", () => {
    // A run can stop after a notice was admitted and before it answered. The next
    // submission's context batch then sits between that notice and its `pi.user`
    // entry; the notice and every row before it are still part of the previous Turn.
    expect(
      assignTurns([
        user("u1"),
        assistant("a1"),
        sourcedContext("ctx-update", "agent-instructions", "instructions"),
        sourcedContext("ctx-notice", "subagent", "notice"),
        sourcedContext("ctx-next-batch", "runtime-context", "snapshot"),
        user("u2"),
        assistant("a2"),
      ]),
    ).toEqual([1, 1, 1, 1, 2, 2, 2]);
  });

  it("keeps a pre-user submission batch in the turn its user entry opens", () => {
    // Legacy logs commit the time reading before its user entry with the rest of the
    // submit batch: adjacency keeps that next-Turn placement even though a new reading
    // is committed after its user entry instead.
    const instructions: TranscriptEntry = {
      id: "i1",
      kind: "da.context",
      text: "instructions",
      context: { source: "agent-instructions", producer: "workspace", timestamp: 1 },
    };
    expect(
      assignTurns([
        user("u1"),
        assistant("a1"),
        instructions,
        timeReading("r-legacy"),
        user("u2"),
        assistant("a2"),
      ]),
    ).toEqual([1, 1, 2, 2, 2, 2]);
  });
});

describe("buildTranscriptLayout turnOffset", () => {
  it("keeps a windowed session's turns numbered durably", () => {
    const layout = buildTranscriptLayout({
      entries: [user("u1"), assistant("a1", { text: "one" }), user("u2")],
      turnOffset: 10,
    });

    expect(layout.turns).toEqual([11, 11, 12]);
    expect(layout.turnCount).toBe(12);
    // The items carry the same durable number, so the ledger's Turn headers and the
    // fold keys agree with the host's brackets.
    expect(
      layout.entries.flatMap((entry) =>
        entry.kind === "item" ? [entry.item.turn] : entry.group.members.map((m) => m.turn),
      ),
    ).toEqual([11, 11, 12]);
  });

  it("defaults to zero, so a window that starts at the first entry is unchanged", () => {
    const plain = buildTranscriptLayout({ entries: [user("u1"), assistant("a1")] });
    const explicit = buildTranscriptLayout({
      entries: [user("u1"), assistant("a1")],
      turnOffset: 0,
    });

    expect(explicit.turns).toEqual(plain.turns);
    expect(explicit.turnCount).toBe(plain.turnCount);
  });
});

describe("buildTranscriptLayout items", () => {
  it("draws one user item from a flattened user entry", () => {
    const layout = buildTranscriptLayout({ entries: [user("u1", "hello")] });
    const [entry] = layout.entries;

    expect(entry?.kind).toBe("item");
    expect(entry?.kind === "item" ? entry.item : null).toMatchObject({
      kind: "user",
      key: "u1:user",
      entryId: "u1",
      entryIndex: 0,
      turn: 1,
      process: false,
      slot: { source: "entry" },
    });
  });

  it("splits one assistant entry into thinking, tool and reply items in that order", () => {
    const layout = buildTranscriptLayout({
      entries: [
        assistant("a1", {
          thinking: "weighing it",
          tools: [tool("t1", "read"), tool("t2", "bash", "running")],
          text: "done",
        }),
      ],
    });

    expect(itemKeys(layout)).toEqual(["a1:think", "a1:tool:t1", "a1:tool:t2", "a1:text"]);
    expect(kindsOf(layout)).toEqual(["thinking", "tool", "tool", "reply"]);
    // The thinking and tool items are one process run; the reply closes it.
    const group = groupsOf(layout)[0];
    expect(group?.members.map((member) => member.process)).toEqual([true, true, true]);
    expect(group?.members[1]?.slot).toEqual({ source: "tool", toolId: "t1", index: 0 });
    expect(group?.members[2]?.slot).toEqual({ source: "tool", toolId: "t2", index: 1 });
    expect(layout.entries[1]?.kind === "item" ? layout.entries[1].item.process : null).toBe(false);
  });

  it("skips blank thinking and blank text", () => {
    expect(
      buildTranscriptLayout({ entries: [assistant("a1", { thinking: "  " })] }).entries,
    ).toEqual([]);
    expect(buildTranscriptLayout({ entries: [assistant("a1", { text: " \n " })] }).entries).toEqual(
      [],
    );
  });

  it("reports an output-capped reply as its own item after the text", () => {
    const capped: TranscriptEntry = {
      id: "a1",
      kind: "pi.assistant",
      text: "partial prose",
      stopReason: "length",
    };
    const layout = buildTranscriptLayout({ entries: [capped] });

    expect(kindsOf(layout)).toEqual(["reply", "output-cap"]);
    expect(itemKeys(layout)).toEqual(["a1:text", "a1:output-cap"]);
  });

  it("reports a terminal failure as its own item", () => {
    const failed: TranscriptEntry = {
      id: "a1",
      kind: "pi.assistant",
      text: "partial prose",
      stopReason: "error",
      error: "provider exploded",
    };
    const layout = buildTranscriptLayout({ entries: [failed] });

    expect(kindsOf(layout)).toEqual(["reply", "error"]);
    const error = layout.entries[1];
    expect(error?.kind === "item" ? error.item.error : null).toEqual({
      tone: "error",
      message: "provider exploded",
    });

    const aborted: TranscriptEntry = {
      id: "a2",
      kind: "pi.assistant",
      text: "",
      stopReason: "aborted",
    };
    const abortedLayout = buildTranscriptLayout({ entries: [aborted] });
    expect(
      abortedLayout.entries[0]?.kind === "item" ? abortedLayout.entries[0].item.error : null,
    ).toEqual({ tone: "aborted" });
  });

  it("draws exactly one compaction item and never a reply for it", () => {
    const layout = buildTranscriptLayout({ entries: [compaction("c1")] });

    expect(kindsOf(layout)).toEqual(["compaction"]);
    expect(itemKeys(layout)).toEqual(["c1:compaction"]);
    expect(layout.entries[0]?.kind === "item" ? layout.entries[0].item.process : null).toBe(false);
  });

  it("draws a legacy pi.system entry as one quiet system item", () => {
    const legacy: TranscriptEntry = {
      id: "s1",
      kind: "pi.system",
      text: "environment ready",
      thinking: "also ignored",
      tools: [tool("t1", "read")],
    };
    const layout = buildTranscriptLayout({ entries: [legacy] });

    expect(kindsOf(layout)).toEqual(["system"]);
    expect(itemKeys(layout)).toEqual(["s1:system"]);
    expect(layout.entries[0]?.kind === "item" ? layout.entries[0].item.process : null).toBe(false);
    expect(layout.entries[0]?.kind === "item" ? layout.entries[0].item.slot : null).toEqual({
      source: "entry",
    });
  });

  it("draws no item for an empty pi.system notice", () => {
    const layout = buildTranscriptLayout({
      entries: [{ id: "s1", kind: "pi.system", text: " \n " }],
    });
    expect(layout.entries).toEqual([]);
  });

  it("draws a sourced notice as one quiet notice row, never a user bubble", () => {
    const entries = [sourcedUser("n1", "notice"), assistant("a1", { text: "done" })];
    const layout = buildTranscriptLayout({ entries });

    expect(kindsOf(layout)).toEqual(["notice", "reply"]);
    expect(itemKeys(layout)).toEqual(["n1:notice", "a1:text"]);
    // A quiet row is not a process member and takes no reply slot of its own.
    expect(layout.entries[0]?.kind === "item" ? layout.entries[0].item.process : null).toBe(false);
    expect(layout.entries[0]?.kind === "item" ? layout.entries[0].item.slot : null).toEqual({
      source: "entry",
    });
    // The presenter maps the notice to a user-role entry, so it opens the Turn it wakes.
    expect(assignTurns(entries)).toEqual([1, 1]);
  });

  it("draws another agent's relayed message as a relay row", () => {
    const layout = buildTranscriptLayout({ entries: [sourcedUser("r1", "relay")] });

    expect(kindsOf(layout)).toEqual(["relay"]);
    expect(itemKeys(layout)).toEqual(["r1:relay"]);
  });

  it("draws no row for a sourced notice with an empty body", () => {
    const layout = buildTranscriptLayout({ entries: [sourcedUser("n1", "notice", " \n ")] });

    expect(layout.entries).toEqual([]);
  });

  it("still reports a kind it has no renderer for", () => {
    const strange: TranscriptEntry = { id: "x1", kind: "pi.mystery", text: "ignored" };
    const layout = buildTranscriptLayout({ entries: [strange] });

    expect(kindsOf(layout)).toEqual(["unknown"]);
    expect(itemKeys(layout)).toEqual(["x1:unknown"]);
  });

  it("draws no row at all for a declared log-only entry kind", () => {
    // The durable job journal is a fact, not transcript content: it must not reach a
    // consumer as an item (the trajectory would turn it into an UNKNOWN cell, and Chat
    // would still hide it).
    const registered: TranscriptEntry = { id: "j1", kind: "da.job-registered", text: "" };
    const layout = buildTranscriptLayout({
      entries: [user("u1"), registered, assistant("a1", { text: "ok" })],
    });

    expect(kindsOf(layout)).toEqual(["user", "reply"]);
    expect(itemKeys(layout)).toEqual(["u1:user", "a1:text"]);
  });

  it("draws a user-invoked skill's quiet context row after the user bubble", () => {
    // The invocation is model-visible history committed before the prompt so the model
    // reads it first; the reader reads their own message first and the invocation after.
    const layout = buildTranscriptLayout({ entries: [skillInvocation("s1"), user("u1")] });

    expect(kindsOf(layout)).toEqual(["user", "context"]);
    expect(itemKeys(layout)).toEqual(["u1:user", "s1:context"]);
    expect(layout.entries[1]?.kind === "item" ? layout.entries[1].item.process : null).toBe(false);
    expect(layout.entries[1]?.kind === "item" ? layout.entries[1].item.slot : null).toEqual({
      source: "entry",
    });
  });

  it("draws the loop check as one quiet context row with or without its form", () => {
    // D1: the presenter drops the form, so the client routes by kind and source; a host
    // that projects `loop-check` must draw the same row, never a notice or relay opener.
    for (const reminder of [
      sourcedContext("loop-1", "loop-hygiene"),
      sourcedContext("loop-2", "loop-hygiene", "loop-check"),
    ]) {
      const entries = [user("u1"), reminder];
      const layout = buildTranscriptLayout({ entries });
      expect(kindsOf(layout)).toEqual(["user", "context"]);
      expect(itemKeys(layout)).toEqual(["u1:user", `${reminder.id}:context`]);
      // The reminder is embedded in the Turn it follows: it opens no new Turn.
      expect(layout.turnCount).toBe(1);
      expect(assignTurns(entries)).toEqual([1, 1]);
    }
  });

  it("draws a sourced instructions row after the user bubble", () => {
    // The provenance a newer writer records feeds both the trajectory row and the Chat
    // row; the instruction text becomes a collapsed conversation row of its own.
    const instructions: TranscriptEntry = {
      id: "ctx1",
      kind: "da.context",
      text: "<system-reminder>guidance</system-reminder>",
      context: {
        source: "agent-instructions",
        producer: "workspace",
        timestamp: 1,
        form: "instructions",
        baseline: true,
        changes: [{ action: "set", path: "AGENTS.md" }],
      },
    };
    const layout = buildTranscriptLayout({ entries: [instructions, user("u1")] });

    expect(kindsOf(layout)).toEqual(["user", "context"]);
    expect(itemKeys(layout)).toEqual(["u1:user", "ctx1:context"]);
    expect(assignTurns([instructions, user("u1")])).toEqual([1, 1]);
  });

  it("keeps a submission's context batch in order after its user bubble", () => {
    // A new session's first submit commits instructions, the catalog and the snapshot
    // before the user entry; the reader meets the prompt first and the batch it carried
    // directly after, in the order the model read it.
    const entries = [
      sourcedContext("ctx-instructions", "agent-instructions", "instructions"),
      sourcedContext("ctx-catalog", "skill-catalog"),
      sourcedContext("ctx-snapshot", "runtime-context", "snapshot"),
      user("u1"),
      assistant("a1", { text: "answer" }),
    ];
    const layout = buildTranscriptLayout({ entries });

    expect(kindsOf(layout)).toEqual(["user", "context", "context", "context", "reply"]);
    expect(itemKeys(layout)).toEqual([
      "u1:user",
      "ctx-instructions:context",
      "ctx-catalog:context",
      "ctx-snapshot:context",
      "a1:text",
    ]);
    expect(assignTurns(entries)).toEqual([1, 1, 1, 1, 1]);
  });

  it("moves only the next submission's batch, never a settled Turn's rows", () => {
    // The batch belongs to the Turn its human user entry opens. A row after the previous
    // answer still moves below the later prompt; the previous Turn's own reply does not.
    const entries = [
      user("u1"),
      assistant("a1", { text: "first answer" }),
      sourcedContext("ctx-snapshot", "runtime-context", "snapshot"),
      user("u2"),
      assistant("a2", { text: "second answer" }),
    ];
    const layout = buildTranscriptLayout({ entries });

    expect(kindsOf(layout)).toEqual(["user", "reply", "user", "context", "reply"]);
    expect(itemKeys(layout)).toEqual([
      "u1:user",
      "a1:text",
      "u2:user",
      "ctx-snapshot:context",
      "a2:text",
    ]);
    expect(assignTurns(entries)).toEqual([1, 1, 2, 2, 2]);
  });

  it("draws a quiet context row for a time reading committed after its user entry", () => {
    // The B6b placement moves the reading inside its Turn; the quiet row keeps that Turn
    // and sits at the reading's own stream position after the user row.
    const reading = timeReading("r1");
    const entries = [user("u1"), reading, assistant("a1", { text: "answer" })];
    const layout = buildTranscriptLayout({ entries });

    expect(kindsOf(layout)).toEqual(["user", "context", "reply"]);
    expect(itemKeys(layout)).toEqual(["u1:user", "r1:context", "a1:text"]);
    expect(assignTurns(entries)).toEqual([1, 1, 1]);
  });

  it("draws one quiet context item per sourced form and never for a notice or relay", () => {
    // The form matrix: instructions, the runtime snapshot, a recall, a time reading and a
    // user-invoked skill each get one `context` item keyed from their entry; a notice and a
    // relay keep their own rows and never also become context rows, whichever entry kind
    // carries the form.
    const entries = [
      sourcedContext("ctx-instructions", "agent-instructions", "instructions"),
      sourcedContext("ctx-snapshot", "runtime-context", "snapshot"),
      sourcedContext("ctx-recall", "session-reference"),
      timeReading("ctx-time"),
      skillInvocation("ctx-skill"),
      sourcedUser("n1", "notice"),
      sourcedUser("r1", "relay"),
      sourcedContext("ctx-busy-notice", "job", "notice"),
      sourcedContext("ctx-busy-relay", "agent", "relay"),
    ];
    const layout = buildTranscriptLayout({ entries });

    expect(kindsOf(layout)).toEqual([
      "context",
      "context",
      "context",
      "context",
      "context",
      "notice",
      "relay",
      "notice",
      "relay",
    ]);
    expect(itemKeys(layout)).toEqual([
      "ctx-instructions:context",
      "ctx-snapshot:context",
      "ctx-recall:context",
      "ctx-time:context",
      "ctx-skill:context",
      "n1:notice",
      "r1:relay",
      "ctx-busy-notice:notice",
      "ctx-busy-relay:relay",
    ]);
    for (const entry of layout.entries.slice(0, 5)) {
      expect(entry.kind === "item" ? entry.item.process : null).toBe(false);
      expect(entry.kind === "item" ? entry.item.slot : null).toEqual({ source: "entry" });
    }
  });

  it("draws no row for a sourced context entry with an empty body", () => {
    const layout = buildTranscriptLayout({
      entries: [
        sourcedContext("ctx1", "runtime-context", "snapshot", " \n "),
        { ...skillInvocation("s1"), text: "" },
      ],
    });

    expect(layout.entries).toEqual([]);
  });

  it("derives every key from the entry id and its slot, not from a position", () => {
    const short = buildTranscriptLayout({
      entries: [user("u1"), assistant("a1", { thinking: "t" })],
    });
    const longer = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("extra", { text: "middle" }),
        assistant("a1", { thinking: "t" }),
      ],
    });

    const before = new Set(itemKeys(short));
    for (const key of itemKeys(longer)) {
      if (key.startsWith("extra")) continue;
      expect(before.has(key), `${key} moved when an entry was inserted`).toBe(true);
    }
    for (const key of itemKeys(longer)) expect(key).not.toMatch(/:\d+$/);
  });

  it("keeps keys unique when an id repeats", () => {
    const layout = buildTranscriptLayout({
      entries: [
        assistant("dup", { text: "one", tools: [tool("", "read"), tool("", "read")] }),
        assistant("dup", { text: "two" }),
      ],
    });

    expect(itemKeys(layout)).toEqual(["dup:tool:", "dup:tool:#1", "dup:text", "dup:text#1"]);
  });

  it("merges a tool call id that appears twice", () => {
    const layout = buildTranscriptLayout({
      entries: [
        assistant("a1", { tools: [tool("t1", "read")] }),
        assistant("a2", { tools: [tool("t1", "read")] }),
      ],
    });

    expect(itemKeys(layout)).toEqual(["a1:tool:t1"]);
  });
});

describe("buildTranscriptLayout grouping", () => {
  it("groups consecutive process items of one turn into one section", () => {
    const layout = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one", tools: [tool("t1", "read")] }),
        assistant("a2", { thinking: "two" }),
      ],
    });

    const groups = groupsOf(layout);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe("process:1:u1:user");
    expect(groups[0]?.members.map((member) => member.key)).toEqual([
      "a1:think",
      "a1:tool:t1",
      "a2:think",
    ]);
  });

  it("does not split a process run around a log-only entry", () => {
    // A shell call commits a job registration and settlement between model steps; the
    // journal must not fragment one Turn's process run into one section per command.
    const layout = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one", tools: [tool("t1", "bash")] }),
        { id: "j1", kind: "da.job-registered", text: "" },
        { id: "j2", kind: "da.job-settled", text: "" },
        assistant("a2", { thinking: "two", tools: [tool("t2", "bash")] }),
      ],
    });

    const groups = groupsOf(layout);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.members.map((member) => member.key)).toEqual([
      "a1:think",
      "a1:tool:t1",
      "a2:think",
      "a2:tool:t2",
    ]);
  });

  it("closes a group on a reply and opens a new one after it", () => {
    const layout = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one" }),
        assistant("a2", { text: "an answer" }),
        assistant("a3", { thinking: "two" }),
      ],
    });

    expect(keysOf(layout)).toEqual([
      "u1:user",
      "process:1:u1:user",
      "a2:text",
      "process:1:a2:text",
    ]);
    expect(groupsOf(layout).map((group) => group.members.length)).toEqual([1, 1]);
  });

  it("closes a group on a turn change and on a compaction row", () => {
    const byTurn = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one" }),
        user("u2"),
        assistant("a2", { thinking: "two" }),
      ],
    });
    expect(groupsOf(byTurn).map((group) => group.key)).toEqual([
      "process:1:u1:user",
      "process:2:u2:user",
    ]);

    const acrossCompaction = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one" }),
        compaction("c1"),
        assistant("a2", { thinking: "two" }),
      ],
    });
    expect(keysOf(acrossCompaction)).toEqual([
      "u1:user",
      "process:1:u1:user",
      "c1:compaction",
      "process:1:c1:compaction",
    ]);
  });

  it("records the layout position an entry first appears at", () => {
    const layout = buildTranscriptLayout({
      entries: [user("u1"), assistant("a1", { thinking: "t" })],
    });

    expect(layout.firstEntryByEntry.get(0)).toBe(0);
    expect(layout.firstEntryByEntry.get(1)).toBe(1);
    expect(layout.turnCount).toBe(1);
  });
});

describe("transcriptStructureKey", () => {
  it("holds while a reply only grows", () => {
    const first = transcriptStructureKey([user("u1"), assistant("a1", { text: "half" })]);
    const second = transcriptStructureKey([
      user("u1"),
      assistant("a1", { text: "half a sentence" }),
    ]);

    expect(second).toBe(first);
  });

  it("changes when an item appears, a tool changes, or the partial mark flips", () => {
    const base = [user("u1"), assistant("a1", { text: "done" })];
    const withThinking = [user("u1"), assistant("a1", { text: "done", thinking: "t" })];
    const withTool = [user("u1"), assistant("a1", { text: "done", tools: [tool("t1", "read")] })];
    const partial = [user("u1"), assistant("a1", { text: "done", partial: true })];
    const withCompaction = [user("u1"), assistant("a1", { text: "done" }), compaction("c1", false)];

    expect(
      new Set([base, withThinking, withTool, partial, withCompaction].map(transcriptStructureKey))
        .size,
    ).toBe(5);
  });

  it("changes when a reply is replaced by an empty body", () => {
    expect(transcriptStructureKey([assistant("a1", { text: "x" })])).not.toBe(
      transcriptStructureKey([assistant("a1", { text: "" })]),
    );
  });

  it("changes when a user-invoked skill or its chip names appear", () => {
    const base = [skillInvocation("s1"), user("u1")];
    const named = [skillInvocation("s1", "other"), user("u1")];
    const chipped = [skillInvocation("s1"), { ...user("u1"), skillNames: ["demo"] }];

    expect(transcriptStructureKey(named)).not.toBe(transcriptStructureKey(base));
    expect(transcriptStructureKey(chipped)).not.toBe(transcriptStructureKey(base));
  });
});

describe("groupSummarySignature", () => {
  it("moves on a tool's state and holds while only prose changes", () => {
    const entries = [
      user("u1"),
      assistant("a1", { tools: [tool("t1", "read", "running")], text: "x" }),
    ];
    const layout = buildTranscriptLayout({ entries });
    const pending = groupSummarySignature(layout, entries);

    const settledEntries = [
      user("u1"),
      assistant("a1", { tools: [tool("t1", "read", "ok")], text: "x" }),
    ];
    const settled = groupSummarySignature(
      buildTranscriptLayout({ entries: settledEntries }),
      settledEntries,
    );

    expect(settled).not.toBe(pending);
    expect(
      groupSummarySignature(layout, [
        user("u1"),
        assistant("a1", { tools: [tool("t1", "read", "running")], text: "longer prose" }),
      ]),
    ).toBe(pending);
  });
});

describe("buildGroupSummaries", () => {
  it("counts every member as a step and summarizes only the calls", () => {
    const entries = [
      user("u1"),
      assistant("a1", {
        thinking: "weighing",
        tools: [tool("t1", "read"), tool("t2", "read"), tool("t3", "bash", "error")],
      }),
    ];
    const layout = buildTranscriptLayout({ entries });
    const summaries = buildGroupSummaries(layout, entries);
    const group = groupsOf(layout)[0];
    const summary = group === undefined ? undefined : summaries.get(group.key);

    expect(summary?.steps).toBe(4);
    expect(summary).not.toHaveProperty("previews");
    expect(summary?.activity.calls).toBe(3);
    expect(summary?.activity.failed).toBe(1);
    expect(summary?.activity.counts).toEqual([
      { category: "read", count: 2 },
      { category: "commands", count: 1 },
    ]);
  });

  it("carries a running call into the activity", () => {
    const entries = [
      user("u1"),
      assistant("a1", { tools: [tool("t1", "bash", "running", '{"command":"pnpm test"}')] }),
    ];
    const layout = buildTranscriptLayout({ entries });
    const summary = buildGroupSummaries(layout, entries).get("process:1:u1:user");

    expect(summary?.activity.running).toBe(true);
    expect(summary?.activity.live).toEqual({ category: "commands", detail: "pnpm test" });
  });
});

describe("planTurnFolds", () => {
  const settled = buildTranscriptLayout({
    entries: [
      user("u1"),
      assistant("a1", { thinking: "work" }),
      assistant("a2", { text: "answer" }),
    ],
  });

  it("folds a settled turn's process range and leaves the closing reply visible", () => {
    const plan = planTurnFolds(settled).get(1);

    expect(plan).toEqual({
      turn: 1,
      start: 1,
      end: 1,
      answer: 2,
      segments: [{ start: 1, end: 1 }],
    });
  });

  it("never folds the running turn", () => {
    expect(planTurnFolds(settled, { runningTurn: 1 }).size).toBe(0);
  });

  it("grows no fold for a turn with no process evidence", () => {
    const plain = buildTranscriptLayout({
      entries: [user("u1"), assistant("a1", { text: "answer" })],
    });
    expect(planTurnFolds(plain).size).toBe(0);
  });

  it("ends the range before the last reply, keeping earlier replies inside", () => {
    const twoReplies = buildTranscriptLayout({
      entries: [
        user("u1"),
        assistant("a1", { thinking: "one" }),
        assistant("a2", { text: "first" }),
        assistant("a3", { thinking: "two" }),
        assistant("a4", { text: "second" }),
      ],
    });

    // The range still ends before the closing answer; the intermediate reply splits it
    // into the two process runs on either side, so the plan names both segments.
    expect(planTurnFolds(twoReplies).get(1)).toEqual({
      turn: 1,
      start: 1,
      end: 3,
      answer: 4,
      segments: [
        { start: 1, end: 1 },
        { start: 3, end: 3 },
      ],
    });
  });

  it("refuses a range a user item sits inside", () => {
    // buildTranscriptLayout cannot produce this today: it opens a Turn on every
    // `pi.user` entry, so one Turn holds exactly one. The rule exists for a durable
    // per-entry owner, and it is asserted here against the shape such a mapping
    // would hand the planner.
    const member = (key: string): TranscriptItem => ({
      kind: "thinking",
      key,
      entryId: key,
      entryIndex: 0,
      turn: 1,
      slot: { source: "thinking" },
      process: true,
    });
    const row = (kind: TranscriptItemKind, key: string): TranscriptLayoutEntry => ({
      kind: "item",
      key,
      item: {
        kind,
        key,
        entryId: key,
        entryIndex: 0,
        turn: 1,
        slot: { source: "entry" },
        process: false,
      },
    });
    const layout: TranscriptLayout = {
      entries: [
        row("user", "u1:user"),
        {
          kind: "group",
          key: "process:1:u1:user",
          group: { key: "process:1:u1:user", turn: 1, members: [member("a1:think")] },
        },
        row("user", "u2:user"),
        row("reply", "a2:text"),
      ],
      turns: [1, 1],
      turnCount: 1,
      firstEntryByEntry: new Map(),
    };

    expect(planTurnFolds(layout).size).toBe(0);
  });

  it("folds a range a quiet notice or relay row sits inside, keeping it out of the segments", () => {
    // A sourced non-human message admitted during the Turn's process run sits inside the
    // range. It is not process work: the fold hides the run on each side and leaves the
    // row — the message that woke or steered the Turn — in the fold body's flow. The
    // shape is synthetic because a role-derived layout opens a Turn on the mapped user
    // entry; the layout's own notice-bearing shape is asserted below.
    const member: TranscriptItem = {
      kind: "thinking",
      key: "a1:think",
      entryId: "a1:think",
      entryIndex: 0,
      turn: 1,
      slot: { source: "thinking" },
      process: true,
    };
    const row = (kind: TranscriptItemKind, key: string): TranscriptLayoutEntry => ({
      kind: "item",
      key,
      item: {
        kind,
        key,
        entryId: key,
        entryIndex: 0,
        turn: 1,
        slot: { source: "entry" },
        process: false,
      },
    });
    const layoutFor = (kind: TranscriptItemKind): TranscriptLayout => ({
      entries: [
        row("user", "u1:user"),
        {
          kind: "group",
          key: "process:1:u1:user",
          group: { key: "process:1:u1:user", turn: 1, members: [member] },
        },
        row(kind, `n1:${kind}`),
        row("reply", "a2:text"),
      ],
      turns: [1, 1],
      turnCount: 1,
      firstEntryByEntry: new Map(),
    });

    for (const kind of ["notice", "relay"] as const) {
      expect(planTurnFolds(layoutFor(kind)).get(1)).toEqual({
        turn: 1,
        start: 1,
        end: 2,
        answer: 3,
        segments: [{ start: 1, end: 1 }],
      });
    }
  });

  it("splits a notice-bearing turn into the process runs on either side of the notice", () => {
    const entries = [
      user("u1"),
      assistant("a1", { thinking: "one", tools: [tool("t1", "read")] }),
      sourcedContext("n1", "subagent", "notice", "the child finished"),
      assistant("a2", { tools: [tool("t2", "bash")] }),
      assistant("a3", { text: "answer" }),
    ];
    const layout = buildTranscriptLayout({ entries });
    const plan = planTurnFolds(layout).get(1);
    const noticeIndex = layout.entries.findIndex(
      (entry) => entry.kind === "item" && entry.item.kind === "notice",
    );

    expect(plan).toEqual({
      turn: 1,
      start: 1,
      end: 3,
      answer: 4,
      segments: [
        { start: 1, end: 1 },
        { start: 3, end: 3 },
      ],
    });
    // The notice keeps its seat between the runs; it belongs to no hidden segment.
    expect(noticeIndex).toBe(2);
    expect(
      plan?.segments.some((segment) => noticeIndex >= segment.start && noticeIndex <= segment.end),
    ).toBe(false);
  });

  const retainedBoundaries: {
    name: string;
    entries: TranscriptEntry[];
    kinds: TranscriptItemKind[];
  }[] = [
    {
      name: "notice",
      entries: [sourcedContext("boundary", "subagent", "notice")],
      kinds: ["notice"],
    },
    {
      name: "relay",
      entries: [sourcedContext("boundary", "agent", "relay")],
      kinds: ["relay"],
    },
    { name: "quiet context", entries: [timeReading("boundary")], kinds: ["context"] },
    {
      name: "legacy system row",
      entries: [{ id: "boundary", kind: "pi.system", text: "environment updated" }],
      kinds: ["system"],
    },
    { name: "compaction", entries: [compaction("boundary")], kinds: ["compaction"] },
    {
      name: "assistant error",
      entries: [{ ...assistant("boundary"), stopReason: "error", error: "provider failed" }],
      kinds: ["error"],
    },
    {
      name: "output-capped reply",
      entries: [{ ...assistant("boundary", { text: "partial answer" }), stopReason: "length" }],
      kinds: ["reply", "output-cap"],
    },
    {
      name: "consecutive notices",
      entries: [
        sourcedContext("notice-one", "subagent", "notice", "first child finished"),
        sourcedContext("notice-two", "subagent", "notice", "second child finished"),
      ],
      kinds: ["notice", "notice"],
    },
  ];

  it.each(retainedBoundaries)(
    "keeps $name outside inclusive segments without losing interrupted same-category work",
    ({ entries: boundary, kinds }) => {
      // These are planner membership assertions, not new error/abort eligibility policy.
      // All rows are derived from real transcript entries, including the text plus cap
      // emitted by a length-limited reply before the assistant continues its work.
      const entries = [
        user("u1"),
        assistant("before", {
          thinking: "inspect the files",
          tools: [tool("read-one", "read"), tool("read-two", "read")],
        }),
        ...boundary,
        assistant("after", { tools: [tool("read-three", "read"), tool("read-four", "read")] }),
        assistant("answer", { text: "closing answer" }),
      ];
      const layout = buildTranscriptLayout({ entries });
      const plan = planTurnFolds(layout).get(1);
      const secondGroup = kinds.length + 2;
      const answer = secondGroup + 1;
      expect(plan).toEqual({
        turn: 1,
        start: 1,
        end: secondGroup,
        answer,
        segments: [
          { start: 1, end: 1 },
          { start: secondGroup, end: secondGroup },
        ],
      });
      expect(
        layout.entries.map((entry) => (entry.kind === "group" ? "group" : entry.item.kind)),
      ).toEqual(["user", "group", ...kinds, "group", "reply"]);

      const covered = (plan?.segments ?? []).flatMap(({ start, end }) =>
        Array.from({ length: end - start + 1 }, (_, index) => start + index),
      );
      const groupIndexes = layout.entries.flatMap((entry, index) =>
        entry.kind === "group" ? [index] : [],
      );
      // Inclusive ends cover exactly the process-group seats, once each; all retained
      // rows and the closing answer are outside every hidden segment.
      expect(covered).toEqual(groupIndexes);
      expect(new Set(covered).size).toBe(covered.length);
      expect(covered).not.toContain(answer);
      const members = covered.flatMap((index) => {
        const entry = layout.entries[index];
        return entry?.kind === "group" ? entry.group.members : [];
      });
      expect(members.map((member) => member.key)).toEqual([
        "before:think",
        "before:tool:read-one",
        "before:tool:read-two",
        "after:tool:read-three",
        "after:tool:read-four",
      ]);
      expect(new Set(members.map((member) => member.key)).size).toBe(members.length);
      expect(members.every((member) => member.process)).toBe(true);
      const closing = layout.entries[answer];
      expect(closing?.kind === "item" ? closing.item.entryId : null).toBe("answer");
    },
  );

  it("keeps the refusal fallback for a turn whose only process run is empty", () => {
    const row = (kind: TranscriptItemKind, key: string): TranscriptLayoutEntry => ({
      kind: "item",
      key,
      item: {
        kind,
        key,
        entryId: key,
        entryIndex: 0,
        turn: 1,
        slot: { source: "entry" },
        process: false,
      },
    });
    const layout: TranscriptLayout = {
      entries: [
        row("user", "u1:user"),
        {
          kind: "group",
          key: "process:1:u1:user",
          group: { key: "process:1:u1:user", turn: 1, members: [] },
        },
        row("reply", "a2:text"),
      ],
      turns: [1, 1],
      turnCount: 1,
      firstEntryByEntry: new Map(),
    };

    // A segment that hides nothing is dropped, so the Turn keeps the status-line fallback
    // instead of growing a fold around no work.
    expect(planTurnFolds(layout).size).toBe(0);
  });

  it("never folds the entries before the first user turn", () => {
    const opening = buildTranscriptLayout({
      entries: [
        assistant("a0", { thinking: "prelude" }),
        user("u1"),
        assistant("a1", { thinking: "work" }),
      ],
    });

    expect(planTurnFolds(opening).has(0)).toBe(false);
    expect(planTurnFolds(opening).has(1)).toBe(true);
  });
});

describe("latestExchangeStart", () => {
  const twoExchanges = buildTranscriptLayout({
    entries: [
      user("u1"),
      assistant("a1", { thinking: "work" }),
      assistant("a2", { text: "one" }),
      user("u2"),
      assistant("a3", { thinking: "work" }),
      assistant("a4", { text: "two" }),
    ],
  });

  it("opens the exchange at the last Turn that owns a human input row", () => {
    expect(latestExchangeStart(twoExchanges)).toBe(2);
  });

  it("starts at the first loaded Turn while the window holds no user row", () => {
    const windowed = buildTranscriptLayout({
      entries: [assistant("a1", { thinking: "work" })],
    });

    expect(latestExchangeStart(windowed)).toBe(0);
    expect(latestExchangeStart(buildTranscriptLayout({ entries: [] }))).toBeNull();
  });
});

describe("planTurnFolds collapse timing", () => {
  const layout = buildTranscriptLayout({
    entries: [
      user("u1"),
      assistant("a1", { thinking: "work" }),
      assistant("a2", { text: "one" }),
      user("u2"),
      assistant("a3", { thinking: "work" }),
      assistant("a4", { text: "two" }),
    ],
  });

  it("keeps the latest exchange open while the earlier exchange folds", () => {
    expect([...planTurnFolds(layout).keys()]).toEqual([1, 2]);
    expect([...planTurnFolds(layout, { keepOpenFromTurn: 2 }).keys()]).toEqual([1]);
  });
});
