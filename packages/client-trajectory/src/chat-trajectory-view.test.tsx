import type {
  CompactionRequestView,
  RequestView,
  ToolCallView,
  TranscriptEntry,
  TurnView,
  UsageSummary,
} from "@durable-agents/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useTrajectoryDurationStore } from "@durable-agents/client-store";
import { ChatTrajectoryView } from "./chat-trajectory-view.tsx";

const shellTool: ToolCallView = {
  id: "call-1",
  name: "shell_run",
  rowState: "ok",
  input: '{"command":"ls"}',
  output: "a\nb",
  durationMs: 41,
};

const readTool: ToolCallView = {
  id: "call-2",
  name: "read",
  rowState: "ok",
  input: '{"path":"a.ts"}',
  output: "ok",
};

/** One worked turn: a prompt, then thinking, a tool call and the answer. */
const entries: TranscriptEntry[] = [
  { id: "u1", kind: "pi.user", text: "build it" },
  { id: "a1", kind: "pi.assistant", text: "", thinking: "weigh the options" },
  { id: "a2", kind: "pi.assistant", text: "on it", tools: [shellTool, readTool] },
];

/** One turn with a user prompt, many tool records and a reply: a reliably long ledger. */
const longTurn = (calls: number): TranscriptEntry[] => [
  { id: "u1", kind: "pi.user", text: "go" },
  {
    id: "a1",
    kind: "pi.assistant",
    text: "done",
    tools: Array.from({ length: calls }, (_, index) => ({
      id: `call-${String(index)}`,
      name: "read",
      rowState: "ok",
      input: "{}",
      output: "ok",
    })),
  },
];

const request: RequestView = {
  index: 1,
  id: "request:a2:0",
  entryId: "a2",
  messageIndex: 0,
  turnIndex: 1,
  startedAt: 1_700_000_000_000,
  durationMs: 1_500,
  stopReason: "stop",
  provider: "openrouter",
  model: "mock-1",
  providerThinkingLevel: "high",
  usage: {
    input: 100,
    output: 40,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 10,
    totalTokens: 140,
    cost: 0.2,
    costFromProvider: true,
  },
};

const sessionUsage: UsageSummary = {
  input: 500,
  output: 200,
  cost: 1,
  costFromProvider: true,
};

/**
 * Two turns whose records carry their own recorded clocks — the facts the Duration
 * toggle projects: a submitted user message, the assistant request it started, then the
 * next pair after 9 s of idle. The old fixture only had per-turn brackets, which is
 * exactly why the canvas used to look identical in both modes.
 */
const T0 = 1_700_000_000_000;
const timedEntries: TranscriptEntry[] = [
  { id: "u1", kind: "pi.user", text: "first", time: T0 },
  { id: "a1", kind: "pi.assistant", text: "one" },
  { id: "u2", kind: "pi.user", text: "second", time: T0 + 9_000 },
  { id: "a2", kind: "pi.assistant", text: "two" },
];
const timedRequest = (
  entryId: string,
  index: number,
  turnIndex: number,
  startedAt: number,
  durationMs: number,
  ttftMs?: number,
): RequestView => ({
  index,
  id: `request:${entryId}:0`,
  entryId,
  messageIndex: 0,
  turnIndex,
  startedAt,
  durationMs,
  ...(ttftMs === undefined ? {} : { ttftMs, generationMs: durationMs - ttftMs }),
  stopReason: "stop",
});
const timedRequests: RequestView[] = [
  timedRequest("a1", 1, 1, T0 + 1_000, 500, 200),
  timedRequest("a2", 2, 2, T0 + 10_000, 700),
];
const turns: TurnView[] = [
  { index: 1, kind: "human", openedAt: T0, ranMs: 1_500 },
  { index: 2, kind: "human", openedAt: T0 + 9_000, ranMs: 1_700 },
];

const rows = () => document.querySelectorAll("[data-trajectory-record]");
const marks = () => document.querySelectorAll("[data-timeline-record]");
const track = () =>
  screen.getByRole("group", { name: "Timeline overview; drag horizontally to focus events" });
const markGeometry = () =>
  [...marks()].map((mark) => ({
    left: (mark as HTMLElement).style.getPropertyValue("--da-timeline-mark-left"),
    width: (mark as HTMLElement).style.getPropertyValue("--da-timeline-mark-width"),
  }));
const caption = () => document.querySelector("[data-timeline-caption]") as HTMLElement;
const toolbar = () => screen.getByRole("toolbar", { name: "Trajectory toolbar" });
const attr = (element: Element | null, name: string) => element?.getAttribute(name);
/** jsdom lays nothing out: the fixture supplies the width the pointer maths divides by. */
const stubTrackWidth = (width: number) => {
  track().getBoundingClientRect = () => ({
    left: 0,
    right: width,
    width,
    top: 0,
    bottom: 50,
    height: 50,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
};
const renderView = (props: Partial<Parameters<typeof ChatTrajectoryView>[0]> = {}) =>
  render(<ChatTrajectoryView entries={entries} {...props} />);

beforeEach(() => {
  localStorage.clear();
  useTrajectoryDurationStore.setState({ actualDuration: false, hasHydrated: false });
});

describe("ChatTrajectoryView toolbar", () => {
  it("shows exactly upstream's visible control inventory and no record count", () => {
    renderView();

    expect(
      within(toolbar())
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(["Use actual duration", "Collapse turns", "Collapse calls"]);
    expect(toolbar().textContent).toContain("Duration");
    expect(toolbar().textContent).toContain("Turns");
    expect(toolbar().textContent).toContain("Calls");
    const search = within(toolbar()).getByRole("searchbox", { name: "Search trajectory" });
    expect(attr(search, "placeholder")).toBe("Search");
    // The record count, the four-button projection group and "Even widths" are gone.
    expect(within(toolbar()).queryByRole("status")).toBeNull();
    expect(within(toolbar()).queryByRole("group", { name: "Timeline projection" })).toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: "Even widths" })).toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: "Fold turns" })).toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: "Fold messages" })).toBeNull();
  });

  it("ports upstream's hidden Actual-time switch without surfacing it", () => {
    renderView();

    const actualTime = toolbar().querySelector('[role="switch"]');
    expect(actualTime).toBeInstanceOf(HTMLButtonElement);
    expect(actualTime?.hasAttribute("hidden")).toBe(true);
    expect(actualTime?.getAttribute("aria-checked")).toBe("false");
  });

  it("derives upstream's four projection states from the Duration toggle and the hidden switch", () => {
    renderView({ entries: timedEntries, turns, requests: timedRequests });

    // Default: sequence — equal slots in load order, no timing claim. The user's finding
    // was that this canvas used to look identical after the toggle: the record clocks
    // now place the marks on their own recorded starts and extents.
    expect(
      attr(within(toolbar()).getByRole("button", { name: "Use actual duration" }), "aria-pressed"),
    ).toBe("false");
    expect(caption().textContent).toContain("Slots 1–4 in load order");
    const sequence = markGeometry();
    expect(sequence).toHaveLength(4);
    expect(sequence.every((mark) => mark.left.endsWith("%"))).toBe(true);

    // Duration: recorded extents with the idle time between operations removed.
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Use actual duration" }));
    expect(caption().textContent).toContain("9,500 ms idle removed");
    expect(caption().textContent).toContain("recorded");
    expect([...marks()].some((mark) => attr(mark, "data-equal-duration") === "true")).toBe(false);
    const duration = markGeometry();
    expect(duration).not.toEqual(sequence);
    // The assistant request now starts where the submitted message ends: the 1,000 ms
    // wait before the request was idle and is gone.
    expect(duration[0]?.left).toBe("0%");
    expect(duration[1]?.left).toBe("0%");
    expect(duration[1]?.width).toBe(`${(500 / 1_200) * 100}%`);
    // The recorded TTFT split reaches the assistant span.
    expect(attr(marks()[1] ?? null, "data-assistant-timing")).toBe("true");

    // Actual time: recorded extents on the recorded axis, idle kept (the hidden switch's state).
    fireEvent.click(toolbar().querySelector('[role="switch"]') as HTMLElement);
    expect(caption().textContent).not.toContain("idle removed");
    expect(caption().textContent).toContain("recorded");
    expect(markGeometry()).not.toEqual(duration);

    // Time: recorded starts with equal-width blocks and idle kept.
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Use actual duration" }));
    expect([...marks()].every((mark) => attr(mark, "data-equal-duration") === "true")).toBe(true);
  });

  it("draws upstream's earlier-history control while an earlier page exists", async () => {
    let finish: (() => void) | undefined;
    const load = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = renderView({ hasMoreEarlier: true, onLoadEarlier: load });

    const button = document.querySelector("[data-earlier-history]") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Load earlier history");
    expect(button.getAttribute("title")).toBe("Click to load earlier history");

    fireEvent.click(button);
    expect(load).toHaveBeenCalledTimes(1);
    // The host's in-flight fact is the view's prop: the canvas holds its busy label
    // while the page request is pending, then returns to the idle label when it settles.
    first.rerender(
      <ChatTrajectoryView entries={entries} hasMoreEarlier onLoadEarlier={load} loadingEarlier />,
    );
    await waitFor(() => {
      expect(button.getAttribute("aria-label")).toBe("Loading earlier history…");
    });
    expect(button.getAttribute("aria-disabled")).toBe("true");

    finish?.();
    first.rerender(<ChatTrajectoryView entries={entries} hasMoreEarlier onLoadEarlier={load} />);
    await waitFor(() => {
      expect(button.getAttribute("aria-label")).toBe("Load earlier history");
    });

    // No earlier page means no control at all.
    first.unmount();
    render(<ChatTrajectoryView entries={entries} />);
    expect(document.querySelector("[data-earlier-history]")).toBeNull();
  });

  it("persists the Duration preference browser-wide", async () => {
    const first = renderView();

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Use actual duration" }));
    expect(localStorage.getItem("da-trajectory-duration")).toBe("true");
    first.unmount();

    renderView();
    await waitFor(() => {
      expect(
        within(toolbar())
          .getByRole("button", { name: "Use actual duration" })
          .getAttribute("aria-pressed"),
      ).toBe("true");
    });
  });

  it("searches the record text and filters the ledger without a count", () => {
    renderView();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search trajectory" }), {
      target: { value: "shell_run" },
    });

    expect(rows()).toHaveLength(1);
    expect(toolbar().textContent).not.toContain("match");
  });
});

describe("ChatTrajectoryView folds", () => {
  it("folds all turns from the toolbar and appends upstream's summary row", () => {
    renderView();

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Collapse turns" }));
    expect(rows()).toHaveLength(1);
    const summary = document.querySelector('[data-trajectory-summary="turn"]') as HTMLElement;
    expect(summary.textContent).toBe("…4 steps · 2 tool calls");
    expect(
      within(toolbar()).getByRole("button", { name: "Expand turns" }).getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Expand turns" }));
    expect(document.querySelector('[data-trajectory-summary="turn"]')).toBeNull();
  });

  it("folds assistant tool-call runs from the Calls control", () => {
    renderView();

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Collapse calls" }));
    expect(rows()).toHaveLength(3);
    const summary = document.querySelector('[data-trajectory-summary="assistant"]') as HTMLElement;
    expect(summary.textContent).toBe("…2 tool calls · shell_run, read");
  });

  it("bypasses the folds while a search is active, so a match is never hidden", () => {
    renderView();

    fireEvent.click(within(toolbar()).getByRole("button", { name: "Collapse turns" }));
    expect(rows()).toHaveLength(1);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search trajectory" }), {
      target: { value: "shell_run" },
    });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.textContent).toContain("shell_run");
  });
});

describe("ChatTrajectoryView request projection", () => {
  it("draws the request boundary from the host projection and opens its inspector", () => {
    renderView({ requests: [request], usage: sessionUsage });

    const dot = document.querySelector("[data-request-boundary]") as HTMLElement;
    expect(dot.getAttribute("aria-label")).toBe("Request #1");
    fireEvent.click(dot);
    expect(dot.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelectorAll("[data-active-turn]")).toHaveLength(5);

    const inspector = document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    expect(inspector.textContent).toContain("Request #1");
    expect(
      within(inspector)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Summary", "Options", "Usage", "Timing"]);
    fireEvent.click(within(inspector).getByRole("tab", { name: "Usage" }));
    expect(within(inspector).getByRole("tabpanel").textContent).toContain("Session cumulative");
    expect(within(inspector).getByRole("tabpanel").textContent).toContain("Input500 tok");
  });

  it("projects a system prompt row with a Tools tab from the host request snapshot", () => {
    renderView({
      requests: [{ ...request, promptVersion: 0 }],
      promptSnapshots: [
        {
          sections: [{ key: "workspace", text: "Use the selected workspace." }],
          toolDeclarationCount: 1,
          tools: [
            {
              name: "read",
              description: "Read a workspace file",
              parameters: { type: "object", properties: { path: { type: "string" } } },
            },
          ],
        },
      ],
    });

    const systemRow = document.querySelector('[data-record-kind="system"]') as HTMLElement;
    fireEvent.click(systemRow);
    const inspector = document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    expect(
      within(inspector)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["System Prompt", "Tools"]);
    fireEvent.click(within(inspector).getByRole("tab", { name: "Tools" }));
    expect(within(inspector).getByRole("tabpanel").textContent).toContain("read");
    expect(within(inspector).getByRole("tabpanel").textContent).toContain("Read a workspace file");
  });

  it("draws no boundary and no request inspector when the view carries no projection", () => {
    renderView();

    expect(document.querySelector("[data-request-boundary]")).toBeNull();
    expect(document.querySelector("[data-trajectory-inspector]")).toBeNull();
  });

  it("renders a standalone compaction under Between turns with the host's lifecycle copy", () => {
    const requests: CompactionRequestView[] = [
      { id: "live:task-1", status: "running", blocking: false, attempt: 1 },
    ];
    renderView({ compactionRequests: requests });

    const chips = [...document.querySelectorAll("[data-trajectory-turn-label]")].map(
      (node) => node.textContent,
    );
    expect(chips).toContain("Between turns");
    expect(document.querySelector('[data-record-id="request:live:task-1"]')?.textContent).toContain(
      "Compacting context…",
    );
  });
});

describe("ChatTrajectoryView per-kind inspector", () => {
  it("opens a tool record with upstream's tool tabs from the ledger", () => {
    renderView();
    fireEvent.click(document.querySelector('[data-record-kind="tool"]') as HTMLElement);

    const inspector = document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    expect(
      within(inspector)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Summary", "Payload", "Result", "Schema", "Timing"]);
  });

  it("opens the request seat from an assistant message's source and request-timing links", () => {
    renderView({ requests: [request] });
    const messageRow = () =>
      [...document.querySelectorAll('[data-record-kind="message"]')].at(-1) as HTMLElement;
    const inspector = () => document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    const selectedTab = () =>
      within(inspector())
        .getAllByRole("tab")
        .find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;

    // The thinking record has no request; the answer record carries the host request.
    fireEvent.click(messageRow());
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("SourceRequest #1");

    // Upstream's Request Timing section selects the request seat AND its Timing tab.
    fireEvent.click(within(inspector()).getByRole("button", { name: "Request Timing" }));
    expect(inspector().textContent).toContain("Request #1");
    expect(selectedTab()).toBe("Timing");
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("Total duration");

    // The Source row selects the request seat's Summary.
    fireEvent.click(messageRow());
    fireEvent.click(within(inspector()).getByRole("button", { name: "Request #1" }));
    expect(selectedTab()).toBe("Summary");
    expect(within(inspector()).getByRole("tabpanel").textContent).toContain("Provider");
  });

  it("opens a compacted record with Summary and Raw Output", () => {
    renderView({
      entries: [
        ...entries,
        {
          id: "cmp-1",
          kind: "pi.compaction",
          text: "",
          compaction: { manual: false, summary: "the summary" },
        },
      ],
      compactionRequests: [
        {
          id: "entry:cmp-1",
          status: "complete",
          blocking: false,
          checkpointEntryId: "cmp-1",
          anchorEntryId: "cmp-1",
          summary: "the summary",
        },
      ],
    });
    fireEvent.click(document.querySelector('[data-record-kind="compacted"]') as HTMLElement);

    const inspector = document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    expect(
      within(inspector)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Summary", "Raw Output"]);
  });
});

describe("ChatTrajectoryView timeline", () => {
  it("dims the marks a search did not match instead of reshaping the chart", () => {
    renderView();
    const before = marks().length;

    fireEvent.change(screen.getByRole("searchbox", { name: "Search trajectory" }), {
      target: { value: "shell_run" },
    });

    expect(rows()).toHaveLength(1);
    expect(marks()).toHaveLength(before);
    expect([...marks()].filter((mark) => attr(mark, "data-search-match") === "true")).toHaveLength(
      1,
    );
  });

  it("selects a record range by dragging, marks the ledger rows and never unmounts the ledger", () => {
    renderView();
    const ledger = document.querySelector("[data-trajectory-ledger]");
    stubTrackWidth(1_000);

    fireEvent.pointerDown(track(), { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(track(), { pointerId: 1, clientX: 500 });
    fireEvent.pointerUp(track(), { pointerId: 1, clientX: 500 });

    expect(document.querySelector("[data-trajectory-ledger]")).toBe(ledger);
    expect([...rows()].some((row) => attr(row, "data-timeline-focus") === "inside")).toBe(true);
    expect(caption().textContent).toContain(
      "a range is selected; the ledger marks it, nothing is hidden",
    );
  });

  it("windows a long ledger to a bounded number of mounted rows", () => {
    const long: TranscriptEntry[] = Array.from({ length: 300 }, (_, index) => ({
      id: `u${String(index)}`,
      kind: "pi.user",
      text: `record ${String(index)}`,
    }));
    render(<ChatTrajectoryView entries={long} />);

    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
  });

  it("shows one page of 35 records in the canvas and the ledger, with both load-more controls", () => {
    render(<ChatTrajectoryView entries={longTurn(100)} />);

    expect(marks()).toHaveLength(35);
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThanOrEqual(40);
    const history = document.querySelector("[data-history-load] button") as HTMLButtonElement;
    expect(history.textContent).toBe("Load earlier history");
    expect(history.disabled).toBe(false);
    const edge = document.querySelector("[data-earlier-history]") as HTMLButtonElement;
    expect(edge.getAttribute("aria-label")).toBe("Load earlier history");
  });

  it("reveals the next resident page from either control before asking the host", () => {
    const hostLoad = vi.fn();
    render(<ChatTrajectoryView entries={longTurn(100)} onLoadEarlier={hostLoad} />);
    expect(marks()).toHaveLength(35);

    fireEvent.click(document.querySelector("[data-history-load] button") as HTMLElement);
    expect(marks()).toHaveLength(70);
    expect(hostLoad).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector("[data-earlier-history]") as HTMLElement);
    expect(marks()).toHaveLength(102);
    expect(hostLoad).not.toHaveBeenCalled();
  });

  it("asks the host for an earlier page only when the resident window is used up", async () => {
    const current: TranscriptEntry[] = Array.from({ length: 5 }, (_, index) => ({
      id: `u${String(index)}`,
      kind: "pi.user",
      text: `current ${String(index)}`,
    }));
    const older: TranscriptEntry[] = Array.from({ length: 40 }, (_, index) => ({
      id: `old${String(index)}`,
      kind: "pi.user",
      text: `older ${String(index)}`,
    }));
    const load = vi.fn();
    const view = render(
      <ChatTrajectoryView entries={current} hasMoreEarlier onLoadEarlier={load} />,
    );
    expect(marks()).toHaveLength(5);

    fireEvent.click(document.querySelector("[data-history-load] button") as HTMLElement);
    expect(load).toHaveBeenCalledTimes(1);
    expect(marks()).toHaveLength(5);

    // The host's prefixed page arrives: the view opens one more page of resident records.
    view.rerender(
      <ChatTrajectoryView
        entries={[...older, ...current]}
        hasMoreEarlier
        onLoadEarlier={load}
        loadingEarlier
      />,
    );
    view.rerender(
      <ChatTrajectoryView entries={[...older, ...current]} hasMoreEarlier onLoadEarlier={load} />,
    );
    await waitFor(() => expect(marks()).toHaveLength(45));
  });

  it("auto-loads the previous page when the ledger scrolls to the top", () => {
    render(<ChatTrajectoryView entries={longTurn(100)} />);
    expect(marks()).toHaveLength(35);

    const pane = document.querySelector("[data-trajectory-ledger]") as HTMLElement;
    let scrollTop = 0;
    Object.defineProperty(pane, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    Object.defineProperty(pane, "scrollHeight", { configurable: true, get: () => 1_000 });
    Object.defineProperty(pane, "clientHeight", { configurable: true, get: () => 200 });
    // Arm scroll-up paging from a non-top position, then reach the top.
    scrollTop = 200;
    fireEvent.scroll(pane);
    scrollTop = 0;
    fireEvent.scroll(pane);

    expect(marks()).toHaveLength(70);
  });

  it("renders the empty state when the transcript has no records", () => {
    render(<ChatTrajectoryView entries={[]} />);

    expect(rows()).toHaveLength(0);
    expect(document.querySelector("[data-timeline-caption]")?.textContent).toBe("");
    expect(track().textContent).toContain("No timing data");
  });

  it("states a run the harness ended without an answer as the ledger's final ERROR row", () => {
    renderView({ runFailure: { reason: "aborted" } });

    const list = [...rows()];
    expect(list.at(-1)?.getAttribute("aria-label")).toBe("ERROR, Run stopped — aborted");
    expect(list.filter((row) => row.getAttribute("aria-label")?.startsWith("ERROR"))).toHaveLength(
      1,
    );
  });

  it("clamps the hover card to the pane instead of letting the pane's clip cut it", () => {
    renderView();
    stubTrackWidth(756);
    // The pane's box the dashboard gives the trajectory view; jsdom reports 0 for all.
    const rect = (width: number): DOMRect => ({
      left: 0,
      right: width,
      width,
      top: 0,
      bottom: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const section = document.querySelector("[data-trajectory-timeline]") as HTMLElement;
    section.getBoundingClientRect = () => rect(800);
    // jsdom lays nothing out: a stubbed 300px card is the width fact the clamp reads.
    const cardRect = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return this.hasAttribute("data-timeline-tooltip") ? rect(300) : rect(0);
      });
    try {
      const [firstMark] = [...marks()];
      const tooltipLeft = () =>
        (document.querySelector("[data-timeline-tooltip]") as HTMLElement).style.getPropertyValue(
          "--da-timeline-tooltip-left",
        );

      // Centred under that mark the 300px card would start 150px left of the pane.
      fireEvent.pointerMove(firstMark as Element, { pointerId: 1, clientX: 0 });
      expect(tooltipLeft()).toBe("158px");

      // At the plot's right end the same clamp stops the card at the pane's 8px inset.
      fireEvent.pointerMove(firstMark as Element, { pointerId: 1, clientX: 756 });
      expect(tooltipLeft()).toBe("642px");
    } finally {
      cardRect.mockRestore();
    }
  });
});

describe("ChatTrajectoryView cross-surface wiring", () => {
  const inspector = () => document.querySelector("[data-trajectory-inspector]") as HTMLElement;
  const recordRow = (recordId: string) =>
    document.querySelector(`[data-trajectory-record][data-record-id="${recordId}"]`) as HTMLElement;

  it("opens the assistant message seat from a tool record's Hierarchy link, even under a search", () => {
    renderView({ requests: [request] });
    // A search filters the ledger down to the tool row; the inspector's hierarchy lookup
    // must still see the unfiltered records list, or the link would have no target.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search trajectory" }), {
      target: { value: "shell_run" },
    });
    fireEvent.click(recordRow("a2:tool:call-1"));

    expect(inspector().textContent).toContain("Hierarchy");
    fireEvent.click(within(inspector()).getByRole("button", { name: "Assistant Message" }));

    // The assistant message's own seat replaces the tool's seat.
    expect(
      within(inspector())
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Summary", "Preview", "Raw"]);
  });

  it("draws the ledger's earlier-history row and loads one page", () => {
    const load = vi.fn();
    renderView({ hasMoreEarlier: true, onLoadEarlier: load });

    const historyRow = document.querySelector("[data-history-load]") as HTMLElement;
    expect(historyRow.textContent).toContain("Load earlier history");

    fireEvent.click(within(historyRow).getByRole("button"));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("labels a windowed session's first loaded prompt neutrally in the ledger", () => {
    const promptSnapshot = {
      sections: [{ key: "identity", text: "mid-session identity" }],
      toolDeclarationCount: 8,
    };
    const promptRequest: RequestView = {
      index: 1,
      id: "request:a2:0",
      entryId: "a2",
      messageIndex: 0,
      turnIndex: 1,
      promptVersion: 0,
    };
    const systemRow = () =>
      document.querySelector(
        '[data-trajectory-record][data-record-id="system-prompt:request:a2:0"]',
      ) as HTMLElement | null;

    const windowed = renderView({
      requests: [promptRequest],
      promptSnapshots: [promptSnapshot],
      hasMoreEarlier: true,
    });
    expect(systemRow()?.textContent).toContain("System Prompt");
    expect(systemRow()?.textContent).not.toContain("Initial System Prompt");

    // The same page loaded from the session's head keeps upstream's initial copy.
    windowed.unmount();
    renderView({ requests: [promptRequest], promptSnapshots: [promptSnapshot] });
    expect(systemRow()?.textContent).toContain("Initial System Prompt");
  });

  it("clears the record selection from the ledger's blank space", () => {
    renderView();
    fireEvent.click(recordRow("a2:text"));
    expect(document.querySelector("[data-trajectory-inspector]")).not.toBeNull();

    // Upstream's clearAllSelections: a click on the pane itself, not on a row.
    fireEvent.click(document.querySelector("[data-trajectory-ledger]") as HTMLElement);
    expect(document.querySelector("[data-trajectory-inspector]")).toBeNull();
  });
});

describe("ChatTrajectoryView tool-change cells", () => {
  const promptOf = (names: readonly string[]) => ({
    sections: [{ key: "base", text: "base prompt" }],
    toolDeclarationCount: names.length,
    tools: names.map((name) => ({ name })),
  });

  it("derives upstream's tool-change context row from retained prompt snapshots", () => {
    renderView({
      requests: [
        {
          ...request,
          id: "request:a1:0",
          entryId: "a1",
          index: 1,
          promptVersion: 0,
        },
        {
          ...request,
          id: "request:a2:0",
          entryId: "a2",
          index: 2,
          promptVersion: 1,
        },
      ],
      promptSnapshots: [promptOf(["read", "bash"]), promptOf(["read", "write"])],
    });

    const row = document.querySelector(
      '[data-trajectory-record][data-record-id="tools-changed:request:a2:0"]',
    ) as HTMLElement;
    expect(row.getAttribute("data-record-kind")).toBe("context");
    expect(row.textContent).toContain("Tools updated · 1 added, 1 removed");
    expect(row.getAttribute("aria-label")).toContain("CONTEXT");

    fireEvent.click(row);
    const inspector = document.querySelector("[data-trajectory-inspector]") as HTMLElement;
    expect(
      within(inspector)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Summary", "Preview", "Raw"]);
    // The detail lists both directions, as upstream's tool-change cell does.
    expect(inspector.textContent).toContain("Added: write");
    expect(inspector.textContent).toContain("Removed: bash");
  });
});
