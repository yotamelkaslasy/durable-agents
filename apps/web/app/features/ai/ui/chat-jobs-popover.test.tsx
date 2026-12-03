import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { JobOutputView, JobView } from "@durable-agents/contracts";

vi.mock("../../../client.tsx", () => ({ useClient: () => ({ runtimeReady: true }) }));
import { ChatJobsPopover } from "./chat-jobs-popover.tsx";
import { KILL_ARM_MS, KILL_FAILED_MS } from "./job-list-model.ts";

/**
 * The session header's jobs popover. The upstream suite for this component mocked a client jobs
 * store, per-session watch rows and an observation stream; this page has none of those — the
 * roster is a prop, a stop is one callback, and an expansion is one retained-window read. The
 * suite therefore pins the honest surface: the upstream trigger and count copy, the live/settled
 * sections and their ordering, the settled fold and client-side clear, the row anatomy, the
 * display clock's lifetime, and the sheet's upstream measurements.
 *
 * The stop affordance and the retained-output panel are their own suite
 * (`chat-jobs-popover-actions.test.tsx`) so neither file is a thousand lines.
 */

/**
 * The surface's two source files and two sheets. The split moved the row render and its row
 * rules out of the popover file, so the source/sheet guards read both: every sheet class still
 * needs a `styles.*` consumer in the source that renders it, and the upstream measurements are read
 * from the union of the sheets that carry them.
 */
const popoverSource = readFileSync(join(import.meta.dirname, "chat-jobs-popover.tsx"), "utf8");
const rowSource = readFileSync(join(import.meta.dirname, "chat-job-row.tsx"), "utf8");
const popoverSheet = readFileSync(
  join(import.meta.dirname, "chat-jobs-popover.module.css"),
  "utf8",
);
const rowSheet = readFileSync(join(import.meta.dirname, "chat-job-row.module.css"), "utf8");
const sheet = [popoverSheet, rowSheet].join("\n");
/** Each sheet with the source file that renders its classes. */
const sheetOwners = [
  { name: "chat-jobs-popover.module.css", sheet: popoverSheet, source: popoverSource },
  { name: "chat-job-row.module.css", sheet: rowSheet, source: rowSource },
];

/**
 * One registry row. `origin` is a required wire fact even though the row never renders it, and
 * `output` is the ring coordinate the disclosure gate and the read anchor use: 0/0 is an empty
 * ring, the settled default these cases exercise.
 */
function job(partial: Partial<JobView> & Pick<JobView, "status">): JobView {
  return {
    id: `${partial.status}-1`,
    kind: "shell",
    label: "pnpm build",
    origin: "background",
    startedAt: 0,
    output: { total: 0, earliest: 0 },
    ...partial,
  };
}

const noStop = (): ((jobId: string) => Promise<boolean>) => vi.fn(async () => true);
const noRead = (): ((jobId: string, from?: number) => Promise<JobOutputView>) =>
  vi.fn(async () => ({ chunks: [], next: 0, total: 0, earliest: 0, lossy: false }));

type RenderOptions = {
  jobs?: readonly JobView[] | undefined;
  onStopJob?: (jobId: string) => Promise<boolean>;
  onReadJobOutput?: (jobId: string, from?: number) => Promise<JobOutputView>;
};

function renderPopover(options: RenderOptions = {}) {
  const onStopJob = options.onStopJob ?? noStop();
  const onReadJobOutput = options.onReadJobOutput ?? noRead();
  const view = render(
    <ChatJobsPopover jobs={options.jobs} onStopJob={onStopJob} onReadJobOutput={onReadJobOutput} />,
  );
  return { ...view, onStopJob, onReadJobOutput };
}

/** The one count trigger: its accessible name is the upstream count copy. */
function trigger(): HTMLElement {
  return screen.getByRole("button", { name: /background job/ });
}

function open(): void {
  fireEvent.click(trigger());
}

/** Every rendered row's job id, in document order. The list is portalled to the body. */
function rowIds(): (string | null)[] {
  return [...document.querySelectorAll("[data-chat-jobs-id]")].map((node) =>
    node.getAttribute("data-chat-jobs-id"),
  );
}

/** A placed, open list's dialog. */
function dialog(): HTMLElement {
  return screen.getByRole("dialog", { name: "Background jobs" });
}

beforeEach(() => {
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ChatJobsPopover absence", () => {
  it("draws no trigger and no dialog while the host records no roster", () => {
    const { container } = renderPopover();

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button", { name: /background job/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reads an empty roster as nothing to show, not as zero jobs", () => {
    const { container } = renderPopover({ jobs: [] });

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button", { name: /background job/ })).toBeNull();
    expect(screen.queryByText(/0 background/)).toBeNull();
  });
});

describe("ChatJobsPopover trigger", () => {
  it("counts live work in the trigger copy and marks it with the ongoing dot", () => {
    const { container } = renderPopover({
      jobs: [
        job({ id: "shell-1", status: "running", startedAt: 1_000 }),
        job({ id: "shell-2", status: "stopping", startedAt: 2_000 }),
        job({ id: "shell-3", status: "completed", startedAt: 0, finishedAt: 500 }),
      ],
    });

    const button = trigger();
    expect(button.textContent).toBe("2 background jobs running");
    expect(button.getAttribute("aria-label")).toBe("2 background jobs running");
    expect(button.getAttribute("data-chat-jobs-mark")).toBe("running");
    expect(button.querySelector("[data-state='ongoing']")).not.toBeNull();
    // The live count is the count upstream shows while work is running, not the tail's.
    expect(button.textContent).not.toContain("3");
    expect(container.querySelector("[data-chat-header-jobs]")).toBe(button);
  });

  it("uses the singular upstream copy for one running job", () => {
    renderPopover({ jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })] });

    expect(trigger().textContent).toBe("1 background job running");
  });

  it("counts the visible settled tail when nothing is live, and draws the Layers mark", () => {
    renderPopover({
      jobs: [
        job({ id: "shell-1", status: "completed", startedAt: 0, finishedAt: 500 }),
        job({ id: "shell-2", status: "killed", startedAt: 0, finishedAt: 900 }),
      ],
    });

    const button = trigger();
    expect(button.textContent).toBe("2 background jobs");
    expect(button.getAttribute("aria-label")).toBe("2 background jobs");
    expect(button.getAttribute("data-chat-jobs-mark")).toBe("layers");
    expect(button.querySelector("[data-state]")).toBeNull();
  });

  it("uses the singular upstream copy for one settled job", () => {
    renderPopover({
      jobs: [job({ id: "shell-1", status: "completed", startedAt: 0, finishedAt: 5 })],
    });

    expect(trigger().textContent).toBe("1 background job");
  });

  it("opens the portalled list and closes on the second press", async () => {
    renderPopover({ jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })] });

    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();

    open();

    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    const list = dialog();
    expect(list.textContent).toContain("Running");
    expect(list.textContent).toContain("pnpm build");

    fireEvent.click(trigger());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    renderPopover({ jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })] });
    open();
    const list = dialog();

    fireEvent.keyDown(list, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger());
  });

  it("dismisses on an outside pointer", async () => {
    renderPopover({ jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })] });
    open();
    expect(dialog()).toBeTruthy();

    // base-ui's outside-press: the press starts outside and the click settles it.
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    fireEvent.click(document.body);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("bridges Tab from the trigger into the portalled list and back out", () => {
    // A settled-only row with retained output has one control (its disclosure), so it is both
    // ends of the list.
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          startedAt: 0,
          finishedAt: 900,
          output: { total: 12, earliest: 0 },
        }),
      ],
    });
    const button = trigger();
    button.focus();
    open();

    fireEvent.keyDown(button, { key: "Tab" });
    // The settled section's fold toggle is the list's first control.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Finished 1" }));

    // The row toggle is the list's last control in this roster: Tab at its end returns to the
    // trigger's page position (the portal sits at the end of the document).
    fireEvent.keyDown(screen.getByRole("button", { name: "Show live output of pnpm build" }), {
      key: "Tab",
    });
    expect(document.activeElement).toBe(trigger());
  });
});

describe("ChatJobsPopover sections and ordering", () => {
  const LIVE_EARLY = job({ id: "live-early", label: "early", status: "running", startedAt: 1_000 });
  const LIVE_LATE = job({ id: "live-late", label: "late", status: "running", startedAt: 2_000 });
  const SETTLED_OLD = job({
    id: "settled-old",
    label: "old",
    status: "completed",
    startedAt: 0,
    finishedAt: 1_000,
  });
  const SETTLED_NEW = job({
    id: "settled-new",
    label: "new",
    status: "failed",
    startedAt: 0,
    finishedAt: 3_000,
    detail: "exit code: 1",
  });
  const MIXED = [SETTLED_OLD, LIVE_LATE, SETTLED_NEW, LIVE_EARLY];

  it("lists live rows first in start order, then settled rows newest-first", () => {
    renderPopover({ jobs: MIXED });
    open();

    expect(rowIds()).toEqual(["live-early", "live-late"]);

    fireEvent.click(screen.getByRole("button", { name: "Finished 2" }));
    expect(rowIds()).toEqual(["live-early", "live-late", "settled-new", "settled-old"]);
  });

  it("shows the Running section only while a live row exists", () => {
    const live = renderPopover({ jobs: MIXED });
    open();
    expect(screen.getByText("Running")).toBeTruthy();
    live.unmount();

    renderPopover({ jobs: [SETTLED_OLD] });
    open();
    expect(screen.queryByText("Running")).toBeNull();
  });

  it("folds the settled tail by default while live work exists", () => {
    renderPopover({ jobs: MIXED });
    open();

    expect(screen.getByRole("button", { name: "Finished 2" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(rowIds()).toEqual(["live-early", "live-late"]);
    expect(screen.queryByText("old")).toBeNull();
    expect(screen.queryByText("new")).toBeNull();
  });

  it("opens a settled-only list expanded, because nothing is running", () => {
    renderPopover({ jobs: [SETTLED_OLD, SETTLED_NEW] });
    open();

    expect(screen.getByRole("button", { name: "Finished 2" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(rowIds()).toEqual(["settled-new", "settled-old"]);
  });

  it("lets an explicit fold toggle win over the default", () => {
    renderPopover({ jobs: MIXED });
    open();
    const toggle = screen.getByRole("button", { name: "Finished 2" });

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(rowIds()).toContain("settled-old");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(rowIds()).not.toContain("settled-old");
  });

  it("clears the settled tail client-side only, and the trigger follows the visible rows", async () => {
    const { container, rerender } = renderPopover({ jobs: [SETTLED_OLD, SETTLED_NEW] });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    // Every visible row is gone, so the control itself has nothing left to show.
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button", { name: /background job/ })).toBeNull();

    // The registry is untouched: the same prop still hides the cleared ids...
    rerender(
      <ChatJobsPopover
        jobs={[SETTLED_OLD, SETTLED_NEW]}
        onStopJob={noStop()}
        onReadJobOutput={noRead()}
      />,
    );
    expect(container.firstChild).toBeNull();

    // ...and only a later settlement (a new id) is a new row.
    rerender(
      <ChatJobsPopover
        jobs={[
          SETTLED_OLD,
          SETTLED_NEW,
          job({
            id: "settled-later",
            label: "later",
            status: "completed",
            startedAt: 0,
            finishedAt: 9,
          }),
        ]}
        onStopJob={noStop()}
        onReadJobOutput={noRead()}
      />,
    );
    expect(trigger().textContent).toBe("1 background job");
    open();
    expect(dialog().textContent).toContain("later");
    expect(dialog().textContent).not.toContain("old");
    expect(dialog().textContent).not.toContain("new");
  });

  it("clears only the settled tail when live work remains", () => {
    renderPopover({ jobs: MIXED });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Finished 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(rowIds()).toEqual(["live-early", "live-late"]);
    // No settled section is left to fold or clear.
    expect(screen.queryByRole("button", { name: /^Finished/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    // The live count is unchanged by a tail clear.
    expect(trigger().textContent).toBe("2 background jobs running");
  });
});

describe("ChatJobsPopover row anatomy", () => {
  it("draws a live row as the reference's two-line card", () => {
    const now = Date.now();
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "running",
          label: "pnpm build",
          detail: "compiling",
          startedAt: now - 5_000,
        }),
      ],
    });
    open();

    const list = dialog();
    expect(list.textContent).toContain("Running");
    expect(list.textContent).toContain("pnpm build");
    expect(list.textContent).toContain("shell");
    expect(list.textContent).toContain("compiling");
    expect(list.querySelector("[data-state='ongoing']")).not.toBeNull();
    const duration = list.querySelector("[data-chat-jobs-duration]");
    expect(duration?.textContent).toBe("5s");
    expect(duration?.getAttribute("title")).toBe("Running for 5s");
    // A live row always offers the disclosure, and its trailing box carries the chevron.
    expect(screen.getByRole("button", { name: "Show live output of pnpm build" })).toBeTruthy();
  });

  it("draws a settled row with the kind, label, status word and frozen duration", () => {
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          label: "git status",
          startedAt: 1_000,
          finishedAt: 66_000,
          output: { total: 9, earliest: 0 },
        }),
      ],
    });
    open();

    const list = dialog();
    expect(list.textContent).toContain("git status");
    expect(list.textContent).toContain("shell");
    expect(list.textContent).toContain("completed");
    expect(list.querySelector("[data-state='done']")).not.toBeNull();
    const duration = list.querySelector("[data-chat-jobs-duration]");
    expect(duration?.textContent).toBe("1m 5s");
    expect(duration?.getAttribute("title")).toBe("Took 1m 5s");
    expect(screen.getByRole("button", { name: "Show live output of git status" })).toBeTruthy();
  });

  it("uses upstream's status words, including cancelled for a killed job", () => {
    renderPopover({
      jobs: [
        job({ id: "a", status: "killed", startedAt: 0, finishedAt: 1 }),
        job({ id: "b", status: "failed", startedAt: 0, finishedAt: 1, detail: "exit code: 1" }),
        job({ id: "c", status: "completed", startedAt: 0, finishedAt: 1 }),
      ],
    });
    open();

    expect(dialog().textContent).toContain("cancelled");
    // A recorded detail is the settle line and outranks the status word, as upstream's row does.
    expect(dialog().textContent).toContain("exit code: 1");
    expect(dialog().textContent).toContain("completed");
    expect(dialog().textContent).not.toContain("killed");
  });

  it("marks the five statuses with upstream's dot states", () => {
    renderPopover({
      jobs: [
        job({ id: "running", status: "running", startedAt: 1 }),
        job({ id: "stopping", status: "stopping", startedAt: 2 }),
        job({ id: "completed", status: "completed", startedAt: 0, finishedAt: 1 }),
        job({ id: "killed", status: "killed", startedAt: 0, finishedAt: 1 }),
        job({ id: "failed", status: "failed", startedAt: 0, finishedAt: 1 }),
      ],
    });
    open();
    // The settled tail is folded while live work exists; open it to mark every row.
    fireEvent.click(screen.getByRole("button", { name: "Finished 3" }));

    const list = dialog();
    expect(list.querySelectorAll("[data-state='ongoing']")).toHaveLength(1);
    expect(list.querySelectorAll("[data-state='warning']")).toHaveLength(2);
    expect(list.querySelectorAll("[data-state='done']")).toHaveLength(1);
    expect(list.querySelectorAll("[data-state='error']")).toHaveLength(1);
    // A stopping row is live, so its state word is the status (no detail recorded).
    expect(list.querySelector("[title='stopping']")).not.toBeNull();
  });

  it("makes no duration claim for a settled row with no recorded finish", () => {
    renderPopover({
      jobs: [job({ id: "shell-1", status: "completed", startedAt: 0 })],
    });
    open();

    expect(dialog().querySelector("[data-chat-jobs-duration]")).toBeNull();
    expect(screen.queryByTitle(/^Took /)).toBeNull();
  });

  it("draws the row without origin, pid, progress or sandbox chrome", () => {
    const { container } = renderPopover({
      jobs: [
        job({ id: "a", status: "running", startedAt: 1, origin: "promoted" }),
        job({ id: "b", status: "completed", startedAt: 0, finishedAt: 1, origin: "background" }),
      ],
    });
    open();

    const text = dialog().textContent ?? "";
    expect(text).not.toMatch(/foreground|promoted|origin/i);
    expect(text).not.toMatch(/\bpid\b/i);
    expect(text).not.toMatch(/sandbox|progress/i);
    expect(container.querySelector("[data-chat-jobs-origin]")).toBeNull();
  });
});

describe("ChatJobsPopover output disclosure gate", () => {
  it("offers no disclosure on a settled row whose ring retained nothing", () => {
    const { onReadJobOutput } = renderPopover({
      jobs: [job({ id: "shell-1", status: "completed", startedAt: 0, finishedAt: 900 })],
    });
    open();

    // The row is the roster fact, not a control: no aria-expanded button, no read on click.
    const list = dialog();
    expect(list.textContent).toContain("pnpm build");
    expect(list.querySelector("[data-chat-jobs-id] button[aria-expanded]")).toBeNull();
    fireEvent.click(screen.getByText("pnpm build"));
    expect(onReadJobOutput).not.toHaveBeenCalled();
    expect(list.querySelector("[data-chat-jobs-output]")).toBeNull();
  });

  it("offers the disclosure on a settled row that retained output", () => {
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          startedAt: 0,
          finishedAt: 900,
          output: { total: 10, earliest: 0 },
        }),
      ],
    });
    open();

    expect(screen.getByRole("button", { name: "Show live output of pnpm build" })).toBeTruthy();
  });

  it("always offers the disclosure on a live row, even before any byte arrives", () => {
    renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })],
    });
    open();

    expect(screen.getByRole("button", { name: "Show live output of pnpm build" })).toBeTruthy();
  });
});

describe("ChatJobsPopover display clock", () => {
  it("ticks a live duration once a second while the list is open", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-18T09:00:00Z"));
    renderPopover({
      jobs: [
        job({ id: "shell-1", status: "running", startedAt: Date.now() - 5_000, label: "watch" }),
      ],
    });
    open();

    const duration = (): Element | null => dialog().querySelector("[data-chat-jobs-duration]");
    expect(duration()?.textContent).toBe("5s");

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(duration()?.textContent).toBe("7s");
    expect(duration()?.getAttribute("title")).toBe("Running for 7s");
  });

  it("does not tick a settled duration", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-18T09:00:00Z"));
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          startedAt: Date.now() - 65_000,
          finishedAt: Date.now(),
          label: "frozen",
        }),
      ],
    });
    open();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(dialog().querySelector("[data-chat-jobs-duration]")?.textContent).toBe("1m 5s");
  });

  it("runs the 1s display clock only while an open list holds a live row", async () => {
    const setInterval = vi.spyOn(globalThis, "setInterval");
    const clearInterval = vi.spyOn(globalThis, "clearInterval");
    /** The display clock's own interval: jsdom polyfills requestAnimationFrame with setInterval. */
    const clockCalls = (): unknown[] => setInterval.mock.calls.filter((call) => call[1] === 1_000);

    renderPopover({ jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000 })] });
    // Closed: nothing moves, so no clock exists.
    expect(clockCalls()).toHaveLength(0);

    open();
    expect(clockCalls()).toHaveLength(1);
    const clockIndex = setInterval.mock.calls.findIndex((call) => call[1] === 1_000);
    const clockId = setInterval.mock.results[clockIndex]?.value;

    fireEvent.click(trigger());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(clearInterval).toHaveBeenCalledWith(clockId);

    setInterval.mockRestore();
    clearInterval.mockRestore();
  });

  it("runs no clock for an open settled-only list", () => {
    const setInterval = vi.spyOn(globalThis, "setInterval");
    /** The display clock's own interval: jsdom polyfills requestAnimationFrame with setInterval. */
    const clockCalls = (): unknown[] => setInterval.mock.calls.filter((call) => call[1] === 1_000);
    renderPopover({
      jobs: [job({ id: "shell-1", status: "completed", startedAt: 0, finishedAt: 900 })],
    });

    open();

    expect(screen.getByRole("dialog", { name: "Background jobs" })).toBeTruthy();
    expect(clockCalls()).toHaveLength(0);
    setInterval.mockRestore();
  });
});

describe("ChatJobsPopover copy tables", () => {
  it("carries upstream's 3s arm and 4s failed-hint windows", () => {
    // Decision §9 #12 / the phase acceptance: the local 4s arm is replaced by upstream's 3s.
    expect(KILL_ARM_MS).toBe(3_000);
    expect(KILL_FAILED_MS).toBe(4_000);
  });
});

describe("ChatJobsPopover sheet", () => {
  it("pins the card measurements and token discipline", () => {
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("data-dc-");
    expect(sheet).not.toContain("dashboard-chat");
    expect(sheet).not.toContain("--dsw-");
    expect(sheet).not.toContain("--dsl-");
    expect(sheet).toMatch(/\.menu \{[^}]*width: 640px;/);
    expect(sheet).toMatch(/max-width: min\(700px, calc\(100vw - 32px\)\)/);
    expect(sheet).toMatch(/max-height: min\(480px, calc\(100vh - 140px\)\)/);
    expect(sheet).toMatch(/\.menu \{[^}]*overflow: hidden;/);
    expect(sheet).toMatch(/box-shadow: var\(--da-elevation-prominent\)/);
    expect(sheet).toMatch(/\.menuBody \{[^}]*padding: var\(--da-space-4\);/);
    // The retained-output panel keeps upstream's inset and 288px output window.
    expect(sheet).toMatch(/\.panel \{[^}]*margin: 0 var\(--da-space-8\) var\(--da-space-8\);/);
    expect(sheet).toMatch(/max-height: 288px;/);
  });

  it("has a consumer for every class its sheets declare", () => {
    const classes = sheetOwners.flatMap((owner) =>
      [...owner.sheet.matchAll(/^\.([A-Za-z][A-Za-z0-9]*)/gm)].map((match) => ({
        name: match[1] as string,
        owner,
      })),
    );

    expect(classes.length).toBeGreaterThan(20);
    for (const { name, owner } of classes) {
      expect(
        owner.source.includes(`styles.${name}`),
        `${owner.name}: ${name} has no consumer`,
      ).toBe(true);
    }
  });
});
