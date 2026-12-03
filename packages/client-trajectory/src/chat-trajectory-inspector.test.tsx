import type {
  RequestUsageView,
  SourcedContextFacts,
  SourcedContextView,
  ToolCallView,
  UsageSummary,
} from "@durable-agents/contracts";
import { fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatTrajectoryInspector, type TrajectorySelection } from "./chat-trajectory-inspector.tsx";
import {
  trajectoryRecords,
  type ResolvedRequest,
  type TrajectoryRecord,
} from "@durable-agents/client-transcript";

const record = (overrides: Partial<TrajectoryRecord> = {}): TrajectoryRecord => ({
  recordId: "r1",
  entryId: "e1",
  index: 1,
  kind: "message",
  itemKind: "reply",
  turn: 1,
  step: 2,
  group: "message",
  preview: "the answer",
  inputDetail: null,
  outputDetail: "the answer",
  thinkingDetail: null,
  facts: { ranMs: null, steps: null, inputTokens: null, outputTokens: null },
  ...overrides,
});

const usage: RequestUsageView = {
  input: 100,
  output: 40,
  cacheRead: 30,
  cacheWrite: 10,
  reasoning: 5,
  totalTokens: 140,
  cost: 0.25,
  costFromProvider: true,
};

/** A request with only its required facts recorded; every optional fact is absent. */
const bareRequest = (overrides: Partial<ResolvedRequest> = {}): ResolvedRequest => ({
  index: 2,
  id: "request:e1:0",
  entryId: "e1",
  messageIndex: 0,
  turnIndex: 1,
  startedAt: 1_700_000_000_000,
  stopReason: "stop",
  ...overrides,
});

const request = (overrides: Partial<ResolvedRequest> = {}): ResolvedRequest => ({
  ...bareRequest(),
  durationMs: 1_234,
  provider: "openrouter",
  model: "mock-1",
  responseModel: "mock-1-2026",
  thinkingLevel: "high",
  providerThinkingLevel: "high",
  maxTokens: 8_192,
  usage,
  ...overrides,
});

const shellTool: ToolCallView = {
  id: "call-1",
  name: "shell_run",
  rowState: "ok",
  input: '{"command":"ls"}',
  output: "a\nb",
};

/**
 * One assistant entry derived through the real trajectory model. The transcript layout
 * splits it into a thinking row, a tool row and the reply row — all on entry `e1` and
 * all carrying the same request — which is the shape the inspector's cross-seat rows
 * and the assistant-cell Preview read.
 */
const assistantRecords = (input: {
  text?: string;
  /** Defaults to a recorded thinking block; pass `""` for an entry without one. */
  thinking?: string;
  withTool?: boolean;
}): TrajectoryRecord[] =>
  trajectoryRecords({
    entries: [
      { id: "u1", kind: "pi.user", text: "build it" },
      {
        id: "e1",
        kind: "pi.assistant",
        text: input.text ?? "the answer",
        thinking: input.thinking ?? "weigh the options",
        ...(input.withTool === false ? {} : { tools: [shellTool] }),
      },
    ],
    requests: [request()],
  });

/** The one record of a kind the fixtures above produced. */
const recordByKind = (
  records: readonly TrajectoryRecord[],
  kind: TrajectoryRecord["kind"],
  itemKind?: string,
): TrajectoryRecord => {
  const found = records.find(
    (candidate) =>
      candidate.kind === kind && (itemKind === undefined || candidate.itemKind === itemKind),
  );
  if (found === undefined) throw new Error(`fixture carries no ${kind} record`);
  return found;
};

/** A committed compaction checkpoint paired with its recorded attempt bounds. */
const committedCompactionRecords = (): TrajectoryRecord[] =>
  trajectoryRecords({
    entries: [
      { id: "u1", kind: "pi.user", text: "build it" },
      {
        id: "c1",
        kind: "pi.compaction",
        text: "",
        compaction: { manual: false, summary: "the summary" },
      },
    ],
    compactionRequests: [
      {
        id: "attempt-1",
        status: "complete",
        blocking: false,
        checkpointEntryId: "c1",
        summary: "the summary",
        startedAt: 1_700_000_000_000,
        completedAt: 1_700_000_001_500,
      },
    ],
  });

/** A live compaction attempt with only its recorded start instant. */
const runningCompactionRecord = (): TrajectoryRecord =>
  recordByKind(
    trajectoryRecords({
      entries: [{ id: "u1", kind: "pi.user", text: "build it" }],
      compactionRequests: [
        {
          id: "attempt-live",
          status: "running",
          blocking: true,
          startedAt: 1_700_000_000_000,
        },
      ],
    }),
    "compacted",
  );

const renderInspector = (
  selection: TrajectorySelection,
  sessionUsage: UsageSummary | null = null,
  options: {
    records?: readonly TrajectoryRecord[] | undefined;
    onSelectRecord?: ((recordId: string) => void) | undefined;
  } = {},
) => {
  const onClose = vi.fn();
  const onSelectRequest = vi.fn();
  render(
    <ChatTrajectoryInspector
      selection={selection}
      sessionUsage={sessionUsage}
      {...(options.records === undefined ? {} : { records: options.records })}
      {...(options.onSelectRecord === undefined ? {} : { onSelectRecord: options.onSelectRecord })}
      onClose={onClose}
      onSelectRequest={onSelectRequest}
    />,
  );
  const inspector = () => document.querySelector("[data-trajectory-inspector]") as HTMLElement;
  const tabNames = () =>
    within(inspector())
      .getAllByRole("tab")
      .map((tab) => tab.textContent);
  const open = (name: string) => {
    fireEvent.click(within(inspector()).getByRole("tab", { name }));
    return within(inspector()).getByRole("tabpanel").textContent ?? "";
  };
  return { onClose, onSelectRequest, inspector, tabNames, open };
};

describe("ChatTrajectoryInspector attributed source", () => {
  const noticeRecord = (context: SourcedContextView) =>
    recordByKind(
      trajectoryRecords({
        entries: [
          {
            id: "notice",
            kind: "pi.user",
            text: "  Exact model body\n\nkept.  ",
            context: { ...context, form: context.source === "agent" ? "relay" : "notice" },
          },
        ],
      }),
      "context",
    );
  const cases: { facts: SourcedContextFacts; label: string; fields: Record<string, string> }[] = [
    {
      facts: {
        kind: "job",
        jobId: "job-42",
        jobKind: "shell",
        label: "build",
        status: "failed",
        exitCode: 2,
        detail: "compiler failed",
      },
      label: "Background job",
      fields: {
        "Job ID": "job-42",
        "Job kind": "shell",
        Label: "build",
        Status: "failed",
        "Exit code": "2",
        Detail: "compiler failed",
      },
    },
    {
      facts: {
        kind: "subagent",
        senderSessionId: "child-42",
        senderLabel: "reviewer",
        summary: "Review ended",
        stopReason: "aborted",
        interruptReason: "Reader stopped the run",
      },
      label: "Subagent settlement",
      fields: {
        "Sender session": "child-42",
        "Sender label": "reviewer",
        Summary: "Review ended",
        "Stop reason": "aborted",
        "Interrupt reason": "Reader stopped the run",
      },
    },
    {
      facts: { kind: "agent", senderSessionId: "sender-42", senderLabel: "inspector" },
      label: "Agent message",
      fields: { "Sender session": "sender-42", "Sender label": "inspector" },
    },
    {
      facts: { kind: "schedule", taskId: "task-42", occurrenceAt: "2026-11-16T19:00:00Z" },
      label: "Schedule delivery",
      fields: { "Task ID": "task-42", Occurrence: "2026-11-16T19:00:00Z" },
    },
  ];

  it.each(cases)(
    "names $label facts and discloses the recorded JSON",
    ({ facts, label, fields }) => {
      const context = { source: facts.kind, producer: "host", timestamp: 123, sourceFacts: facts };
      const { inspector, open, tabNames } = renderInspector({
        kind: "record",
        record: noticeRecord(context),
      });
      expect(tabNames()).toEqual(["Summary", "Preview", "Raw", "Source"]);
      expect(open("Summary")).toContain(`Source${label}`);
      expect(within(inspector()).queryByRole("button", { name: "User" })).toBeNull();
      expect(open("Raw")).toBe("  Exact model body\n\nkept.  ");
      fireEvent.click(within(inspector()).getByRole("tab", { name: "Source" }));
      const pane = within(inspector()).getByRole("tabpanel");
      for (const [name, value] of Object.entries(fields)) {
        const term = within(pane).getByText(name, { selector: "dt" });
        expect(term.nextElementSibling?.textContent).toBe(value);
      }
      expect(within(pane).queryByRole("tree")).toBeNull();
      const disclosure = within(pane).getByRole("button", { name: "Recorded source JSON" });
      expect(disclosure.getAttribute("aria-expanded")).toBe("false");
      fireEvent.keyDown(disclosure, { key: "Enter" });
      expect(disclosure.getAttribute("aria-expanded")).toBe("true");
      const tree = within(pane).getByRole("tree", { name: "Message source JSON" });
      expect(tree.textContent).toContain("sourceFacts");
      expect(tree.textContent).toContain(facts.kind);
    },
  );

  it("bounds Unicode field values without changing the raw source", () => {
    const label = `  build\n\t${"😀".repeat(200)} original-tail`;
    const { inspector, open } = renderInspector({
      kind: "record",
      record: noticeRecord({
        source: "job",
        producer: "host",
        timestamp: 123,
        sourceFacts: {
          kind: "job",
          jobId: "job-42",
          jobKind: "shell",
          label,
          status: "completed",
        },
      }),
    });
    open("Source");
    const term = within(inspector()).getByText("Label", { selector: "dt" });
    const value = term.nextElementSibling?.textContent ?? "";
    expect(Array.from(value)).toHaveLength(160);
    expect(value).toMatch(/^build 😀/u);
    expect(value).not.toContain("\n");
    expect(value).not.toContain("original-tail");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Recorded source JSON" }));
    expect(
      within(inspector()).getByRole("tree", { name: "Message source JSON" }).textContent,
    ).toContain("original-tail");
  });

  it.each([
    { source: "subagent", producer: "host", timestamp: 123 },
    {
      source: "job",
      producer: "host",
      timestamp: 123,
      sourceFacts: { kind: "agent", senderSessionId: "sender-42" },
    },
    { source: "future-source", producer: "host", timestamp: 123 },
  ] satisfies SourcedContextView[])(
    "keeps old or mismatched $source metadata raw only",
    (context) => {
      const { inspector, open } = renderInspector({
        kind: "record",
        record: noticeRecord(context),
      });
      expect(open("Summary")).not.toContain("SourceUser");
      open("Source");
      const pane = within(inspector()).getByRole("tabpanel");
      expect(within(pane).queryAllByRole("term")).toHaveLength(0);
      expect(within(pane).queryByRole("button", { name: "Recorded source JSON" })).toBeNull();
      expect(within(pane).getByRole("tree", { name: "Message source JSON" }).textContent).toContain(
        context.source,
      );
    },
  );
});

describe("ChatTrajectoryInspector per-kind tabs", () => {
  it("gives a tool record upstream's Payload/Result/Schema/Timing set", () => {
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        durationMs: 41,
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        group: "step",
      }),
    });

    expect(tabNames()).toEqual(["Summary", "Payload", "Result", "Schema", "Timing"]);
    // The JSON payload is upstream's named syntax tree; the plain-text result is the <pre>.
    expect(open("Payload")).toContain("command");
    expect(within(inspector()).getByRole("tree", { name: "Payload JSON" })).toBeTruthy();
    expect(open("Result")).toContain("a\nb");
    expect(within(inspector()).queryByRole("tree")).toBeNull();
    expect(open("Schema")).toContain("Schema unavailable");
    const timing = open("Timing");
    expect(timing).toContain("Duration41 ms");
    expect(timing).toContain("Timing sourceTool result");
    // A tool cell carries no request clock: the assistant timing rows are not invented.
    expect(timing).not.toContain("TTFT");
    expect(timing).not.toContain("Retries");
  });

  it("renders the retained tool declaration as upstream's Schema cell", () => {
    const { inspector, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        group: "step",
        toolSchema: {
          name: "shell_run",
          description: "Run a shell command.",
          parameters: {
            type: "object",
            properties: { command: { type: "string" } },
            required: ["command"],
          },
        },
      }),
    });

    const schema = open("Schema");
    expect(schema).toContain("shell_run");
    expect(schema).toContain("Run a shell command.");
    expect(schema).toContain("Parameters");
    const parameters = within(inspector()).getByRole("tree", {
      name: "shell_run parameters JSON",
    });
    expect(parameters.textContent).toContain("command");
    expect(parameters.textContent).toContain("string");

    // The Summary's Schema section draws the same cell in its compact preview.
    expect(open("Summary")).toContain("Run a shell command.");
    expect(
      within(inspector()).getByRole("tree", { name: "shell_run parameters JSON" }),
    ).toBeTruthy();
  });

  it("states upstream's absent states for a schema that kept no parameters", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        durationMs: 41,
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        group: "step",
        toolSchema: { name: "shell_run", description: "Run a shell command." },
      }),
    });

    expect(open("Schema")).toContain("Tool parameters were not recorded");
  });

  it("keeps the Timing pane to upstream's Started/Duration/source rows with no Turn row", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        durationMs: 41,
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        group: "step",
        facts: { ranMs: 9_000, steps: 3, inputTokens: 1_200, outputTokens: 300 },
        timing: { startedAt: 1_700_000_000_000, durationMs: 41 },
      }),
    });

    const timing = open("Timing");
    expect(timing).not.toContain("Turn");
    expect(timing).toContain("Started");
    expect(timing).toContain("Duration41 ms");
    expect(timing).toContain("Timing sourceTool result");
  });

  it("gives a compacted record Summary and Raw Output, and no tool tabs", () => {
    const { tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "compacted",
        itemKind: "compacted",
        preview: "",
        outputDetail: "the summary",
        request: { id: "entry:e1", status: "complete", blocking: false },
      }),
    });

    expect(tabNames()).toEqual(["Summary", "Raw Output"]);
    expect(open("Raw Output")).toContain("the summary");
  });

  it("shows Pi's scheduled retry and prior error for a live compaction", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({
        kind: "compacted",
        itemKind: "compacted",
        request: {
          id: "live:task-1",
          status: "running",
          blocking: false,
          attempt: 2,
          retry: { at: 1_700_000_000_000, error: "summarizer timed out" },
        },
      }),
    });

    expect(open("Summary")).toContain("Retry at");
    expect(open("Summary")).toContain("Previous errorsummarizer timed out");
  });

  it("keeps a message's Think tab only when the entry recorded thinking", () => {
    const withThinking = renderInspector({
      kind: "record",
      record: record({ thinkingDetail: "weigh the options" }),
    });
    expect(withThinking.tabNames()).toEqual(["Summary", "Preview", "Raw", "Think"]);
    expect(withThinking.open("Think")).toContain("weigh the options");

    document.body.innerHTML = "";
    const withoutThinking = renderInspector({ kind: "record", record: record() });
    expect(withoutThinking.tabNames()).toEqual(["Summary", "Preview", "Raw"]);
  });

  it("gives a user record Summary/Preview/Raw/Source with upstream's source, status and duration rows", () => {
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "user",
        itemKind: "user",
        inputDetail: "build it",
        outputDetail: null,
      }),
    });

    expect(tabNames()).toEqual(["Summary", "Preview", "Raw", "Source"]);
    const summary = open("Summary");
    expect(summary).toContain("SourceUser");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Duration0 ms");
    // The dead Timing section upstream never draws on a markdown record is not ported.
    expect(summary).not.toContain("Timing");

    // The Source row opens the Source pane: the committed `pi.user` source object,
    // rendered as upstream's named message-source tree.
    fireEvent.click(within(inspector()).getByRole("button", { name: "User" }));
    const sourceTree = within(inspector()).getByRole("tree", { name: "Message source JSON" });
    expect(sourceTree.textContent).toContain("kind");
    expect(sourceTree.textContent).toContain("user");

    expect(open("Raw")).toContain("build it");
    expect(open("Preview")).toContain("build it");
  });

  it("states Pending for the live partial message and Failed for an interrupted one", () => {
    const live = renderInspector({
      kind: "record",
      record: record({ partial: true }),
    });
    expect(live.open("Summary")).toContain("StatusPending");

    document.body.innerHTML = "";
    const stopped = renderInspector({
      kind: "record",
      record: record({ interrupted: true }),
    });
    expect(stopped.open("Summary")).toContain("StatusFailed");

    document.body.innerHTML = "";
    const answer = renderInspector({ kind: "record", record: record() });
    expect(answer.open("Summary")).toContain("StatusCompleted");
  });

  it("states Failed on a terminal error cell and shows the error's own words", () => {
    // A failed/stopped run is an error cell: the summary names the state and the body
    // keeps the recorded error text (no "unknown" dead end).
    const failed = renderInspector({
      kind: "record",
      record: record({
        kind: "error",
        itemKind: "error: provider refused",
        preview: "provider refused",
        outputDetail: "provider refused",
      }),
    });

    expect(failed.open("Summary")).toContain("StatusFailed");
    expect(document.body.textContent).toContain("provider refused");
  });

  it("gives the local system notice a single Summary pane (no prompt snapshot producer)", () => {
    const { tabNames } = renderInspector({
      kind: "record",
      record: record({ kind: "system", itemKind: "system", preview: "notice" }),
    });

    expect(tabNames()).toEqual(["Summary"]);
  });

  it("shows System Prompt and Tools tabs on its initial system row", () => {
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:initial",
        preview: "Initial System Prompt",
        prompt: {
          sections: [{ key: "workspace-instructions", text: "Use the selected workspace." }],
          toolDeclarationCount: 8,
          tools: [
            {
              name: "read",
              description: "Read a file from the selected workspace.",
              parameters: {
                type: "object",
                properties: { path: { type: "string" } },
                required: ["path"],
              },
            },
          ],
        },
      }),
    });

    expect(tabNames()).toEqual(["System Prompt", "Tools"]);
    expect(open("System Prompt")).toContain("Use the selected workspace.");
    expect(open("Tools")).toContain("read");
    expect(open("Tools")).toContain("Read a file from the selected workspace.");
    // Upstream's per-tool parameters tree, named "{name} parameters JSON".
    const parameters = within(inspector()).getByRole("tree", { name: "read parameters JSON" });
    expect(parameters.textContent).toContain("path");
    expect(parameters.textContent).toContain("string");
    expect(inspector().textContent).not.toContain("tool declarations (8)");
  });

  it("renders the System Prompt tab as the joined whole prompt, not a section list", () => {
    const { open, inspector } = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:initial",
        preview: "Initial System Prompt",
        prompt: {
          sections: [
            { key: "identity", text: "You are an agent." },
            { key: "persona", text: "You are a coding agent." },
          ],
          toolDeclarationCount: 0,
          tools: [],
        },
      }),
    });

    const panel = open("System Prompt");
    expect(panel).toContain("You are an agent.");
    expect(panel).toContain("You are a coding agent.");
    expect(document.querySelectorAll("#trajectory-detail-panel details")).toHaveLength(0);
    expect(inspector().textContent).not.toContain("identity");
  });

  it("puts Diff first on an updated system row and shows only the changed section", () => {
    const previousPrompt = {
      sections: [{ key: "identity", text: "You are an agent." }],
      toolDeclarationCount: 1,
      tools: [{ name: "read", description: "Read a file" }],
    };
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:updated",
        preview: "System Prompt Updated",
        prompt: {
          sections: [{ key: "identity", text: "You are a coding agent." }],
          toolDeclarationCount: 1,
          tools: [{ name: "read", description: "Read a file" }],
        },
        previousPrompt,
      }),
    });

    expect(tabNames()).toEqual(["Diff", "System Prompt", "Tools"]);
    const diff = open("Diff");
    expect(diff).toContain("System Prompt");
    expect(diff).not.toContain("Tools");
    expect(diff).toContain("You are an agent.");
    expect(diff).toContain("You are a coding agent.");
    const added = inspector().querySelectorAll('[data-diff-kind="added"]');
    const removed = inspector().querySelectorAll('[data-diff-kind="removed"]');
    expect(removed).toHaveLength(1);
    expect(added).toHaveLength(1);
    expect(removed[0]?.textContent).toBe("-You are an agent.\n");
    expect(added[0]?.textContent).toBe("+You are a coding agent.\n");
  });

  it("diffs the tool declarations as their own section when only tools changed", () => {
    const sections = [{ key: "identity", text: "You are an agent." }];
    const { open } = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:updated",
        preview: "Tools Updated",
        prompt: {
          sections,
          toolDeclarationCount: 2,
          tools: [
            { name: "read", description: "Read a file" },
            { name: "write", description: "Write a file" },
          ],
        },
        previousPrompt: {
          sections,
          toolDeclarationCount: 1,
          tools: [{ name: "read", description: "Read a file" }],
        },
      }),
    });

    const diff = open("Diff");
    expect(diff).toContain("Tools");
    expect(diff).not.toContain("System Prompt");
    expect(diff).toContain('"write"');
    expect(diff).toContain("Write a file");
  });

  it("states upstream empty states for absent tool declarations and an empty prompt", () => {
    const noTools = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:initial",
        preview: "Initial System Prompt",
        prompt: {
          sections: [{ key: "identity", text: "You are an agent." }],
          toolDeclarationCount: 3,
        },
      }),
    });
    expect(noTools.open("Tools")).toContain("Tool declaration details were not recorded");

    document.body.innerHTML = "";
    const emptyTools = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:initial",
        preview: "Initial System Prompt",
        prompt: { sections: [], toolDeclarationCount: 0, tools: [] },
      }),
    });
    expect(emptyTools.open("System Prompt")).toContain("No system prompt in this request");
    expect(emptyTools.open("Tools")).toContain("No tools in this request");
  });

  it("renders a sourced context record like upstream: the content, its source and no accordion", () => {
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "context",
        itemKind: "context",
        preview: "Agent instructions baseline · 1 file",
        inputDetail:
          "Agent instructions baseline · 1 file\n· loaded AGENTS.md\n\nUse the workspace.",
        context: {
          source: "agent-instructions",
          producer: "workspace",
          timestamp: 1_700_000_000_000,
          form: "instructions",
          baseline: true,
          changes: [{ action: "set", path: "AGENTS.md" }],
        },
      }),
    });

    expect(tabNames()).toEqual(["Summary", "Preview", "Raw", "Source"]);
    const summary = open("Summary");
    expect(summary).toContain("SourceAgent-instructions");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Duration0 ms");
    // Upstream shows the content in the summary's Preview section; there is no disclosure.
    expect(summary).toContain("Use the workspace.");
    expect(summary).not.toContain("Timing");
    expect(inspector().querySelector("details")).toBeNull();

    // The Source row opens the recorded source facts as upstream's MessageSource tree.
    fireEvent.click(within(inspector()).getByRole("button", { name: "Agent-instructions" }));
    const source = within(inspector()).getByRole("tree", { name: "Message source JSON" });
    expect(source.textContent).toContain("source");
    expect(source.textContent).toContain("agent-instructions");
    expect(source.textContent).toContain("producer");
    expect(source.textContent).toContain("workspace");
  });

  it("gives an unknown row only the payload/result panes it can answer", () => {
    const { tabNames } = renderInspector({
      kind: "record",
      record: record({
        kind: "unknown",
        itemKind: "command:compact:failed",
        preview: "Compaction failed",
        outputDetail: "refused",
      }),
    });

    expect(tabNames()).toEqual(["Summary", "Result"]);
  });

  it("states the kind and location in the header and closes from its × button", () => {
    const { inspector, onClose } = renderInspector({
      kind: "record",
      record: record({ kind: "tool", itemKind: "tool", group: "step", step: 2 }),
    });

    expect(inspector().querySelector("header")?.textContent).toContain("TOOL");
    expect(inspector().textContent).toContain("Turn 1 · Step 2");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Close details" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ChatTrajectoryInspector request seat", () => {
  it("keeps prompt sections hidden until the prompt card is expanded", () => {
    const { inspector } = renderInspector({
      kind: "request",
      request: request({
        prompt: {
          sections: [{ key: "workspace", text: "root guidance" }],
          toolDeclarationCount: 4,
        },
      }),
    });
    const details = inspector().querySelector("details");

    expect(details?.open).toBe(false);
    expect(details?.querySelector("summary")?.textContent).toContain("Prompt sections (1)");
    expect(details?.querySelectorAll("details")[0]?.open).toBe(false);
  });

  it("opens a request with Summary/Options/Usage/Timing from the host projection", () => {
    const { tabNames, open, inspector } = renderInspector({ kind: "request", request: request() });

    expect(tabNames()).toEqual(["Summary", "Options", "Usage", "Timing"]);
    expect(inspector().textContent).toContain("Request #2");
    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Provideropenrouter");
    const options = open("Options");
    expect(options).toContain("Modelmock-1");
    expect(options).toContain("Reasoning efforthigh");
    expect(options).toContain("Provider levelhigh");
    expect(options).toContain("Max tokens8,192 tok");
  });

  it("states the request options in the contract's order", () => {
    const { open } = renderInspector({ kind: "request", request: request() });

    const options = open("Options");
    const positions = [
      "Provider",
      "Model",
      "Response model",
      "Reasoning effort",
      "Provider level",
      "Max tokens",
    ].map((label) => options.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((left, right) => left - right)).toEqual(positions);
  });

  it("hides the response model when it equals the requested model", () => {
    const { open } = renderInspector({
      kind: "request",
      request: request({ responseModel: "mock-1" }),
    });

    expect(open("Options")).not.toContain("Response model");
  });

  it("opens the options pane from the two observed options alone", () => {
    const { tabNames, open } = renderInspector({
      kind: "request",
      request: bareRequest({ thinkingLevel: "low", maxTokens: 4_096 }),
    });

    expect(tabNames()).toEqual(["Summary", "Options", "Usage", "Timing"]);
    const options = open("Options");
    expect(options).toContain("Reasoning effortlow");
    expect(options).toContain("Max tokens4,096 tok");
  });

  it("renders the usage groups: this request and the session's own cumulative totals", () => {
    const { open } = renderInspector(
      { kind: "request", request: request() },
      {
        input: 900,
        output: 300,
        cacheRead: 400,
        cacheWrite: 50,
        reasoning: 20,
        cost: 1.5,
        costFromProvider: true,
      },
    );

    const usageText = open("Usage");
    expect(usageText).toContain("This request");
    expect(usageText).toContain("Session cumulative");
    // This request: input 100 + cacheRead 30 + cacheWrite 10, then $0.25 recorded cost.
    expect(usageText).toContain("Input140 tok");
    expect(usageText).toContain("Cached30 tok");
    expect(usageText).toContain("Cache created10 tok");
    expect(usageText).toContain("Output40 tok");
    expect(usageText).toContain("Reasoning5 tok");
    expect(usageText).toContain("Content35 tok");
    expect(usageText).toContain("Cost$0.25");
    // Session cumulative is the host's session ledger, never a sum of requests.
    expect(usageText).toContain("Input900 tok");
    expect(usageText).toContain("Cache read400 tok");
    expect(usageText).toContain("Cache write50 tok");
    expect(usageText).toContain("Output300 tok");
    expect(usageText).toContain("Reasoning20 tok");
    expect(usageText).toContain("Cost$1.50");
  });

  it("marks a catalog-estimate cost in both usage groups instead of billed spend", () => {
    // `pi-ai` leaves `totalFromProvider` false when a total is only its catalog
    // estimate; the request row and the session cumulative row both say so.
    const { open } = renderInspector(
      { kind: "request", request: request({ usage: { ...usage, costFromProvider: false } }) },
      {
        input: 900,
        output: 300,
        cost: 1.5,
        costFromProvider: false,
      },
    );

    const usageText = open("Usage");
    expect(usageText).toContain("Cost (estimated)~$0.25");
    expect(usageText).toContain("Cost (estimated)~$1.50");
  });

  it("states no cache rows for a ledger that recorded no cache counters", () => {
    const { open } = renderInspector(
      { kind: "request", request: request() },
      {
        input: 900,
        output: 300,
        cost: 1.5,
        costFromProvider: true,
      },
    );

    const usageText = open("Usage");
    expect(usageText).toContain("Session cumulative");
    expect(usageText).not.toContain("Cache read");
    expect(usageText).not.toContain("Cache write");
    // The request's own optional cache counters are still stated (they are recorded).
    expect(usageText).toContain("Cached30 tok");
    expect(usageText).toContain("Cost$0.25");
  });

  it("states absent usage and absent options instead of zeroing them", () => {
    const { tabNames, open } = renderInspector({ kind: "request", request: bareRequest() });

    expect(tabNames()).toEqual(["Summary", "Usage", "Timing"]);
    expect(open("Usage")).toContain("Usage not reported");
  });

  it("renders the request timing rows with the started toggle and the total duration", () => {
    const { open } = renderInspector({ kind: "request", request: request() });

    const timing = open("Timing");
    expect(timing).toContain("Started");
    expect(timing).toContain("Total duration1.23 s");
    expect(timing).toContain("Timing sourceSession timestamps");
    const toggle = document.querySelector("[data-trajectory-inspector] header") as HTMLElement;
    expect(toggle).toBeInstanceOf(HTMLElement);
  });

  it("renders the recorded host request clock: TTFT, generation and throughput", () => {
    const { open } = renderInspector({
      kind: "request",
      request: request({ ttftMs: 250, generationMs: 2_000 }),
    });

    const timing = open("Timing");
    expect(timing).toContain("TTFT250 ms");
    expect(timing).toContain("Generation2.00 s");
    // The request's recorded 40 output tokens over its two-second generation window.
    expect(timing).toContain("Throughput20.0 tok/s");
    expect(timing).toContain("Timing sourceHost request clock");
    expect(timing).toContain("RetriesNot recorded");
  });

  it("states absent TTFT and generation as not recorded, never as a zero duration", () => {
    const { open } = renderInspector({ kind: "request", request: request() });

    const timing = open("Timing");
    expect(timing).toContain("TTFTNot recorded");
    expect(timing).toContain("GenerationNot recorded");
    expect(timing).toContain("ThroughputNot recorded");
    expect(timing).not.toContain("TTFT0 ms");
    expect(timing).not.toContain("Generation0 ms");
  });

  it("states absent usage on the throughput row instead of a fabricated rate", () => {
    const { open } = renderInspector({
      kind: "request",
      request: bareRequest({ ttftMs: 250, generationMs: 2_000 }),
    });

    const timing = open("Timing");
    expect(timing).toContain("ThroughputUsage not recorded");
    expect(timing).not.toContain("tok/s");
  });

  it("states a too-short generation window instead of dividing by zero", () => {
    const { open } = renderInspector({
      kind: "request",
      request: request({ generationMs: 0 }),
    });

    const timing = open("Timing");
    expect(timing).toContain("Generation0 ms");
    expect(timing).toContain("ThroughputDuration too short");
    expect(timing).not.toContain("tok/s");
  });

  it("toggles the started clock between local time and Unix seconds", () => {
    const { open } = renderInspector({ kind: "request", request: request() });
    open("Timing");
    const started = [...document.querySelectorAll("[data-trajectory-inspector] button")].find(
      (button) => button.getAttribute("title")?.includes("Unix") === true,
    );
    expect(started?.textContent).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);
    fireEvent.click(started as HTMLElement);
    expect(started?.textContent).toBe("1700000000.000");
  });
});

describe("ChatTrajectoryInspector assistant timing", () => {
  it("names the recorded request as the message's source and opens its seat", () => {
    const { inspector, onSelectRequest, open } = renderInspector({
      kind: "record",
      record: record({ requests: [request()] }),
    });

    const summary = open("Summary");
    expect(summary).toContain("SourceRequest #2");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Tokens40 tok");
    expect(summary).toContain("Request Timing");

    fireEvent.click(within(inspector()).getByRole("button", { name: "Request #2" }));
    expect(onSelectRequest).toHaveBeenCalledWith("request:e1:0");

    // Upstream's Request Timing section opens the request seat's Timing tab.
    fireEvent.click(within(inspector()).getByRole("button", { name: "Request Timing" }));
    expect(onSelectRequest).toHaveBeenCalledTimes(2);
  });

  it("renders the host request clock for a message record that carries a request", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({
        requests: [request({ ttftMs: 250, generationMs: 2_000 })],
        facts: { ranMs: 9_000, steps: 3, inputTokens: 1_200, outputTokens: 300 },
      }),
    });

    const summary = open("Summary");
    expect(summary).toContain("Total duration1.23 s");
    expect(summary).toContain("TTFT250 ms");
    expect(summary).toContain("Generation2.00 s");
    expect(summary).toContain("Throughput20.0 tok/s");
    expect(summary).toContain("Timing sourceHost request clock");
    expect(summary).toContain("RetriesNot recorded");
    // The Turn totals are the ledger's and the timeline's; the Timing pane has no Turn row.
    expect(summary).not.toContain("Turn");
  });

  it("keeps the message timestamp attribution when the host recorded no request clock", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({ requests: [request()] }),
    });

    const summary = open("Summary");
    expect(summary).toContain("Timing sourceAssistant message timestamps");
    expect(summary).toContain("TTFTNot recorded");
    expect(summary).toContain("GenerationNot recorded");
    expect(summary).toContain("RetriesNot recorded");
  });
});

describe("ChatTrajectoryInspector resize", () => {
  it("keeps the documented 320-720 bounds and steps by 16", () => {
    const { inspector } = renderInspector({ kind: "record", record: record() });
    const handle = within(inspector()).getByRole("separator", { name: "Resize event details" });

    expect(handle.getAttribute("aria-valuenow")).toBe("320");
    expect(handle.getAttribute("aria-valuemax")).toBe("720");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle.getAttribute("aria-valuenow")).toBe("336");
    for (let step = 0; step < 40; step += 1) fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle.getAttribute("aria-valuenow")).toBe("720");
    for (let step = 0; step < 40; step += 1) fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(handle.getAttribute("aria-valuenow")).toBe("320");
  });

  it("hands the width back to the stylesheet default on a double click", () => {
    const { inspector } = renderInspector({ kind: "record", record: record() });
    const handle = within(inspector()).getByRole("separator", { name: "Resize event details" });

    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(inspector().style.width).toBe("336px");
    fireEvent.doubleClick(handle);
    expect(inspector().style.width).toBe("");
  });
});

describe("ChatTrajectoryInspector cross-seat hierarchy", () => {
  it("links a tool record to the assistant message that carries its call", () => {
    const records = assistantRecords({});
    const tool = recordByKind(records, "tool");
    const reply = recordByKind(records, "message", "reply");
    const onSelectRecord = vi.fn();
    const { inspector, open } = renderInspector({ kind: "record", record: tool }, null, {
      records,
      onSelectRecord,
    });

    expect(open("Summary")).toContain("HierarchyAssistant Message");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Assistant Message" }));
    expect(onSelectRecord).toHaveBeenCalledWith(reply.recordId);
  });

  it("omits the hierarchy row when the inspector has no record list", () => {
    const records = assistantRecords({});
    const { open } = renderInspector({ kind: "record", record: recordByKind(records, "tool") });

    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).not.toContain("Hierarchy");
  });

  it("keeps the hierarchy value static when no record seat is wired", () => {
    const records = assistantRecords({});
    const { inspector, open } = renderInspector(
      { kind: "record", record: recordByKind(records, "tool") },
      null,
      { records },
    );

    expect(open("Summary")).toContain("HierarchyAssistant Message");
    expect(within(inspector()).queryByRole("button", { name: "Assistant Message" })).toBeNull();
  });
});

/**
 * A committed `codemode` call whose result details carry three nested calls, derived
 * through the real trajectory model: the same records the inspector receives.
 */
const codemodeSubtoolRecords = (): TrajectoryRecord[] =>
  trajectoryRecords({
    entries: [
      { id: "u1", kind: "pi.user", text: "run it" },
      {
        id: "e1",
        kind: "pi.assistant",
        text: "running the script",
        tools: [
          {
            id: "call-code",
            name: "codemode",
            rowState: "ok",
            input: JSON.stringify({ code: "return 1" }),
            output: "1",
            details: {
              calls: [
                { id: 1, name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
                {
                  id: 2,
                  name: "bash",
                  args: '{"command":"ls"}',
                  status: "error",
                  error: "exit 1",
                },
                { id: 3, name: "edit", args: "{}", status: "cancelled" },
              ],
            },
          },
        ],
      },
    ],
  });

const subtoolRecords = (): TrajectoryRecord[] =>
  codemodeSubtoolRecords().filter((candidate) => candidate.kind === "subtool");

describe("ChatTrajectoryInspector subtool cells", () => {
  it("opens a settled sub-call with its payload, duration and Parent Tool link", () => {
    const records = codemodeSubtoolRecords();
    const [okCall] = subtoolRecords();
    const parent = records.find(
      (candidate) => candidate.kind === "tool" && candidate.recordId === okCall?.parentRecordId,
    );
    const onSelectRecord = vi.fn();
    if (okCall === undefined) throw new Error("fixture carries no subtool record");

    const { inspector, tabNames, open } = renderInspector(
      { kind: "record", record: okCall },
      null,
      { records, onSelectRecord },
    );

    expect(okCall.toolName).toBe("read");
    expect(tabNames()).toEqual(["Summary", "Payload", "Result", "Schema", "Timing"]);
    const summary = open("Summary");
    expect(summary).toContain("HierarchyAssistant Message");
    expect(summary).toContain("Parent ToolTool");
    expect(summary).toContain("StatusCompleted");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Tool" }));
    expect(onSelectRecord).toHaveBeenCalledWith(parent?.recordId);
    expect(open("Payload")).toContain("a.ts");
    // The call records no result text; the pane states that rather than claiming none.
    expect(open("Result")).toContain("No result text recorded for a nested call");
    expect(open("Timing")).toContain("Duration12 ms");
  });

  it("states a failed sub-call's error in Result and its status as Failed", () => {
    const records = codemodeSubtoolRecords();
    const failed = subtoolRecords()[1];
    if (failed === undefined) throw new Error("fixture carries no failed subtool record");

    const { tabNames, open } = renderInspector({ kind: "record", record: failed }, null, {
      records,
    });

    expect(tabNames()).toEqual(["Summary", "Payload", "Result", "Schema", "Timing"]);
    expect(open("Summary")).toContain("StatusFailed");
    expect(open("Result")).toContain("exit 1");
  });

  it("reads a cancelled sub-call as Stopped", () => {
    const cancelled = subtoolRecords()[2];
    if (cancelled === undefined) throw new Error("fixture carries no cancelled subtool record");

    const { open } = renderInspector({ kind: "record", record: cancelled }, null, {
      records: codemodeSubtoolRecords(),
    });

    expect(open("Summary")).toContain("StatusStopped");
  });

  it("resolves the nested tool's own declaration for the Schema pane", () => {
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "run it" },
        {
          id: "e1",
          kind: "pi.assistant",
          text: "running the script",
          tools: [
            {
              id: "call-code",
              name: "codemode",
              rowState: "ok",
              input: JSON.stringify({ code: "return 1" }),
              output: "1",
              details: { calls: [{ id: 1, name: "read", args: '{"path":"a.ts"}', status: "ok" }] },
            },
          ],
        },
      ],
      requests: [
        {
          index: 1,
          id: "request:e1:0",
          entryId: "e1",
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
    const readCall = records.find((candidate) => candidate.kind === "subtool");
    if (readCall === undefined) throw new Error("fixture carries no subtool record");
    expect(readCall.toolSchema?.name).toBe("read");

    const { open } = renderInspector({ kind: "record", record: readCall }, null, { records });

    expect(open("Schema")).toContain("Read a file");
  });
});

describe("ChatTrajectoryInspector assistant cell", () => {
  it("renders the entry's thinking and tool-call rows inside the assistant Preview", () => {
    const records = assistantRecords({});
    const reply = recordByKind(records, "message", "reply");
    const tool = recordByKind(records, "tool");
    const onSelectRecord = vi.fn();
    const { inspector, open } = renderInspector({ kind: "record", record: reply }, null, {
      records,
      onSelectRecord,
    });

    const preview = open("Preview");
    expect(preview).toContain("Thinking");
    expect(preview).toContain("the answer");
    expect(preview).toContain("shell_run");
    // Upstream's thinking quote starts collapsed; the toggle opens it.
    expect(preview).not.toContain("weigh the options");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Thinking" }));
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("weigh the options");

    // Upstream's tool-call row opens the call's own record.
    fireEvent.click(within(inspector()).getByTitle("Open tool call summary"));
    expect(onSelectRecord).toHaveBeenCalledWith(tool.recordId);
  });

  it("shows the same cell content in the Summary's Preview section", () => {
    const records = assistantRecords({});
    const { inspector, open } = renderInspector(
      { kind: "record", record: recordByKind(records, "message", "reply") },
      null,
      { records },
    );

    const summary = open("Summary");
    expect(summary).toContain("Preview");
    expect(summary).toContain("Thinking");
    expect(summary).toContain("the answer");
    expect(summary).toContain("shell_run");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Thinking" }));
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("weigh the options");
  });

  it("renders a tool-call-only assistant row as upstream's cell of tool rows", () => {
    const records = assistantRecords({ text: "", thinking: "" });
    const toolCallOnly = recordByKind(records, "message", "tool-call-only");
    const { tabNames, open } = renderInspector({ kind: "record", record: toolCallOnly }, null, {
      records,
    });

    expect(tabNames()).toEqual(["Summary", "Preview", "Raw"]);
    const preview = open("Preview");
    expect(preview).toContain("shell_run");
    expect(preview).not.toContain("No content");
    // The cell holds no prose and no thinking; the Summary's Preview section states the
    // tool-call rows and no invented content.
    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("shell_run");
    expect(summary).not.toContain("No content");
    // DA's record granularity: the raw pane has no cell text to serialize.
    expect(open("Raw")).toContain("No content");
  });

  it("composes a thinking-only entry's cell from its thinking row", () => {
    const records = assistantRecords({ text: "", thinking: "weigh the options" });
    const thinking = recordByKind(records, "message", "thinking");
    const { inspector, open } = renderInspector({ kind: "record", record: thinking }, null, {
      records,
    });

    const preview = open("Preview");
    expect(preview).toContain("Thinking");
    expect(preview).toContain("shell_run");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Thinking" }));
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("weigh the options");
  });

  it("serializes the cell's thinking above the reply in the Raw pane", () => {
    const records = assistantRecords({});
    const { open } = renderInspector(
      { kind: "record", record: recordByKind(records, "message", "reply") },
      null,
      { records },
    );

    const raw = open("Raw");
    expect(raw).toContain("weigh the options\n\nthe answer");
    expect(raw).not.toContain("shell_run");
  });
});

describe("ChatTrajectoryInspector request summary parity", () => {
  it("renders the recorded provider, model, tool-call count and the Result link", () => {
    const records = assistantRecords({});
    const reply = recordByKind(records, "message", "reply");
    const onSelectRecord = vi.fn();
    const { inspector, open } = renderInspector({ kind: "request", request: request() }, null, {
      records,
      onSelectRecord,
    });

    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Provideropenrouter");
    expect(summary).toContain("Modelmock-1");
    expect(summary).toContain("Tool calls1");
    expect(summary).toContain("ResultAssistant Message");
    expect(summary).toContain("Stop reasonstop");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Assistant Message" }));
    expect(onSelectRecord).toHaveBeenCalledWith(reply.recordId);
  });

  it("opens the Options pane from the Summary's Options section", () => {
    const { inspector, open } = renderInspector({ kind: "request", request: request() });

    open("Summary");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Options" }));
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain(
      "Response modelmock-1-2026",
    );
    expect(
      within(inspector()).getByRole("tab", { name: "Options" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it("omits the tool-call and result rows the record list does not know", () => {
    const { open } = renderInspector({ kind: "request", request: request() });

    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).not.toContain("Tool calls");
    expect(summary).not.toContain("Result");
  });

  it("keeps the Options section off a request with no recorded options", () => {
    const { open } = renderInspector({ kind: "request", request: bareRequest() });

    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).not.toContain("Options");
  });
});

describe("ChatTrajectoryInspector compaction summary", () => {
  it("renders upstream's Status/Duration/Tokens rows and the committed summary", () => {
    const records = committedCompactionRecords();
    const { open } = renderInspector(
      { kind: "record", record: recordByKind(records, "compacted") },
      null,
      { records },
    );

    const summary = open("Summary");
    expect(summary).toContain("StatusCompleted");
    expect(summary).toContain("Duration1,500 ms");
    // Upstream renders a compaction cell's token count as its absent marker.
    expect(summary).toContain("Tokens—");
    expect(summary).toContain("the summary");
  });

  it("states a live attempt's absent elapsed time as a dash and its pending state", () => {
    const { open } = renderInspector({
      kind: "record",
      record: runningCompactionRecord(),
    });

    const summary = open("Summary");
    expect(summary).toContain("StatusPending");
    expect(summary).toContain("Duration—");
    expect(summary).toContain("Tokens—");
    // Upstream's Raw Output pane states the lifecycle cell text when no summary landed.
    expect(open("Raw Output")).toContain("Compacting context…");
  });

  it("states a committed checkpoint's completed state without a projected attempt", () => {
    const { open } = renderInspector({
      kind: "record",
      record: record({
        kind: "compacted",
        itemKind: "compacted",
        preview: "Context compacted",
        outputDetail: null,
      }),
    });

    expect(open("Summary")).toContain("StatusCompleted");
    expect(open("Raw Output")).toContain("Context compacted");
  });
});

describe("ChatTrajectoryInspector upstream header and pane affordances", () => {
  it("names the prompt change as the header location", () => {
    const { inspector } = renderInspector({
      kind: "record",
      record: record({
        kind: "system",
        itemKind: "system-prompt:updated",
        preview: "System Prompt Updated",
        prompt: {
          sections: [{ key: "identity", text: "You are an agent." }],
          toolDeclarationCount: 0,
        },
        previousPrompt: {
          sections: [{ key: "identity", text: "You are an agent." }],
          toolDeclarationCount: 0,
        },
      }),
    });

    const header = inspector().querySelector("header")?.textContent ?? "";
    expect(header).toContain("SYSTEM");
    expect(header).toContain("System Prompt Updated");
    expect(header).not.toContain("Turn 1 · Message");
  });

  it("renders a JSON payload as upstream's syntax tree and plain text as the payload pre", () => {
    const { inspector, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        inputDetail: '{"command":"ls"}',
        outputDetail: '{"ok":true}',
        group: "step",
      }),
    });

    expect(open("Payload")).toContain("command");
    expect(within(inspector()).getByRole("tree", { name: "Payload JSON" }).textContent).toContain(
      "command",
    );
    open("Result");
    expect(within(inspector()).getByRole("tree", { name: "Result JSON" }).textContent).toContain(
      "ok",
    );
    // The Summary's Payload/Result sections draw the same named trees.
    open("Summary");
    expect(within(inspector()).getByRole("tree", { name: "Payload JSON" })).toBeTruthy();

    document.body.innerHTML = "";
    const plain = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        inputDetail: "not json",
        outputDetail: "a\nb",
        group: "step",
      }),
    });
    const result = plain.open("Result");
    expect(result).toContain("a\nb");
    expect(within(plain.inspector()).queryByRole("tree")).toBeNull();
    expect(plain.inspector().querySelector("pre")?.textContent).toBe("a\nb");
  });

  it("gives a tool's Result tab the raw structured result above the rendered one", () => {
    const rawResult = {
      kind: "foreground",
      cwd: "/w",
      exitCode: 0,
      output: "a\nb",
      truncated: false,
      timedOut: false,
      sandbox: { mode: "workspace-write", denied: false, enforcement: "full" },
    };
    const { inspector, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "bash",
        rowState: "ok",
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        rawResult,
        group: "step",
      }),
    });

    const result = open("Result");
    // Upstream's two sections, Raw result first (`TrajectoryTable.tsx:3573-3593`).
    expect(result).toContain("Raw result");
    expect(result).toContain("Rendered result");
    expect(result.indexOf("Rendered result")).toBeGreaterThan(result.indexOf("Raw result"));
    expect(result).toContain("foreground");
    expect(result).toContain("a\nb");
    expect(within(inspector()).getByRole("tree", { name: "Result JSON" }).textContent).toContain(
      "foreground",
    );
    // The Summary keeps upstream's rendered-only Result preview.
    open("Summary");
    expect(within(inspector()).getByRole("tabpanel").textContent).not.toContain("Raw result");
  });

  it("keeps the Result tab for a raw result with no rendered text, and states each absence", () => {
    const { inspector, tabNames, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "bash",
        rowState: "ok",
        inputDetail: null,
        outputDetail: null,
        rawResult: 42,
        group: "step",
      }),
    });

    expect(tabNames()).toContain("Result");
    const result = open("Result");
    expect(result).toContain("Raw result");
    expect(result).toContain("42");
    expect(result).toContain("No result captured");
    // A primitive raw result keeps upstream's serialized pre, not a tree.
    expect(within(inspector()).queryByRole("tree")).toBeNull();
    expect(inspector().querySelector("pre")?.textContent).toBe("42");

    document.body.innerHTML = "";
    const absent = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "bash",
        rowState: "ok",
        inputDetail: null,
        outputDetail: "a\nb",
        group: "step",
      }),
    });
    expect(absent.open("Result")).toContain("No raw result recorded");
  });

  it("renders the tool record's recorded clock in the Timing pane", () => {
    const { inspector, open } = renderInspector({
      kind: "record",
      record: record({
        kind: "tool",
        itemKind: "tool",
        toolName: "shell_run",
        rowState: "ok",
        inputDetail: '{"command":"ls"}',
        outputDetail: "a\nb",
        group: "step",
        timing: { startedAt: 1_700_000_000_000, durationMs: 1_500 },
      }),
    });

    const timing = open("Timing");
    expect(timing).toContain("Duration1,500 ms");
    expect(timing).toContain("Timing sourceTool result");
    const started = [...inspector().querySelectorAll("button")].find(
      (button) => button.getAttribute("title") === "Show Unix timestamp",
    );
    expect(started?.textContent).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);
  });

  it("fades an overview section that has more content below the fold", () => {
    const scrollHeight = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(120);
    try {
      const { open } = renderInspector({
        kind: "record",
        record: record({ requests: [request()] }),
      });
      open("Summary");
      const regions = document.querySelectorAll("[data-summary-scroll-region]");
      expect(regions.length).toBeGreaterThan(0);
      expect(regions[0]?.hasAttribute("data-scroll-more")).toBe(true);
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it("does not fade a section whose preview fits", () => {
    const { open } = renderInspector({ kind: "record", record: record({ requests: [request()] }) });
    open("Summary");
    const regions = document.querySelectorAll("[data-summary-scroll-region]");
    expect(regions.length).toBeGreaterThan(0);
    expect(regions[0]?.hasAttribute("data-scroll-more")).toBe(false);
  });
});
