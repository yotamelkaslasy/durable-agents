import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  clearDerivedTranscript,
  COLLAPSE_TIMINGS,
  FOLDED_REPLIES,
  WORK_DETAILS_MODES,
} from "@durable-agents/client-transcript";
import type { TranscriptEntry } from "@durable-agents/contracts";
import { useTranscriptDisclosureStore } from "@durable-agents/client-store";
import { ChatMessageList } from "./chat-message-list.tsx";

const readTool = {
  id: "read-1",
  name: "read",
  rowState: "ok" as const,
  input: JSON.stringify({ path: "note.txt" }),
  output: "ok",
};

/** One settled turn: a prompt, then thinking and a tool call, then the answer. */
const workedTurn = [
  { id: "u1", kind: "pi.user", text: "read the note" },
  { id: "a1", kind: "pi.assistant", text: "", thinking: "look at it" },
  { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
  { id: "a3", kind: "pi.assistant", text: "the answer" },
];

beforeEach(() => {
  // The derived cache and the disclosure store are module-level and identity-keyed, so
  // one test's transcript and one test's openings must not answer the next one's.
  clearDerivedTranscript();
  useTranscriptDisclosureStore.getState().clear();
});

describe("ChatMessageList", () => {
  it("shows the source waiting line only before an assistant reply exists", () => {
    const { rerender } = render(
      <ChatMessageList entries={[{ id: "u", kind: "pi.user", text: "hello" }]} running />,
    );
    expect(screen.getByText("Working…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Scroll to latest message" })).toBeNull();

    rerender(
      <ChatMessageList
        entries={[
          { id: "u", kind: "pi.user", text: "hello" },
          { id: "a", kind: "pi.assistant", text: "seen" },
        ]}
        running
      />,
    );
    expect(screen.queryByText("Working…")).toBeNull();
    expect(screen.getByText("seen")).toBeTruthy();
  });

  it("stamps the flow ladder: a response opens 12px, and so does the row after it", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "hello" },
          { id: "a1", kind: "pi.assistant", text: "there" },
          { id: "u2", kind: "pi.user", text: "again" },
        ]}
      />,
    );

    const rows = [...container.querySelectorAll("[data-chat-row]")];
    // The reply-only first Turn keeps its control line before the reply (DSR-12), so
    // the response is the third row. The control line is a turn-process header, not a
    // response, so only the row that follows the reply inherits the 12px answer gap: the
    // reply opens it on its own part mark.
    expect(rows.map((row) => row.getAttribute("data-chat-flow-part"))).toEqual([
      null,
      null,
      "response",
      null,
    ]);
    expect(rows.map((row) => row.getAttribute("data-chat-flow-after"))).toEqual([
      null,
      null,
      null,
      "response",
    ]);
  });

  it("does not carry the answer gap past an assistant-side row that is no response", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "go" },
          { id: "a1", kind: "pi.assistant", text: "", thinking: "think", tools: [readTool] },
          {
            id: "ctx1",
            kind: "da.context",
            text: "time reading",
            context: {
              source: "time",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "clock",
            },
          },
          { id: "a2", kind: "pi.assistant", text: "done" },
        ]}
      />,
    );

    const rows = [...container.querySelectorAll("[data-chat-transcript] > [data-chat-row]")];
    const contextAt = rows.findIndex((row) => row.textContent?.includes("Context injection"));
    // The row above the sourced context is the Turn's work: assistant-side, but not a
    // response. The context row must keep the default row rhythm the run's own rows have,
    // not the wider gap the ladder puts around an answer.
    expect(rows[contextAt - 1]?.getAttribute("data-chat-flow-part")).toBeNull();
    expect(rows[contextAt]?.getAttribute("data-chat-flow-after")).toBeNull();
    // An answer still opens its own gap and the row after it inherits the gap.
    expect(rows.at(-1)?.getAttribute("data-chat-flow-part")).toBe("response");
  });

  it("streams the entry the host marks partial, never one that only reads like it", () => {
    const { container, rerender } = render(
      <ChatMessageList entries={[{ id: "partial:abc", kind: "pi.assistant", text: "half" }]} />,
    );
    // A committed entry is settled however its id reads.
    expect(container.querySelector("[data-stream-caret]")).toBeNull();

    rerender(
      <ChatMessageList
        entries={[{ id: "a1", kind: "pi.assistant", text: "half", partial: true }]}
      />,
    );
    expect(container.querySelector("[data-stream-caret]")).not.toBeNull();
  });

  it("draws a committed goal round as the Goal round card, not the raw prompt", () => {
    const prompt = [
      "<goal_round>",
      'Objective: "Ship the release"',
      "Round: 1/256",
      "",
      "Continue working toward the objective in this same session.",
      "</goal_round>",
    ].join("\n");
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "g1", kind: "pi.user", text: prompt },
          { id: "a1", kind: "pi.assistant", text: "done" },
        ]}
      />,
    );

    expect(screen.getByText("Goal round")).toBeTruthy();
    expect(screen.getByText("Ship the release")).toBeTruthy();
    expect(screen.getByText("1 / 256")).toBeTruthy();
    expect(screen.getByText("Round instructions")).toBeTruthy();
    expect(container.textContent).not.toContain("<goal_round>");
  });

  it("keeps an ordinary message that only mentions the tag as a user bubble", () => {
    render(
      <ChatMessageList entries={[{ id: "u1", kind: "pi.user", text: "explain <goal_round>" }]} />,
    );

    expect(screen.getByText("explain <goal_round>")).toBeTruthy();
    expect(screen.queryByText("Goal round")).toBeNull();
  });
});

describe("ChatMessageList pending-history line", () => {
  it("draws upstream's loading line as the transcript's first flow child", () => {
    const { container } = render(<ChatMessageList entries={[]} loadingHistory />);

    const transcript = container.querySelector("[data-chat-transcript]");
    // The pending line is the reference's own first flow child, before the session log
    // and before any row; it is a plain line, so no placeholder row renders beside it.
    expect(transcript?.firstElementChild?.textContent).toBe("Loading history…");
    expect(transcript?.children).toHaveLength(1);
    expect(container.querySelector("[data-chat-row]")).toBeNull();
  });

  it("draws nothing while the page holds no pending-history fact", () => {
    const { container } = render(<ChatMessageList entries={[]} />);

    expect(container.querySelector("[data-chat-transcript]")?.textContent).toBe("");
    expect(screen.queryByText("Loading history…")).toBeNull();
  });
});

describe("ChatMessageList earlier page", () => {
  const prompt = { id: "u", kind: "pi.user", text: "hello" } as const;

  it("draws the host's earlier-page control as the transcript's first flow child", () => {
    const onLoadEarlier = vi.fn();
    const { container } = render(
      <ChatMessageList entries={[prompt]} hasMoreEarlier onLoadEarlier={onLoadEarlier} />,
    );

    const transcript = container.querySelector("[data-chat-transcript]");
    expect(transcript?.firstElementChild?.textContent).toBe("Load earlier");

    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  });

  it("draws no control while the host's window reaches the first entry", () => {
    render(<ChatMessageList entries={[prompt]} onLoadEarlier={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();
  });

  it("draws no control that could not act", () => {
    render(<ChatMessageList entries={[prompt]} hasMoreEarlier />);

    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();
  });

  it("keeps its seat with the reference's busy label and refuses a second click", () => {
    const onLoadEarlier = vi.fn();
    render(
      <ChatMessageList
        entries={[prompt]}
        hasMoreEarlier
        loadingEarlier
        onLoadEarlier={onLoadEarlier}
      />,
    );

    const busy = screen.getByRole("button", { name: "Loading…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(onLoadEarlier).not.toHaveBeenCalled();
  });

  it("does not draw the control over the settling pane's pending line", () => {
    render(<ChatMessageList entries={[]} hasMoreEarlier loadingHistory onLoadEarlier={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();
    expect(screen.getByText("Loading history…")).toBeTruthy();
  });

  it("numbers the loaded turns durably from the window's omitted-turn count", () => {
    const { container } = render(
      <ChatMessageList
        entries={[prompt, { id: "a", kind: "pi.assistant", text: "older answer" }]}
        turnOffset={4}
      />,
    );

    const rows = [...container.querySelectorAll("[data-chat-row]")];
    // The reply-only Turn's status line rides its first output row, so the loaded
    // window carries three rows numbered from the same durable Turn.
    expect(rows.map((row) => row.getAttribute("data-chat-turn"))).toEqual(["5", "5", "5"]);
  });
});

describe("ChatMessageList pending run footer", () => {
  it("mounts the footer as the run's last row and drops the streaming caret", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u", kind: "pi.user", text: "go" },
          { id: "a", kind: "pi.assistant", text: "working", partial: true },
        ]}
        running
        pendingRunFooter={<p data-testid="pending-run-row">Running 0:03</p>}
      />,
    );

    const content = container.querySelector("[data-chat-content]");
    expect(content?.lastElementChild?.getAttribute("data-testid")).toBe("pending-run-row");
    // The footer already says the run is in flight, so the caret beside the
    // streaming text would be a second indicator for the same fact.
    expect(container.querySelector("[data-stream-caret]")).toBeNull();
  });

  it("takes the waiting line's place when the run has produced no row yet", () => {
    render(
      <ChatMessageList
        entries={[{ id: "u", kind: "pi.user", text: "go" }]}
        running
        pendingRunFooter={<p data-testid="pending-run-row">Running 0:03</p>}
      />,
    );
    expect(screen.queryByText("Working…")).toBeNull();
  });

  it("keeps the waiting line and caret when no footer is provided", () => {
    const waiting = render(
      <ChatMessageList entries={[{ id: "u", kind: "pi.user", text: "go" }]} running />,
    );
    expect(waiting.getByText("Working…")).toBeTruthy();
    waiting.unmount();

    const streaming = render(
      <ChatMessageList
        entries={[{ id: "a", kind: "pi.assistant", text: "half", partial: true }]}
        running
      />,
    );
    expect(streaming.container.querySelector("[data-stream-caret]")).not.toBeNull();
  });
});

describe("ChatMessageList grouping and folds", () => {
  it("draws one process group for consecutive work, and a reply closes it", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "go" },
          { id: "a1", kind: "pi.assistant", text: "", thinking: "thinking one" },
          { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
          { id: "a3", kind: "pi.assistant", text: "first answer" },
          { id: "a4", kind: "pi.assistant", text: "", thinking: "thinking two" },
          { id: "a5", kind: "pi.assistant", text: "second answer" },
        ]}
      />,
    );

    const groups = [...container.querySelectorAll("[data-chat-process-group]")];
    // The two consecutive process entries share one section; the reply between them
    // closes it, so the later thinking block opens a second one.
    expect(groups).toHaveLength(2);
    expect(groups[0]?.textContent).toContain("note.txt");
    // A reply is never a member: it is what ends the run.
    expect(groups[0]?.textContent).not.toContain("first answer");
    expect(groups[1]?.textContent).not.toContain("first answer");
  });

  it("folds a settled turn's work and keeps the closing answer out of the fold", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="standard" />);
    const fold = container.querySelector("[data-chat-turn-process]");
    expect(fold).not.toBeNull();
    expect(fold?.textContent).toContain("note.txt");
    expect(fold?.textContent).not.toContain("the answer");
    expect(container.textContent).toContain("the answer");
  });

  it("keeps a closed fold's body in the DOM and opens exactly one disclosure", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="standard" />);
    const fold = container.querySelector("[data-chat-turn-process]");
    const trigger = fold?.querySelector("[data-disclosure-row]");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    // Browser find has to reach the folded work, so the body is mounted while closed.
    expect(fold?.textContent).toContain("note.txt");
    const closed = fold?.querySelectorAll("[hidden='until-found']").length ?? 0;
    expect(closed).toBeGreaterThan(0);

    fireEvent.click(trigger!);

    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(fold?.querySelectorAll("[hidden='until-found']").length).toBe(closed - 1);
  });

  it("makes Compact, Standard and Detailed differ on a settled turn", () => {
    const compact = render(<ChatMessageList entries={workedTurn} mode="compact" />);
    const compactFold = compact.container.querySelector(
      "[data-chat-turn-process]:not([data-turn-status])",
    );
    expect(compactFold?.querySelector("[data-disclosure-row]")?.textContent).toContain("Completed");
    expect(compactFold?.querySelector("[data-chat-turn-process-meta]")).toBeNull();
    expect(compact.getByText("note.txt").closest("[hidden]")).not.toBeNull();
    compact.unmount();

    const standard = render(<ChatMessageList entries={workedTurn} mode="standard" />);
    expect(standard.container.querySelector("[data-chat-turn-process-meta]")?.textContent).toBe(
      "Reads · 1 call",
    );
    standard.unmount();

    const detailed = render(<ChatMessageList entries={workedTurn} mode="detailed" />);
    expect(detailed.container.querySelector("[data-turn-status]")?.textContent).toContain(
      "Reads · 1 call",
    );
    expect(
      detailed.container.querySelector("[data-chat-turn-process]:not([data-turn-status])"),
    ).toBeNull();
    expect(detailed.getByText("note.txt").closest("[hidden]")).toBeNull();
  });

  it("composes a settled Turn's summary from its category and count", () => {
    const failedTool = { ...readTool, rowState: "error" as const };
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "read the note" },
          { id: "a2", kind: "pi.assistant", text: "", tools: [failedTool] },
          { id: "a3", kind: "pi.assistant", text: "the answer" },
        ]}
        mode="standard"
      />,
    );

    expect(container.querySelector("[data-chat-turn-process-meta]")?.textContent).toBe(
      "Reads · 1 call · 1 failed",
    );
  });

  it("keeps a reply-only Turn's status line and draws no category summary", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "hi" },
          { id: "a1", kind: "pi.assistant", text: "hello" },
        ]}
      />,
    );

    const status = container.querySelector("[data-turn-status]");
    expect(status?.textContent).toContain("Completed");
    expect(container.querySelector("[data-chat-turn-process-meta]")).toBeNull();
  });

  it("keeps no summary on a settled Turn whose only work was reasoning", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "think" },
          { id: "a1", kind: "pi.assistant", text: "", thinking: "weighing" },
          { id: "a2", kind: "pi.assistant", text: "done" },
        ]}
        mode="standard"
      />,
    );

    // The category line is a call summary; a call-less Turn composes none.
    expect(container.querySelector("[data-chat-turn-process]")).not.toBeNull();
    expect(container.querySelector("[data-chat-turn-process-meta]")).toBeNull();
  });

  it("never folds the running turn, and still keeps a closed reply-only Turn's line", () => {
    const running = render(<ChatMessageList entries={workedTurn} running />);
    expect(running.container.querySelector("[data-chat-turn-process]")).toBeNull();

    const quiet = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "hi" },
          { id: "a1", kind: "pi.assistant", text: "hello" },
        ]}
      />,
    );
    expect(quiet.container.querySelector("[data-turn-status]")).not.toBeNull();
  });

  it("leaves a row the reader opened open across a change of mode", () => {
    const entries = [
      { id: "u1", kind: "pi.user", text: "go" },
      { id: "a1", kind: "pi.assistant", text: "", thinking: "thinking" },
    ];
    const { container, rerender } = render(
      <ChatMessageList conversationId="s1" entries={entries} running mode="standard" />,
    );
    // The group's OWN disclosure row, not a nested member's: the header is the section's
    // first child, and ungrouped there is no header at all.
    const trigger = () =>
      container.querySelector("[data-chat-process-group] > div > div > [data-disclosure-row]");
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger()!);
    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");

    // `detailed` drops the group header while the Turn runs, so the row unmounts. The
    // reader's own state, keyed by row identity rather than by mode, is what brings it back.
    rerender(<ChatMessageList conversationId="s1" entries={entries} running mode="detailed" />);
    expect(trigger()).toBeNull();

    rerender(<ChatMessageList conversationId="s1" entries={entries} running mode="standard" />);
    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");
  });

  /**
   * The member-row half of the same rule: a tool card or a Think body the reader opened is
   * keyed by its own identity, so the remount a fold transition or a mode swap performs
   * brings the reader's choice back instead of closing the body under them.
   */
  const memberTurn = [
    { id: "u1", kind: "pi.user", text: "go" },
    { id: "a1", kind: "pi.assistant", text: "", thinking: "look at it" },
    { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
    { id: "a3", kind: "pi.assistant", text: "the answer" },
  ];

  const groupRow = (root: HTMLElement): Element | null =>
    root.querySelector("[data-chat-process-group] > div > div > [data-disclosure-row]");
  const cardRow = (root: HTMLElement): Element | null =>
    root.querySelector('[data-tool="read"] [data-disclosure-row]');
  const thinkRow = (): Element | null => screen.getByText("Think").closest("[data-disclosure-row]");

  it("brings a tool card and a Think body back open after the list is remounted", () => {
    const view = () => <ChatMessageList conversationId="s1" entries={memberTurn} mode="standard" />;
    const first = render(view());
    // Open the group, then a member row and the reasoning row inside it.
    fireEvent.click(groupRow(first.container)!);
    fireEvent.click(cardRow(first.container)!);
    fireEvent.click(thinkRow()!);
    expect(cardRow(first.container)?.getAttribute("aria-expanded")).toBe("true");
    expect(thinkRow()?.getAttribute("aria-expanded")).toBe("true");

    first.unmount();
    const second = render(view());

    expect(cardRow(second.container)?.getAttribute("aria-expanded")).toBe("true");
    expect(thinkRow()?.getAttribute("aria-expanded")).toBe("true");
    // The bodies came back, not only the chevrons.
    expect(second.container.querySelector('[data-tool="read"] [data-body-indent]')).toBeTruthy();
    expect(screen.getByText("look at it")).toBeTruthy();
  });

  it("keeps a member row open through a plain group toggle, which never unmounts it", () => {
    const { container } = render(
      <ChatMessageList conversationId="s1" entries={memberTurn} mode="standard" />,
    );
    fireEvent.click(groupRow(container)!);
    fireEvent.click(cardRow(container)!);

    fireEvent.click(groupRow(container)!);
    expect(cardRow(container)?.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(groupRow(container)!);

    expect(cardRow(container)?.getAttribute("aria-expanded")).toBe("true");
  });

  it("brings a member row back open when a mode change swaps the grouped body for the flat one", () => {
    const { container, rerender } = render(
      <ChatMessageList conversationId="s1" entries={memberTurn} running mode="standard" />,
    );
    fireEvent.click(cardRow(container)!);
    expect(cardRow(container)?.getAttribute("aria-expanded")).toBe("true");

    // `detailed` drops the group header while the Turn runs: the members move to the flat
    // body, which unmounts the row that held the card.
    rerender(<ChatMessageList conversationId="s1" entries={memberTurn} running mode="detailed" />);
    expect(groupRow(container)).toBeNull();
    expect(cardRow(container)?.getAttribute("aria-expanded")).toBe("true");

    rerender(<ChatMessageList conversationId="s1" entries={memberTurn} running mode="standard" />);
    expect(cardRow(container)?.getAttribute("aria-expanded")).toBe("true");
  });

  it("keys two calls apart, so opening one does not open the other", () => {
    const entries = [
      { id: "u1", kind: "pi.user", text: "go" },
      {
        id: "a1",
        kind: "pi.assistant",
        text: "",
        tools: [readTool, { ...readTool, id: "read-2", input: JSON.stringify({ path: "b.txt" }) }],
      },
      { id: "a2", kind: "pi.assistant", text: "done" },
    ];
    const { container } = render(
      <ChatMessageList conversationId="s1" entries={entries} mode="standard" />,
    );
    const cards = (): Element[] => [
      ...container.querySelectorAll('[data-tool="read"] [data-disclosure-row]'),
    ];

    expect(cards()).toHaveLength(2);
    fireEvent.click(cards()[0]!);

    expect(cards()[0]?.getAttribute("aria-expanded")).toBe("true");
    expect(cards()[1]?.getAttribute("aria-expanded")).toBe("false");
    // Two identities, two keys: the store holds only the row the reader opened.
    expect(Object.keys(useTranscriptDisclosureStore.getState().openByKey)).toHaveLength(1);
  });
});

/** A settled Turn whose process runs sit on both sides of an intermediate reply. */
const repliedTurn = [
  { id: "u1", kind: "pi.user", text: "go" },
  { id: "a1", kind: "pi.assistant", text: "", thinking: "one" },
  { id: "a2", kind: "pi.assistant", text: "first answer" },
  { id: "a3", kind: "pi.assistant", text: "", tools: [readTool] },
  { id: "a4", kind: "pi.assistant", text: "final answer" },
];

describe("ChatMessageList replies after collapse", () => {
  it("keeps every reply visible and hides only the process runs under 'all'", () => {
    const { container } = render(<ChatMessageList entries={repliedTurn} mode="standard" />);
    const fold = container.querySelector("[data-chat-turn-process]");
    const body = fold?.querySelector("[data-body-indent]");

    // The fold is closed, but its body stays in flow: the intermediate reply keeps its
    // seat between the hidden process runs.
    expect(fold?.querySelector("[data-disclosure-row]")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(body?.getAttribute("hidden")).toBeNull();
    expect(screen.getByText("first answer").closest("[hidden]")).toBeNull();
    const runs = [...(fold?.querySelectorAll("[data-chat-fold-process]") ?? [])];
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.getAttribute("hidden") === "until-found")).toBe(true);
    // The closing answer stays outside the fold range entirely.
    expect(screen.getByText("final answer").closest("[data-chat-turn-process]")).toBeNull();
  });

  it("folds the intermediate reply away with the process under 'final'", () => {
    const { container } = render(
      <ChatMessageList entries={repliedTurn} mode="standard" foldedReplies="final" />,
    );
    const fold = container.querySelector("[data-chat-turn-process]");
    const body = fold?.querySelector("[data-body-indent]");

    // The body itself stays in flow now so non-process rows keep their seats; each
    // process run and the intermediate reply hide in their own searchable seats, and the
    // closing answer still sits outside the fold.
    expect(body?.getAttribute("hidden")).toBeNull();
    expect(
      screen.getByText("first answer").closest("[data-chat-fold-reply]")?.getAttribute("hidden"),
    ).toBe("until-found");
    const runs = [...(fold?.querySelectorAll("[data-chat-fold-process]") ?? [])];
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.getAttribute("hidden") === "until-found")).toBe(true);
    expect(screen.getByText("final answer").closest("[data-chat-turn-process]")).toBeNull();
  });

  it("keeps a fold the reader opened open across a change of reply preference", () => {
    const { container, rerender } = render(
      <ChatMessageList
        conversationId="s1"
        entries={workedTurn}
        mode="standard"
        foldedReplies="final"
      />,
    );
    const trigger = () =>
      container.querySelector(
        "[data-chat-turn-process]:not([data-turn-status]) > div > div > [data-disclosure-row]",
      );
    expect(trigger()?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger()!);

    rerender(
      <ChatMessageList
        conversationId="s1"
        entries={workedTurn}
        mode="standard"
        foldedReplies="all"
      />,
    );

    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");
  });
});

/** One settled Turn with a subagent notice inside its range, between two process runs. */
const noticeTurn = [
  { id: "u1", kind: "pi.user", text: "go" },
  { id: "a1", kind: "pi.assistant", text: "", thinking: "look at it" },
  {
    id: "n1",
    kind: "da.context",
    text: "the child finished its copy",
    context: {
      source: "subagent",
      producer: "host",
      timestamp: 1_700_000_000_000,
      form: "notice",
    },
  },
  { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
  { id: "a3", kind: "pi.assistant", text: "the answer" },
];

/** The same notice-bearing Turn, with an intermediate reply between its two runs. */
const noticeRepliedTurn = [
  { id: "u1", kind: "pi.user", text: "go" },
  { id: "a1", kind: "pi.assistant", text: "", thinking: "one" },
  {
    id: "n1",
    kind: "da.context",
    text: "the child finished its copy",
    context: {
      source: "subagent",
      producer: "host",
      timestamp: 1_700_000_000_000,
      form: "notice",
    },
  },
  { id: "a2", kind: "pi.assistant", text: "first answer" },
  { id: "a3", kind: "pi.assistant", text: "", tools: [readTool] },
  { id: "a4", kind: "pi.assistant", text: "final answer" },
];

describe("ChatMessageList notice-bearing folds", () => {
  it("folds a notice-bearing Turn behind one control and keeps the notice visible in order", () => {
    const { container } = render(<ChatMessageList entries={noticeTurn} mode="standard" />);
    const folds = [
      ...container.querySelectorAll("[data-chat-turn-process]:not([data-turn-status])"),
    ];
    expect(folds).toHaveLength(1);
    const fold = folds[0]!;

    // One control, closed, with both process runs behind it and mounted for find.
    expect(fold.querySelector("[data-disclosure-row]")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
    const runs = [...fold.querySelectorAll("[data-chat-fold-process]")];
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.getAttribute("hidden") === "until-found")).toBe(true);
    expect(screen.getByText("look at it").closest("[hidden]")).not.toBeNull();

    // The notice keeps its own row inside the same fold body, never hidden, between the
    // two hidden runs in original order.
    const notice = container.querySelector("[data-chat-notice]");
    expect(notice).not.toBeNull();
    expect(notice?.closest("[hidden]")).toBeNull();
    expect(notice?.closest("[data-chat-turn-process]")).toBe(fold);
    const ordered = [...fold.querySelectorAll("[data-chat-fold-process], [data-chat-notice]")].map(
      (node) => (node.hasAttribute("data-chat-notice") ? "notice" : "process"),
    );
    expect(ordered).toEqual(["process", "notice", "process"]);

    // The row's own disclosure still opens its model-facing text.
    fireEvent.click(within(notice as HTMLElement).getByRole("button"));
    expect(screen.getByText("the child finished its copy").closest("[hidden]")).toBeNull();
  });

  it("reveals every segment from a later search match without closing its open Turn owner", () => {
    const { container } = render(<ChatMessageList entries={noticeTurn} mode="standard" />);
    const fold = container.querySelector("[data-chat-turn-process]")!;
    const trigger = fold.querySelector<HTMLElement>("[data-disclosure-row]")!;
    const runs = [...fold.querySelectorAll<HTMLElement>("[data-chat-fold-process]")];
    expect(runs).toHaveLength(2);
    expect(
      document.getElementById(trigger.getAttribute("aria-controls")!)?.contains(runs[1]!),
    ).toBe(true);

    fireEvent(runs[1]!, new Event("beforematch", { bubbles: true }));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(runs.every((run) => !run.hasAttribute("hidden"))).toBe(true);

    // Finding text inside a still-closed group bubbles through the already-open Turn.
    // Its owner must reveal idempotently, never toggle the whole Turn closed again.
    const groupTrigger = runs[1]!.querySelector<HTMLElement>("[data-disclosure-row]")!;
    const groupBody = document.getElementById(groupTrigger.getAttribute("aria-controls")!)!;
    expect(groupBody.getAttribute("hidden")).toBe("until-found");
    fireEvent(groupBody, new Event("beforematch", { bubbles: true }));
    expect(groupTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(runs.every((run) => !run.hasAttribute("hidden"))).toBe(true);
    expect(container.querySelector("[data-chat-notice]")?.closest("[hidden]")).toBeNull();
  });

  it("shares reply-search reveal and keyboard collapse across all process seats", () => {
    const { container } = render(
      <ChatMessageList entries={noticeRepliedTurn} mode="standard" foldedReplies="final" />,
    );
    const fold = container.querySelector("[data-chat-turn-process]")!;
    const trigger = fold.querySelector<HTMLElement>("[data-disclosure-row]")!;
    const seats = [
      ...fold.querySelectorAll<HTMLElement>("[data-chat-fold-process], [data-chat-fold-reply]"),
    ];
    const reply = fold.querySelector<HTMLElement>("[data-chat-fold-reply]")!;
    expect(seats).toHaveLength(3);
    expect(seats.every((seat) => seat.getAttribute("hidden") === "until-found")).toBe(true);

    fireEvent(reply, new Event("beforematch", { bubbles: true }));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(seats.every((seat) => !seat.hasAttribute("hidden"))).toBe(true);
    expect(screen.getByText("first answer").closest("[hidden]")).toBeNull();

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(seats.every((seat) => seat.getAttribute("hidden") === "until-found")).toBe(true);
    expect(container.querySelector("[data-chat-notice]")?.closest("[hidden]")).toBeNull();
    expect(screen.getByText("final answer").closest("[data-chat-turn-process]")).toBeNull();
  });

  it("preserves historical and latest notice-bearing Turns across every reading policy", () => {
    const second = noticeRepliedTurn.map((entry) => ({
      ...entry,
      id: `second-${entry.id}`,
      ...("tools" in entry && entry.tools
        ? {
            tools: entry.tools.map((tool) => ({ ...tool, id: `second-${tool.id}` })),
          }
        : {}),
    }));
    const entries = [...noticeRepliedTurn, ...second];
    for (const mode of WORK_DETAILS_MODES) {
      for (const collapseTiming of COLLAPSE_TIMINGS) {
        for (const foldedReplies of FOLDED_REPLIES) {
          const label = `${mode}/${collapseTiming}/${foldedReplies}`;
          const { container, rerender, unmount } = render(
            <ChatMessageList
              entries={entries}
              mode={mode}
              collapseTiming={collapseTiming}
              foldedReplies={foldedReplies}
            />,
          );
          const assertTurn = (turn: number, latest: boolean) => {
            // Verbose draws no whole-Turn row at all: its runs are flat rows, never seats.
            if (mode === "verbose") {
              expect(
                container.querySelector(
                  `[data-chat-turn-process="${turn}"]:not([data-turn-status])`,
                ),
                `${label} turn ${turn}`,
              ).toBeNull();
              expect(container.querySelectorAll("[data-chat-fold-process]"), label).toHaveLength(0);
              return;
            }
            const hidden = !(latest && (mode === "detailed" || collapseTiming === "next-input"));
            const owner = container.querySelector(`[data-chat-turn-process="${turn}"]`)!;
            expect(owner, label).not.toBeNull();
            const seats = [...owner.querySelectorAll("[data-chat-fold-process]")];
            expect(seats.length, `${label} turn ${turn}`).toBe(hidden ? 2 : 0);
            expect(
              seats.every((seat) => seat.hasAttribute("hidden") === hidden),
              label,
            ).toBe(true);
          };
          assertTurn(1, false);
          assertTurn(2, true);
          expect(container.querySelectorAll("[data-chat-notice]").length, label).toBe(2);
          expect(
            [...container.querySelectorAll("[data-chat-notice]")].every(
              (notice) => notice.closest("[hidden]") === null,
            ),
            label,
          ).toBe(true);
          expect(
            screen.getAllByText("first answer").map((reply) => reply.closest("[hidden]") !== null),
            label,
          ).toEqual([
            mode !== "verbose" && foldedReplies === "final",
            mode !== "verbose" &&
              mode !== "detailed" &&
              collapseTiming === "completion" &&
              foldedReplies === "final",
          ]);
          rerender(
            <ChatMessageList
              entries={[...entries, { id: "next-user", kind: "pi.user", text: "continue" }]}
              mode={mode}
              collapseTiming={collapseTiming}
              foldedReplies={foldedReplies}
            />,
          );
          assertTurn(2, false);
          expect(
            screen.getAllByText("first answer").map((reply) => reply.closest("[hidden]") !== null),
            label,
          ).toEqual([
            mode !== "verbose" && foldedReplies === "final",
            mode !== "verbose" && foldedReplies === "final",
          ]);
          expect(
            [...container.querySelectorAll("[data-chat-notice]")].every(
              (notice) => notice.closest("[hidden]") === null,
            ),
            label,
          ).toBe(true);
          unmount();
        }
      }
    }
  });

  it.each(["compact", "standard", "detailed"] as const)(
    "keeps the %s deferred status after leading notices and preserves counts across split runs",
    (mode) => {
      const { container } = render(
        <ChatMessageList
          entries={[
            noticeTurn[0]!,
            { ...noticeTurn[2]!, id: "leading-notice" },
            {
              ...noticeTurn[1]!,
              tools: [{ ...readTool, id: "read-before-notice" }],
            },
            ...noticeTurn.slice(2),
          ]}
          mode={mode}
          collapseTiming="next-input"
        />,
      );
      const statuses = [...container.querySelectorAll("[data-turn-status]")];
      expect(statuses).toHaveLength(1);
      const status = statuses[0]!;
      const groups = [...container.querySelectorAll("[data-chat-process-group]")];
      expect(groups).toHaveLength(2);
      const notices = [...container.querySelectorAll("[data-chat-notice]")];
      expect(notices).toHaveLength(2);
      expect(
        notices[0]!.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(
        status.compareDocumentPosition(groups[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(
        groups[0]!.compareDocumentPosition(notices[1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(
        notices[1]!.compareDocumentPosition(groups[1]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(notices.every((notice) => notice.closest("[hidden]") === null)).toBe(true);
      const summary = status.querySelector("[data-chat-turn-process-meta]");
      expect(summary?.textContent ?? null).toBe(mode === "compact" ? null : "Reads · 2 calls");
      // Each grouped header states only its own run, not a duplicate merged count.
      const groupCounts = [...container.querySelectorAll("[data-chat-group-meta]")];
      expect(groupCounts.map((meta) => meta.textContent)).toEqual(
        mode === "detailed" ? [] : ["1 call", "1 call"],
      );
      expect(container.querySelectorAll("[data-chat-turn-process-meta]")).toHaveLength(
        mode === "compact" ? 0 : 1,
      );
    },
  );

  it("keeps the status line and the visible run for a Turn whose range holds no process segment", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "go" },
          {
            id: "n1",
            kind: "da.context",
            text: "a child finished",
            context: {
              source: "subagent",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "notice",
            },
          },
          { id: "a1", kind: "pi.assistant", text: "the answer" },
        ]}
        mode="standard"
      />,
    );

    // No segment to hide: no fold, and the Turn keeps the title-only status line before
    // its run instead of a disclosure around nothing.
    expect(container.querySelector("[data-chat-turn-process]:not([data-turn-status])")).toBeNull();
    expect(container.querySelector("[data-turn-status]")?.textContent).toContain("Completed");
    expect(container.querySelector("[data-chat-notice]")?.closest("[hidden]")).toBeNull();
    expect(screen.getByText("the answer").closest("[hidden]")).toBeNull();
  });

  it("keeps the notice visible while 'Final answer only' hides the work and the reply", () => {
    const { container } = render(
      <ChatMessageList entries={noticeRepliedTurn} mode="standard" foldedReplies="final" />,
    );
    const fold = container.querySelector("[data-chat-turn-process]");
    expect(fold).not.toBeNull();

    const notice = container.querySelector("[data-chat-notice]");
    expect(notice?.closest("[hidden]")).toBeNull();
    expect(notice?.closest("[data-chat-turn-process]")).toBe(fold);
    // The notice's own row and its model-facing text stay readable with the fold closed.
    fireEvent.click(within(notice as HTMLElement).getByRole("button"));
    expect(screen.getByText("the child finished its copy").closest("[hidden]")).toBeNull();
    expect(
      screen.getByText("first answer").closest("[data-chat-fold-reply]")?.getAttribute("hidden"),
    ).toBe("until-found");
    const runs = [...(fold?.querySelectorAll("[data-chat-fold-process]") ?? [])];
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.getAttribute("hidden") === "until-found")).toBe(true);
    // The closing answer sits outside the fold and stays visible.
    expect(screen.getByText("final answer").closest("[hidden]")).toBeNull();
  });

  it("keeps the notice and the intermediate reply visible under 'All replies'", () => {
    const { container } = render(
      <ChatMessageList entries={noticeRepliedTurn} mode="standard" foldedReplies="all" />,
    );
    const fold = container.querySelector("[data-chat-turn-process]");
    expect(fold).not.toBeNull();

    expect(container.querySelector("[data-chat-notice]")?.closest("[hidden]")).toBeNull();
    expect(screen.getByText("first answer").closest("[hidden]")).toBeNull();
    const runs = [...(fold?.querySelectorAll("[data-chat-fold-process]") ?? [])];
    expect(runs).toHaveLength(2);
    expect(runs.every((run) => run.getAttribute("hidden") === "until-found")).toBe(true);
  });
});

/**
 * One non-process row placed between two process runs of a settled Turn. The fold hides
 * the runs around it and leaves the boundary where the stream put it. `splits` is false
 * for an entry the layout draws no item for: it closes no run, so the work on either side
 * folds into one seat and nothing is lost.
 */
const retainedBoundaries: readonly {
  name: string;
  entry: TranscriptEntry;
  /** The row this boundary draws, or null when it draws none. */
  row: (container: HTMLElement) => Element | null;
  splits: boolean;
}[] = [
  {
    name: "a sourced notice",
    entry: {
      id: "n1",
      kind: "da.context",
      text: "the child finished its copy",
      context: {
        source: "subagent",
        producer: "host",
        timestamp: 1_700_000_000_000,
        form: "notice",
      },
    },
    row: (container) => container.querySelector("[data-chat-notice]"),
    splits: true,
  },
  {
    name: "another agent's relay",
    entry: {
      id: "r1",
      kind: "da.context",
      text: "the sibling agent answered",
      context: {
        source: "subagent",
        producer: "host",
        timestamp: 1_700_000_000_000,
        form: "relay",
      },
    },
    row: (container) => container.querySelector("[data-chat-notice]"),
    splits: true,
  },
  {
    name: "a quiet context record",
    entry: {
      id: "c1",
      kind: "da.context",
      text: "instructions updated",
      context: { source: "instruction", producer: "host", timestamp: 1_700_000_000_000 },
    },
    row: (container) => container.querySelector("[data-chat-context]"),
    splits: true,
  },
  {
    name: "a legacy system line",
    entry: { id: "s1", kind: "pi.system", text: "environment ready" },
    // The legacy line draws no data seam of its own; the suite reads it by its text.
    row: (container) => within(container).queryByText("environment ready"),
    splits: true,
  },
  {
    name: "a committed compaction",
    entry: {
      id: "cmp1",
      kind: "pi.compaction",
      text: "",
      compaction: { manual: true, reason: "manual", summary: "the summary" },
    },
    row: (container) => container.querySelector("[data-chat-compaction-item]"),
    splits: true,
  },
  {
    name: "a terminal error",
    entry: { id: "e1", kind: "pi.assistant", text: "", stopReason: "error", error: "boom" },
    row: (container) => container.querySelector('[role="alert"]'),
    splits: true,
  },
  {
    name: "a reply-less output cap",
    entry: { id: "cap1", kind: "pi.assistant", text: "", stopReason: "length" },
    row: (container) => container.querySelector("[data-output-cap]"),
    splits: true,
  },
  {
    name: "an unrecognized entry",
    entry: { id: "x1", kind: "da.future-row", text: "future" },
    row: (container) => container.querySelector("[data-unknown-row]"),
    splits: true,
  },
  {
    name: "an empty sourced row",
    entry: {
      id: "empty1",
      kind: "da.context",
      text: "   ",
      context: { source: "subagent", producer: "host", timestamp: 1_700_000_000_000 },
    },
    row: () => null,
    splits: false,
  },
];

describe("ChatMessageList retained non-process boundaries", () => {
  it.each(retainedBoundaries)(
    "hides the runs around $name and leaves its row in stream order",
    ({ name: boundary, entry, row, splits }) => {
      const { container } = render(
        <ChatMessageList
          entries={[
            { id: "u1", kind: "pi.user", text: "go" },
            {
              id: "a1",
              kind: "pi.assistant",
              text: "",
              tools: [{ ...readTool, id: "read-before" }],
            },
            entry,
            {
              id: "a2",
              kind: "pi.assistant",
              text: "",
              tools: [{ ...readTool, id: "read-after" }],
            },
            { id: "a3", kind: "pi.assistant", text: "the answer" },
          ]}
          mode="standard"
        />,
      );

      // One control per Turn, with both runs behind it.
      const fold = container.querySelector("[data-chat-turn-process]:not([data-turn-status])");
      expect(fold).not.toBeNull();
      const seats = [...(fold?.querySelectorAll<HTMLElement>("[data-chat-fold-process]") ?? [])];
      expect(seats).toHaveLength(splits ? 2 : 1);
      expect(seats.every((seat) => seat.getAttribute("hidden") === "until-found")).toBe(true);
      // Every group header is inside a seat: no run is left in flow, and no run is dropped.
      const groups = [...(fold?.querySelectorAll("[data-chat-process-group]") ?? [])];
      expect(groups.every((group) => group.closest("[data-chat-fold-process]") !== null)).toBe(
        true,
      );

      const boundaryRow = row(container);
      if (!splits) {
        expect(boundaryRow).toBeNull();
        return;
      }
      if (boundaryRow === null) throw new Error(`expected a row for ${boundary}`);
      expect(boundaryRow.closest("[hidden]")).toBeNull();
      expect(boundaryRow.closest("[data-chat-turn-process]")).toBe(fold);
      // The boundary sits between the two hidden runs in original order.
      const before = seats[0];
      const after = seats[1];
      if (before === undefined || after === undefined) throw new Error("expected two seats");
      expect(
        before.compareDocumentPosition(boundaryRow) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(
        boundaryRow.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
    },
  );
});

describe("ChatMessageList Turn status line (DSR-12)", () => {
  const replyOnly = [
    { id: "u1", kind: "pi.user", text: "one" },
    { id: "a1", kind: "pi.assistant", text: "answer one" },
  ];
  const workedSecond = [
    { id: "u2", kind: "pi.user", text: "two" },
    { id: "a2", kind: "pi.assistant", text: "", thinking: "work" },
    { id: "a3", kind: "pi.assistant", text: "answer two" },
  ];
  const statusRows = (container: HTMLElement): Element[] => [
    ...container.querySelectorAll("[data-turn-status]"),
  ];
  const foldRows = (container: HTMLElement): Element[] => [
    ...container.querySelectorAll("[data-chat-turn-process]:not([data-turn-status])"),
  ];

  it("keeps a historical reply-only Turn's recorded clock", () => {
    const { container } = render(
      <ChatMessageList
        entries={[...replyOnly, ...workedSecond]}
        mode="standard"
        turns={[
          { index: 1, kind: "human", ranMs: 4000 },
          { index: 2, kind: "human", ranMs: 600 },
        ]}
      />,
    );

    // Turn 2 folds; Turn 1 has no fold plan and states its own line before the reply
    // it anchors (the reference's title-only control, TurnProcessNodeView.tsx:10-34).
    expect(statusRows(container).map((row) => row.textContent)).toEqual(["Completed in 4s"]);
    expect(foldRows(container)).toHaveLength(1);
    expect(statusRows(container)[0]?.parentElement?.nextElementSibling?.textContent).toContain(
      "answer one",
    );
  });

  it("keeps the latest reply-only Turn's clock under either collapse timing", () => {
    for (const mode of ["standard", "detailed"] as const) {
      const { container, unmount } = render(
        <ChatMessageList
          entries={replyOnly}
          mode={mode}
          turns={[{ index: 1, kind: "human", ranMs: 4000 }]}
        />,
      );
      expect(
        statusRows(container).map((row) => row.textContent),
        mode,
      ).toEqual(["Completed in 4s"]);
      expect(foldRows(container), mode).toEqual([]);
      unmount();
    }
  });

  it("draws no second line beside a fold header", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="standard" />);
    expect(foldRows(container)).toHaveLength(1);
    expect(statusRows(container)).toEqual([]);
  });

  it("draws the deferred latest exchange's status exactly once", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="detailed" />);
    expect(statusRows(container)).toHaveLength(1);
    expect(foldRows(container)).toEqual([]);
  });

  it("draws no status for the running Turn", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} running />);
    expect(statusRows(container)).toEqual([]);
  });

  it("draws Verbose's outcome as a plain status row with no whole-Turn disclosure", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="verbose" />);
    expect(foldRows(container)).toEqual([]);
    expect(statusRows(container)).toHaveLength(1);
    const status = statusRows(container)[0]!;
    // No disclosure row, and no turn-process rule or header gap around the plain line.
    expect(status.closest("[data-disclosure-row]")).toBeNull();
    expect(status.closest('[data-chat-flow-kind="turn-process"]')).toBeNull();
  });

  it("draws no status for the preamble before the first human Turn", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "a0", kind: "pi.assistant", text: "", thinking: "prelude" },
          { id: "a1", kind: "pi.assistant", text: "opening" },
        ]}
      />,
    );
    expect(statusRows(container)).toEqual([]);
  });

  it("draws no status for a Turn that holds only its input", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "ctx1",
            kind: "da.context",
            text: "runtime snapshot",
            context: {
              source: "runtime-context",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "snapshot",
            },
          },
          { id: "u1", kind: "pi.user", text: "hello" },
        ]}
      />,
    );
    // The context batch and the prompt are the Turn's own inputs; there is no control
    // seat after them, so no line is invented.
    expect(statusRows(container)).toEqual([]);
  });

  it("places the line after the Turn's input rows, never before the prompt", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "ctx1",
            kind: "da.context",
            text: "runtime snapshot",
            context: {
              source: "runtime-context",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "snapshot",
            },
          },
          { id: "u1", kind: "pi.user", text: "hello" },
          { id: "a1", kind: "pi.assistant", text: "hi" },
        ]}
      />,
    );

    const rows = [...container.querySelectorAll("[data-chat-transcript] > [data-chat-row]")];
    const statusAt = rows.findIndex((row) => row.querySelector("[data-turn-status]") !== null);
    const userAt = rows.findIndex((row) => row.textContent === "hello");
    const replyAt = rows.findIndex((row) => row.textContent === "hi");
    expect(userAt).toBeGreaterThanOrEqual(0);
    expect(statusAt).toBeGreaterThan(userAt);
    expect(statusAt).toBeLessThan(replyAt);
  });
});

describe("ChatMessageList Turn status line (TR-1)", () => {
  const bashTool = {
    id: "bash-1",
    name: "bash",
    rowState: "ok" as const,
    input: JSON.stringify({ command: "ls" }),
    output: "ok",
  };
  // One Turn with two process runs, separated by a reply: the first group header states
  // only its own run, so the Turn's merged line is the one place both counts are said.
  const twoRuns = [
    { id: "u1", kind: "pi.user", text: "two runs" },
    { id: "a1", kind: "pi.assistant", text: "", thinking: "first" },
    { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
    { id: "a3", kind: "pi.assistant", text: "between" },
    { id: "a4", kind: "pi.assistant", text: "", tools: [bashTool] },
    { id: "a5", kind: "pi.assistant", text: "done" },
  ];
  const statusMeta = (container: HTMLElement): Element | null =>
    container.querySelector("[data-turn-status] [data-chat-turn-process-meta]");
  // A group header's whole line: its `data-chat-group-meta` span and the title beside it
  // (the dot separator carries no text).
  const headerLines = (container: HTMLElement): string[] =>
    [...container.querySelectorAll("[data-chat-process-group] [data-chat-group-meta]")].map(
      (meta) => meta.parentElement?.textContent ?? "",
    );

  it("states the counts once when the adjacent group header already states them", () => {
    const { container } = render(
      <ChatMessageList entries={workedTurn} mode="standard" collapseTiming="next-input" />,
    );

    // The header says `Reads · 1 call`; the status line adds only the outcome, not the
    // same counts a second time.
    const headers = headerLines(container);
    expect(headers).toHaveLength(1);
    expect(headers[0]).toContain("Reads");
    expect(headers[0]).toContain("1 call");
    const status = container.querySelector("[data-turn-status]");
    expect(status?.textContent).toContain("Completed");
    expect(statusMeta(container)).toBeNull();
  });

  it("keeps the summary when the adjacent header states only part of the Turn", () => {
    const { container } = render(
      <ChatMessageList entries={twoRuns} mode="standard" collapseTiming="next-input" />,
    );

    const headers = headerLines(container);
    expect(headers).toHaveLength(2);
    expect(headers[0]).toContain("Reads");
    expect(headers[1]).toContain("Commands");
    expect(statusMeta(container)?.textContent).toBe("Reads and commands · 2 calls");
  });

  it("tones a failed Turn's counts and leaves a stopped Turn's neutral", () => {
    const failed = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "read the note" },
          { id: "a1", kind: "pi.assistant", text: "", thinking: "look", error: "boom" },
          { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
          { id: "a3", kind: "pi.assistant", text: "the answer" },
        ]}
        mode="detailed"
      />,
    );
    const failedMeta = statusMeta(failed.container);
    expect(failed.container.querySelector("[data-turn-status]")?.textContent).toContain("Failed");
    expect(failedMeta?.textContent).toBe("Reads · 1 call");
    expect(failedMeta?.className).toMatch(/metaFailed/);
    failed.unmount();

    const stopped = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "read the note" },
          { id: "a1", kind: "pi.assistant", text: "", thinking: "look", stopReason: "aborted" },
          { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
          { id: "a3", kind: "pi.assistant", text: "the answer" },
        ]}
        mode="detailed"
      />,
    );
    const stoppedMeta = statusMeta(stopped.container);
    expect(stopped.container.querySelector("[data-turn-status]")?.textContent).toContain("Stopped");
    expect(stoppedMeta?.className).not.toMatch(/metaFailed/);
  });
});

describe("ChatMessageList collapse timing", () => {
  const firstExchange = [
    { id: "u1", kind: "pi.user", text: "one" },
    { id: "a1", kind: "pi.assistant", text: "", thinking: "work" },
    { id: "a2", kind: "pi.assistant", text: "answer one" },
  ];
  const secondExchange = [
    { id: "u2", kind: "pi.user", text: "two" },
    { id: "a3", kind: "pi.assistant", text: "", thinking: "work" },
    { id: "a4", kind: "pi.assistant", text: "answer two" },
  ];
  const thirdExchange = [
    { id: "u3", kind: "pi.user", text: "three" },
    { id: "a5", kind: "pi.assistant", text: "", thinking: "work" },
    { id: "a6", kind: "pi.assistant", text: "answer three" },
  ];
  const foldedTurns = (container: HTMLElement): (string | null)[] =>
    [...container.querySelectorAll("[data-chat-turn-process]:not([data-turn-status])")].map(
      (fold) => fold.getAttribute("data-chat-turn-process"),
    );

  it("ends the On next message exemption when an ordinary Send is pending", () => {
    const { container } = render(
      <ChatMessageList
        entries={[...firstExchange, ...secondExchange]}
        mode="standard"
        collapseTiming="next-input"
        pendingTranscriptSubmit
      />,
    );
    expect(foldedTurns(container)).toEqual(["1", "2"]);
    expect(container.querySelector("[data-turn-status]")).toBeNull();
  });

  it("folds the latest exchange only once a newer input opens the next one", () => {
    const entries = [...firstExchange, ...secondExchange];
    const { container, rerender } = render(
      <ChatMessageList entries={entries} collapseTiming="next-input" />,
    );

    // Completion alone leaves the latest exchange presented as it ran.
    expect(foldedTurns(container)).toEqual(["1"]);
    expect(screen.getByText("answer two").closest("[data-chat-turn-process]")).toBeNull();

    rerender(
      <ChatMessageList entries={[...entries, ...thirdExchange]} collapseTiming="next-input" />,
    );

    // The new human input is what made the preceding exchange historical.
    expect(foldedTurns(container)).toEqual(["1", "2"]);
  });

  it("keeps Detailed flat rows on the latest exchange while it is exempt", () => {
    const { container, rerender } = render(
      <ChatMessageList
        entries={[...firstExchange, ...secondExchange]}
        mode="detailed"
        collapseTiming="next-input"
      />,
    );
    const groupHeader = (turn: string): Element | null | undefined =>
      container
        .querySelector(`[data-chat-process-group][data-turn="${turn}"]`)
        ?.firstElementChild?.querySelector(":scope > div > [data-disclosure-row]");

    // The historical Turn keeps its group header; the exempt latest one stays flat.
    expect(groupHeader("1")).toBeTruthy();
    expect(groupHeader("2")).toBeNull();

    rerender(
      <ChatMessageList
        entries={[...firstExchange, ...secondExchange, ...thirdExchange]}
        mode="detailed"
        collapseTiming="next-input"
      />,
    );
    // The exchange that just became historical regains its header and its fold.
    expect(groupHeader("2")).toBeTruthy();
    expect(foldedTurns(container)).toEqual(["1", "2"]);
  });

  it("still folds every exchange on completion timing except Detailed's latest", () => {
    const standard = render(
      <ChatMessageList
        entries={[...firstExchange, ...secondExchange]}
        mode="standard"
        collapseTiming="completion"
      />,
    );
    expect(foldedTurns(standard.container)).toEqual(["1", "2"]);
    standard.unmount();

    const detailed = render(
      <ChatMessageList
        entries={[...firstExchange, ...secondExchange]}
        mode="detailed"
        collapseTiming="completion"
      />,
    );
    expect(foldedTurns(detailed.container)).toEqual(["1"]);
    expect(detailed.container.querySelector("[data-turn-status]")?.textContent).toContain(
      "Completed",
    );
    expect(detailed.getAllByText("work").some((node) => node.closest("[hidden]") === null)).toBe(
      true,
    );
  });
});

describe("ChatMessageList work-details matrix", () => {
  it("renders every mode, collapse timing and reply choice with upstream's reply visibility", () => {
    for (const mode of WORK_DETAILS_MODES) {
      for (const collapseTiming of COLLAPSE_TIMINGS) {
        for (const foldedReplies of FOLDED_REPLIES) {
          const label = `${mode}/${collapseTiming}/${foldedReplies}`;
          const { container, unmount } = render(
            <ChatMessageList
              entries={repliedTurn}
              mode={mode}
              collapseTiming={collapseTiming}
              foldedReplies={foldedReplies}
            />,
          );

          // The closing answer always stays a visible transcript row, outside the fold.
          expect(screen.getByText("final answer").closest("[hidden]"), label).toBeNull();
          expect(
            screen.getByText("final answer").closest("[data-chat-turn-process]"),
            label,
          ).toBeNull();

          // A collapsing control exists except while the latest exchange stays open.
          // That is On next message, Detailed even on completion, and every Verbose
          // Turn, which draws its outcome as a plain status row instead.
          const openLatest =
            mode === "verbose" || collapseTiming === "next-input" || mode === "detailed";
          const fold = container.querySelector("[data-chat-turn-process]:not([data-turn-status])");
          const status = container.querySelector("[data-turn-status]");
          if (openLatest) {
            expect(fold, label).toBeNull();
            expect(status, label).not.toBeNull();
          } else {
            expect(fold, label).not.toBeNull();
            expect(status, label).toBeNull();
          }

          // "All replies" keeps the intermediate reply visible; only "Final answer only"
          // on an actually folded Turn hides it.
          const intermediateHidden = screen.getByText("first answer").closest("[hidden]") !== null;
          expect(intermediateHidden, label).toBe(foldedReplies === "final" && !openLatest);

          unmount();
        }
      }
    }
  });
});

describe("ChatMessageList derived rows", () => {
  it("draws a legacy pi.system entry as one quiet system line", () => {
    const { container } = render(
      <ChatMessageList entries={[{ id: "s1", kind: "pi.system", text: "environment ready" }]} />,
    );
    expect(container.querySelectorAll("[data-chat-row]")).toHaveLength(1);
    expect(screen.getByText("environment ready")).toBeTruthy();
    expect(container.querySelector("[data-unknown-row]")).toBeNull();
  });

  it("draws no row at all for an empty pi.system notice", () => {
    const { container } = render(
      <ChatMessageList entries={[{ id: "s1", kind: "pi.system", text: "" }]} />,
    );
    expect(container.querySelector("[data-chat-row]")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("draws a quiet record card for a kind it has no renderer for", () => {
    const { container } = render(
      <ChatMessageList entries={[{ id: "x1", kind: "pi.mystery", text: "raw payload" }]} />,
    );

    const row = container.querySelector("[data-unknown-row]");
    expect(row).not.toBeNull();
    // The kind names the row, its contract facts are labelled fields, and the payload is
    // prose — no JSON body is drawn.
    expect(within(row as HTMLElement).getByText("Unrecognized entry")).toBeTruthy();
    expect(within(row as HTMLElement).getAllByText("pi.mystery").length).toBeGreaterThan(0);
    expect(within(row as HTMLElement).getByText("x1")).toBeTruthy();
    expect(screen.getByText("raw payload")).toBeTruthy();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("keeps a known kind on its own renderer, never the fallback", () => {
    const { container } = render(
      <ChatMessageList entries={[{ id: "s1", kind: "pi.system", text: "environment ready" }]} />,
    );
    expect(container.querySelector("[data-unknown-row]")).toBeNull();
    expect(screen.getByText("environment ready")).toBeTruthy();
  });

  it("draws sourced context as a quiet collapsed row", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "ctx1",
            kind: "da.context",
            text: "private context payload",
            context: {
              source: "runtime-context",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "snapshot",
            },
          },
          { id: "u1", kind: "pi.user", text: "hello" },
        ]}
      />,
    );
    expect(screen.getByText("hello")).toBeTruthy();
    const row = container.querySelector("[data-chat-context]");
    expect(row?.getAttribute("data-chat-context-source")).toBe("runtime-context");
    const header = screen.getByRole("button", { name: /runtime context/i });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("private context payload")).toBeNull();
    expect(container.querySelectorAll("[data-chat-row]")).toHaveLength(2);
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("private context payload");
  });

  it("draws the submitted context batch after the user bubble it prepared", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "ctx-instructions",
            kind: "da.context",
            text: "workspace guidance",
            context: {
              source: "agent-instructions",
              producer: "workspace",
              timestamp: 1_700_000_000_000,
              form: "instructions",
            },
          },
          {
            id: "ctx-snapshot",
            kind: "da.context",
            text: "runtime snapshot",
            context: {
              source: "runtime-context",
              producer: "host",
              timestamp: 1_700_000_000_001,
              form: "snapshot",
            },
          },
          { id: "u1", kind: "pi.user", text: "hello" },
        ]}
      />,
    );

    // The host commits the batch first so the model reads it first; the reader meets
    // their own prompt first and the context it carried after it.
    const rows = [...container.querySelectorAll("[data-chat-transcript] > [data-chat-row]")];
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("hello");
    expect(rows[0]?.querySelector("[data-chat-context]")).toBeNull();
    expect(
      rows[1]?.querySelector("[data-chat-context]")?.getAttribute("data-chat-context-source"),
    ).toBe("agent-instructions");
    expect(
      rows[2]?.querySelector("[data-chat-context]")?.getAttribute("data-chat-context-source"),
    ).toBe("runtime-context");
  });

  it("draws a sourced notice as a quiet row, never as a user bubble", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "n1",
            kind: "pi.user",
            text: "Its closing message:\nAll sources copied.",
            context: {
              source: "subagent",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "notice",
              sourceFacts: {
                kind: "subagent",
                senderSessionId: "child-1",
                stopReason: "completed",
                summary: "All sources copied.",
              },
            },
          },
        ]}
      />,
    );

    const row = container.querySelector("[data-chat-notice]");
    expect(row?.getAttribute("data-chat-notice")).toBe("notice");
    const header = screen.getByRole("button", {
      name: /Subagent run completed All sources copied\./,
    });
    expect(row?.getAttribute("data-chat-notice-source")).toBe("subagent");
    expect(header.hasAttribute("data-disclosure-row")).toBe(true);
    // Not the human bubble: a user row would carry the Copy action under its text.
    expect(container.querySelector("[data-chat-user-actions]")).toBeNull();
    fireEvent.click(header);
    expect(container.textContent).toContain("Its closing message:");
  });

  it("draws another agent's relayed message as its relay row", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "r1",
            kind: "pi.user",
            text: "The build is green.",
            context: {
              source: "agent",
              producer: "host",
              timestamp: 1_700_000_000_000,
              form: "relay",
              sourceFacts: { kind: "agent", senderSessionId: "builder-1", senderLabel: "builder" },
            },
          },
        ]}
      />,
    );

    expect(container.querySelector("[data-chat-notice]")?.getAttribute("data-chat-notice")).toBe(
      "relay",
    );
    expect(
      screen.getByRole("button", { name: /Message from another agent from builder/ }),
    ).toBeTruthy();
    expect(
      container.querySelector("[data-chat-notice-source]")?.getAttribute("data-chat-notice-source"),
    ).toBe("agent");
    expect(container.querySelector("[data-chat-user-actions]")).toBeNull();
    expect(screen.queryByText("The build is green.")).toBeNull();
  });

  it("draws the committed compaction marker inline at its checkpoint, not a tail row", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          ...workedTurn,
          {
            id: "c1",
            kind: "pi.compaction",
            text: "",
            compaction: { manual: true, summary: "the wrapped summary" },
          },
        ]}
      />,
    );
    const marker = container.querySelector("[data-chat-compaction-item]");
    expect(marker).not.toBeNull();
    // The marker sits at the checkpoint's own place in the flow, after the reply.
    const ordered = [...container.querySelectorAll("[data-chat-row], [data-chat-compaction-item]")];
    expect(ordered.at(-1)?.hasAttribute("data-chat-compaction-item")).toBe(true);
    expect(marker?.textContent).toContain("compact");
    expect(marker?.textContent).toContain("View compaction summary");
    // The bottom status stack is gone from the transcript: its row is the marker's.
    expect(container.querySelector("[data-chat-compaction-status]")).toBeNull();
    expect(container.querySelector("[data-chat-compaction-failure]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /\/?compact/ }));
    expect(container.textContent).toContain("the wrapped summary");
  });

  it("draws an automatic committed compaction as the marker's own copy", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "c1",
            kind: "pi.compaction",
            text: "",
            compaction: { manual: false, summary: "the summary" },
          },
        ]}
      />,
    );
    const marker = container.querySelector("[data-chat-compaction-item]");
    expect(marker?.textContent).toContain("Context compacted");
    expect(marker?.textContent).not.toContain("Compacted");
  });

  it("draws a running /compact as a normal command card with upstream's running copy", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        commands={[
          {
            id: "cmp-running",
            command: "compact",
            state: "running",
            summary: "Running…",
            createdAt: 1,
            anchorEntryId: "a3",
          },
        ]}
      />,
    );

    const row = container.querySelector("[data-chat-command-row]");
    expect(row?.getAttribute("data-command-state")).toBe("running");
    // The generic lifecycle words never reach the reader: the compact surface names
    // the work it is doing, as upstream's command card does.
    expect(row?.textContent).toContain("Compacting context…");
    expect(row?.textContent).not.toContain("Running…");
  });

  it("seats a running /compact row in the transcript flow so the ladder spaces it", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        commands={[
          {
            id: "cmp-seat",
            command: "compact",
            state: "running",
            summary: "Running…",
            createdAt: 1,
            anchorEntryId: "a3",
          },
        ]}
      />,
    );

    // A host-fact command row used to sit margin-less between entries; it takes the
    // same flow seat as an entry row, so the ladder spaces it from the row above and
    // keeps the response gap when it follows one.
    const row = container.querySelector("[data-chat-command-row]");
    const seat = row?.closest("[data-chat-row]");
    expect(seat).not.toBeNull();
    expect(seat?.parentElement?.hasAttribute("data-chat-transcript")).toBe(true);
    expect(seat?.getAttribute("data-chat-flow-after")).toBe("response");
  });

  it("draws a failed /compact as its own settlement card, with no retrying UI", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        commands={[
          {
            id: "cmp-failed",
            command: "compact",
            state: "failed",
            summary: "Compaction failed · 429 Too Many Requests",
            outcome: "429 Too Many Requests",
            createdAt: 1,
            anchorEntryId: "a3",
          },
        ]}
      />,
    );

    const row = container.querySelector("[data-chat-command-row]");
    expect(row?.getAttribute("data-command-state")).toBe("failed");
    expect(screen.getByText("Compaction failed · 429 Too Many Requests")).toBeTruthy();
    // A retry is a separate attempt with its own row; no affordance is offered.
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("draws the host's model-retry record after the entry it anchors to", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        requestRetries={[
          {
            id: "retry:7:2",
            attempt: 2,
            maxAttempts: 4,
            error: "429 Too Many Requests",
            delayMs: 2_000,
            at: 1_760_000_002_000,
            scheduledAt: 1_760_000_000_000,
            state: "started",
            anchorEntryId: "a3",
          },
        ]}
      />,
    );

    const card = container.querySelector("[data-chat-model-retry]");
    expect(card).not.toBeNull();
    // A host fact placed between entries, never a message bubble or a tool row.
    expect(card?.closest("[data-chat-row]")).toBeNull();
    expect(card?.textContent).toContain("attempt 2 of 4");
    const ordered = [...container.querySelectorAll("[data-chat-row], [data-chat-model-retry]")];
    expect(ordered.at(-1)?.hasAttribute("data-chat-model-retry")).toBe(true);
  });

  it("lists a retry whose anchor is outside the window instead of inventing a position", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        requestRetries={[
          {
            id: "retry:7:2",
            attempt: 2,
            maxAttempts: 4,
            error: "429 Too Many Requests",
            delayMs: 2_000,
            at: 1_760_000_002_000,
            scheduledAt: 1_760_000_000_000,
            state: "cancelled",
            anchorEntryId: "not-in-this-window",
          },
        ]}
      />,
    );

    const card = container.querySelector("[data-chat-model-retry]");
    expect(card?.closest("[data-chat-command-list]")).not.toBeNull();
    expect(card?.textContent).toContain("Model request retry cancelled");
  });

  it("draws no retry row when the view records none", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} />);
    expect(container.querySelector("[data-chat-model-retry]")).toBeNull();
  });

  it("warns when a reply ended at the output cap, before the turn tail", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "go" },
          { id: "a1", kind: "pi.assistant", text: "partial", stopReason: "length" },
        ]}
        turns={[
          {
            index: 1,
            kind: "human",
            delivered: [{ path: "out.md", description: "the report" }],
          },
        ]}
      />,
    );

    const notice = container.querySelector("[data-output-cap]");
    const tail = container.querySelector("[data-turn-tail]");
    expect(notice?.textContent).toContain("Output token limit reached");
    expect(notice?.textContent).toContain('Send "continue"');
    expect(container.querySelectorAll("[data-output-cap]")).toHaveLength(1);
    if (notice === null || tail === null) throw new Error("expected the notice and the tail");
    expect(notice.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("draws a committed /compact once: the entry's marker, never a command row", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          ...workedTurn,
          {
            id: "cmp-done",
            kind: "pi.compaction",
            text: "",
            compaction: { manual: true, reason: "manual", summary: "the summary" },
          },
        ]}
        commands={[
          {
            id: "cmp-done",
            command: "compact",
            state: "done",
            summary: "Compacted.",
            createdAt: 1,
            anchorEntryId: "cmp-done",
          },
        ]}
      />,
    );

    expect(container.querySelectorAll("[data-chat-compaction-item]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-chat-command-row]")).toHaveLength(0);
    expect(container.querySelector("[data-chat-command-list]")).toBeNull();
  });

  it("draws no command row and no session log when the view recorded none", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} />);
    expect(container.querySelector("[data-chat-command-list]")).toBeNull();
    expect(container.querySelectorAll("[data-chat-command-row]")).toHaveLength(0);
  });

  it("lists a command that recorded no anchor in the session log", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        commands={[
          { id: "k1", command: "compact", state: "done", summary: "Goal recorded", createdAt: 1 },
        ]}
      />,
    );
    const log = container.querySelector("[data-chat-command-list]");
    expect(log?.getAttribute("aria-label")).toBe("Session log");
    expect(log?.textContent).toContain("Goal recorded");
  });

  it("places a command after the entry it anchored to", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        commands={[
          {
            id: "k2",
            command: "compact",
            state: "failed",
            summary: "Goal failed",
            createdAt: 2,
            anchorEntryId: "a3",
          },
        ]}
      />,
    );
    expect(container.querySelector("[data-chat-command-list]")).toBeNull();
    const ordered = [...container.querySelectorAll("[data-chat-row], [data-chat-command-row]")];
    const anchor = ordered.findIndex((node) => node.textContent?.includes("the answer") === true);
    const command = ordered.findIndex((node) => node.hasAttribute("data-chat-command-row"));
    expect(anchor).toBeGreaterThanOrEqual(0);
    expect(command).toBeGreaterThan(anchor);
  });

  it("reads its turns from roles, and draws no clock or usage without a durable turn", () => {
    const { container } = render(<ChatMessageList entries={workedTurn} mode="standard" />);
    // Grouping and folding still work with no `turns` at all.
    expect(
      container.querySelector("[data-chat-turn-process]:not([data-turn-status])"),
    ).not.toBeNull();
    expect(container.querySelector("[data-turn-usage]")).toBeNull();
    // Copy is not host data, so the completed Turn's action row still carries it.
    const userCopy = container.querySelectorAll(
      "[data-chat-row] button[aria-label='Copy message']",
    );
    expect(userCopy).toHaveLength(1);
    expect(container.querySelectorAll("button[aria-label='Copy turn']")).toHaveLength(1);
  });

  it("draws the usage pill once a durable turn recorded tokens", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        turns={[{ index: 1, kind: "human", inputTokens: 120, outputTokens: 40 }]}
      />,
    );
    expect(container.querySelector("[data-turn-usage]")).not.toBeNull();
    expect(container.querySelector("[data-turn-usage]")?.textContent).toContain("Consumed 160");
  });

  it("prints no totals at all for a durable turn that recorded none", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        turns={[{ index: 1, kind: "human", openedAt: 1_700_000_000_000 }]}
      />,
    );
    // Criterion 11: an absent total is omitted, never printed as `0`.
    expect(container.querySelector("[data-turn-usage]")).toBeNull();
    const footer = container.querySelector("[data-chat-turn-footer]")?.textContent ?? "";
    expect(footer).not.toContain("steps");
    expect(footer).not.toContain("tok");
  });
});

describe("ChatMessageList user-message clock", () => {
  it("puts the recorded clock first in the user action row, before Copy", () => {
    // Same local calendar day as the test run. A fixed 2026-10-19 only stays `HH:mm`
    // on that day; the next day the clock correctly widens to `M/D HH:mm`.
    const today = new Date();
    const time = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 14, 5).getTime();
    const { container } = render(
      <ChatMessageList entries={[{ id: "u1", kind: "pi.user", text: "what time is it", time }]} />,
    );

    const actions = container.querySelector("[data-chat-user-actions]");
    expect(actions).not.toBeNull();
    const clock = actions?.querySelector("[data-message-clock]");
    expect(clock).not.toBeNull();
    // The clock is the row's first child; Copy follows it (upstream's clock-first order).
    // Copy rides a wrapper span since the action row's own spacing pass, so the button is
    // that next element's descendant rather than the element itself.
    expect(actions?.firstElementChild?.hasAttribute("data-message-clock")).toBe(true);
    expect(
      within(clock?.nextElementSibling as HTMLElement).getByRole("button", {
        name: "Copy message",
      }),
    ).toBeTruthy();
    expect(clock?.textContent).toBe("14:05");
  });

  it("renders Copy and no clock for a message whose submission time predates the record", () => {
    const { container } = render(
      <ChatMessageList entries={[{ id: "u1", kind: "pi.user", text: "older data" }]} />,
    );

    expect(container.querySelector("[data-chat-user-actions]")).not.toBeNull();
    expect(container.querySelector("[data-message-clock]")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
  });

  it("keeps the latest user row visible and marks every earlier row for hover reveal", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "first" },
          { id: "a1", kind: "pi.assistant", text: "one" },
          { id: "u2", kind: "pi.user", text: "second" },
          { id: "a2", kind: "pi.assistant", text: "two" },
        ]}
      />,
    );

    const revealed = [...container.querySelectorAll("[data-chat-row][data-actions-reveal]")];
    expect(revealed).toHaveLength(1);
    const row = revealed[0];
    const rowText = row?.textContent ?? "";
    expect(rowText).toContain("first");
    expect(rowText).not.toContain("second");
    expect(row?.getAttribute("data-actions-reveal")).toBe("hover");
  });
});

describe("ChatMessageList branch control", () => {
  // A user bubble carries no branch action: a correction is the Turn cluster's fork from
  // the reply that closes it, not a second branch point on the prompt.
  it("keeps the fork from the reply that closes it on the Turn cluster", () => {
    const onBranch = vi.fn();
    const { container } = render(
      <ChatMessageList entries={workedTurn} mode="standard" onBranch={onBranch} />,
    );

    const cluster = container.querySelector("[data-chat-turn-actions]");
    const branch = screen.getByRole("button", { name: "Branch from this turn" });
    // The cluster opens with Copy turn (the action row's current order); the fork rides
    // the same cluster, anchored to the reply that closes the Turn.
    expect(cluster?.contains(branch)).toBe(true);

    fireEvent.click(branch);
    expect(onBranch).toHaveBeenCalledWith("a3");
  });
});

describe("ChatMessageList turn-tail deliverables", () => {
  it("renders the closing Turn's delivered files after the body and before the actions", () => {
    const { container } = render(
      <ChatMessageList
        entries={workedTurn}
        turns={[
          {
            index: 1,
            kind: "human",
            delivered: [{ path: "reports/q3.pdf", description: "Quarterly report" }],
          },
        ]}
      />,
    );

    const closing = [...container.querySelectorAll("[data-chat-row]")].find((row) =>
      row.textContent?.includes("the answer"),
    );
    const ordered = [
      ...(closing?.querySelectorAll("[data-turn-tail], [data-chat-turn-actions]") ?? []),
    ].map((node) => (node.hasAttribute("data-turn-tail") ? "tail" : "actions"));
    // Upstream's turn-tail order: the tail content, then the assistant action row.
    expect(ordered).toEqual(["tail", "actions"]);
    const card = closing?.querySelector("[data-chat-deliverables-card]");
    expect(card?.textContent).toContain("q3.pdf");
    expect(card?.textContent).toContain("Quarterly report");
  });

  it("renders no tail for a Turn that delivered nothing", () => {
    const { container } = render(
      <ChatMessageList entries={workedTurn} turns={[{ index: 1, kind: "human" }]} />,
    );
    expect(container.querySelector("[data-turn-tail]")).toBeNull();
    expect(container.querySelector("[data-chat-deliverables-card]")).toBeNull();
  });

  it("keeps the session-level declaration out of the transcript's tail", () => {
    // The card reads only the Turn's own field: a session-wide fact must not be
    // promoted to a turn's delivery.
    const { container } = render(<ChatMessageList entries={workedTurn} />);
    expect(container.querySelector("[data-chat-deliverables-card]")).toBeNull();
  });
});

describe("the user bubble's markdown", () => {
  it("renders the prompt as GFM markdown instead of the literal source", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "# Release plan\n\n- **first**: `pnpm test`\n- [docs](https://example.com/docs)",
          },
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Release plan" })).toBeTruthy();
    expect(container.querySelector("strong")?.textContent).toBe("first");
    expect(container.querySelector("code")?.textContent).toBe("pnpm test");
    expect(container.querySelector("ul li")).not.toBeNull();
    expect(container.querySelector('a[href="https://example.com/docs"]')).not.toBeNull();
    // The source markers are format, not content: the bubble paints neither literally.
    expect(container.textContent).not.toContain("# Release plan");
    expect(container.textContent).not.toContain("**first**");
  });

  it("keeps a prompt's single newlines as line breaks", () => {
    const { container } = render(
      <ChatMessageList
        entries={[{ id: "u1", kind: "pi.user", text: "install deps\nrun the tests" }]}
      />,
    );
    const prompt = container.querySelector("p");
    expect(prompt?.querySelector("br")).not.toBeNull();
    expect(prompt?.textContent).toBe("install depsrun the tests");
  });

  it("keeps a prompt's literal HTML block on its own lines", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "<details>\none\ntwo\n</details>",
          },
        ]}
      />,
    );
    const row = container.querySelector("[data-chat-row]");

    // Raw HTML stays literal text (no element enters the DOM), and the block's own lines
    // do not run together just because the old bubble's pre-wrap is gone.
    expect(row?.querySelector("details")).toBeNull();
    expect(row?.querySelectorAll("br")).toHaveLength(3);
    expect(container.textContent).toContain("<details>onetwo</details>");
  });
});

describe("the user bubble's skill chips", () => {
  it("renders each confirmed /name token as a chip and calls the preview action", () => {
    const onOpenSkill = vi.fn();
    render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "run /code-review then /deploy please",
            skillNames: ["code-review", "deploy"],
          },
        ]}
        onOpenSkill={onOpenSkill}
      />,
    );

    const chip = screen.getByRole("button", { name: "/code-review" });
    expect(chip.getAttribute("title")).toBe("/code-review");
    // The chip keeps the text's place: the rest of the sentence stays the bubble's text.
    expect(screen.getByRole("button", { name: "/deploy" })).toBeTruthy();
    expect(document.body.textContent).toContain("run ");
    expect(document.body.textContent).toContain(" then ");
    expect(document.body.textContent).toContain(" please");

    fireEvent.click(chip);
    expect(onOpenSkill).toHaveBeenCalledWith("code-review");
  });

  it("keeps a confirmed chip inside the prompt's formatted text", () => {
    const onOpenSkill = vi.fn();
    render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "Review **run /code-review now** please",
            skillNames: ["code-review"],
          },
        ]}
        onOpenSkill={onOpenSkill}
      />,
    );

    const chip = screen.getByRole("button", { name: "/code-review" });
    // The decorator runs inside emphasis too: the chip keeps the emphasis's place in the prose.
    expect(chip.closest("strong")).not.toBeNull();
    fireEvent.click(chip);
    expect(onOpenSkill).toHaveBeenCalledWith("code-review");
  });

  it("keeps the line after a confirmed chip on its own line", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "run /code-review\nnext line",
            skillNames: ["code-review"],
          },
        ]}
        onOpenSkill={vi.fn()}
      />,
    );

    const prompt = container.querySelector("p");
    expect(screen.getByRole("button", { name: "/code-review" })).toBeTruthy();
    expect(prompt?.querySelectorAll("br")).toHaveLength(1);
    expect(prompt?.textContent).toBe("run /code-reviewnext line");
  });

  it("leaves tokens the entry did not confirm, and entries without names, as prose", () => {
    const { container, rerender } = render(
      <ChatMessageList
        entries={[
          {
            id: "u1",
            kind: "pi.user",
            text: "use /unknown and /code-review",
            skillNames: ["code-review"],
          },
        ]}
        onOpenSkill={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "/unknown" })).toBeNull();
    expect(container.textContent).toContain("/unknown");
    expect(screen.getByRole("button", { name: "/code-review" })).toBeTruthy();

    // No injected activation and no names: the prompt renders as plain prose and no chip.
    rerender(
      <ChatMessageList entries={[{ id: "u1", kind: "pi.user", text: "use /code-review" }]} />,
    );
    expect(screen.queryByRole("button", { name: "/code-review" })).toBeNull();
  });

  it("draws a skill invocation as a quiet context row after the message whose chip names it", () => {
    const { container } = render(
      <ChatMessageList
        entries={[
          {
            id: "inv-1",
            kind: "da.skill-invocation",
            text: '<skill_content name="code-review">the injected body</skill_content>',
            skillInvocation: { name: "code-review" },
            context: { source: "skill", producer: "user-invocation", timestamp: 1_700_000_000_000 },
          },
          { id: "u1", kind: "pi.user", text: "review /code-review", skillNames: ["code-review"] },
        ]}
        onOpenSkill={vi.fn()}
      />,
    );

    // The invocation is model-visible history: a quiet row of its own, naming the
    // invocation role and the invoked skill, after the user bubble that keeps the gesture
    // as its chip (the model read the invocation first; the reader reads the prompt first).
    const rows = [...container.querySelectorAll("[data-chat-transcript] > [data-chat-row]")];
    expect(rows[0]?.textContent).toContain("review /code-review");
    expect(rows[1]?.querySelector("[data-chat-context]")).not.toBeNull();
    const header = screen.getByRole("button", { name: /skill invocation.*code-review/i });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[data-chat-context]")).not.toBeNull();
    expect(container.textContent).not.toContain("skill_content");
    expect(container.textContent).not.toContain("the injected body");
    expect(screen.getByRole("button", { name: "/code-review" })).toBeTruthy();

    fireEvent.click(header);
    expect(container.textContent).toContain("the injected body");
  });
});

describe("ChatMessageList run failure", () => {
  it("states the recorded failure after the last row", () => {
    const { container } = render(
      <ChatMessageList
        entries={[{ id: "u", kind: "pi.user", text: "go" }]}
        runFailure={{ reason: "aborted" }}
      />,
    );

    // The stopped run committed no assistant row, so the reason follows the transcript's
    // own last row instead of ending it.
    expect(screen.getByRole("status").textContent).toBe("Run stopped — aborted");
    const rows = [...container.querySelectorAll("[data-chat-row]")];
    expect(rows.at(-1)?.querySelector("[data-run-failure]")).not.toBeNull();
  });

  it("draws no run-end marker when the host recorded no failure", () => {
    render(<ChatMessageList entries={[{ id: "u", kind: "pi.user", text: "go" }]} />);

    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector("[data-run-failure]")).toBeNull();
  });

  it("draws the resume control only while the conversation is idle", () => {
    const onContinue = vi.fn(async () => {});
    const { rerender } = render(
      <ChatMessageList
        entries={[{ id: "u", kind: "pi.user", text: "go" }]}
        runFailure={{ reason: "turn_limit" }}
        onContinue={onContinue}
      />,
    );
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();

    // Only an idle conversation admits a continue, so a live run draws the statement
    // alone: the control would be refused as the page's own race.
    rerender(
      <ChatMessageList
        entries={[{ id: "u", kind: "pi.user", text: "go" }]}
        runFailure={{ reason: "turn_limit" }}
        onContinue={onContinue}
        running
      />,
    );
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });
});
