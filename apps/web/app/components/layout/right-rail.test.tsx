import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { GitSummaryView, JobView, WorkspaceView } from "@durable-agents/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { SessionChrome } from "../../features/ai/ui/session-chrome.tsx";
import {
  RAIL_LAYOUT_STORAGE_PREFIX,
  type RailLayout,
  requestRightRailTab,
  useRailLayoutStore,
  useRightRailRequestStore,
} from "@durable-agents/client-store";
import type { AppFrameRightbarState } from "./app-frame.tsx";
import { RightRail } from "./right-rail.tsx";
import { RAIL_COOKIE_NAME } from "./right-rail-tabs.ts";

/** The public session UUIDs a stored rail layout and cookie are keyed by. */
const SESSION_A = "session-00000000-0000-4000-8000-000000000001";
const SESSION_B = "session-00000000-0000-4000-8000-000000000002";

const stopJob = vi.fn(async () => true);
const readJobOutput = vi.fn(async () => ({
  chunks: [],
  next: 0,
  total: 0,
  earliest: 0,
  lossy: false,
}));

type ChromeFacts = {
  workspace?: WorkspaceView | undefined;
  git?: GitSummaryView | undefined;
  gitError?: string | undefined;
  jobs?: JobView[] | undefined;
  onStopJob?: ((jobId: string) => Promise<boolean>) | undefined;
};

/** One published chrome value; only the facts a test names are present, as the wire sends them. */
function chromeOf(id: string, facts: ChromeFacts = {}): SessionChrome {
  return {
    id,
    blank: false,
    onStopJob: facts.onStopJob ?? stopJob,
    onReadJobOutput: readJobOutput,
    ...(facts.workspace === undefined ? {} : { workspace: facts.workspace }),
    ...(facts.git === undefined ? {} : { git: facts.git }),
    ...(facts.gitError === undefined ? {} : { gitError: facts.gitError }),
    ...(facts.jobs === undefined ? {} : { jobs: facts.jobs }),
  };
}

function gitSummary(overrides: Partial<GitSummaryView> = {}): GitSummaryView {
  return {
    branch: "main",
    changes: [
      {
        path: "src/rail.tsx",
        status: "modified",
        added: 3,
        deleted: 1,
        binary: false,
        modeOnly: false,
      },
    ],
    total: 1,
    omitted: 0,
    truncated: false,
    ...overrides,
  };
}

/** A roster the rail must never render: jobs are the header popover's body (decision §9 #12). */
const RUNNING_JOB: JobView = {
  id: "job-1",
  kind: "shell",
  label: "pnpm verify",
  origin: "background",
  status: "running",
  startedAt: 1,
  output: { total: 0, earliest: 0 },
};

/**
 * A controlled frame seat: the rail's props come from a real AppFrame's contract, without a route
 * or a viewport measurement. `requested` is the frame's own opening state, so the rail's open and
 * close controls are exercised exactly as the frame would exercise them.
 */
function Harness({
  sessionId,
  chrome,
  defaultRequested = false,
}: {
  sessionId: string;
  chrome: SessionChrome | null;
  defaultRequested?: boolean;
}) {
  const [requested, setRequested] = React.useState(defaultRequested);
  const frame = React.useMemo<AppFrameRightbarState>(
    () => ({
      open: requested,
      requested,
      width: requested ? 420 : 0,
      canShow: true,
      viewportWidth: 1440,
      openPanel: () => setRequested(true),
      closePanel: () => setRequested(false),
    }),
    [requested],
  );
  return <RightRail sessionId={sessionId} frame={frame} chrome={chrome} />;
}

type MountOptions = {
  sessionId?: string;
  chrome?: SessionChrome | null;
  defaultRequested?: boolean;
};

/** Seed one session's stored layout the way a previous visit would have left it. */
function seedLayout(sessionId: string, layout: Partial<RailLayout> = {}): void {
  const record: RailLayout = { activeTabId: "changes", open: false, savedAt: 1, ...layout };
  localStorage.setItem(`${RAIL_LAYOUT_STORAGE_PREFIX}${sessionId}`, JSON.stringify(record));
}

function mountRail(options: MountOptions = {}) {
  const sessionId = options.sessionId ?? SESSION_A;
  // A frame that starts open was seeded from the session's cookie, so the harness says the same.
  if (options.defaultRequested === true) {
    document.cookie = `${RAIL_COOKIE_NAME}=${sessionId}|true; path=/`;
  }
  const view = render(
    <Harness
      sessionId={sessionId}
      chrome={
        options.chrome === undefined ? chromeOf(sessionId, { git: gitSummary() }) : options.chrome
      }
      {...(options.defaultRequested === undefined
        ? {}
        : { defaultRequested: options.defaultRequested })}
    />,
  );
  return {
    ...view,
    panel: (): HTMLElement => {
      const element = view.container.querySelector<HTMLElement>("[data-sidebar-right-panel]");
      if (element === null) throw new Error("missing rail panel");
      return element;
    },
    rerenderSession: (nextSessionId: string, chrome: SessionChrome | null) => {
      view.rerender(<Harness sessionId={nextSessionId} chrome={chrome} />);
    },
  };
}

function clearRailCookies(): void {
  document.cookie = `${RAIL_COOKIE_NAME}=; path=/; max-age=0`;
}

beforeEach(() => {
  localStorage.clear();
  clearRailCookies();
  useRailLayoutStore.setState({ layouts: {}, hasHydrated: false });
  useRightRailRequestStore.setState({ request: null });
  stopJob.mockClear();
});

describe("RightRail shell", () => {
  it("mounts nothing while collapsed, so no tab body paints off-edge", () => {
    const { panel } = mountRail();

    expect(panel().getAttribute("aria-hidden")).toBe("true");
    expect(panel().getAttribute("data-sidebar-right-open")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close panel" })).toBeNull();
  });

  it("renders the catalogue's one tab, Changes active by default", () => {
    mountRail({ defaultRequested: true });

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Changes"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(tabs[0]?.getAttribute("title")).toBe(
      "The workspace's uncommitted changes for this session.",
    );
    // The plan lives in the composer's plan panel; jobs are the header popover's.
    expect(screen.queryByRole("tab", { name: "Plan" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Jobs" })).toBeNull();
  });

  it("reports the panel's own seat to the frame and closes through the reference's control", () => {
    const { panel } = mountRail({ defaultRequested: true });

    expect(panel().getAttribute("data-sidebar-right-panel")).toBe("push");
    expect(panel().getAttribute("data-sidebar-right-open")).toBe("");
    expect(panel().getAttribute("aria-hidden")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));

    expect(panel().getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("keeps the only tab selected through the arrow keys", () => {
    mountRail({ defaultRequested: true });

    const changes = screen.getByRole("tab", { name: "Changes" });
    fireEvent.keyDown(changes, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").getAttribute("data-rail-body")).toBe("changes");

    fireEvent.keyDown(changes, { key: "Home" });
    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("RightRail tab persistence", () => {
  const keyFor = (sessionId: string) => `${RAIL_LAYOUT_STORAGE_PREFIX}${sessionId}`;

  it("writes the selected tab per session, and restores it after a fresh client", () => {
    const first = mountRail({ defaultRequested: true });
    fireEvent.click(screen.getByRole("tab", { name: "Changes" }));

    expect(JSON.parse(localStorage.getItem(keyFor(SESSION_A)) ?? "null")).toMatchObject({
      activeTabId: "changes",
      open: true,
    });
    first.unmount();

    // A reload: the in-memory store is empty again, the stored key is what the rail reads.
    useRailLayoutStore.setState({ layouts: {}, hasHydrated: false });
    const restored = mountRail({ defaultRequested: true });

    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
    restored.unmount();
  });

  it("ignores a stored retired Plan tab instead of seating a missing tab", () => {
    localStorage.setItem(
      keyFor(SESSION_A),
      JSON.stringify({ activeTabId: "plan", open: true, savedAt: 1 }),
    );
    mountRail({ defaultRequested: true });

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Changes"]);
    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
  });

  it("mirrors the open state to the session-anchored cookie the first paint reads", () => {
    mountRail();
    expect(document.cookie).toContain(`${RAIL_COOKIE_NAME}=${SESSION_A}|false`);

    act(() => {
      requestRightRailTab("changes");
    });
    expect(document.cookie).toContain(`${RAIL_COOKIE_NAME}=${SESSION_A}|true`);

    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(document.cookie).toContain(`${RAIL_COOKIE_NAME}=${SESSION_A}|false`);
  });

  it("applies each session's own stored open state when the rail seats it", () => {
    seedLayout(SESSION_A, { open: true });
    seedLayout(SESSION_B, { open: false });
    const view = mountRail({ sessionId: SESSION_A, defaultRequested: true });

    expect(view.panel().getAttribute("aria-hidden")).toBeNull();

    // The frame stays mounted across a switch; the second session's own record closes the column.
    view.rerenderSession(SESSION_B, chromeOf(SESSION_B, { git: gitSummary() }));
    expect(view.panel().getAttribute("aria-hidden")).toBe("true");
    expect(document.cookie).toContain(`${RAIL_COOKIE_NAME}=${SESSION_B}|false`);

    view.rerenderSession(SESSION_A, chromeOf(SESSION_A, { git: gitSummary() }));
    expect(view.panel().getAttribute("aria-hidden")).toBeNull();
  });
});

describe("RightRail request seam", () => {
  it("opens and seats the Changes tab on the header chip's request, then consumes it", () => {
    mountRail();

    act(() => {
      requestRightRailTab("changes");
    });

    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
    expect(useRightRailRequestStore.getState().request).toBeNull();
  });

  it("seats a requested tab even when the panel is already open", () => {
    mountRail({ defaultRequested: true });

    act(() => {
      requestRightRailTab("changes");
    });

    expect(screen.getByRole("tab", { name: "Changes" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("RightRail tab bodies", () => {
  it("states a missing session chrome instead of inventing the session's facts", () => {
    mountRail({ chrome: null, defaultRequested: true });

    expect(screen.getByText(/Reading this session/)).toBeTruthy();
  });

  it("shows the Changes panel's no-workspace state, with no invented rows", () => {
    mountRail({ chrome: chromeOf(SESSION_A), defaultRequested: true });

    expect(screen.getByText(/has no workspace/)).toBeTruthy();
  });

  it("renders no jobs body even when the session's roster has live rows", () => {
    mountRail({
      chrome: chromeOf(SESSION_A, { git: gitSummary(), jobs: [RUNNING_JOB] }),
      defaultRequested: true,
    });

    // The roster is the header popover's fact: no rail tab, no panel, no stop/output controls.
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.queryByText("Session work")).toBeNull();
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /output/i })).toBeNull();
  });
});
