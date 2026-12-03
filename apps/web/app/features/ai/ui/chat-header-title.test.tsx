import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CheckoutView, JobOutputView, JobView } from "@durable-agents/contracts";

import { ChatHeaderTitle } from "./chat-header-title.tsx";

vi.mock("../../../client.tsx", () => ({
  useClient: () => ({
    sessions: [
      { id: "session-00000000-0000-4000-8000-000000000007", role: "session" },
      { id: "session-00000000-0000-4000-8000-000000000009", role: "worker" },
      // A three-level subagent lineage: grandparent -> parent -> child conversation.
      {
        id: "session-00000000-0000-4000-8000-000000000010",
        role: "session",
        title: "Release 2.0",
        createdAt: 0,
      },
      {
        id: "session-00000000-0000-4000-8000-000000000011",
        role: "session",
        origin: "subagent",
        parentId: "session-00000000-0000-4000-8000-000000000010",
        title: "Ship the ring",
        createdAt: 0,
      },
      {
        id: "session-00000000-0000-4000-8000-000000000012",
        role: "session",
        origin: "subagent",
        parentId: "session-00000000-0000-4000-8000-000000000011",
        title: "Read the registry",
        createdAt: 0,
      },
    ],
    listed: true,
    error: null,
    link: {},
    callSession: vi.fn(async () => ({ status: "ok", value: {} })),
  }),
}));

/** The public session ids the header's rows and its worker mark read. */
const SESSION_ID = "session-00000000-0000-4000-8000-000000000007";
const WORKER_SESSION_ID = "session-00000000-0000-4000-8000-000000000009";
/** The three-level subagent lineage: grandparent, parent, child. */
const GRANDPARENT_SESSION_ID = "session-00000000-0000-4000-8000-000000000010";
const PARENT_SESSION_ID = "session-00000000-0000-4000-8000-000000000011";
const CHILD_SESSION_ID = "session-00000000-0000-4000-8000-000000000012";

/**
 * The chips' own rendering is their owners' tested surface. What this suite owes is the
 * wiring — whether the header tells the git chip the session is bound, whether it passes
 * the host's readings and read failure through, and whether the jobs popover takes the
 * session-jobs seat with the session's roster and the page's two action paths.
 *
 * The header carries no workspace control: the reference puts `Add workspace` in the
 * session list's group header, so its absence here is asserted rather than assumed.
 */
vi.mock("./chat-changes-chip.tsx", () => ({
  ChatChangesChip: ({
    bound,
    git,
    error,
    checkout,
  }: {
    bound: boolean;
    git?: unknown;
    error?: string;
    checkout?: CheckoutView;
  }) => (
    <span
      data-testid="chip"
      data-bound={String(bound)}
      data-has-git={String(git !== undefined)}
      data-error={error ?? ""}
      data-checkout-path={checkout?.path ?? ""}
      data-checkout-branch={checkout?.branch ?? ""}
    />
  ),
}));

/** The popover is its own suite; here only the props the header hands it matter. */
const captured = vi.hoisted(() => ({
  props: null as null | {
    jobs?: readonly unknown[] | undefined;
    onStopJob?: ((jobId: string) => Promise<boolean>) | undefined;
    onReadJobOutput?: ((jobId: string, from?: number) => Promise<JobOutputView>) | undefined;
    className?: string | undefined;
  },
}));

vi.mock("./chat-jobs-popover.tsx", () => ({
  ChatJobsPopover: (props: {
    jobs?: readonly unknown[] | undefined;
    onStopJob?: (jobId: string) => Promise<boolean>;
    onReadJobOutput?: (jobId: string, from?: number) => Promise<JobOutputView>;
    className?: string;
  }) => {
    captured.props = props;
    return (
      <span
        data-testid="jobs-popover"
        data-has-jobs={String(props.jobs !== undefined)}
        data-count={props.jobs?.length ?? 0}
        data-has-stop={String(props.onStopJob !== undefined)}
        data-has-read={String(props.onReadJobOutput !== undefined)}
        data-class={props.className ?? ""}
      />
    );
  },
}));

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

/**
 * The subagent catalog is its own suite; here only the seat it takes in the meta row and
 * the props the header hands it matter. It renders nothing unless a test asks for it,
 * matching the real component's hidden state with no child conversations.
 */
const subagentsMock = vi.hoisted(() => ({
  shown: false,
  props: null as null | { sessionId?: string | undefined; className?: string | undefined },
}));

vi.mock("./chat-subagents.tsx", () => ({
  ChatSubagents: (props: { sessionId?: string | undefined; className?: string | undefined }) => {
    subagentsMock.props = props;
    return subagentsMock.shown ? (
      <span
        data-testid="subagents"
        data-session={props.sessionId ?? ""}
        data-class={props.className ?? ""}
      />
    ) : null;
  },
}));

const schedulesMock = vi.hoisted(() => ({ shown: false }));
vi.mock("./chat-schedules-popover.tsx", () => ({
  ChatSchedulesPopover: ({ sessionId }: { sessionId: string }) =>
    schedulesMock.shown ? (
      <span data-testid="schedules-popover" data-session-id={sessionId} />
    ) : null,
}));

const stopJob = vi.fn(async () => true);
const readJobOutput = vi.fn(async () => ({
  chunks: [],
  next: 0,
  total: 0,
  earliest: 0,
  lossy: false,
}));

const GIT = { changes: [], total: 0, omitted: 0, truncated: false, branch: "main" };

describe("ChatHeaderTitle", () => {
  beforeEach(() => {
    subagentsMock.shown = false;
    subagentsMock.props = null;
    schedulesMock.shown = false;
  });

  it("names the session and tells the chip it is bound, with the host's reading", () => {
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout", name: "Checkout" }}
        git={GIT}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    expect(screen.getByRole("heading", { name: "Ship the ring" })).toBeTruthy();
    const chip = screen.getByTestId("chip");
    expect(chip.getAttribute("data-bound")).toBe("true");
    expect(chip.getAttribute("data-has-git")).toBe("true");
    expect(chip.getAttribute("data-error")).toBe("");
  });

  it("passes the observed checkout through to the existing changes chip", () => {
    const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "other" };
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        workspace={{ path: "/srv/project" }}
        git={GIT}
        checkout={checkout}
      />,
    );
    expect(screen.getByTestId("chip").getAttribute("data-checkout-path")).toBe(checkout.path);
    expect(screen.getByTestId("chip").getAttribute("data-checkout-branch")).toBe("other");
  });

  it("reads a session with no workspace as no workspace, with no reading", () => {
    render(<ChatHeaderTitle sessionId={SESSION_ID} title="Ship the ring" />);

    const chip = screen.getByTestId("chip");
    expect(chip.getAttribute("data-bound")).toBe("false");
    expect(chip.getAttribute("data-has-git")).toBe("false");
  });

  it("passes a failed git read through so the chip can state it", () => {
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout" }}
        gitError="git is not installed"
      />,
    );

    const chip = screen.getByTestId("chip");
    expect(chip.getAttribute("data-bound")).toBe("true");
    expect(chip.getAttribute("data-has-git")).toBe("false");
    expect(chip.getAttribute("data-error")).toBe("git is not installed");
  });

  it("carries no workspace affordance, because the reference puts it in the list", () => {
    const { container } = render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout" }}
      />,
    );
    expect(screen.queryByRole("button", { name: /workspace/i })).toBeNull();
    expect(container.querySelector("[data-workspace-bound]")).toBeNull();
  });

  it("anchors the seats in the header's trailing meta row, not beside the title", () => {
    const { container } = render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout" }}
        git={GIT}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    const chip = screen.getByTestId("chip");
    const meta = chip.closest("[data-chat-header-meta]");
    expect(meta).not.toBeNull();
    // The meta row is the header's second child — the title row keeps only the name.
    expect(meta?.parentElement).toBe(container.firstElementChild);
    expect(meta?.contains(screen.getByRole("heading", { name: "Ship the ring" }))).toBe(false);
  });

  it("passes the session's roster and both page action paths through to the popover", () => {
    const jobs = [job({ id: "shell-1", status: "running", startedAt: 1_000 })];
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        jobs={jobs}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    const popover = screen.getByTestId("jobs-popover");
    expect(popover.getAttribute("data-has-jobs")).toBe("true");
    expect(popover.getAttribute("data-count")).toBe("1");
    expect(popover.getAttribute("data-has-stop")).toBe("true");
    expect(popover.getAttribute("data-has-read")).toBe("true");
    // The header's own class is the trigger's one layout give.
    expect(popover.getAttribute("data-class")).toContain("jobsTrigger");
    expect(captured.props?.onStopJob).toBe(stopJob);
    expect(captured.props?.onReadJobOutput).toBe(readJobOutput);
  });

  it("reads an absent roster as absent, so the popover can stay silent", () => {
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    const popover = screen.getByTestId("jobs-popover");
    expect(popover.getAttribute("data-has-jobs")).toBe("false");
    expect(popover.getAttribute("data-count")).toBe("0");
  });

  it("seats no jobs control until the page publishes its action paths", () => {
    // The handle and its refusal copy belong to the page; without them the popover could
    // not stop or read anything, so the header draws no dead control.
    render(<ChatHeaderTitle sessionId={SESSION_ID} title="Ship the ring" jobs={[]} />);

    expect(screen.queryByTestId("jobs-popover")).toBeNull();
    expect(screen.getByTestId("chip")).toBeTruthy();
  });

  it("keeps changes before jobs when the global schedule is absent", () => {
    const { container } = render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout" }}
        git={GIT}
        jobs={[job({ id: "shell-1", status: "running", startedAt: 1_000 })]}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    const meta = screen.getByTestId("chip").closest("[data-chat-header-meta]");
    expect(meta).not.toBeNull();
    // With neither subagents nor schedules, the two session readings keep their order.
    expect(meta?.children).toHaveLength(2);
    expect(meta?.children[0]).toBe(screen.getByTestId("chip"));
    expect(meta?.children[1]).toBe(screen.getByTestId("jobs-popover"));
    // The title row keeps only the name.
    expect(meta?.contains(screen.getByRole("heading", { name: "Ship the ring" }))).toBe(false);
    expect(container.querySelector("[data-chat-header-meta]")).not.toBeNull();
  });

  it("keeps the worker mark, and falls back to the reference's untitled copy", () => {
    render(<ChatHeaderTitle sessionId={WORKER_SESSION_ID} />);
    expect(screen.getByRole("heading", { name: "New session" })).toBeTruthy();
    expect(screen.getByText("Worker")).toBeTruthy();
  });

  it("shows a subagent child's title below clickable ancestor links", () => {
    render(
      <MemoryRouter>
        <ChatHeaderTitle sessionId={CHILD_SESSION_ID} title="Read the registry" />
      </MemoryRouter>,
    );

    const hierarchy = screen.getByRole("navigation", { name: "Session hierarchy" });
    const grandparent = within(hierarchy).getByRole("link", { name: "Release 2.0" });
    expect(grandparent.getAttribute("href")).toBe(`/dashboard/chat/${GRANDPARENT_SESSION_ID}`);
    const parent = within(hierarchy).getByRole("link", { name: "Ship the ring" });
    expect(parent.getAttribute("href")).toBe(`/dashboard/chat/${PARENT_SESSION_ID}`);
    // The current conversation is the trailing crumb, never one of its ancestors.
    expect(screen.getByRole("heading", { name: "Read the registry" })).toBeTruthy();
    expect(within(hierarchy).queryByRole("link", { name: "Read the registry" })).toBeNull();
    // Every crumb with a parent opens its own sibling catalog; the outermost has none.
    expect(
      within(hierarchy).getByRole("button", { name: "Switch subagent: Ship the ring" }),
    ).toBeTruthy();
    expect(
      within(hierarchy).queryByRole("button", { name: "Switch subagent: Release 2.0" }),
    ).toBeNull();
    // The open conversation's crumb is the switcher's own trigger, inside the heading.
    expect(
      within(screen.getByRole("heading", { name: "Read the registry" })).getByRole("button", {
        name: "Read the registry",
      }),
    ).toBeTruthy();
  });

  it("keeps a root session's title alone, with no lineage breadcrumb", () => {
    render(
      <MemoryRouter>
        <ChatHeaderTitle sessionId={SESSION_ID} title="Ship the ring" />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("navigation", { name: "Session hierarchy" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Ship the ring" })).toBeTruthy();
  });

  it("seats the global schedule after jobs without adding session-chrome props", () => {
    schedulesMock.shown = true;
    const view = render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        jobs={[]}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );
    const meta = view.container.querySelector("[data-chat-header-meta]");
    expect(meta?.lastElementChild).toBe(screen.getByTestId("schedules-popover"));
    expect(meta?.children[1]).toBe(screen.getByTestId("jobs-popover"));
  });

  it("seats no session schedule shortcut without an open session", () => {
    schedulesMock.shown = true;
    render(<ChatHeaderTitle sessionId={undefined} />);
    expect(screen.queryByTestId("schedules-popover")).toBeNull();
    expect(screen.queryByTestId("jobs-popover")).toBeNull();
  });

  it("seats the subagent catalog between the changes chip and the jobs popover", () => {
    subagentsMock.shown = true;
    render(
      <ChatHeaderTitle
        sessionId={SESSION_ID}
        title="Ship the ring"
        workspace={{ path: "/srv/checkout" }}
        git={GIT}
        jobs={[job({ id: "shell-1", status: "running", startedAt: 1_000 })]}
        onStopJob={stopJob}
        onReadJobOutput={readJobOutput}
      />,
    );

    const meta = screen.getByTestId("chip").closest("[data-chat-header-meta]");
    expect(meta?.children).toHaveLength(3);
    expect(meta?.children[0]).toBe(screen.getByTestId("chip"));
    expect(meta?.children[1]).toBe(screen.getByTestId("subagents"));
    expect(meta?.children[2]).toBe(screen.getByTestId("jobs-popover"));
    expect(subagentsMock.props?.sessionId).toBe(SESSION_ID);
    expect(subagentsMock.props?.className).toContain("subagentsTrigger");
  });
});
