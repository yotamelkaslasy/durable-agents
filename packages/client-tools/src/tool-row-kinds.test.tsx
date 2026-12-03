import { describe, expect, it } from "vite-plus/test";
import {
  askTranscriptModel,
  decodedSizeCue,
  diffToHunks,
  imageCardMeta,
  isPlanTool,
  LEGACY_PLAN_TOOL_NAME,
  PLAN_TOOL_NAME,
  planCardModel,
  planSections,
  readCardModel,
  readFamilyConfigs,
  searchCardMeta,
  searchRecovery,
  todoRowModel,
} from "./tool-row-kinds.js";

import { askDetailCard, controlDetails, todoDetailCard } from "./tool-row-details.js";
import { fileToolView } from "./file-tool-view.js";
import { variantSummary } from "./tool-row-variant.js";
import { TERMINAL_TOOL_NAMES } from "./terminal-tool-view.js";

/**
 * The reference's own kind tables (`apps/web/src/features/ai/ui/tool-row-kinds.ts:11-210` and
 * `tool-row-details.ts:23-239`). Every reader here is pure: it takes the call's arguments and
 * the result's structured details and returns a model or null. A null keeps the caller's raw
 * In/Out text, which is the no-invention rule this port is built on.
 */

const READ = {
  path: "src/a.ts",
  content: "const a = 1\nconst b = 2",
  truncated: false,
  binary: false,
};

describe("the read family and its cards", () => {
  it("serves this host's read and the reference's listing name from one table", () => {
    const describe = () => "described";
    const configs = readFamilyConfigs(describe);

    expect(Object.keys(configs).sort()).toEqual(["list_files", "read", "read_file"]);
    // One table, one describe reference, one icon shape: the names cannot drift.
    for (const config of Object.values(configs)) {
      expect(config.describe).toBe(describe);
      expect(config.icon).toBeDefined();
      expect(config.label.length).toBeGreaterThan(0);
    }
    expect(configs.read?.label).toBe("Read File");
    expect(configs.list_files?.label).toBe("List Files");
  });

  it("numbers the read card from the view and labels its window", () => {
    const view = {
      kind: "read" as const,
      path: "src/a.ts",
      lines: [
        { number: 1, text: "a" },
        { number: 2, text: "b" },
      ],
      binary: false,
      truncated: true,
      firstLineNumber: 120,
    };
    expect(readCardModel(view)).toEqual({
      firstLineNumber: 120,
      lineCount: 2,
      windowLabel: "Showing the first 2 lines.",
      image: null,
    });
    expect(readCardModel({ ...view, truncated: false }).windowLabel).toBeNull();
    // A read with no offset is the file's first window and keeps the 1 default.
    const first = fileToolView("read", "a\nb");
    if (first?.kind !== "read") throw new Error("expected a read view");
    expect(readCardModel(first).firstLineNumber).toBe(1);
  });

  it("reports an image read's fact instead of line metadata", () => {
    // pi-durable's read returns file text or one image; the host records the block's media type,
    // decoded size and header dimensions in `details.image`, and the card states that instead of
    // a body.
    const view = fileToolView("read", undefined, {
      path: "shots/pixel.png",
      image: { mimeType: "image/png", bytes: 68, width: 240, height: 120 },
    });
    if (view?.kind !== "image") throw new Error("expected an image view");
    expect(readCardModel(view)).toEqual({
      firstLineNumber: 1,
      lineCount: 0,
      windowLabel: null,
      image: { mimeType: "image/png", bytes: 68, width: 240, height: 120 },
    });
    const sized = readCardModel(view).image;
    expect(sized === null ? null : imageCardMeta(sized)).toBe(
      "image/png · 240x120px · 68 bytes · not downscaled",
    );

    // A fact without measurements still reports the image; the card does not need the numbers.
    expect(readCardModel({ kind: "image", path: "x.png" }).image).toEqual({
      mimeType: null,
      bytes: null,
      width: null,
      height: null,
    });
  });

  it("states only the image facts the host committed, then the no-downscale absence", () => {
    // Upstream's row.imageSize wording per part: `{width}x{height}px, {bytes} bytes`
    // (`ui-conversation/src/client/locales.ts:714`), with the media type first and this host's
    // no-downscale absence (R2) folded in as the last segment.
    expect(imageCardMeta({ mimeType: "image/png", bytes: 68, width: null, height: null })).toBe(
      "image/png · 68 bytes · not downscaled",
    );
    expect(imageCardMeta({ mimeType: "image/png", bytes: null, width: 1496, height: 260 })).toBe(
      "image/png · 1496x260px · not downscaled",
    );
    // One side alone is not a size: the line never states half a dimension.
    expect(imageCardMeta({ mimeType: null, bytes: null, width: 10, height: null })).toBeNull();
    expect(imageCardMeta({ mimeType: null, bytes: null, width: null, height: 10 })).toBeNull();
    // No committed part at all: no line — and no absence sentence without a line to carry it.
    expect(imageCardMeta({ mimeType: null, bytes: null, width: null, height: null })).toBeNull();
  });

  it("states a window against the file's total when the host recorded one", () => {
    // Upstream's ReadBlock: fewer returned lines than the file's total is a window
    // (`ReadBlock.tsx:112`), and the toolbar status says `labels.window(shown, total)`
    // ("Showing {shown} of {total} lines", `:131`).
    const fromHost = fileToolView("read", "a\nb", { totalLines: 400 });
    if (fromHost?.kind !== "read") throw new Error("expected a read view");
    expect(readCardModel(fromHost).windowLabel).toBe("Showing 2 of 400 lines.");

    // Absent the envelope, today's truncation note stays the only window fact.
    const truncatedOnly = {
      kind: "read" as const,
      path: "src/a.ts",
      lines: fromHost.lines,
      binary: false,
      truncated: true,
      firstLineNumber: 1,
    };
    expect(readCardModel(truncatedOnly).windowLabel).toBe("Showing the first 2 lines.");
    expect(readCardModel({ ...truncatedOnly, truncated: false }).windowLabel).toBeNull();

    // A complete read is not a window: the note stays silent with the envelope present.
    expect(readCardModel({ ...fromHost, totalLines: 2 }).windowLabel).toBeNull();
  });

  it("states the complete count, or how much of it the cap kept", () => {
    expect(searchCardMeta({ kind: "paths", paths: ["a", "b"], total: 2, truncated: false })).toBe(
      "2 paths",
    );
    expect(searchCardMeta({ kind: "paths", paths: ["a"], total: 1, truncated: false })).toBe(
      "1 path",
    );
    expect(searchCardMeta({ kind: "paths", paths: ["a"], total: 40, truncated: true })).toBe(
      "Showing the first 1 of 40 paths",
    );
    expect(
      searchCardMeta({
        kind: "matches",
        groups: [{ path: "a.ts", matches: [{ lineNumber: 1, line: "x" }] }],
        total: 1,
        truncated: false,
      }),
    ).toBe("1 match in 1 file");
    expect(
      searchCardMeta({
        kind: "matches",
        groups: [{ path: "a.ts", matches: [{ lineNumber: 1, line: "x" }] }],
        total: 250,
        truncated: true,
      }),
    ).toBe("Showing the first 1 of 250 matches");
  });

  it("composes the recovery line from the recorded counts, only when the result is capped", () => {
    const capped = {
      kind: "matches" as const,
      groups: [{ path: "a.ts", matches: [{ lineNumber: 1, line: "x" }] }],
      total: 250,
      truncated: true,
    };
    expect(searchRecovery(capped)).toBe(
      "Showing the first 1 of 250 matches. Narrow the pattern or the path to see the rest.",
    );
    expect(searchRecovery({ ...capped, truncated: false })).toBeNull();
    expect(searchRecovery({ kind: "text", text: "x" })).toBeNull();
    expect(searchRecovery(null)).toBeNull();
  });

  it("composes the card line and recovery from the host's own counts", () => {
    // The details documents `apps/backend/src/tools/search.ts` returns: the card line is the
    // host's total/truncated read through the view, not a count the page guessed.
    const paths = fileToolView("glob_files", {
      paths: ["src/a.ts", "src/b.ts"],
      total: 40,
      truncated: true,
    });
    if (paths?.kind !== "paths") throw new Error("expected the host's glob result to be paths");
    expect(searchCardMeta(paths)).toBe("Showing the first 2 of 40 paths");
    expect(searchRecovery(paths)).toBe(
      "Showing the first 2 of 40 paths. Narrow the pattern or the path to see the rest.",
    );

    const matches = fileToolView("grep_files", {
      matches: [
        { path: "src/a.ts", lineNumber: 3, line: "const needle = 1" },
        { path: "src/b.ts", lineNumber: 7, line: "needle()" },
      ],
      total: 2,
      truncated: false,
    });
    if (matches?.kind !== "matches")
      throw new Error("expected the host's grep result to be matches");
    expect(searchCardMeta(matches)).toBe("2 matches in 2 files");
    // An uncapped result recovers nothing: there is no hidden half to name.
    expect(searchRecovery(matches)).toBeNull();
  });

  it("names a preparing write's decoded input size in bytes, then kilobytes", () => {
    expect(decodedSizeCue({ content: "x" })).toBe("1 B");
    expect(decodedSizeCue({ content: "x".repeat(2048) })).toBe("~2 KB");
    expect(decodedSizeCue({ newText: "y".repeat(1024) })).toBe("~1 KB");
    expect(decodedSizeCue({ content: "" })).toBeNull();
    expect(decodedSizeCue({})).toBeNull();
    expect(decodedSizeCue(null)).toBeNull();
  });
});

describe("the todo row", () => {
  const ITEMS = [
    { content: "a", status: "completed" as const },
    { content: "b", status: "in_progress" as const },
    { content: "c", status: "in_progress" as const },
  ];

  it("names done/total, the active item and the parallel-active suffix", () => {
    const model = todoRowModel({ todos: ITEMS }, undefined);

    expect(model?.done).toBe(1);
    expect(model?.total).toBe(3);
    expect(model?.summaryText).toBe("1/3 · b");
    expect(model?.suffix).toBe("+1");
  });

  it("compares against the previous write when the transcript holds one", () => {
    const previous = { todos: [ITEMS[0], { content: "b", status: "pending" }] };
    const model = todoRowModel({ todos: ITEMS }, previous);

    expect(model?.baseline).toEqual({
      kind: "compared",
      added: ["c"],
      removed: [],
      changed: ["b"],
    });
    const card = todoDetailCard(model as NonNullable<typeof model>);
    expect(card.note).toContain("Compared with the previous write");
    expect(card.title).toBe("1/3 done");
    expect(card.todos).toEqual(ITEMS);
    expect(card.lines).toBeUndefined();
  });

  it("says there is no baseline instead of inventing one", () => {
    const model = todoRowModel({ todos: ITEMS }, undefined);
    expect(model?.baseline).toEqual({ kind: "none" });
    expect(todoDetailCard(model as NonNullable<typeof model>).note).toBe(
      "No earlier plan in this transcript, so there is nothing to compare this write against.",
    );
  });

  it("returns null for a payload it cannot read, so the caller keeps the raw text", () => {
    expect(todoRowModel({ todos: [{ content: "a", status: "nope" }] }, undefined)).toBeNull();
    expect(todoRowModel({ todos: "x" }, undefined)).toBeNull();
    expect(todoRowModel(null, undefined)).toBeNull();
  });
});

describe("the settled question", () => {
  const input = {
    questions: [{ id: "q1", question: "Ship it?", options: [{ label: "Yes" }, { label: "No" }] }],
  };

  it("pairs each question with its recorded answer", () => {
    const model = askTranscriptModel(input, { answers: [{ id: "q1", selected: ["Yes"] }] });

    expect(model?.verdict).toBe("answered");
    expect(model?.pairs).toEqual([
      {
        id: "q1",
        question: "Ship it?",
        answers: ["Yes"],
        skipped: false,
        answered: true,
        selected: ["Yes"],
        custom: null,
        detail: null,
        header: null,
        multiple: false,
        options: [
          { label: "Yes", description: null },
          { label: "No", description: null },
        ],
      },
    ]);
    expect(askDetailCard(model as NonNullable<typeof model>).fields[0]).toEqual({
      label: "Ship it?",
      value: "Yes",
    });
  });

  it("names a skipped question and an unanswered result", () => {
    const skipped = askTranscriptModel(input, { answers: [{ id: "q1", selected: [] }] });
    expect(skipped?.verdict).toBe("skipped");
    expect(skipped?.pairs[0]?.skipped).toBe(true);
    expect(askDetailCard(skipped as NonNullable<typeof skipped>).fields[0]?.value).toBe("Skipped");

    const unanswered = askTranscriptModel(input, { answers: [], error: "interrupted" });
    expect(unanswered?.verdict).toBe("unanswered");
    expect(askDetailCard(unanswered as NonNullable<typeof unanswered>).note).toBe("interrupted");
  });

  it("does not call a missing or partial answer answered or skipped", () => {
    const model = askTranscriptModel(input, undefined);
    expect(model?.verdict).toBe("unanswered");
    expect(model?.pairs[0]).toMatchObject({
      answered: false,
      skipped: false,
      selected: [],
      custom: null,
    });
  });

  it("keeps the question presentation and selected/custom answers distinct", () => {
    const model = askTranscriptModel(
      {
        questions: [
          {
            id: "q1",
            question: "Ship?",
            detail: "**Details**",
            header: "Release",
            multi_select: true,
            options: [{ label: "Yes", description: "Publish now" }],
          },
        ],
      },
      { answers: [{ id: "q1", selected: ["Yes"], custom: "after tests" }] },
    );
    expect(model?.pairs[0]).toMatchObject({
      detail: "**Details**",
      header: "Release",
      multiple: true,
      options: [{ label: "Yes", description: "Publish now" }],
      selected: ["Yes"],
      custom: "after tests",
    });
  });

  it("keeps a custom answer beside the selected ones", () => {
    const model = askTranscriptModel(input, {
      answers: [{ id: "q1", selected: ["Yes"], custom: "later" }],
    });
    expect(model?.pairs[0]?.answers).toEqual(["Yes", "later"]);
  });
});

describe("diffToHunks", () => {
  it("keeps a headerless pending diff visible as one hunk", () => {
    const hunks = diffToHunks("--- a/src/a.ts\n+++ b/src/a.ts\ncreates or replaces the file\n+x");

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.header).toContain("+++ b/src/a.ts");
    expect(hunks[0]?.lines).toEqual(["creates or replaces the file", "+x"]);
  });

  it("splits a multi-hunk unified diff at its @@ headers", () => {
    const hunks = diffToHunks("@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d");

    expect(hunks.map((hunk) => hunk.header)).toEqual(["@@ -1 +1 @@", "@@ -9 +9 @@"]);
    expect(hunks[1]?.lines).toEqual(["-c", "+d"]);
  });

  it("never leaves a trailing blank line in a hunk", () => {
    const hunks = diffToHunks("@@ -1 +1 @@\n-a\n+b\n");
    expect(hunks[0]?.lines).toEqual(["-a", "+b"]);
  });
});

describe("the recorded-entity vocabulary", () => {
  it("covers every control name this host registers", () => {
    const cases: ReadonlyArray<[string, unknown]> = [
      [
        "job_list",
        {
          jobs: [
            {
              id: "shell-3",
              kind: "shell",
              label: "build",
              status: "running",
              startedAt: 0,
              durationMs: 10,
            },
          ],
        },
      ],
      ["job_output", { id: "shell-3", status: "completed", text: "done" }],
      ["job_kill", { id: "shell-3", status: "killed" }],
    ];
    for (const [name, output] of cases) {
      const card = controlDetails(name, output);
      expect(card, name).not.toBeNull();
      // A list family renders its rows as lines; a single record renders fields.
      expect((card?.fields.length ?? 0) + (card?.lines?.length ?? 0), name).toBeGreaterThan(0);
    }
  });

  it("names the empty states instead of drawing an empty list", () => {
    expect(controlDetails("job_list", { jobs: [] })?.note).toBe(
      "No background jobs in this session.",
    );
  });

  it("leaves the six terminal names to the dedicated decoder", () => {
    // One terminal decoder: the control vocabulary keeps the job records, so a terminal
    // payload that used to reach it now falls through to the terminal card model instead.
    for (const name of TERMINAL_TOOL_NAMES) {
      expect(controlDetails(name, { sessionId: "t1", outcome: "closed" }), name).toBeNull();
    }
  });

  it("normalizes recorded terminal output before it becomes card lines", () => {
    const card = controlDetails("job_output", {
      id: "shell-3",
      status: "completed",
      text: "\r\u001b[Kframe-1\r\u001b[Kframe-2\n\u001b[31mred\u001b[0m",
    });

    // The spinner's redraws collapse and the SGR colour is parsed away.
    expect(card?.lines).toEqual(["frame-2", "red"]);
  });

  it("labels the roster's pty-send kind for a terminal background job", () => {
    const card = controlDetails("job_output", {
      id: "job-t-1",
      kind: "pty-send",
      label: "pty-1: make",
      status: "running",
    });
    expect(card?.fields).toContainEqual({ label: "Kind", value: "pty-send" });
    expect(card?.fields).toContainEqual({ label: "Label", value: "pty-1: make" });
    expect(card?.badge).toEqual({ label: "running", tone: "business" });
  });

  it("returns null for a payload it cannot read, so the row keeps its In/Out text", () => {
    expect(controlDetails("job_list", "not json")).toBeNull();
    expect(controlDetails("job_output", "not json")).toBeNull();
    expect(controlDetails("read", READ)).toBeNull();
  });

  it("decodes the four subagent control receipts from their committed details", () => {
    const cards = [
      controlDetails("wait_agent", {
        id: "session-child",
        label: "research",
        status: "settled",
        timedOut: false,
        stopReason: "completed",
        output: "done",
      }),
      controlDetails("list_agents", [
        { kind: "child", id: "session-child", label: "research", status: "inactive" },
      ]),
      controlDetails("interrupt_agent", { accepted: true }),
      controlDetails("send_message", { messageId: "msg-1" }),
    ];
    for (const card of cards) {
      expect(card).not.toBeNull();
      // A receipt can be a title, a badge and a note; it need not carry fields or lines.
      const content =
        (card?.fields.length ?? 0) +
        (card?.lines?.length ?? 0) +
        (card?.note === undefined ? 0 : 1);
      expect(content).toBeGreaterThan(0);
    }
  });

  it("labels a settled wait's status, target, stop reason and closing text", () => {
    const card = controlDetails("wait_agent", {
      id: "session-child",
      label: "research",
      status: "settled",
      timedOut: false,
      stopReason: "completed",
      output: "found the bug\nin two places",
    });

    expect(card).toMatchObject({
      title: "Wait ended",
      badge: { label: "settled", tone: "success" },
    });
    expect(card?.fields).toEqual([
      { label: "Agent", value: "research" },
      { label: "Agent id", value: "session-child" },
      { label: "Stop reason", value: "completed" },
    ]);
    expect(card?.lines).toEqual(["found the bug", "in two places"]);
  });

  it("names the timeout, unavailable and interrupted wait states", () => {
    const timedOut = controlDetails("wait_agent", {
      id: "session-child",
      label: "research",
      status: "timedOut",
      timedOut: true,
    });
    expect(timedOut).toMatchObject({
      title: "Wait timed out",
      badge: { label: "timed out", tone: "warning" },
      note: "Still running after the wait timeout; the wait did not cancel it.",
    });

    const unavailable = controlDetails("wait_agent", {
      id: "session-child",
      label: "research",
      status: "unavailable",
      timedOut: false,
    });
    expect(unavailable).toMatchObject({
      title: "Wait unavailable",
      badge: { label: "unavailable", tone: "neutral" },
      note: "This child already settled and its result is no longer retained.",
    });

    const aborted = controlDetails("wait_agent", {
      id: "session-child",
      label: "research",
      status: "settled",
      timedOut: false,
      stopReason: "aborted",
      interruptReason: "the slot is needed",
      output: "",
    });
    expect(aborted?.fields).toContainEqual({
      label: "Interrupt reason",
      value: "the slot is needed",
    });
    // An empty closing message is stated, never an empty card body.
    expect(aborted?.note).toBe("It left no closing message.");
  });

  it("keeps a bounded wait output's marker as the card line", () => {
    const marker =
      "...\n\n[1000 bytes omitted — full output: artifact 4f3a1c9b7e0d2a55; use read_tool_output]";
    const card = controlDetails("wait_agent", {
      id: "session-child",
      label: "research",
      status: "settled",
      timedOut: false,
      stopReason: "completed",
      output: marker,
    });
    expect(card?.lines?.join("\n")).toContain("use read_tool_output");
  });

  it("renders the listed rows and the empty roster", () => {
    const card = controlDetails("list_agents", [
      { kind: "child", id: "session-a", label: "research", status: "running" },
      {
        kind: "child",
        id: "session-b",
        label: "reviewer",
        status: "inactive",
        parent: "session-a",
        depth: 2,
      },
    ]);
    expect(card).toMatchObject({ title: "Subagents", fields: [] });
    expect(card?.lines).toEqual([
      "research · running · session-a",
      "reviewer · inactive · session-b",
    ]);
    const tree = controlDetails("list_agents", [
      { kind: "root", name: "lead", status: "running", id: "root-1", label: "root agent" },
      {
        kind: "child",
        name: "reviewer/checker",
        status: "inactive",
        id: "child-1",
        label: "Fix sweep",
      },
      {
        kind: "diagnostic",
        name: "child-2",
        status: "unavailable",
        id: "child-2",
        label: "Broken child",
        detail: "the subagent descriptor is missing",
      },
    ]);
    expect(tree?.lines).toEqual([
      "lead · running · root-1 · root agent",
      "reviewer/checker · inactive · child-1 · Fix sweep",
      "child-2 · unavailable · child-2 · Broken child · the subagent descriptor is missing",
    ]);
    expect(controlDetails("list_agents", [])?.note).toBe("No subagents in this session.");
    // A legacy text-only row keeps the raw In/Out vocabulary: no card is invented.
    expect(controlDetails("wait_agent", "Background subagent child-1 finished.")).toBeNull();
  });

  it("decodes the interrupt and message receipts and refuses malformed payloads", () => {
    expect(controlDetails("interrupt_agent", { accepted: true })).toMatchObject({
      title: "Interrupt requested",
      badge: { label: "accepted", tone: "success" },
      note: "The call returns without waiting for the child to stop.",
    });
    expect(controlDetails("send_message", { messageId: "msg-1" })).toMatchObject({
      title: "Message delivered",
      fields: [{ label: "Message", value: "msg-1" }],
    });
    expect(controlDetails("interrupt_agent", { accepted: "yes" })).toBeNull();
    expect(controlDetails("send_message", {})).toBeNull();
    expect(controlDetails("wait_agent", { id: "session-child" })).toBeNull();
    expect(controlDetails("list_agents", [{ label: "research" }])).toBeNull();
  });

  it("records the schedule family as absent rather than inventing it", () => {
    for (const name of ["schedule_create", "schedule_list", "schedule_delete", "schedule_update"]) {
      expect(controlDetails(name, {})).toBeNull();
    }
  });
});

describe("variantSummary", () => {
  it("ladders through the variant's known keys, then any string, then the raw line", () => {
    expect(variantSummary({ pattern: "TODO" })).toBe("TODO");
    expect(variantSummary({ unrelated: "value" })).toBe("value");
    expect(variantSummary('{"skill":"plane"}')).toBe("plane");
    expect(variantSummary("plain text\nsecond")).toBe("plain text");
    expect(variantSummary({ count: 3 })).toBeNull();
    expect(variantSummary(null)).toBeNull();
    expect(variantSummary("   ")).toBeNull();
  });
});

/**
 * The transcript plan card's material: the call's `{ plan }` argument and the host's
 * committed `{ id, status, feedback? }` details. The reference's own suite
 * (`apps/web/src/features/ai/ui/chat-plan-card.test.tsx:1-111`) pins the card anatomy;
 * this table pins the decode, including the states the card must refuse to draw.
 */
describe("the plan card model", () => {
  const PLAN = "Scope: only the card.\nVerification: vp test\nExclusions: no schema work.";

  function details(status: string, feedback?: string) {
    return { id: "pln-1", status, ...(feedback === undefined ? {} : { feedback }) };
  }

  it("names the host tool the row dispatches", () => {
    expect(PLAN_TOOL_NAME).toBe("exit_plan_mode");
    expect(LEGACY_PLAN_TOOL_NAME).toBe("propose_plan");
    expect(isPlanTool("exit_plan_mode")).toBe(true);
    expect(isPlanTool("propose_plan")).toBe(true);
    expect(isPlanTool("read")).toBe(false);
  });

  it("reads the recorded proposal from the call's own arguments and result", () => {
    const approved = planCardModel({ plan: PLAN }, details("approved"), "ok");
    expect(approved?.plan).toBe(PLAN);
    expect(approved?.decision).toBe("approved");
    expect(approved?.feedback).toBeNull();
    expect(approved?.sections.labelled).toBe(true);

    const rejected = planCardModel({ plan: PLAN }, details("rejected", "Too broad."), "ok");
    expect(rejected?.decision).toBe("rejected");
    expect(rejected?.feedback).toBe("Too broad.");
    // A blank feedback string is "none recorded", not an empty note.
    expect(planCardModel({ plan: PLAN }, details("rejected", "   "), "ok")?.feedback).toBeNull();
  });

  it("is pending only while the call is still running without a result", () => {
    expect(planCardModel({ plan: PLAN }, undefined, "running")?.decision).toBe("pending");
    expect(planCardModel({ plan: PLAN }, undefined, "preparing")?.decision).toBe("pending");
    // A stopped call has no decision to record, so it keeps the raw In/Out text.
    expect(planCardModel({ plan: PLAN }, undefined, "stopped")).toBeNull();
    expect(planCardModel({ plan: PLAN }, undefined, "ok")).toBeNull();
  });

  it("keeps a result it cannot decode out of the card", () => {
    expect(planCardModel({ plan: PLAN }, "not json", "ok")).toBeNull();
    expect(planCardModel({ plan: PLAN }, details("plan-recorded"), "ok")).toBeNull();
    // An error result with no decodable decision (invalid input, a crash) has no
    // proposal to draw; the row states the failure instead.
    expect(planCardModel({ plan: PLAN }, "not json", "error")).toBeNull();
    expect(planCardModel({ plan: PLAN }, details("plan-recorded"), "error")).toBeNull();
    expect(planCardModel({ plan: PLAN }, undefined, "error")).toBeNull();
  });

  it("keeps the plan card on a failed decided row", () => {
    // A denied or discussed review is a host failure result: the committed decision
    // still wins, so the plan and the reader's words stay the row's body.
    const rejected = planCardModel({ plan: PLAN }, details("rejected", "Too broad."), "error");
    expect(rejected?.decision).toBe("rejected");
    expect(rejected?.feedback).toBe("Too broad.");
    expect(rejected?.sections.labelled).toBe(true);
  });

  it("returns null without a plan argument, so the raw arguments stay in place", () => {
    expect(planCardModel({}, undefined, "running")).toBeNull();
    expect(planCardModel({ plan: "   " }, undefined, "running")).toBeNull();
    expect(planCardModel({ plan: 7 }, undefined, "running")).toBeNull();
    expect(planCardModel("not json", undefined, "running")).toBeNull();
    expect(planCardModel(undefined, undefined, "running")).toBeNull();
  });

  it("parses the three labels on their own lines and continues them", () => {
    const sections = planSections(
      [
        "Intro prose is not a section.",
        "scope: the card",
        "and its test.",
        "",
        "Verification: vp test",
        "Exclusions:",
        "no schema work",
        "The Scope: mid-line label is not one.",
      ].join("\n"),
    );
    expect(sections).toEqual({
      scope: "the card\nand its test.",
      verification: "vp test",
      exclusions: "no schema work\nThe Scope: mid-line label is not one.",
      labelled: true,
    });
  });

  it("calls a plan without labels unlabelled, so the card renders its markdown", () => {
    expect(planSections("# Plan\n\nDo the thing.")).toEqual({
      scope: "",
      verification: "",
      exclusions: "",
      labelled: false,
    });
  });
});
