import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { JobOutputView, JobView } from "@durable-agents/contracts";

const runtime = vi.hoisted(() => ({ ready: true }));
vi.mock("../../../client.tsx", () => ({ useClient: () => ({ runtimeReady: runtime.ready }) }));
import { ChatJobsPopover } from "./chat-jobs-popover.tsx";
import { KILL_ARM_MS, KILL_FAILED_MS } from "./job-list-model.ts";

/**
 * The header popover's two writing paths: the two-press stop square and the coordinate output
 * read. Upstream's suite exercised them through a job controller and a live observation stream; this
 * host has a boolean unary call and a one-shot coordinate read, so the suite pins exactly that
 * contract — the 3s arm, the pending phase, the failed hint, one read per expansion anchored at
 * the ring's oldest retained byte, the fresh read on the next expansion, and the gap notice.
 */

/** One registry row: output is the coordinate the disclosure gate and the read anchor use. */
function job(partial: Partial<JobView> & Pick<JobView, "status">): JobView {
  return {
    id: partial.status + "-1",
    kind: "shell",
    label: "pnpm build",
    origin: "background",
    startedAt: 0,
    output: { total: 0, earliest: 0 },
    ...partial,
  };
}

/** One coordinate read of ASCII text: a single retained chunk at offset 0. */
function readOf(text: string, overrides: Partial<JobOutputView> = {}): JobOutputView {
  const total = text.length;
  return {
    chunks: text.length === 0 ? [] : [{ at: 0, text }],
    next: total,
    total,
    earliest: 0,
    lossy: false,
    ...overrides,
  };
}

const noRead = (): ((jobId: string, from?: number) => Promise<JobOutputView>) =>
  vi.fn(async () => readOf(""));

type RenderOptions = {
  jobs?: readonly JobView[] | undefined;
  onStopJob?: (jobId: string) => Promise<boolean>;
  onReadJobOutput?: (jobId: string, from?: number) => Promise<JobOutputView>;
};

function renderPopover(options: RenderOptions = {}) {
  const onStopJob = options.onStopJob ?? vi.fn(async () => true);
  const onReadJobOutput = options.onReadJobOutput ?? noRead();
  const view = render(
    <ChatJobsPopover jobs={options.jobs} onStopJob={onStopJob} onReadJobOutput={onReadJobOutput} />,
  );
  return { ...view, onStopJob, onReadJobOutput };
}

function trigger(): HTMLElement {
  return screen.getByRole("button", { name: /background job/ });
}

function open(): void {
  fireEvent.click(trigger());
}

function dialog(): HTMLElement {
  return screen.getByRole("dialog", { name: "Background jobs" });
}

beforeEach(() => {
  runtime.ready = true;
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ChatJobsPopover two-press stop", () => {
  it("keeps cached rows visible but disables stop and output reads while runtime is paused", () => {
    runtime.ready = false;
    const onStopJob = vi.fn(async () => true);
    const onReadJobOutput = noRead();
    renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
      onStopJob,
      onReadJobOutput,
    });
    open();
    const stop = screen.getByRole("button", { name: "Stop task pnpm build" }) as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Show live output of pnpm build" })).toBeNull();
    expect(onStopJob).not.toHaveBeenCalled();
    expect(onReadJobOutput).not.toHaveBeenCalled();
  });
  it("arms on the first press and never calls the stop on it", () => {
    const { onStopJob } = renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
    });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm build" }));

    expect(onStopJob).not.toHaveBeenCalled();
    const armed = screen.getByRole("button", { name: "Click again to confirm" });
    expect(armed.getAttribute("data-kill-state")).toBe("armed");
    expect(armed.textContent).toBe("Confirm stop");
  });

  it("disarms after upstream's three seconds", () => {
    vi.useFakeTimers();
    const { onStopJob } = renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm build" }));

    act(() => {
      vi.advanceTimersByTime(KILL_ARM_MS + 10);
    });

    expect(screen.getByRole("button", { name: "Stop task pnpm build" })).toBeTruthy();
    expect(onStopJob).not.toHaveBeenCalled();
  });

  it("stops on the second press and stays pending while the row still reads running", async () => {
    const onStopJob = vi.fn(async () => true);
    const { rerender } = renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
      onStopJob,
    });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm build" }));
    fireEvent.click(screen.getByRole("button", { name: "Click again to confirm" }));
    await act(async () => {});

    expect(onStopJob).toHaveBeenCalledWith("shell-1");
    // An admitted stop stays pending: the authoritative frame removes the button, not the
    // unary answer, so no duplicate can be offered while the row still reads running.
    const pending = screen.getByRole("button", { name: "Stop task pnpm build" });
    expect(pending.getAttribute("data-kill-state")).toBe("pending");
    expect((pending as HTMLButtonElement).disabled).toBe(true);

    // The watch frame flips the row to stopping: the button no longer exists.
    rerender(
      <ChatJobsPopover
        jobs={[job({ id: "shell-1", status: "stopping", startedAt: 1_000, label: "pnpm build" })]}
        onStopJob={onStopJob}
        onReadJobOutput={noRead()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Stop task pnpm build" })).toBeNull();
  });

  it("shows the Stop failed hint for a refused stop, then resets", async () => {
    vi.useFakeTimers();
    const onStopJob = vi.fn(async () => false);
    renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
      onStopJob,
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm build" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Click again to confirm" }));
    });

    expect(onStopJob).toHaveBeenCalledWith("shell-1");
    const failed = screen.getByRole("button", { name: "Stop failed" });
    expect(failed.getAttribute("data-kill-state")).toBe("failed");

    act(() => {
      vi.advanceTimersByTime(KILL_FAILED_MS + 10);
    });

    expect(screen.getByRole("button", { name: "Stop task pnpm build" })).toBeTruthy();
  });

  it("treats a rejected stop promise as the same refusal", async () => {
    const onStopJob = vi.fn(async (): Promise<boolean> => {
      throw new Error("the host handle is gone");
    });
    renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "pnpm build" })],
      onStopJob,
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm build" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Click again to confirm" }));
    });

    expect(screen.getByRole("button", { name: "Stop failed" })).toBeTruthy();
  });

  it("offers the stop square only on a running row", () => {
    renderPopover({
      jobs: [
        job({ id: "shell-1", status: "running", startedAt: 1_000, label: "build" }),
        job({ id: "shell-2", status: "stopping", startedAt: 2_000, label: "test" }),
      ],
    });
    open();

    expect(screen.getAllByRole("button", { name: /^Stop task/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Stop task build" })).toBeTruthy();
  });

  it("disarms one row when another is armed", () => {
    renderPopover({
      jobs: [
        job({ id: "shell-1", status: "running", startedAt: 1_000, label: "build" }),
        job({ id: "shell-2", status: "running", startedAt: 2_000, label: "test" }),
      ],
    });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Stop task build" }));
    expect(screen.getByRole("button", { name: "Click again to confirm" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Stop task test" }));

    expect(screen.getByRole("button", { name: "Stop task build" })).toBeTruthy();
    const armed = screen.getAllByRole("button", { name: "Click again to confirm" });
    expect(armed).toHaveLength(1);
  });

  it("clears the armed phase when its row stops being running", () => {
    const view = renderPopover({
      jobs: [job({ id: "shell-1", status: "running", startedAt: 1_000, label: "build" })],
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Stop task build" }));
    expect(screen.getByRole("button", { name: "Click again to confirm" })).toBeTruthy();

    view.rerender(
      <ChatJobsPopover
        jobs={[job({ id: "shell-1", status: "stopping", startedAt: 1_000, label: "build" })]}
        onStopJob={vi.fn(async () => true)}
        onReadJobOutput={noRead()}
      />,
    );

    expect(screen.queryByRole("button", { name: /^Stop task/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Click again to confirm" })).toBeNull();
  });
});

describe("ChatJobsPopover retained output", () => {
  const SETTLED = job({
    id: "shell-1",
    status: "completed",
    label: "git status",
    startedAt: 0,
    finishedAt: 900,
    output: { total: 13, earliest: 0 },
  });

  it("does not read while expanded panels are absent, including after opening the list", () => {
    const { onReadJobOutput } = renderPopover({ jobs: [SETTLED] });

    expect(onReadJobOutput).not.toHaveBeenCalled();
    open();
    expect(dialog()).toBeTruthy();
    expect(onReadJobOutput).not.toHaveBeenCalled();
    expect(screen.queryByText("Reading output…")).toBeNull();
  });

  it("reads once per expansion from the ring's oldest retained byte", async () => {
    let reads = 0;
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> => {
      reads += 1;
      return readOf("read " + String(reads));
    });
    renderPopover({ jobs: [SETTLED], onReadJobOutput });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    expect(onReadJobOutput).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Reading output…")).toBeTruthy();
    await screen.findByText("read 1");

    // Collapsing drops the panel and the read result.
    fireEvent.click(screen.getByRole("button", { name: "Hide live output of git status" }));
    expect(screen.queryByText("read 1")).toBeNull();

    // A second expansion is a second read: the host's window is a snapshot, not a feed.
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("read 2");
    expect(onReadJobOutput).toHaveBeenCalledTimes(2);
    // The coordinate is the view's earliest retained byte (0 for this untrimmed ring).
    expect(onReadJobOutput).toHaveBeenNthCalledWith(1, "shell-1", 0);
    expect(onReadJobOutput).toHaveBeenNthCalledWith(2, "shell-1", 0);
  });

  it("states loading, then the retained chunks joined, with no gap claim", async () => {
    let settle: (value: JobOutputView) => void = () => {};
    const onReadJobOutput = vi.fn(
      () =>
        new Promise<JobOutputView>((resolve) => {
          settle = resolve;
        }),
    );
    renderPopover({ jobs: [SETTLED], onReadJobOutput });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    const loading = dialog().querySelector("[data-chat-jobs-output-state='loading']");
    expect(loading?.textContent).toBe("Reading output…");
    // The job's facts are roster data: they draw before the read answers, and no Copy is offered
    // while there is nothing read to copy.
    expect(dialog().querySelector("[data-chat-jobs-output]")?.textContent).toContain("job shell-1");
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();

    await act(async () => {
      settle(readOf("first line\nsecond line"));
    });

    await screen.findByText("first line");
    expect(dialog().textContent).toContain("second line");
    // A fresh read anchored at earliest is lossless: nothing claims a missing head.
    expect(dialog().querySelector("[data-chat-jobs-gap]")).toBeNull();
  });

  it("states upstream's gap notice when the ring dropped the head before the window", async () => {
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> =>
      readOf("tail", { earliest: 24, total: 28, next: 28 }),
    );
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          label: "git status",
          startedAt: 0,
          finishedAt: 900,
          output: { total: 40, earliest: 24 },
        }),
      ],
      onReadJobOutput,
    });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));

    await screen.findByText("tail");
    // A trimmed ring anchors the read at its oldest retained byte, not at 0.
    expect(onReadJobOutput).toHaveBeenCalledWith("shell-1", 24);
    const gap = dialog().querySelector("[data-chat-jobs-gap]");
    expect(gap?.textContent).toBe("… earlier output dropped …");
  });

  it("states the host's refusal with the error's own words", async () => {
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> => {
      throw new Error("No such job: job-dead");
    });
    renderPopover({ jobs: [SETTLED], onReadJobOutput });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));

    await screen.findByText("No such job: job-dead");
    expect(dialog().querySelector("[data-chat-jobs-output-state='failed']")?.textContent).toBe(
      "No such job: job-dead",
    );
  });

  it("states when the ring retained nothing", async () => {
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> => readOf(""));
    renderPopover({ jobs: [SETTLED], onReadJobOutput });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));

    await screen.findByText("No output retained.");
    // An empty read leaves nothing to copy, so the control is absent rather than inert.
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("drops the panel and the expansion when the popover closes, and reads only on a new expand", async () => {
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> => readOf("retained"));
    renderPopover({ jobs: [SETTLED], onReadJobOutput });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("retained");

    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    open();
    // Reopening shows the row collapsed: no panel, and no read happened for it.
    expect(screen.queryByText("retained")).toBeNull();
    expect(dialog().querySelector("[data-chat-jobs-output]")).toBeNull();
    expect(onReadJobOutput).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    expect(onReadJobOutput).toHaveBeenCalledTimes(2);
    await screen.findByText("retained");
  });

  it("keeps one row expanded at a time", async () => {
    const onReadJobOutput = vi.fn(async (): Promise<JobOutputView> => readOf("lines"));
    renderPopover({
      jobs: [
        job({
          id: "a",
          status: "completed",
          label: "first",
          startedAt: 0,
          finishedAt: 1,
          output: { total: 5, earliest: 0 },
        }),
        job({
          id: "b",
          status: "completed",
          label: "second",
          startedAt: 0,
          finishedAt: 2,
          output: { total: 5, earliest: 0 },
        }),
      ],
      onReadJobOutput,
    });
    open();

    fireEvent.click(screen.getByRole("button", { name: "Show live output of first" }));
    fireEvent.click(screen.getByRole("button", { name: "Show live output of second" }));
    await screen.findByText("lines");

    expect(dialog().querySelectorAll("[data-chat-jobs-output]")).toHaveLength(1);
    expect(
      screen
        .getByRole("button", { name: "Show live output of first" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen
        .getByRole("button", { name: "Hide live output of second" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    // Only the expansion that is open owns a read.
    expect(onReadJobOutput).toHaveBeenCalledTimes(2);
  });

  it("states the job's facts instead of the row title, and copies the retained output", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderPopover({
      jobs: [job({ ...SETTLED, exitCode: 0 })],
      onReadJobOutput: vi.fn(async (): Promise<JobOutputView> => readOf("retained")),
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("retained");

    const panel = dialog().querySelector("[data-chat-jobs-output]");
    // The row above states the description; the panel states the facts the roster does not.
    expect(panel?.textContent).not.toContain("git status");
    expect(panel?.textContent).toContain("job shell-1");
    expect(panel?.querySelector("[data-chat-jobs-fact='started']")?.textContent).toMatch(
      /^started \d{2}:\d{2}$/,
    );
    expect(panel?.textContent).toContain("exit 0");
    expect(panel?.textContent).toContain("13 B output");

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(writeText).toHaveBeenCalledWith("retained");
  });

  it("names the spill file that holds the complete output", async () => {
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          label: "git status",
          startedAt: 0,
          finishedAt: 900,
          output: { total: 40, earliest: 24, spillPaths: ["/tmp/job-shell-1.log"] },
        }),
      ],
      onReadJobOutput: vi.fn(async (): Promise<JobOutputView> =>
        readOf("tail", { earliest: 24, total: 28, next: 28 }),
      ),
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("tail");

    const spill = dialog().querySelector("[data-chat-jobs-spill]");
    expect(spill?.textContent).toContain("Full output:");
    expect(spill?.textContent).toContain("/tmp/job-shell-1.log");
    // The clipped path keeps the whole coordinate in its title.
    expect(spill?.querySelector("[title='/tmp/job-shell-1.log']")).toBeTruthy();
  });

  it("states a promoted call and a settle with no reported exit code", async () => {
    renderPopover({
      jobs: [
        job({
          id: "shell-1",
          status: "completed",
          label: "git status",
          origin: "promoted",
          exitCode: null,
          startedAt: 0,
          finishedAt: 900,
          output: { total: 13, earliest: 0 },
        }),
      ],
      onReadJobOutput: vi.fn(async (): Promise<JobOutputView> => readOf("retained")),
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("retained");

    const panel = dialog().querySelector("[data-chat-jobs-output]");
    expect(panel?.textContent).toContain("moved to background");
    expect(panel?.textContent).toContain("no exit code");
  });

  it("does not claim Copied when the clipboard write is refused", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.assign(navigator, { clipboard: { writeText } });
    renderPopover({
      jobs: [SETTLED],
      onReadJobOutput: vi.fn(async (): Promise<JobOutputView> => readOf("retained")),
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Show live output of git status" }));
    await screen.findByText("retained");

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("retained"));
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
});
