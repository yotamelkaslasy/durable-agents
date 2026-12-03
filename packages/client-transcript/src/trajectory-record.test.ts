import type {
  CommandRowView,
  CompactionRequestView,
  ToolCallView,
  TranscriptEntry,
  TurnView,
  SourcedContextView,
  SourcedContextFacts,
} from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  filterTrajectoryRecords,
  boundedSourceValue,
  noticeSourceVocabulary,
  sourcedContextProvenance,
  NOTICE_DISPLAY_WORDS,
  NOTICE_SOURCE_VOCABULARY,
  SUBAGENT_NOTICE_HEADINGS,
  joinedPromptText,
  promptToolsText,
  TRAJECTORY_ROW_KIND_LABEL,
  trajectoryCellKind,
  trajectoryRecords,
  trajectoryTurnLabel,
  type ResolvedRequest,
  type TrajectoryRecord,
} from "./trajectory-record.js";
import { trajectoryFolds, trajectoryLedgerRows } from "./trajectory-ledger-model.js";

const shellTool: ToolCallView = {
  id: "call-1",
  name: "shell_run",
  rowState: "ok",
  input: '{"command":"ls"}',
  output: "a\nb",
};

const turnEntries = (): TranscriptEntry[] => [
  { id: "u1", kind: "pi.user", text: "build it" },
  {
    id: "a1",
    kind: "pi.assistant",
    text: "on it",
    thinking: "weigh the options",
    tools: [shellTool],
  },
];

const turnBracket = (index: number, openedAt: number, ranMs: number | null): TurnView => ({
  index,
  kind: "human",
  openedAt,
  steps: 3,
  ...(ranMs === null ? {} : { ranMs }),
});

describe("trajectoryCellKind", () => {
  it("maps this host's transcript kinds onto the reference's cell kinds", () => {
    expect(trajectoryCellKind("user")).toBe("user");
    expect(trajectoryCellKind("system")).toBe("system");
    expect(trajectoryCellKind("reply")).toBe("message");
    expect(trajectoryCellKind("thinking")).toBe("message");
    expect(trajectoryCellKind("tool")).toBe("tool");
    expect(trajectoryCellKind("compaction")).toBe("compacted");
    // A quiet notice and another agent's relay are both user-role input, not unknown rows.
    expect(trajectoryCellKind("notice")).toBe("user");
    expect(trajectoryCellKind("relay")).toBe("user");
  });

  it("answers an unmapped kind with the explicit unknown cell, never a dropped record", () => {
    expect(trajectoryCellKind("a-kind-from-a-later-release")).toBe("unknown");
  });

  it("gives a failed or stopped run its own error cell, not an unknown row", () => {
    // A terminal failure is content the reader must see; the fallback is for kinds this
    // host cannot render, never for a state the host itself produced.
    expect(trajectoryCellKind("error")).toBe("error");
    expect(TRAJECTORY_ROW_KIND_LABEL.error).toBe("ERROR");
  });
});

describe("notice source vocabulary", () => {
  function context(source: string, sourceFacts?: SourcedContextFacts): SourcedContextView {
    return {
      source,
      producer: "host",
      timestamp: 20,
      form: source === "agent" ? "relay" : "notice",
      ...(sourceFacts === undefined ? {} : { sourceFacts }),
    };
  }

  it("pins all five recorded reason headings plus the neutral absent heading", () => {
    expect(SUBAGENT_NOTICE_HEADINGS).toEqual({
      completed: "Subagent run completed",
      aborted: "Subagent run stopped",
      "max-tokens": "Subagent reached the token limit",
      refusal: "Subagent declined the task",
      error: "Subagent run failed",
    });
    expect(NOTICE_SOURCE_VOCABULARY).toEqual({
      job: { heading: "Background job", label: "Background job" },
      subagent: { heading: "Subagent run ended", label: "Subagent settlement" },
      agent: { heading: "Message from another agent", label: "Agent message" },
      schedule: { heading: "Host notice", label: "Schedule delivery" },
    });
    for (const stopReason of ["completed", "aborted", "max-tokens", "refusal", "error"] as const) {
      const facts = {
        kind: "subagent",
        senderSessionId: "child-1",
        summary: "Recorded summary",
        stopReason,
      } as const;
      const vocabulary = noticeSourceVocabulary(context("subagent", facts));
      expect(vocabulary.heading).toBe(SUBAGENT_NOTICE_HEADINGS[stopReason]);
      expect(NOTICE_DISPLAY_WORDS).toContain(vocabulary.heading);
      expect(vocabulary.account).toBe(facts.summary);
    }
    expect(noticeSourceVocabulary(context("subagent")).heading).toBe("Subagent run ended");
  });

  it("uses terminal job words, nonzero exit segment and the committed job kind", () => {
    for (const [status, word] of [
      ["completed", "completed"],
      ["killed", "cancelled"],
      ["failed", "failed"],
    ] as const) {
      const facts = {
        kind: "job",
        jobId: "job-1",
        jobKind: "shell",
        label: "pnpm build",
        status,
      } as const;
      expect(noticeSourceVocabulary(context("job", facts)).account).toBe(
        `shell pnpm build · ${word}`,
      );
      expect(noticeSourceVocabulary(context("job", { ...facts, exitCode: 0 })).account).toBe(
        `shell pnpm build · ${word}`,
      );
      expect(noticeSourceVocabulary(context("job", { ...facts, exitCode: 2 })).account).toBe(
        `shell pnpm build · ${word} · exit 2`,
      );
      expect(NOTICE_DISPLAY_WORDS).toContain(word);
    }
  });

  it("uses the recorded sender name, session fallback and generic schedule heading", () => {
    expect(
      noticeSourceVocabulary(
        context("agent", { kind: "agent", senderSessionId: "child-1", senderLabel: "reviewer" }),
      ).account,
    ).toBe("from reviewer");
    expect(
      noticeSourceVocabulary(context("agent", { kind: "agent", senderSessionId: "child-1" }))
        .account,
    ).toBe("from session child-1");
    expect(
      noticeSourceVocabulary(
        context("schedule", { kind: "schedule", taskId: "t", occurrenceAt: "now" }),
      ),
    ).toEqual({ heading: "Host notice", label: "Schedule delivery" });
    expect(noticeSourceVocabulary(context("foreign"))).toEqual({
      heading: "Host notice",
      label: "Host notice",
    });
    expect(
      noticeSourceVocabulary(context("job", { kind: "agent", senderSessionId: "child-1" })),
    ).toEqual(NOTICE_SOURCE_VOCABULARY.job);
  });

  it("bounds collapsed values to 160 code points without splitting a surrogate pair", () => {
    expect(boundedSourceValue("  a\n\t b  ")).toBe("a b");
    expect(boundedSourceValue("😀".repeat(160))).toBe("😀".repeat(160));
    expect(boundedSourceValue("😀".repeat(161))).toBe("😀".repeat(159) + "…");
    const c = context("subagent", {
      kind: "subagent",
      senderSessionId: "child-1",
      summary: "😀".repeat(200),
    });
    expect(Array.from(noticeSourceVocabulary(c).account ?? "")).toHaveLength(160);
    expect(c.sourceFacts?.kind === "subagent" && c.sourceFacts.summary).toBe("😀".repeat(200));
  });

  it("keeps copied view notice bodies exact and classifies both shapes by context", () => {
    // Plain JSON fixtures have the declared-field shape emitted by the gateway copy.
    const fixtures = [
      context("job", {
        kind: "job",
        jobId: "job-1",
        jobKind: "shell",
        label: "build",
        status: "completed",
      }),
      context("subagent", {
        kind: "subagent",
        senderSessionId: "old-child",
        summary: "Old summary",
      }),
      context("agent", { kind: "agent", senderSessionId: "child-1" }),
      context("schedule", { kind: "schedule", taskId: "t", occurrenceAt: "now" }),
      context("subagent"),
    ];
    for (const c of fixtures) {
      const body = "Recorded summary\nIts closing message:\nOutput";
      const provenance = sourcedContextProvenance(c);
      expect(provenance).not.toHaveProperty("detail");
      for (const kind of ["pi.user", "da.context"]) {
        const records = trajectoryRecords({
          entries: [{ id: "notice-1", kind, text: body, context: c }],
        });
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({
          kind: "context",
          itemKind: "context",
          context: c,
          preview: provenance?.preview,
          inputDetail: body,
        });
      }
    }
  });

  it("does not classify an unsourced da.context or goal round as CONTEXT", () => {
    for (const kind of ["da.context", "pi.user"]) {
      const [record] = trajectoryRecords({ entries: [{ id: "old", kind, text: "Original body" }] });
      expect(record?.kind).toBe("user");
      expect(record?.inputDetail).toBe("Original body");
    }
  });
});

describe("trajectoryRecords", () => {
  it("orders the initial system prompt, user and sourced context like the reference", () => {
    const context = {
      source: "time",
      producer: "browser-submit",
      timestamp: 1_700_000_000_000,
    };
    const requests: ResolvedRequest[] = [
      {
        index: 1,
        id: "request:assistant-1:0",
        entryId: "assistant-1",
        messageIndex: 0,
        turnIndex: 1,
        prompt: {
          sections: [{ key: "workspace-instructions", text: "Follow the workspace guidance." }],
          toolDeclarationCount: 8,
        },
      },
    ];
    const records = trajectoryRecords({
      entries: [
        { id: "context-1", kind: "da.context", text: "time context", context },
        { id: "user-1", kind: "pi.user", text: "what time is it?" },
        { id: "assistant-1", kind: "pi.assistant", text: "It is noon." },
      ],
      requests,
    });

    expect(records.map((record) => record.kind)).toEqual(["system", "user", "context", "message"]);
    expect(records[0]).toMatchObject({
      itemKind: "system-prompt:initial",
      preview: "Initial System Prompt",
      prompt: requests[0]?.prompt,
      turn: 1,
    });
    expect(records[1]).toMatchObject({
      kind: "user",
      preview: "what time is it?",
      turn: 1,
    });
    expect(records[2]).toMatchObject({
      kind: "context",
      itemKind: "context",
      preview: "time context",
      inputDetail: "time context",
      context,
      turn: 1,
    });
  });

  it("labels a windowed session's first loaded snapshot neutrally, at its own request", () => {
    // The loaded page starts mid-history, so the first loaded snapshot is not the
    // session's initial prompt: it reads the neutral "System Prompt" and stays anchored
    // at its request's entry instead of opening the ledger.
    const requests: ResolvedRequest[] = [
      {
        index: 7,
        id: "request:assistant-2:0",
        entryId: "assistant-2",
        messageIndex: 0,
        turnIndex: 4,
        prompt: {
          sections: [{ key: "identity", text: "You are the rewritten identity." }],
          toolDeclarationCount: 8,
        },
      },
    ];
    const records = trajectoryRecords({
      entries: [
        { id: "user-2", kind: "pi.user", text: "continue" },
        { id: "assistant-2", kind: "pi.assistant", text: "ok" },
      ],
      requests,
      hasMoreEarlier: true,
    });

    // The snapshot sits with its own request row, not hoisted to the ledger's opening slot.
    expect(records.map((record) => record.kind)).toEqual(["user", "system", "message"]);
    expect(records[1]).toMatchObject({
      itemKind: "system-prompt:windowed",
      preview: "System Prompt",
      turn: 4,
    });
    expect(records[1]?.previousPrompt).toBeUndefined();
    // The same records without the window fact keep the initial label and the opening slot.
    const whole = trajectoryRecords({
      entries: [
        { id: "user-2", kind: "pi.user", text: "continue" },
        { id: "assistant-2", kind: "pi.assistant", text: "ok" },
      ],
      requests,
    });
    expect(whole[0]).toMatchObject({
      itemKind: "system-prompt:initial",
      preview: "Initial System Prompt",
    });
  });

  it("treats a later windowed snapshot as an update against the previous loaded one", () => {
    const requests: ResolvedRequest[] = [
      {
        index: 7,
        id: "request:assistant-1:0",
        entryId: "assistant-1",
        messageIndex: 0,
        turnIndex: 4,
        prompt: {
          sections: [{ key: "identity", text: "old identity" }],
          toolDeclarationCount: 8,
        },
      },
      {
        index: 8,
        id: "request:assistant-2:0",
        entryId: "assistant-2",
        messageIndex: 0,
        turnIndex: 4,
        prompt: {
          sections: [{ key: "identity", text: "new identity" }],
          toolDeclarationCount: 8,
        },
      },
    ];
    const records = trajectoryRecords({
      entries: [
        { id: "user-1", kind: "pi.user", text: "first" },
        { id: "assistant-1", kind: "pi.assistant", text: "one" },
        { id: "user-2", kind: "pi.user", text: "second" },
        { id: "assistant-2", kind: "pi.assistant", text: "two" },
      ],
      requests,
      hasMoreEarlier: true,
    });

    const systemRows = records.filter((record) => record.kind === "system");
    expect(systemRows.map((record) => record.preview)).toEqual([
      "System Prompt",
      "System Prompt Updated",
    ]);
    expect(systemRows.map((record) => record.itemKind)).toEqual([
      "system-prompt:windowed",
      "system-prompt:updated",
    ]);
    expect(systemRows[1]?.previousPrompt).toEqual(requests[0]?.prompt);
  });

  it("derives a user-invoked skill as a sourced context row labelled by the skill name", () => {
    const context = {
      source: "skill",
      producer: "user-invocation",
      timestamp: 1_700_000_000_000,
    };
    const skillContent = '<skill_content name="demo-skill">\nDo the thing.\n</skill_content>';
    const records = trajectoryRecords({
      entries: [
        {
          id: "skill-1",
          kind: "da.skill-invocation",
          text: skillContent,
          skillInvocation: { name: "demo-skill" },
          context,
        },
        {
          id: "user-1",
          kind: "pi.user",
          text: "/demo-skill go",
          skillNames: ["demo-skill"],
        },
        { id: "assistant-1", kind: "pi.assistant", text: "done" },
      ],
    });

    // The sourced context row sits in its user Turn just after the user record, the
    // same placement the reference gives every context row.
    expect(records.map((record) => record.kind)).toEqual(["user", "context", "message"]);
    expect(records[1]).toMatchObject({
      kind: "context",
      itemKind: "context",
      preview: "Skill /demo-skill",
      inputDetail: skillContent,
      context,
      skillInvocation: { name: "demo-skill" },
      turn: 1,
    });
    expect(records[0]).toMatchObject({ kind: "user", preview: "/demo-skill go", turn: 1 });
  });

  it("places a legacy pre-user context batch after its user record, in durable order", () => {
    // Older logs admitted instructions -> required snapshot -> time before the pi.user
    // entry; since B6b the time reading is committed at request preparation instead.
    // The ledger is turn-shaped, so all three sit after that user record in the order
    // they were committed.
    const records = trajectoryRecords({
      entries: [
        {
          id: "ctx-instructions",
          kind: "da.context",
          text: "instructions text",
          context: {
            source: "agent-instructions",
            producer: "workspace",
            timestamp: 1,
            form: "instructions",
            baseline: true,
            changes: [{ action: "set", path: "AGENTS.md" }],
          },
        },
        {
          id: "ctx-snapshot",
          kind: "da.context",
          text: "snapshot text",
          context: {
            source: "runtime-context",
            producer: "host",
            timestamp: 1,
            form: "snapshot",
            sections: [{ name: "working-directory:current" }],
          },
        },
        {
          id: "ctx-time",
          kind: "da.context",
          text: "time text",
          context: { source: "time", producer: "browser-submit", timestamp: 1 },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
        { id: "assistant-1", kind: "pi.assistant", text: "done" },
      ],
    });

    expect(records.map((record) => record.kind)).toEqual([
      "user",
      "context",
      "context",
      "context",
      "message",
    ]);
    expect(records.slice(1, 4).map((record) => record.entryId)).toEqual([
      "ctx-instructions",
      "ctx-snapshot",
      "ctx-time",
    ]);
    expect(records.slice(1, 4).map((record) => record.turn)).toEqual([1, 1, 1]);
    expect(records.slice(1, 4).map((record) => record.preview)).toEqual([
      "Agent instructions baseline · 1 file",
      "Runtime context snapshot · working-directory:current",
      "time text",
    ]);
  });

  it("keeps a mid-run notice at its committed stream position inside its Turn", () => {
    // A notice, relay or instruction update admitted during a live run is committed
    // inside the Turn's stream. It must not be collected with the submission batch
    // that opens the next Turn and re-emitted after its user record.
    const records = trajectoryRecords({
      entries: [
        { id: "user-1", kind: "pi.user", text: "go" },
        { id: "assistant-1", kind: "pi.assistant", text: "started" },
        {
          id: "ctx-notice",
          kind: "da.context",
          text: "subagent finished",
          context: { source: "subagent", producer: "host", timestamp: 2, form: "notice" },
        },
        { id: "assistant-2", kind: "pi.assistant", text: "done" },
        { id: "user-2", kind: "pi.user", text: "commit" },
        { id: "assistant-3", kind: "pi.assistant", text: "committed" },
      ],
    });

    expect(records.map((record) => record.kind)).toEqual([
      "user",
      "message",
      "context",
      "message",
      "user",
      "message",
    ]);
    const noticeIndex = records.findIndex((record) => record.entryId === "ctx-notice");
    const user2Index = records.findIndex((record) => record.entryId === "user-2");
    expect(noticeIndex).toBeGreaterThan(-1);
    expect(noticeIndex).toBeLessThan(user2Index);
    expect(records[noticeIndex]).toMatchObject({
      kind: "context",
      turn: 1,
      preview: "Subagent run ended",
      inputDetail: "subagent finished",
    });
  });

  it("renders a time reading committed after its user entry in that turn, before its assistant", () => {
    // B6b (D3): the durable reading is committed at request preparation, after the
    // `pi.user` entry it prepares and before the assistant message. Source order is
    // Turn order, so the row sits between the user and the reply with its own clock.
    const timestamp = 1_700_000_500_000;
    const context = { source: "time", producer: "browser-submit", timestamp };
    const reading = [
      "Turn 1 · Step 1",
      "2026-10-26T06:37:29+02:00[Asia/Jerusalem]",
      "Elapsed: 0s",
      "Interpret otherwise-unqualified dates and times in this zone.",
    ].join("\n");
    const requests: ResolvedRequest[] = [
      {
        index: 1,
        id: "request:assistant-1:0",
        entryId: "assistant-1",
        messageIndex: 0,
        turnIndex: 1,
        startedAt: timestamp + 10,
        prompt: {
          sections: [{ key: "identity", text: "You are durable-agents." }],
          toolDeclarationCount: 8,
        },
      },
    ];
    const records = trajectoryRecords({
      entries: [
        { id: "user-1", kind: "pi.user", text: "what time is it?", time: timestamp - 1_000 },
        { id: "context-1", kind: "da.context", text: reading, context },
        { id: "assistant-1", kind: "pi.assistant", text: "It is 06:37." },
      ],
      requests,
    });

    // Opening system prompt, then the Turn in source order: the user row, the reading
    // that prepared its request, and the reply.
    expect(records.map((record) => record.kind)).toEqual(["system", "user", "context", "message"]);
    const userIndex = records.findIndex((record) => record.entryId === "user-1");
    const contextIndex = records.findIndex((record) => record.entryId === "context-1");
    // The reading is not reordered before the user it prepares.
    expect(contextIndex).toBeGreaterThan(userIndex);
    expect(records[contextIndex]).toMatchObject({
      kind: "context",
      itemKind: "context",
      turn: 1,
      preview: "Turn 1 · Step 1",
      inputDetail: reading,
      context,
    });
    // The sourcing clock is the reading's own recorded instant, not the reply's request.
    expect(records[contextIndex]?.timing?.startedAt).toBe(context.timestamp);
    expect(records[records.length - 1]).toMatchObject({
      kind: "message",
      turn: 1,
      timing: { startedAt: timestamp + 10 },
    });
  });

  it("summarizes an instructions baseline's loaded files on its sourced context row", () => {
    const text =
      "<system-reminder>\nThe following workspace instructions may be relevant.\n</system-reminder>";
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text,
          context: {
            source: "agent-instructions",
            producer: "workspace",
            timestamp: 1_700_000_000_000,
            form: "instructions",
            baseline: true,
            changes: [
              { action: "set", path: "~/.agents/AGENTS.md", scope: "user-global\u0000AGENTS.md" },
              { action: "set", path: "AGENTS.md", scope: ".\u0000AGENTS.md" },
            ],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    // The context row sits after its user record and carries the compact
    // provenance summary; the full model-visible text stays in the disclosure.
    expect(records.map((record) => record.kind)).toEqual(["user", "context"]);
    expect(records[1]).toMatchObject({
      kind: "context",
      itemKind: "context",
      preview: "Agent instructions baseline · 2 files",
    });
    expect(records[1]?.inputDetail).toBe(
      `Agent instructions baseline · 2 files\n· loaded ~/.agents/AGENTS.md\n· loaded AGENTS.md\n\n${text}`,
    );
  });

  it("summarizes an instructions delta by action and bounds a long file list", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: "delta text",
          context: {
            source: "agent-instructions",
            producer: "workspace",
            timestamp: 1,
            form: "instructions",
            changes: [
              { action: "set", path: "a.md" },
              { action: "set", path: "b.md" },
              { action: "set", path: "c.md" },
              { action: "set", path: "d.md" },
              { action: "replace", path: "AGENTS.md" },
              { action: "remove", path: "CLAUDE.md" },
            ],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({
      preview:
        "Agent instructions · added a.md, b.md, c.md +1 more; updated AGENTS.md; removed CLAUDE.md",
    });
    // Every path is still named in the detail block, not just the first three.
    expect(records[1]?.inputDetail).toContain("· added d.md");
    expect(records[1]?.inputDetail).toContain("· removed CLAUDE.md");
  });

  it("counts only loaded files on a baseline that also carries a dynamic change", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: "baseline text",
          context: {
            source: "agent-instructions",
            producer: "workspace",
            timestamp: 1,
            form: "instructions",
            baseline: true,
            changes: [
              { action: "set", path: "AGENTS.md" },
              { action: "remove", path: "CLAUDE.md" },
            ],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({ preview: "Agent instructions baseline · 1 file" });
    expect(records[1]?.inputDetail).toContain("· removed CLAUDE.md");
  });

  it("names a runtime snapshot's sections on its sourced context row", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: 'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nCurrent working directory: "/work".',
          context: {
            source: "runtime-context",
            producer: "host",
            timestamp: 1,
            form: "snapshot",
            sections: [
              { name: "working-directory" },
              { name: "time" },
              { name: "tools" },
              { name: "goals" },
            ],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({
      preview: "Runtime context snapshot · working-directory, time, tools +1 more",
    });
    expect(records[1]?.inputDetail?.split("\n").slice(0, 5)).toEqual([
      "Runtime context snapshot · working-directory, time, tools +1 more",
      "· working-directory",
      "· time",
      "· tools",
      "· goals",
    ]);
  });

  it("names the skills a committed catalog listed on its sourced context row", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: "<system-reminder>\nA skill is ...",
          context: {
            source: "skill-catalog",
            producer: "host",
            timestamp: 1,
            form: "catalog",
            skills: ["agent-notes", "react-router"],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({
      preview: "Skill catalog · 2 skills · agent-notes, react-router",
    });
    expect(records[1]?.inputDetail?.split("\n").slice(0, 4)).toEqual([
      "Skill catalog · 2 skills · agent-notes, react-router",
      "· agent-notes",
      "· react-router",
      "",
    ]);
  });

  it("summarizes a recall's retained and omitted counts on its sourced context row", () => {
    const text = "## Referenced sessions\n\n<referenced-sessions>[…]</referenced-sessions>";
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text,
          context: {
            source: "session-reference",
            producer: "host",
            timestamp: 1,
            references: [
              {
                sessionId: "session-alpha",
                label: "Alpha",
                stats: {
                  compacted: false,
                  originalMessages: 4,
                  retainedMessages: 3,
                  omittedMessages: 1,
                  omittedBytes: 42,
                  truncated: true,
                },
              },
              {
                sessionId: "session-beta",
                label: "Beta",
                stats: {
                  compacted: true,
                  originalMessages: 2,
                  retainedMessages: 2,
                  omittedMessages: 0,
                  omittedBytes: 0,
                  truncated: false,
                },
              },
            ],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({
      kind: "context",
      preview: "Recalled 2 sessions · Alpha, Beta",
    });
    expect(records[1]?.inputDetail).toBe(
      "Recalled 2 sessions · Alpha, Beta\n" +
        "· Alpha (session-alpha) — 3 retained, 1 omitted messages, 42 omitted bytes\n" +
        "· Beta (session-beta) — 2 retained, 0 omitted messages, 0 omitted bytes, compacted\n\n" +
        text,
    );
    // A count is labeled as counts, never as a failure.
    expect(records[1]?.inputDetail).not.toContain("failure");
  });

  it("keeps the model-text preview for a reference entry that recorded no counts", () => {
    const text = "## Referenced sessions\nlegacy text";
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text,
          context: {
            source: "session-reference",
            producer: "host",
            timestamp: 1,
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]?.preview).toBe("## Referenced sessions");
    expect(records[1]?.inputDetail).toBe(text);
  });

  it("keeps the model-text preview for a source it has no provenance reading for", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: "Time sampled while preparing this request: now\nBrowser time zone: UTC.",
          context: {
            source: "time",
            producer: "browser-submit",
            timestamp: 1,
            form: "instructions",
            baseline: true,
            changes: [{ action: "set", path: "AGENTS.md" }],
          },
        },
        { id: "user-1", kind: "pi.user", text: "go" },
      ],
    });

    expect(records[1]).toMatchObject({
      preview: "Time sampled while preparing this request: now",
    });
    expect(records[1]?.inputDetail).toBe(
      "Time sampled while preparing this request: now\nBrowser time zone: UTC.",
    );
  });

  it("emits a system-prompt row only when the committed prompt snapshot changes", () => {
    const entries: TranscriptEntry[] = [
      { id: "user-1", kind: "pi.user", text: "first" },
      { id: "assistant-1", kind: "pi.assistant", text: "one" },
      { id: "user-2", kind: "pi.user", text: "second" },
      { id: "assistant-2", kind: "pi.assistant", text: "two" },
      { id: "user-3", kind: "pi.user", text: "third" },
      { id: "assistant-3", kind: "pi.assistant", text: "three" },
    ];
    const requests: ResolvedRequest[] = [
      {
        index: 1,
        id: "request:assistant-1:0",
        entryId: "assistant-1",
        messageIndex: 0,
        prompt: { sections: [{ key: "cwd", text: "/first" }], toolDeclarationCount: 2 },
      },
      {
        index: 2,
        id: "request:assistant-2:0",
        entryId: "assistant-2",
        messageIndex: 0,
        prompt: { sections: [{ key: "cwd", text: "/first" }], toolDeclarationCount: 2 },
      },
      {
        index: 3,
        id: "request:assistant-3:0",
        entryId: "assistant-3",
        messageIndex: 0,
        prompt: { sections: [{ key: "cwd", text: "/second" }], toolDeclarationCount: 2 },
      },
    ];
    const records = trajectoryRecords({ entries, requests });

    const systemRecords = records.filter((record) => record.kind === "system");
    expect(systemRecords.map((record) => record.preview)).toEqual([
      "Initial System Prompt",
      "System Prompt Updated",
    ]);
    expect(systemRecords[0]?.previousPrompt).toBeUndefined();
    expect(systemRecords[1]?.previousPrompt).toEqual(requests[0]?.prompt);
    expect(records.map((record) => record.kind)).toEqual([
      "system",
      "user",
      "message",
      "user",
      "message",
      "user",
      "system",
      "message",
    ]);
  });

  it("emits a Tools Updated row when only the active tool declarations change", () => {
    const requests: ResolvedRequest[] = [
      {
        index: 1,
        id: "request:assistant-1:0",
        entryId: "assistant-1",
        messageIndex: 0,
        prompt: {
          sections: [{ key: "cwd", text: "/workspace" }],
          toolDeclarationCount: 1,
          tools: [
            {
              name: "read",
              description: "Read a file",
              parameters: { type: "object", properties: { path: { type: "string" } } },
            },
          ],
        },
      },
      {
        index: 2,
        id: "request:assistant-2:0",
        entryId: "assistant-2",
        messageIndex: 0,
        prompt: {
          sections: [{ key: "cwd", text: "/workspace" }],
          toolDeclarationCount: 1,
          tools: [
            {
              name: "read",
              description: "Read a file and include metadata",
              parameters: {
                type: "object",
                properties: { path: { type: "string" }, metadata: { type: "boolean" } },
              },
            },
          ],
        },
      },
    ];
    const records = trajectoryRecords({
      entries: [
        { id: "user-1", kind: "pi.user", text: "first" },
        { id: "assistant-1", kind: "pi.assistant", text: "one" },
        { id: "user-2", kind: "pi.user", text: "second" },
        { id: "assistant-2", kind: "pi.assistant", text: "two" },
      ],
      requests,
    });

    const systemRecords = records.filter((record) => record.kind === "system");
    expect(systemRecords.map((record) => record.preview)).toEqual([
      "Initial System Prompt",
      "Tools Updated",
    ]);
    expect(systemRecords[1]?.previousPrompt).toEqual(requests[0]?.prompt);
  });

  it("labels all four upstream prompt changes and carries the previous snapshot on updates", () => {
    const prompts = [
      {
        sections: [{ key: "identity", text: "You are an agent." }],
        toolDeclarationCount: 1,
        tools: [{ name: "read", description: "Read a file" }],
      },
      {
        sections: [{ key: "identity", text: "You are a coding agent." }],
        toolDeclarationCount: 1,
        tools: [{ name: "read", description: "Read a file" }],
      },
      {
        sections: [{ key: "identity", text: "You are a coding agent." }],
        toolDeclarationCount: 2,
        tools: [
          { name: "read", description: "Read a file" },
          { name: "write", description: "Write a file" },
        ],
      },
      {
        sections: [
          { key: "identity", text: "You are a coding agent." },
          { key: "web", text: "You use the GUI." },
        ],
        toolDeclarationCount: 3,
        tools: [
          { name: "read", description: "Read a file" },
          { name: "write", description: "Write a file" },
          { name: "list", description: "List files" },
        ],
      },
    ] satisfies NonNullable<ResolvedRequest["prompt"]>[];
    const entries: TranscriptEntry[] = [];
    const requests: ResolvedRequest[] = [];
    prompts.forEach((prompt, position) => {
      entries.push({ id: `user-${String(position)}`, kind: "pi.user", text: "next" });
      entries.push({ id: `assistant-${String(position)}`, kind: "pi.assistant", text: "done" });
      requests.push({
        index: position + 1,
        id: `request:assistant-${String(position)}:0`,
        entryId: `assistant-${String(position)}`,
        messageIndex: 0,
        prompt,
      });
    });

    const systemRecords = trajectoryRecords({ entries, requests }).filter(
      (record) => record.kind === "system",
    );
    expect(systemRecords.map((record) => record.preview)).toEqual([
      "Initial System Prompt",
      "System Prompt Updated",
      "Tools Updated",
      "System Prompt and Tools Updated",
    ]);
    expect(systemRecords.map((record) => record.previousPrompt)).toEqual([
      undefined,
      prompts[0],
      prompts[1],
      prompts[2],
    ]);
  });

  it("joins a snapshot into the whole rendered prompt and renders its tools as JSON", () => {
    expect(
      joinedPromptText({
        sections: [
          { key: "identity", text: "first" },
          { key: "persona", text: "second" },
        ],
        toolDeclarationCount: 0,
      }),
    ).toBe("first\n\nsecond");
    expect(joinedPromptText({ sections: [], toolDeclarationCount: 0 })).toBe("");
    expect(promptToolsText({ sections: [], toolDeclarationCount: 0 })).toBe("null");
    expect(
      promptToolsText({
        sections: [],
        toolDeclarationCount: 1,
        tools: [{ name: "read", description: "Read" }],
      }),
    ).toBe(JSON.stringify([{ name: "read", description: "Read" }], null, 2));
  });

  it("keeps the initial system row outside turn chips and folds", () => {
    const records = trajectoryRecords({
      entries: [
        {
          id: "context-1",
          kind: "da.context",
          text: "context",
          context: { source: "time", producer: "host", timestamp: 1 },
        },
        { id: "user-1", kind: "pi.user", text: "prompt" },
        { id: "assistant-1", kind: "pi.assistant", text: "reply" },
      ],
      requests: [
        {
          index: 1,
          id: "request:assistant-1:0",
          entryId: "assistant-1",
          messageIndex: 0,
          turnIndex: 1,
          prompt: { sections: [], toolDeclarationCount: 1 },
        },
      ],
    });
    const rows = trajectoryLedgerRows({
      records,
      folds: trajectoryFolds(records, new Set(), new Set()),
    });
    const recordRows = rows.filter((row) => row.kind === "record");

    expect(recordRows.map((row) => row.record.kind)).toEqual([
      "system",
      "user",
      "context",
      "message",
    ]);
    expect(recordRows[0]?.turnLabel).toBeNull();
    expect(recordRows[1]?.turnLabel).toBe("Turn 1");
  });

  it("maps one turn onto user, thinking, tool and reply records in load order", () => {
    const records = trajectoryRecords({ entries: turnEntries() });

    expect(records.map((record) => record.kind)).toEqual(["user", "message", "tool", "message"]);
    expect(records.map((record) => record.index)).toEqual([1, 2, 3, 4]);
    expect(records.every((record) => record.turn === 1)).toBe(true);
    expect(records.map((record) => record.group)).toEqual(["message", "message", "step", "step"]);
    expect(records.map((record) => record.step)).toEqual([1, 2, 3, 4]);
  });

  it("numbers a windowed session's records from the omitted-turn offset", () => {
    const records = trajectoryRecords({ entries: turnEntries(), turnOffset: 6 });

    expect(records.every((record) => record.turn === 7)).toBe(true);
    // The ledger header reads the same durable number the host's bracket carries.
    expect(trajectoryTurnLabel(records[0]?.turn ?? -1)).toBe("Turn 7");
  });

  it("carries each entry's own facts into the detail the inspector reads", () => {
    const records = trajectoryRecords({ entries: turnEntries() });
    const [prompt, thinking, tool, reply] = records;

    expect(prompt?.inputDetail).toBe("build it");
    expect(thinking?.thinkingDetail).toBe("weigh the options");
    expect(tool?.preview).toBe('shell_run({"command":"ls"})');
    expect(tool?.inputDetail).toBe('{"command":"ls"}');
    expect(tool?.outputDetail).toBe("a\nb");
    expect(reply?.outputDetail).toBe("on it");
  });

  it("carries a committed tool result's structured value as the record's raw result", () => {
    const details = {
      kind: "foreground",
      cwd: "/w",
      exitCode: 0,
      output: "a\nb",
      truncated: false,
      timeoutMs: 1_000,
      timedOut: false,
      sandbox: { mode: "workspace-write", denied: false, enforcement: "full" },
    };
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "build it" },
        {
          id: "a1",
          kind: "pi.assistant",
          text: "",
          tools: [{ ...shellTool, details }],
        },
      ],
    });
    const tool = records.find((record) => record.kind === "tool");

    // The rendered text stays on `outputDetail`; the tool's own value is the raw result.
    expect(tool?.outputDetail).toBe("a\nb");
    expect(tool?.rawResult).toEqual(details);
    // A result that recorded no structured value carries no raw result, not an empty one.
    const plain = trajectoryRecords({ entries: turnEntries() });
    expect(plain.find((record) => record.kind === "tool")?.rawResult).toBeUndefined();
  });

  it("keeps every transcript item as a record: the count matches and identity is stable", () => {
    const entries = turnEntries();
    const first = trajectoryRecords({ entries });
    const second = trajectoryRecords({ entries: [...entries] });

    expect(first).toHaveLength(4);
    expect(first.map((record) => record.recordId)).toEqual(second.map((record) => record.recordId));
    expect(new Set(first.map((record) => record.recordId)).size).toBe(first.length);
  });

  it("draws no record for a declared log-only entry kind", () => {
    // The durable job journal contributes no row: it cannot become an UNKNOWN cell or
    // inflate the Turn's step ordinals.
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "go" },
        { id: "j1", kind: "da.job-registered", text: "" },
        { id: "j2", kind: "da.job-settled", text: "" },
        { id: "a1", kind: "pi.assistant", text: "done" },
      ],
    });

    expect(records.map((record) => record.kind)).toEqual(["user", "message"]);
    expect(records.some((record) => record.kind === "unknown")).toBe(false);
  });

  it("states the run error as its own error record rather than dropping it", () => {
    const entries: TranscriptEntry[] = [
      ...turnEntries(),
      { id: "a2", kind: "pi.assistant", text: "", stopReason: "error", error: "provider refused" },
    ];
    const records = trajectoryRecords({ entries });
    const error = records.find((record) => record.itemKind.startsWith("error:"));

    expect(error?.kind).toBe("error");
    expect(error?.itemKind).toBe("error: provider refused");
    expect(error?.preview).toBe("provider refused");
  });

  it("states a run the harness ended without an answer as the final error row", () => {
    // The aborted run commits no assistant entry, so its recorded failure is the only
    // fact that can draw the end: it stays last, inside the Turn it ended, as ERROR.
    const stopped = trajectoryRecords({
      entries: turnEntries(),
      runFailure: { reason: "aborted" },
    });
    expect(stopped.at(-1)).toMatchObject({
      kind: "error",
      itemKind: "run-failure: aborted",
      preview: "Run stopped — aborted",
      outputDetail: null,
      turn: 1,
    });

    // A failure that recorded its own words keeps them verbatim as the output detail.
    const failed = trajectoryRecords({
      entries: turnEntries(),
      runFailure: { reason: "model_error", detail: "provider said 500" },
    });
    expect(failed.at(-1)).toMatchObject({
      kind: "error",
      preview: "Run failed — model_error",
      outputDetail: "provider said 500",
    });

    // No recorded failure draws no row (the fixture's own four records stand).
    expect(trajectoryRecords({ entries: turnEntries() })).toHaveLength(4);
  });

  it("carries the live partial and interrupted facts an assistant message's status reads", () => {
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "go" },
        { id: "a1", kind: "pi.assistant", text: "streaming", partial: true },
        { id: "a2", kind: "pi.assistant", text: "stopped", stopReason: "aborted" },
        { id: "a3", kind: "pi.assistant", text: "finished" },
      ],
    });

    const byPreview = (preview: string) => records.find((record) => record.preview === preview);
    expect(byPreview("streaming")).toMatchObject({ kind: "message", partial: true });
    expect(byPreview("stopped")).toMatchObject({ kind: "message", interrupted: true });
    // An ordinary committed answer carries neither fact.
    expect(byPreview("finished")?.partial).toBeUndefined();
    expect(byPreview("finished")?.interrupted).toBeUndefined();
  });

  it("names an aborted run by its terminal reason when it carries no message", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "go" },
      { id: "a1", kind: "pi.assistant", text: "partial", stopReason: "aborted" },
    ];
    const records = trajectoryRecords({ entries });
    const error = records.find((record) => record.itemKind.startsWith("error:"));

    expect(error?.itemKind).toBe("error: run aborted");
  });

  it("attributes the turn totals to each of its records, because the host records none per record", () => {
    const records = trajectoryRecords({
      entries: turnEntries(),
      turns: [turnBracket(1, 1_000, 1_200)],
    });

    expect(records[0]?.facts).toEqual({
      ranMs: 1_200,
      steps: 3,
      inputTokens: null,
      outputTokens: null,
    });
    expect(records.at(-1)?.facts.ranMs).toBe(1_200);
  });

  it("places a durable compaction at its own position in the stream", () => {
    const entries: TranscriptEntry[] = [
      ...turnEntries(),
      {
        id: "cmp-1",
        kind: "pi.compaction",
        text: "",
        compaction: {
          manual: false,
          shadowedCount: 4,
          shadowedTokens: 900,
          summary: "the summary",
        },
      },
      { id: "u2", kind: "pi.user", text: "again" },
    ];
    const records = trajectoryRecords({ entries });

    const compacted = records.findIndex((record) => record.kind === "compacted");
    expect(compacted).toBe(4);
    expect(records[compacted]?.itemKind).toBe("compacted");
    expect(records[compacted]?.preview).toBe("4 history items · ~900 tokens");
    expect(records[compacted]?.outputDetail).toBe("the summary");
    expect(records[compacted]?.group).toBe("step");
    expect(records[compacted]?.index).toBe(compacted + 1);
    expect(records.at(-1)?.kind).toBe("user");
  });

  it("renders a compaction with no recorded counts by its own name, never a zero", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "go" },
      { id: "cmp-1", kind: "pi.compaction", text: "", compaction: { manual: true } },
    ];
    const records = trajectoryRecords({ entries });

    expect(records.find((record) => record.kind === "compacted")?.preview).toBe(
      "Manual compaction",
    );
  });

  it("does not draw a committed checkpoint twice: the compaction entry's row is the row", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "go" },
      {
        id: "cmp-1",
        kind: "pi.compaction",
        text: "",
        compaction: { manual: false, summary: "done" },
      },
    ];
    const commands: CommandRowView[] = [
      {
        id: "cmp-1",
        command: "compact",
        state: "done",
        summary: "Compacted 4 history items (~900 tokens).",
        createdAt: 10,
        anchorEntryId: "u1",
      },
    ];
    const records = trajectoryRecords({ entries, commands });

    expect(records.map((record) => record.recordId)).toEqual(["u1:user", "cmp-1:compaction"]);
  });

  it("filters by any recorded text, keeping identity", () => {
    const records = trajectoryRecords({ entries: turnEntries() });

    expect(filterTrajectoryRecords(records, "").map((record) => record.recordId)).toEqual(
      records.map((record) => record.recordId),
    );
    expect(filterTrajectoryRecords(records, "shell_run").map((record) => record.recordId)).toEqual([
      "a1:tool:call-1",
    ]);
    expect(filterTrajectoryRecords(records, "weigh")).toHaveLength(1);
    expect(filterTrajectoryRecords(records, "nothing here")).toEqual([]);
  });
});

describe("trajectoryRecords compaction requests", () => {
  const attempt = (
    id: string,
    status: CompactionRequestView["status"],
    overrides: Partial<CompactionRequestView> = {},
  ): CompactionRequestView => ({ id, status, blocking: false, ...overrides });

  const compactionEntry = (id: string, summary?: string): TranscriptEntry => ({
    id,
    kind: "pi.compaction",
    text: "",
    compaction: summary === undefined ? { manual: false } : { manual: false, summary },
  });

  /** Two worked turns, so an anchored row's Turn can differ from the last loaded one. */
  const twoTurnEntries = (): TranscriptEntry[] => [
    { id: "u1", kind: "pi.user", text: "first" },
    { id: "a1", kind: "pi.assistant", text: "one" },
    { id: "u2", kind: "pi.user", text: "second" },
    { id: "a2", kind: "pi.assistant", text: "two" },
  ];

  it("carries the matching attempt's status and summary onto its committed cell", () => {
    const requests: CompactionRequestView[] = [
      attempt("entry:cmp-1", "complete", {
        reason: "threshold",
        checkpointEntryId: "cmp-1",
        anchorEntryId: "cmp-1",
        summary: "the summary",
      }),
    ];
    const records = trajectoryRecords({
      entries: [{ id: "u1", kind: "pi.user", text: "go" }, compactionEntry("cmp-1")],
      compactionRequests: requests,
    });
    const compacted = records.find((record) => record.kind === "compacted");

    // The entry's own layout key stays the record identity; the attempt rides on it, and
    // the landed summary is the cell's list preview (upstream's `previewContentProperty`) with
    // the full text kept as the output detail.
    expect(compacted?.recordId).toBe("cmp-1:compaction");
    expect(compacted?.request).toEqual(requests[0]);
    expect(compacted?.preview).toBe("the summary");
    expect(compacted?.outputDetail).toBe("the summary");
    expect(compacted?.step).toBe(0);
    expect(records.map((record) => record.index)).toEqual([1, 2]);
  });

  it("flattens and bounds a landed summary for the row's one-line preview", () => {
    const summary = `## Summary\n\nfirst line\n\n${"x".repeat(600)}`;
    const records = trajectoryRecords({
      entries: [{ id: "u1", kind: "pi.user", text: "go" }, compactionEntry("cmp-1")],
      compactionRequests: [
        attempt("entry:cmp-1", "complete", {
          checkpointEntryId: "cmp-1",
          summary,
        }),
      ],
    });
    const preview = records.find((record) => record.kind === "compacted")?.preview ?? "";

    // The newline and the Markdown heading collapse into the one line upstream's list text
    // shows; the full text stays in the output detail.
    expect(preview.startsWith("## Summary first line x")).toBe(true);
    expect(preview).not.toContain("\n");
    expect(preview.length).toBeLessThanOrEqual(513);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("states a committed attempt without a summary as Context compacted", () => {
    const records = trajectoryRecords({
      entries: [{ id: "u1", kind: "pi.user", text: "go" }, compactionEntry("cmp-1")],
      compactionRequests: [attempt("entry:cmp-1", "complete", { checkpointEntryId: "cmp-1" })],
    });
    const compacted = records.find((record) => record.kind === "compacted");

    expect(compacted?.preview).toBe("Context compacted");
    expect(compacted?.outputDetail).toBeNull();
    expect(compacted?.request?.checkpointEntryId).toBe("cmp-1");
  });

  it("draws a running attempt as its own cell after the entry it anchors to", () => {
    const commands: CommandRowView[] = [
      {
        id: "cmd-1",
        command: "compact",
        state: "running",
        summary: "Running…",
        createdAt: 10,
        anchorEntryId: "a1",
      },
    ];
    const requests: CompactionRequestView[] = [
      attempt("command:cmd-1", "running", {
        reason: "manual",
        startedAt: 10,
        anchorEntryId: "a1",
      }),
    ];
    const records = trajectoryRecords({
      entries: twoTurnEntries(),
      commands,
      compactionRequests: requests,
    });

    // The compact command row no longer draws a second row of its own.
    expect(records.some((record) => record.recordId === "command:cmd-1")).toBe(false);
    expect(records[2]?.recordId).toBe("request:command:cmd-1");
    expect(records[2]?.kind).toBe("compacted");
    expect(records[2]?.preview).toBe("Compacting context…");
    expect(records[2]?.turn).toBe(1);
    expect(records[2]?.betweenTurns).toBeUndefined();
    expect(records[2]?.step).toBe(0);
    expect(records[2]?.request).toEqual(requests[0]);
  });

  it("puts a blocking attempt on the running Turn and an unanchored one between turns", () => {
    const entries = twoTurnEntries();
    const records = trajectoryRecords({
      entries,
      compactionRequests: [
        attempt("live:blocking", "running", {
          reason: "threshold",
          blocking: true,
          attempt: 1,
        }),
        attempt("command:cmd-2", "running", {
          reason: "manual",
          anchorEntryId: "an-entry-this-window-does-not-hold",
        }),
        attempt("failure:task-1", "error", { error: "provider refused" }),
      ],
    });
    const rows = records.slice(-3);

    // A blocking attempt belongs to the running Turn; the unloaded anchor and the
    // failure have no Turn position at all.
    expect(rows.map((record) => record.recordId)).toEqual([
      "request:live:blocking",
      "request:command:cmd-2",
      "request:failure:task-1",
    ]);
    expect(rows.map((record) => record.turn)).toEqual([2, -1, -1]);
    expect(rows.map((record) => record.betweenTurns)).toEqual([undefined, true, true]);
    expect(rows[0]?.preview).toBe("Compacting context…");
  });

  it("prints a failed attempt's recorded error verbatim, and the failed copy when none was recorded", () => {
    const records = trajectoryRecords({
      entries: twoTurnEntries(),
      compactionRequests: [
        attempt("failure:one", "error", { error: "provider refused" }),
        attempt("live:two", "error"),
      ],
    });
    const rows = records.slice(-2);

    expect(rows[0]?.preview).toBe("provider refused");
    expect(rows[0]?.outputDetail).toBe("provider refused");
    expect(rows[0]?.betweenTurns).toBe(true);
    expect(rows[1]?.preview).toBe("Compaction failed");
    expect(rows[1]?.outputDetail).toBeNull();
  });

  it("never draws a compact command row as a second record", () => {
    const commands: CommandRowView[] = [
      { id: "c-done", command: "compact", state: "done", summary: "Compacted.", createdAt: 1 },
      { id: "c-running", command: "compact", state: "running", summary: "Running…", createdAt: 2 },
      {
        id: "c-failed",
        command: "compact",
        state: "failed",
        summary: "Compaction failed",
        createdAt: 3,
      },
    ];
    const records = trajectoryRecords({ entries: turnEntries(), commands });

    expect(records.some((record) => record.recordId.startsWith("command:"))).toBe(false);
  });

  it("leaves the committed cell's own facts in place when the view carries no attempts", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "go" },
      {
        id: "cmp-1",
        kind: "pi.compaction",
        text: "",
        compaction: {
          manual: false,
          shadowedCount: 4,
          shadowedTokens: 900,
          summary: "the summary",
        },
      },
    ];
    const commands: CommandRowView[] = [
      { id: "cmd-1", command: "compact", state: "running", summary: "Running…", createdAt: 10 },
    ];
    const records = trajectoryRecords({ entries, commands });

    expect(records.some((record) => record.recordId.startsWith("request:"))).toBe(false);
    expect(records.some((record) => record.recordId.startsWith("command:"))).toBe(false);
    const compacted = records.find((record) => record.kind === "compacted");
    expect(compacted?.request).toBeUndefined();
    expect(compacted?.preview).toBe("4 history items · ~900 tokens");
    expect(compacted?.outputDetail).toBe("the summary");
  });
});

describe("trajectoryRecords request join", () => {
  it("carries the host's provider requests on every record of the entry they anchor", () => {
    const records = trajectoryRecords({
      entries: turnEntries(),
      requests: [
        {
          index: 1,
          id: "request:a1:0",
          entryId: "a1",
          messageIndex: 0,
          turnIndex: 1,
          startedAt: 1_000,
        },
      ],
    });

    const assistantRecords = records.filter((record) => record.entryId === "a1");
    expect(assistantRecords.length).toBeGreaterThan(0);
    expect(assistantRecords.every((record) => record.requests?.[0]?.id === "request:a1:0")).toBe(
      true,
    );
    // The request's number is the host's own, never a client-side count.
    expect(assistantRecords[0]?.requests?.[0]?.index).toBe(1);
    // A user entry anchors no request.
    const user = records.find((record) => record.entryId === "u1");
    expect(user?.requests).toBeUndefined();
  });

  it("carries a tool record's own name, row state and recorded duration", () => {
    const records = trajectoryRecords({ entries: turnEntries() });
    const tool = records.find((record) => record.kind === "tool");

    expect(tool?.toolName).toBe("shell_run");
    expect(tool?.rowState).toBe("ok");
    expect(tool?.entryId).toBe("a1");
  });

  it("attaches the producing request prompt's tool declaration as the record's schema", () => {
    const schema = {
      name: "shell_run",
      description: "Run a shell command",
      parameters: {
        type: "object",
        properties: { command: { type: "string", description: "list the working directory" } },
        required: ["command"],
      },
    };
    const requests: ResolvedRequest[] = [
      {
        index: 1,
        id: "request:a1:0",
        entryId: "a1",
        messageIndex: 0,
        turnIndex: 1,
        prompt: { sections: [], toolDeclarationCount: 1, tools: [schema] },
      },
    ];

    const records = trajectoryRecords({ entries: turnEntries(), requests });
    expect(records.find((record) => record.kind === "tool")?.toolSchema).toEqual(schema);
    // Upstream's search index folds the schema declaration in; a parameter hits its call.
    expect(
      filterTrajectoryRecords(records, "working directory").map((record) => record.recordId),
    ).toEqual(["a1:tool:call-1"]);

    // No committed request prompt, or one that retained no declarations: absent, never invented.
    expect(
      trajectoryRecords({ entries: turnEntries() }).find((record) => record.kind === "tool")
        ?.toolSchema,
    ).toBeUndefined();
    const withoutDeclarations = trajectoryRecords({
      entries: turnEntries(),
      requests: [{ ...requests[0]!, prompt: { sections: [], toolDeclarationCount: 0 } }],
    });
    expect(
      withoutDeclarations.find((record) => record.kind === "tool")?.toolSchema,
    ).toBeUndefined();
  });

  it("does not attach a request to a synthetic command row", () => {
    const commands: CommandRowView[] = [
      {
        id: "cmd-1",
        command: "compact",
        state: "failed",
        summary: "Compaction failed",
        createdAt: 10,
      },
    ];
    const records = trajectoryRecords({ entries: turnEntries(), commands });
    const command = records.find((record) => record.recordId === "command:cmd-1");

    expect(command?.requests).toBeUndefined();
  });
});

describe("trajectoryRecords record clocks", () => {
  const T = 1_700_000_000_000;
  const timedRequest: ResolvedRequest = {
    index: 1,
    id: "request:a1:0",
    entryId: "a1",
    messageIndex: 0,
    turnIndex: 1,
    startedAt: T + 500,
    durationMs: 2_000,
    ttftMs: 400,
    generationMs: 1_600,
    stopReason: "stop",
  };

  it("gives each row the clock its own fact records", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "build it", time: T },
      { id: "a1", kind: "pi.assistant", text: "on it", thinking: "weigh the options" },
      {
        id: "c1",
        kind: "da.context",
        text: "workspace context",
        context: { source: "runtime-context", producer: "host", timestamp: T + 100 },
      },
    ];
    const records = trajectoryRecords({ entries, requests: [timedRequest] });

    // The durable submission time is the user row's start, with no claimed span.
    const user = records.find((record) => record.entryId === "u1");
    expect(user?.timing).toEqual({ startedAt: T });

    // A sourced context row reads its model message timestamp, instantaneous.
    const context = records.find((record) => record.entryId === "c1");
    expect(context?.timing).toEqual({ startedAt: T + 100 });

    // Both rows of the assistant message share the request that produced them.
    const assistant = records.filter((record) => record.entryId === "a1");
    expect(assistant).toHaveLength(2);
    for (const record of assistant) {
      expect(record.timing).toEqual({
        startedAt: T + 500,
        durationMs: 2_000,
        ttftMs: 400,
        generationMs: 1_600,
      });
    }
  });

  it("gives a tool row its own start measured back from the result instant", () => {
    const tool: ToolCallView = {
      id: "call-1",
      name: "shell_run",
      rowState: "ok",
      input: '{"command":"ls"}',
      output: "a\nb",
      durationMs: 250,
      startedAt: T + 3_000,
    };
    const entries: TranscriptEntry[] = [
      { id: "a1", kind: "pi.assistant", text: "on it", tools: [tool] },
    ];
    const records = trajectoryRecords({ entries });
    const record = records.find((candidate) => candidate.kind === "tool");

    expect(record?.timing).toEqual({ startedAt: T + 3_000, durationMs: 250 });
    // A legacy result with no measurement records no clock at all.
    const legacyTool: ToolCallView = {
      id: tool.id,
      name: tool.name,
      rowState: tool.rowState,
      input: tool.input,
      output: "a\nb",
    };
    const legacy = trajectoryRecords({
      entries: [{ id: "a1", kind: "pi.assistant", text: "on it", tools: [legacyTool] }],
    });
    expect(legacy.find((candidate) => candidate.kind === "tool")?.timing).toBeUndefined();
  });

  it("gives a compaction row its attempt's recorded bounds, and a prompt row its request start", () => {
    const attempt: CompactionRequestView = {
      id: "attempt-1",
      status: "complete",
      blocking: false,
      startedAt: T + 1_000,
      completedAt: T + 4_000,
      summary: "the summary",
      checkpointEntryId: "c1",
    };
    const entries: TranscriptEntry[] = [{ id: "c1", kind: "pi.compaction", text: "the summary" }];
    const records = trajectoryRecords({
      entries,
      compactionRequests: [attempt],
      requests: [{ ...timedRequest, prompt: { sections: [], toolDeclarationCount: 0 } }],
    });

    const compacted = records.find((record) => record.kind === "compacted");
    expect(compacted?.timing).toEqual({ startedAt: T + 1_000, durationMs: 3_000 });

    const system = records.find((record) => record.kind === "system");
    expect(system?.timing).toEqual({ startedAt: T + 500 });
  });

  it("synthesizes upstream's tool-call-only assistant message row before the tool rows", () => {
    const entries: TranscriptEntry[] = [
      { id: "u1", kind: "pi.user", text: "build it", time: T },
      {
        id: "a1",
        kind: "pi.assistant",
        text: "",
        tools: [{ id: "call-1", name: "shell_run", rowState: "ok", input: '{"command":"ls"}' }],
      },
    ];
    const records = trajectoryRecords({ entries, requests: [timedRequest] });
    const message = records.find((record) => record.recordId === "a1:tool-call-only");

    expect(message?.kind).toBe("message");
    expect(message?.group).toBe("message");
    expect(message?.toolCallOnly).toBe(true);
    expect(message?.preview).toBe("");
    expect(message?.requests?.[0]?.id).toBe("request:a1:0");
    expect(message?.timing?.startedAt).toBe(T + 500);
    // The message row opens the entry; the tool row follows it as a step.
    expect(records.map((record) => record.recordId)).toEqual([
      "u1:user",
      "a1:tool-call-only",
      "a1:tool:call-1",
    ]);
    expect(records.find((record) => record.kind === "tool")?.group).toBe("step");
  });

  it("does not synthesize the row when the assistant message carries text or thinking", () => {
    const withText: TranscriptEntry[] = [
      { id: "a1", kind: "pi.assistant", text: "on it", tools: [shellTool] },
    ];
    expect(
      trajectoryRecords({ entries: withText }).some((record) => record.toolCallOnly === true),
    ).toBe(false);
    const withThinking: TranscriptEntry[] = [
      { id: "a1", kind: "pi.assistant", text: "", thinking: "hmm", tools: [shellTool] },
    ];
    expect(
      trajectoryRecords({ entries: withThinking }).some((record) => record.toolCallOnly === true),
    ).toBe(false);
  });
});

describe("trajectoryRecords tool-change cells", () => {
  type Prompt = NonNullable<ResolvedRequest["prompt"]>;

  /** One retained prompt snapshot: upstream receives the same declarations on Pi's system message. */
  const promptOf = (names: readonly string[], text = "base prompt"): Prompt => ({
    sections: [{ key: "base", text }],
    toolDeclarationCount: names.length,
    tools: names.map((name) => ({ name })),
  });

  const entries: TranscriptEntry[] = [
    { id: "u1", kind: "pi.user", text: "one" },
    { id: "a1", kind: "pi.assistant", text: "answer one" },
    { id: "u2", kind: "pi.user", text: "two" },
    { id: "a2", kind: "pi.assistant", text: "answer two" },
  ];

  const requestAt = (entryId: string, index: number, prompt: Prompt): ResolvedRequest => ({
    index,
    id: `request:${entryId}:0`,
    entryId,
    messageIndex: 0,
    turnIndex: index,
    startedAt: 1_000 + index,
    prompt,
  });

  const changeOf = (records: readonly TrajectoryRecord[]): TrajectoryRecord | undefined =>
    records.find((record) => record.itemKind === "tools-changed");

  it("lays a mixed add/remove set out as upstream's Tools updated context cell", () => {
    const records = trajectoryRecords({
      entries,
      requests: [
        requestAt("a1", 1, promptOf(["read", "bash"])),
        requestAt("a2", 2, promptOf(["read", "write"])),
      ],
    });
    const change = changeOf(records);

    expect(change).toMatchObject({
      kind: "context",
      itemKind: "tools-changed",
      preview: "Tools updated · 1 added, 1 removed",
      inputDetail: "Added: write\nRemoved: bash",
      turn: 2,
      group: "step",
    });
    // It follows the system-prompt update it belongs to and precedes that request's rows.
    const order = records.map((record) => record.itemKind);
    const update = order.indexOf("system-prompt:updated");
    expect(update).toBeGreaterThan(-1);
    expect(order[update + 1]).toBe("tools-changed");
    expect(order[update + 2]).toBe("reply");
    // The change carries the request's recorded start and no span.
    expect(change?.timing).toEqual({ startedAt: 1_002 });
  });

  it("names a single addition with upstream's Tool added copy and no detail", () => {
    const records = trajectoryRecords({
      entries,
      requests: [
        requestAt("a1", 1, promptOf(["read", "bash"])),
        requestAt("a2", 2, promptOf(["read", "bash", "write"])),
      ],
    });

    expect(changeOf(records)?.preview).toBe("Tool added: write");
    expect(changeOf(records)?.inputDetail).toBeNull();
  });

  it("names a single removal with upstream's Tool removed copy", () => {
    const records = trajectoryRecords({
      entries,
      requests: [
        requestAt("a1", 1, promptOf(["read", "bash"])),
        requestAt("a2", 2, promptOf(["read"])),
      ],
    });

    expect(changeOf(records)?.preview).toBe("Tool removed: bash");
  });

  it("claims nothing when a snapshot did not retain its declarations", () => {
    const records = trajectoryRecords({
      entries,
      requests: [
        requestAt("a1", 1, promptOf(["read"])),
        requestAt("a2", 2, {
          sections: [{ key: "base", text: "base prompt" }],
          toolDeclarationCount: 0,
        }),
      ],
    });

    expect(changeOf(records)).toBeUndefined();
    // The system-prompt update still lands; only the tool-change cell is absent.
    expect(records.some((record) => record.itemKind === "system-prompt:updated")).toBe(true);
  });
});

/** A nested call as pi-durable records one (`CodemodeNestedCall`). */
type NestedCallFixture = {
  id: number | string;
  name: string;
  args: string;
  status: string;
  durationMs?: number;
  error?: string;
  output?: string;
  details?: ToolCallView["details"];
};

const codemodeTool = (calls: readonly NestedCallFixture[] | undefined): ToolCallView => {
  const tool: ToolCallView = {
    id: "call-code",
    name: "codemode",
    rowState: "ok",
    input: JSON.stringify({ code: "return 1" }),
    output: "1",
    durationMs: 120,
  };
  if (calls === undefined) return tool;
  return {
    ...tool,
    details: { calls: [...calls] } as unknown as NonNullable<ToolCallView["details"]>,
  };
};

const codemodeEntries = (calls: readonly NestedCallFixture[] | undefined): TranscriptEntry[] => [
  { id: "u1", kind: "pi.user", text: "run it" },
  { id: "a1", kind: "pi.assistant", text: "running", tools: [codemodeTool(calls)] },
];

const eightCalls = (): NestedCallFixture[] =>
  Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    name: "read",
    args: `{"path":"f${String(index + 1)}.ts"}`,
    status: "ok",
    durationMs: 10 + index,
  }));

describe("trajectoryRecords codemode sub-calls", () => {
  it("uses the observed nested result text and structured details without inventing timing", () => {
    const records = trajectoryRecords({
      entries: codemodeEntries([
        {
          id: 1,
          name: "read",
          args: "{}",
          status: "ok",
          output: "actual bytes",
          details: { kind: "text", path: "a.ts" },
        },
      ]),
    });
    const subtool = records.find((record) => record.kind === "subtool");
    expect(subtool?.outputDetail).toBe("actual bytes");
    expect(subtool?.rawResult).toEqual({ kind: "text", path: "a.ts" });
    expect(subtool?.timing).toBeUndefined();
  });

  it("emits one subtool record per recorded call, directly after its parent, in call order", () => {
    const calls = eightCalls();
    const records = trajectoryRecords({ entries: codemodeEntries(calls) });
    const parentIndex = records.findIndex((record) => record.kind === "tool");
    const parent = records[parentIndex];
    const subtools = records.filter((record) => record.kind === "subtool");

    expect(parentIndex).toBeGreaterThan(-1);
    if (parent === undefined) throw new Error("fixture carries no codemode parent");
    expect(subtools).toHaveLength(8);
    expect(records.slice(parentIndex + 1, parentIndex + 9)).toEqual(subtools);
    expect(subtools.map((record) => record.recordId)).toEqual(
      calls.map((call) => `${parent.recordId}/c${String(call.id)}`),
    );
    expect(subtools.map((record) => record.preview)).toEqual(
      calls.map((call) => `read({"path":"f${String(call.id)}.ts"})`),
    );
    expect(subtools.map((record) => record.inputDetail)).toEqual(calls.map((call) => call.args));
    for (const subtool of subtools) {
      expect(subtool).toMatchObject({
        kind: "subtool",
        itemKind: "tool",
        entryId: "a1",
        turn: parent.turn,
        step: parent.step,
        toolName: "read",
        rowState: "ok",
        parentRecordId: parent.recordId,
        thinkingDetail: null,
        outputDetail: null,
      });
      // The call records no result text and no start instant: neither is invented.
      expect(subtool.rawResult).toBeUndefined();
      expect(subtool.timing).toBeUndefined();
    }
  });

  it("resolves each call's own tool declaration from the request prompt", () => {
    const records = trajectoryRecords({
      entries: codemodeEntries([{ id: 1, name: "read", args: '{"path":"a.ts"}', status: "ok" }]),
      requests: [
        {
          index: 1,
          id: "request:a1:0",
          entryId: "a1",
          messageIndex: 0,
          turnIndex: 1,
          prompt: {
            sections: [{ key: "base", text: "base prompt" }],
            toolDeclarationCount: 2,
            tools: [
              { name: "codemode", description: "Run a script" },
              { name: "read", description: "Read a file" },
            ],
          },
        },
      ],
    });
    const subtool = records.find((record) => record.kind === "subtool");

    // A script can only call tools the request declared, so the call's own name resolves.
    expect(subtool?.toolSchema?.name).toBe("read");
  });

  it("carries each call's status, error and duration", () => {
    const records = trajectoryRecords({
      entries: codemodeEntries([
        { id: 1, name: "read", args: "{}", status: "ok", durationMs: 4 },
        { id: 2, name: "bash", args: "{}", status: "error", error: "exit 1" },
        { id: 3, name: "edit", args: "{}", status: "cancelled" },
        { id: 4, name: "grep_files", args: "{}", status: "running" },
      ]),
    });
    const subtools = records.filter((record) => record.kind === "subtool");

    expect(subtools.map((record) => record.rowState)).toEqual([
      "ok",
      "error",
      "stopped",
      "running",
    ]);
    expect(subtools.map((record) => record.durationMs)).toEqual([
      4,
      undefined,
      undefined,
      undefined,
    ]);
    expect(subtools.map((record) => record.outputDetail)).toEqual([null, "exit 1", null, null]);
  });

  it("yields no subtool record without a usable details payload", () => {
    for (const calls of [undefined, [], "not-an-array" as unknown as NestedCallFixture[]]) {
      const records = trajectoryRecords({ entries: codemodeEntries(calls) });
      expect(records.some((record) => record.kind === "subtool")).toBe(false);
    }
  });

  it("indexes every record uniquely and leaves the Turn's step count unchanged", () => {
    const withCalls = trajectoryRecords({ entries: codemodeEntries(eightCalls()) });
    const withoutCalls = trajectoryRecords({ entries: codemodeEntries(undefined) });
    const outer = (records: readonly TrajectoryRecord[]) =>
      records
        .filter((record) => record.kind !== "subtool")
        .map((record) => [record.recordId, record.step]);

    expect(new Set(withCalls.map((record) => record.index)).size).toBe(withCalls.length);
    // Every subtool takes its parent's ordinal; the model round-trips keep their own.
    expect(outer(withCalls)).toEqual(outer(withoutCalls));
  });

  it("ignores a calls-shaped details on any other tool", () => {
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "run it" },
        {
          id: "a1",
          kind: "pi.assistant",
          text: "sent",
          tools: [
            {
              id: "call-send",
              name: "send_message",
              rowState: "ok",
              input: "{}",
              details: { calls: [{ id: 1, name: "read", args: "{}", status: "ok" }] },
            },
          ],
        },
      ],
    });

    expect(records.some((record) => record.kind === "subtool")).toBe(false);
  });
});
