import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { ScheduleTaskView, SessionRunStatus, SessionSummary } from "@durable-agents/contracts";

import { runningLabel } from "./subagent-catalog.ts";
import type { SessionRailMark } from "./chat-session-status.tsx";
import {
  ChatSessionHoverCard,
  ChatSessionHoverDetails,
  ChatSessionStatusDot,
  resolveSessionRailMark,
  resolveSessionRunStatus,
  sessionRunStatusLabel,
} from "./chat-session-status.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-session-status.module.css"), "utf8");
const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
const MINUTE = 60_000;
const NEXT = "2026-11-21T07:00:00.000Z";

/** One task that targets the session under test; a paused or ended task has no next run. */
function scheduleTask(
  id: string,
  title: string,
  patch: Partial<ScheduleTaskView> = {},
): ScheduleTaskView {
  const status = patch.status ?? "active";
  return {
    id,
    title,
    prompt: "Summarize the night",
    record: {
      kind: "daily",
      time: "09:00",
      timeZone: "Asia/Jerusalem",
      scheduledAt: NEXT,
    },
    target: { kind: "session", sessionId: "session-parent" },
    status,
    ...(status === "active" ? { nextScheduledAt: NEXT } : {}),
    deliveries: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

/** One durable run mark, with the same label pair the rail derives. */
function runMark(status: SessionRunStatus): SessionRailMark {
  return { kind: "run", status, label: sessionRunStatusLabel(status) };
}

/** One derived subagent-activity mark; the label is the activity copy itself. */
function subagentsMark(running: number): SessionRailMark {
  return { kind: "subagents", running, label: runningLabel(running) };
}

/** One direct subagent child of the session under test. */
function subagent(id: string, runStatus?: SessionRunStatus): SessionSummary {
  return {
    id,
    role: "worker",
    createdAt: 0,
    parentId: "session-parent",
    origin: "subagent",
    ...(runStatus === undefined ? {} : { runStatus }),
  };
}

/** The reference's label table (`chat-session-status.tsx:14-21` at `bcc13671`). */
describe("sessionRunStatusLabel", () => {
  it.each([
    ["idle", "Idle"],
    ["running", "Running"],
    ["interrupted", "Waiting for approval"],
    ["completed", "Completed"],
    ["failed", "Failed"],
    ["aborted", "Stopped"],
  ] as const)("names %s as %s", (status, label) => {
    expect(sessionRunStatusLabel(status)).toBe(label);
  });
});

/**
 * The reference merged a client-side live claim over the persisted status; this host
 * is the single writer, so resolution is the host's value and absence stays absent —
 * except the completion reminder, which is gated on `completionUnread` (decision #13):
 * a completed run is marked only while the reader has not opened the session since it
 * settled.
 */
describe("resolveSessionRunStatus", () => {
  it.each(["idle", "running", "interrupted", "failed", "aborted"] as const)(
    "keeps the host's %s status regardless of the reminder flag",
    (status) => {
      expect(resolveSessionRunStatus(status)).toBe(status);
      expect(resolveSessionRunStatus(status, false)).toBe(status);
      expect(resolveSessionRunStatus(status, true)).toBe(status);
    },
  );

  it("marks a completed run only while the reminder is unread", () => {
    expect(resolveSessionRunStatus("completed", true)).toBe("completed");
    // Acknowledged: the reminder is cleared, so the row draws its empty seat.
    expect(resolveSessionRunStatus("completed", false)).toBeUndefined();
    // No flag at all (old data): same cleared reading.
    expect(resolveSessionRunStatus("completed")).toBeUndefined();
  });

  it("keeps a session without a status document absent", () => {
    expect(resolveSessionRunStatus(undefined)).toBeUndefined();
    expect(resolveSessionRunStatus(undefined, true)).toBeUndefined();
  });
});

/**
 * The derived subagent-activity mark: a running direct subagent keeps a resting
 * session marked with the activity copy, while every live or ended outcome of the
 * session's own run stays stronger.
 */
describe("resolveSessionRailMark", () => {
  it("labels a resting session with its running direct subagents", () => {
    expect(resolveSessionRailMark(undefined, undefined, [subagent("a", "running")])).toEqual(
      subagentsMark(1),
    );
    expect(
      resolveSessionRailMark("idle", undefined, [
        subagent("a", "running"),
        subagent("b", "running"),
      ]),
    ).toEqual(subagentsMark(2));
    expect(resolveSessionRailMark("completed", true, [subagent("a", "running")])).toEqual(
      subagentsMark(1),
    );
    // The activity outranks the acknowledged reminder: the row is empty otherwise.
    expect(resolveSessionRailMark("completed", false, [subagent("a", "running")])).toEqual(
      subagentsMark(1),
    );
  });

  it.each(["running", "interrupted", "failed", "aborted"] as const)(
    "keeps the session's own %s status even while a subagent runs",
    (status) => {
      expect(resolveSessionRailMark(status, undefined, [subagent("a", "running")])).toEqual(
        runMark(status),
      );
    },
  );

  it("draws the durable run mark when no subagent runs", () => {
    expect(resolveSessionRailMark(undefined, undefined, undefined)).toBeUndefined();
    expect(resolveSessionRailMark(undefined, undefined, [])).toBeUndefined();
    expect(resolveSessionRailMark("idle", undefined, [subagent("a", "completed")])).toEqual(
      runMark("idle"),
    );
    expect(resolveSessionRailMark("completed", true, [])).toEqual(runMark("completed"));
    expect(resolveSessionRailMark("completed", false, [])).toBeUndefined();
    expect(resolveSessionRailMark("running", undefined, [])).toEqual(runMark("running"));
  });
});

/**
 * The six-mark table, read as the rendered shape rather than CSS names: the shared
 * primitives StateDot publishes `data-state` (decision #14), the local running ring
 * and aborted mark do not.
 */
describe("ChatSessionStatusDot", () => {
  it("draws the local 14px running ring, not the primitive's ongoing spinner", () => {
    const { container } = render(<ChatSessionStatusDot mark={runMark("running")} />);

    const badge = screen.getByLabelText("Running");
    expect(badge.getAttribute("data-session-status")).toBe("running");
    const ring = badge.querySelector("svg");
    expect(ring).not.toBeNull();
    expect(ring?.querySelectorAll("circle")).toHaveLength(2);
    expect(container.querySelector("svg")).toBe(ring);
    expect(badge.querySelector('[data-state="ongoing"]')).toBeNull();
  });

  it("draws subagent activity as the running ring held still, with its exact label", () => {
    render(<ChatSessionStatusDot mark={subagentsMark(1)} />);

    const badge = screen.getByLabelText("1 subagent running");
    // The activity is its own mark, not a forged seventh run status.
    expect(badge.getAttribute("data-session-status")).toBeNull();
    expect(badge.getAttribute("data-session-activity")).toBe("subagents");
    const ring = badge.querySelector("svg");
    expect(ring).not.toBeNull();
    expect(ring?.querySelectorAll("circle")).toHaveLength(2);
    // Not the primitives' ongoing spinner: the row uses its own static ring.
    expect(badge.querySelector('[data-state="ongoing"]')).toBeNull();
  });

  it("names two running subagents in the plural", () => {
    render(<ChatSessionStatusDot mark={subagentsMark(2)} />);

    expect(screen.getByLabelText("2 subagents running")).toBeTruthy();
  });

  it.each([
    ["interrupted", "Waiting for approval", "warning"],
    ["completed", "Completed", "done"],
    ["failed", "Failed", "error"],
  ] as const)("draws %s through the shared StateDot %s", (status, label, state) => {
    render(<ChatSessionStatusDot mark={runMark(status)} />);

    const badge = screen.getByLabelText(label);
    expect(badge.getAttribute("data-session-status")).toBe(status);
    const mark = badge.querySelector(`[data-state="${state}"]`);
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(badge.querySelector("svg")).toBeNull();
    expect(badge.children).toHaveLength(1);
  });

  it("draws aborted as the local muted mark, which has no shared semantic", () => {
    render(<ChatSessionStatusDot mark={runMark("aborted")} />);

    const badge = screen.getByLabelText("Stopped");
    expect(badge.getAttribute("data-session-status")).toBe("aborted");
    // The named six-state deviation: a still muted dot, not a StateDot state.
    expect(badge.querySelector("[data-state]")).toBeNull();
    expect(badge.querySelector("svg")).toBeNull();
    expect(badge.children).toHaveLength(1);
  });

  it("draws idle through the shared StateDot in the row seat", () => {
    render(<ChatSessionStatusDot mark={runMark("idle")} />);

    const badge = screen.getByLabelText("Idle");
    expect(badge.getAttribute("data-session-status")).toBe("idle");
    // Unlike the reference's row, the host draws idle: the info dot keeps a recorded
    // idle status visible beside sessions that have no status document at all.
    const mark = badge.querySelector('[data-state="idle"]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(badge.querySelector("svg")).toBeNull();
    expect(badge.children).toHaveLength(1);
  });

  it("pairs every mark with its exact label, never colour alone", () => {
    const marks: SessionRailMark[] = [
      ...(["idle", "running", "interrupted", "completed", "failed", "aborted"] as const).map(
        runMark,
      ),
      subagentsMark(1),
      subagentsMark(2),
    ];
    for (const mark of marks) {
      const { unmount } = render(<ChatSessionStatusDot mark={mark} />);
      expect(screen.getByLabelText(mark.label)).toBeTruthy();
      unmount();
    }
  });
});

describe("ChatSessionHoverDetails", () => {
  it("shows the title, the recorded age and the status label", () => {
    render(
      <ChatSessionHoverDetails
        title="First chat"
        status="completed"
        updatedAt={Date.now() - 5 * MINUTE}
      />,
    );

    expect(screen.getByText("First chat")).toBeTruthy();
    // `formatSessionActivity` reads the live clock; five minutes back is stable.
    expect(screen.getByText("5min ago")).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
    // The card's mark reuses StateDot: a done dot beside the label.
    expect(document.querySelector('[data-state="done"]')).not.toBeNull();
  });

  it("dots a recorded idle session in the card", () => {
    render(<ChatSessionHoverDetails title="Draft" status="idle" />);

    expect(screen.getByText("Idle")).toBeTruthy();
    expect(document.querySelector('[data-state="idle"]')).not.toBeNull();
  });

  it("draws no age when the session has no updatedAt", () => {
    render(<ChatSessionHoverDetails title="Draft" status="idle" />);

    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Idle")).toBeTruthy();
    expect(screen.queryByText(/ago/)).toBeNull();
  });

  it("claims no status when the host has no status document", () => {
    render(<ChatSessionHoverDetails title="Draft" />);

    // No invented `Idle`: absence renders as absence, exactly like the empty row seat.
    expect(screen.queryByText("Idle")).toBeNull();
    expect(screen.queryByText("Running")).toBeNull();
  });

  it("states Archived on an archived row and drops its resting status", () => {
    render(<ChatSessionHoverDetails title="Old chat" status="completed" archived />);

    // The reference's archived rule: the grayed row already carries the inactive
    // look, so a resting completed status is replaced by the archived line.
    expect(screen.getByText("Archived")).toBeTruthy();
    expect(screen.queryByText("Completed")).toBeNull();
    expect(document.querySelector('[data-state="done"]')).toBeNull();
    expect(document.querySelector("[data-session-archived]")).not.toBeNull();
  });

  it("keeps live activity above the archived line", () => {
    render(<ChatSessionHoverDetails title="Old chat" status="running" archived />);

    // Running work is not resting: it stays named, and the archived line follows it.
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.getByText("Archived")).toBeTruthy();
  });

  it("keeps a non-archived row's resting status", () => {
    render(<ChatSessionHoverDetails title="Live chat" status="completed" />);

    expect(screen.getByText("Completed")).toBeTruthy();
    expect(screen.queryByText("Archived")).toBeNull();
  });

  it("lets the subagent line state the activity without a duplicate status word", () => {
    render(
      <ChatSessionHoverDetails
        title="Parent session"
        status="completed"
        mark={subagentsMark(1)}
        subagents={[subagent("a", "running")]}
      />,
    );

    expect(screen.getByText("1 subagent running")).toBeTruthy();
    // The activity mark suppresses the recorded status line, so the card never says
    // a vague state word beside the exact activity copy.
    expect(screen.queryByText("Pending")).toBeNull();
    expect(screen.queryByText("Completed")).toBeNull();
    expect(document.querySelector("[data-session-status]")).toBeNull();
  });

  it("lists the tasks that target the session, live work first", () => {
    render(
      <ChatSessionHoverDetails
        title="Parent session"
        schedules={[
          scheduleTask("ended", "Nightly audit", { status: "ended" }),
          scheduleTask("paused", "Weekly review", { status: "paused" }),
          scheduleTask("active", "Morning digest"),
        ]}
      />,
    );

    const rows = [...document.querySelectorAll("[data-session-schedule]")];
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("Morning digest");
    expect(rows[1]?.textContent).toContain("Weekly review");
    expect(rows[2]?.textContent).toContain("Nightly audit");
    expect(screen.getByText("Schedules")).toBeTruthy();
    expect(screen.getByText(/^Next /)).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
  });

  it("bounds the named tasks and counts the rest", () => {
    const tasks = Array.from({ length: 6 }, (_, index) =>
      scheduleTask(`task-${index}`, `Task ${index + 1}`),
    );
    render(<ChatSessionHoverDetails title="Parent session" schedules={tasks} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("+2 more")).toBeTruthy();
    expect(screen.queryByText("Task 5")).toBeNull();
  });

  it("counts direct subagents and names the running share", () => {
    render(
      <ChatSessionHoverDetails
        title="Parent session"
        subagents={[subagent("a", "running"), subagent("b", "completed")]}
      />,
    );

    expect(screen.getByText("2 subagents · 1 running")).toBeTruthy();
    expect(
      document.querySelector('[data-session-subagents] [data-state="ongoing"]'),
    ).not.toBeNull();
  });

  it("states an all-running subagent set in the reference's copy", () => {
    render(
      <ChatSessionHoverDetails
        title="Parent session"
        subagents={[subagent("a", "running"), subagent("b", "running")]}
      />,
    );

    expect(screen.getByText("2 subagents running")).toBeTruthy();
  });

  it("states a settled subagent set without a running claim", () => {
    render(
      <ChatSessionHoverDetails title="Parent session" subagents={[subagent("a", "completed")]} />,
    );

    expect(screen.getByText("1 subagent")).toBeTruthy();
    expect(document.querySelector('[data-session-subagents] [data-state="idle"]')).not.toBeNull();
  });

  it("draws no schedule or subagent line when the session has neither", () => {
    render(<ChatSessionHoverDetails title="Draft" />);

    expect(document.querySelector("[data-session-schedules]")).toBeNull();
    expect(document.querySelector("[data-session-subagents]")).toBeNull();
  });
});

describe("ChatSessionHoverCard", () => {
  it("wraps the row link in the trigger and keeps the card out of the closed tree", () => {
    const sessionId = "session-00000000-0000-4000-8000-000000000001";
    render(
      <ChatSessionHoverCard
        title="First chat"
        status="failed"
        updatedAt={NOW - MINUTE}
        row={(trigger) => <div data-testid="row">{trigger}</div>}
        link={<a href={`/dashboard/chat/${sessionId}`}>First chat</a>}
      />,
    );

    const link = screen.getByRole("link", { name: "First chat" });
    expect(link.getAttribute("href")).toBe(`/dashboard/chat/${sessionId}`);
    expect(link.getAttribute("data-slot")).toBe("hover-card-trigger");
    expect(screen.getByTestId("row").contains(link)).toBe(true);
    // The portal mounts on hover/focus, not on render.
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
  });
});

/**
 * The sheet's contract: the reference's ring measurement and the repo's token rule,
 * with the reference's dead `.statusDot` left out. Completed/interrupted/failed are
 * the shared primitives StateDot now, so their bespoke rules are gone; only the local
 * running ring and aborted mark stay.
 */
describe("chat-session-status sheet", () => {
  it("ports the reference's running-ring timing", () => {
    expect(sheet).toMatch(/\.ongoingRing\s*\{[^}]*width: 0\.875rem;/s);
    expect(sheet).toMatch(/stroke-dasharray: 12 150;/);
    expect(sheet).toMatch(/\.ongoingArc\s*\{[^}]*animation: dcSpin 1\.5s linear infinite;/s);
    expect(sheet).toMatch(/\.dotAborted\s*\{[^}]*55%, transparent/s);
  });

  it("fixes the dot badge to the leading 16x20 seat", () => {
    // The row's leading cell is a fixed 16x20 seat: a 10px dot or 14px ring
    // centres there, and the shrunken-seat margin workaround is gone.
    expect(sheet).toMatch(
      /\.statusBadge\s*\{[^}]*width: var\(--da-space-16\);[^}]*height: var\(--da-space-20\);/s,
    );
    expect(sheet).not.toContain('[data-state="expanded"] .statusBadge');
  });

  it("stops the ring under reduced motion and keeps no bespoke pulse", () => {
    // CSS Modules scope the animation name, so the ring ships its own keyframes.
    expect(sheet).toContain("@keyframes dcSpin");
    expect(sheet).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.ongoingArc\s*\{[^}]*animation: none;/,
    );
    // StateDot replaced the local pulse/completed/failed marks (decision #14).
    expect(sheet).not.toMatch(/\.dotInterrupted|\.dotCompleted|\.dotFailed/);
    expect(sheet).not.toContain("dcPulse");
  });

  it("keeps the card's body lines and no surface material", () => {
    // The surface, width and animation moved to the shared rail hover-card module.
    expect(sheet).not.toContain(".hoverCard");
    expect(sheet).toMatch(/\.title\s*\{/);
    expect(sheet).toMatch(/\.statusRow\s*\{/);
    // The reference's own dead border-only dot is not carried over.
    expect(sheet).not.toContain(".statusDot");
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("data-dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });
});
