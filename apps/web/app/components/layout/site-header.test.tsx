import { useEffect } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CheckoutView, JobView } from "@durable-agents/contracts";
import { ConversationProvider, type ConversationTarget } from "@durable-agents/client-conversation";

import {
  SessionChromeProvider,
  useSessionChrome,
  type SessionChrome,
} from "../../features/ai/ui/session-chrome.tsx";
import { AppFrame } from "./app-frame.tsx";
import { SiteHeader } from "./site-header.tsx";

/** The public session id the header, the chrome and the address all carry. */
const SESSION_ID = "session-00000000-0000-4000-8000-000000000042";

/**
 * The header's data seams only: the roster the title row reads and the session chrome the layout
 * publishes. Nothing here opens a Chord socket.
 */
vi.mock("../../client.tsx", () => ({
  useClient: () => ({
    link: null,
    sessions: [{ id: "session-00000000-0000-4000-8000-000000000042", role: "session" }],
    listed: true,
    error: null,
    port: 0,
    createSession: async () => null,
    loadModels: async () => [],
    callSession: async () => ({ status: "skipped" }),
    callDirectory: async () => ({ status: "skipped" }),
  }),
}));

const stopJob = vi.fn(async () => true);
const readJobOutput = vi.fn(async () => ({
  chunks: [{ at: 0, text: "done" }],
  next: 4,
  total: 4,
  earliest: 0,
  lossy: false,
}));

const RUNNING_JOB: JobView = {
  id: "job-1",
  kind: "shell",
  label: "pnpm verify",
  origin: "background",
  status: "running",
  startedAt: 1_000,
  output: { total: 4, earliest: 0 },
};

/** A chrome value as the chat page publishes it: its own id, the page's paths, and the facts. */
function chromeOf(jobs?: JobView[], blank = false, checkout?: CheckoutView): SessionChrome {
  return {
    id: SESSION_ID,
    blank,
    onStopJob: stopJob,
    onReadJobOutput: readJobOutput,
    ...(jobs === undefined ? {} : { jobs }),
    ...(checkout === undefined
      ? {}
      : {
          checkout,
          workspace: { path: "/srv/project" },
          git: { branch: checkout.branch, changes: [], total: 0, omitted: 0, truncated: false },
        }),
  };
}

/** The two-target roster the header strip is asserted against. */
const HEADER_TARGETS: readonly ConversationTarget[] = [
  { id: "chat", label: "Chat", order: 0, layout: "in-flow", Pane: () => null },
  { id: "trajectory", label: "Trajectory", order: 10, layout: "overlay", Pane: () => null },
];

/**
 * Publishes one chrome value through the same context method the route uses, so the header's
 * `useOpenSession` seam runs end to end instead of being stubbed.
 */
function PublishChrome({ chrome }: { chrome: SessionChrome }) {
  const { setChrome } = useSessionChrome();
  useEffect(() => {
    setChrome(chrome);
  }, [setChrome, chrome]);
  return null;
}

type HeaderOptions = {
  path?: string;
  /** Whether the route occupies the frame's right column (a chat session passes a seat). */
  rail?: boolean;
  defaultRightbarOpen?: boolean;
  /** The chrome the page publishes; absent means the page has not published yet. */
  chrome?: SessionChrome;
};

/** The header inside a real frame, which owns the right column's state it reads. */
function renderHeader(options: HeaderOptions = {}) {
  const path = options.path ?? `/dashboard/chat/${SESSION_ID}`;
  const rail = options.rail ?? true;
  const header = (
    <ConversationProvider targets={HEADER_TARGETS} onSelect={() => {}}>
      <SiteHeader />
      {options.chrome === undefined ? null : <PublishChrome chrome={options.chrome} />}
    </ConversationProvider>
  );
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionChromeProvider>
        <AppFrame
          sidebar={<div />}
          center={header}
          {...(rail ? { rightbar: () => <div data-testid="rail" /> } : {})}
          defaultRightbarOpen={options.defaultRightbarOpen ?? false}
        />
      </SessionChromeProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  stopJob.mockClear();
  readJobOutput.mockClear();
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

describe("the header checkout reading", () => {
  it("republishes chrome when only the checkout fact changes", () => {
    function ReadCheckout() {
      const { chrome } = useSessionChrome();
      return <output>{chrome?.checkout?.path ?? "primary"}</output>;
    }
    const initial = chromeOf();
    const renderChrome = (chrome: SessionChrome) => (
      <SessionChromeProvider>
        <PublishChrome chrome={chrome} />
        <ReadCheckout />
      </SessionChromeProvider>
    );
    const view = render(renderChrome(initial));
    expect(screen.getByText("primary")).toBeTruthy();
    const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "other" };
    view.rerender(renderChrome({ ...initial, checkout }));
    expect(screen.getByText(checkout.path)).toBeTruthy();
    view.rerender(renderChrome(initial));
    expect(screen.getByText("primary")).toBeTruthy();
  });

  it("carries a clean checkout branch through the real chrome and header children", () => {
    const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "other" };
    const { container } = renderHeader({ chrome: chromeOf(undefined, false, checkout) });
    expect(screen.getByText("other")).toBeTruthy();
    expect(screen.getByText("· worktree")).toBeTruthy();
    expect(screen.getByTitle(`Checkout manual · ${checkout.path}`)).toBeTruthy();
    expect(container.querySelectorAll("[data-chat-header-changes]")).toHaveLength(1);
    expect(container.querySelector("[data-chat-header-dirty]")).toBeNull();
  });
});

describe("the header's rail reopen control", () => {
  it("sits in the header's right actions while the rail exists and is collapsed", () => {
    const { container } = renderHeader();

    const actions = container.querySelector("[data-header-right]");
    expect(actions).not.toBeNull();
    const button = screen.getByRole("button", { name: "Open panel" });
    expect(actions?.contains(button)).toBe(true);
    // The reference's dead `aria-keyshortcuts` declaration is not copied.
    expect(button.getAttribute("aria-keyshortcuts")).toBeNull();
  });

  it("opens the rail and leaves the corner when the control is pressed", () => {
    renderHeader();

    fireEvent.click(screen.getByRole("button", { name: "Open panel" }));

    // An open rail carries its own close control, so the corner control is gone.
    expect(screen.queryByRole("button", { name: "Open panel" })).toBeNull();
  });

  it("stays hidden while the rail is already open", () => {
    renderHeader({ defaultRightbarOpen: true });

    expect(screen.queryByRole("button", { name: "Open panel" })).toBeNull();
  });

  it("is not rendered outside the chat route", () => {
    renderHeader({ path: "/dashboard/settings" });

    expect(screen.queryByRole("button", { name: "Open panel" })).toBeNull();
  });

  it("is not rendered when the route occupies no right column", () => {
    renderHeader({ rail: false });

    expect(screen.queryByRole("button", { name: "Open panel" })).toBeNull();
    expect(document.querySelector("[data-sidebar-right-expand]")).toBeNull();
  });
});

describe("the header's published chrome", () => {
  it("renders the jobs popover for the session's roster", () => {
    renderHeader({ chrome: chromeOf([RUNNING_JOB]) });

    fireEvent.click(screen.getByRole("button", { name: "1 background job running" }));

    const dialog = screen.getByRole("dialog", { name: "Background jobs" });
    expect(dialog.textContent).toContain("Running");
    expect(dialog.textContent).toContain("pnpm verify");
  });

  it("renders no jobs control before the page publishes its chrome", () => {
    renderHeader();

    expect(screen.queryByRole("button", { name: /background job/ })).toBeNull();
  });

  it("renders no jobs control for a session whose registry holds none", () => {
    renderHeader({ chrome: chromeOf([]) });

    expect(screen.queryByRole("button", { name: /background job/ })).toBeNull();
  });

  it("passes the page's stop path through to a popover row", async () => {
    renderHeader({ chrome: chromeOf([RUNNING_JOB]) });

    fireEvent.click(screen.getByRole("button", { name: "1 background job running" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop task pnpm verify" }));
    fireEvent.click(screen.getByRole("button", { name: "Click again to confirm" }));

    await waitFor(() => expect(stopJob).toHaveBeenCalledWith("job-1"));
  });

  it("passes the page's coordinate read path through to a popover row", async () => {
    renderHeader({ chrome: chromeOf([RUNNING_JOB]) });

    fireEvent.click(screen.getByRole("button", { name: "1 background job running" }));
    fireEvent.click(screen.getByRole("button", { name: "Show live output of pnpm verify" }));

    // A fresh expansion anchors at the ring's oldest retained byte (0 here).
    await waitFor(() => expect(readJobOutput).toHaveBeenCalledWith("job-1", 0));
    await screen.findByText("done");
  });
});

describe("the header's conversation tabs", () => {
  it("renders the view strip for a started session", () => {
    renderHeader({ chrome: chromeOf() });

    expect(screen.getByRole("tablist").getAttribute("data-chat-view-tabs")).toBe("");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Chat",
      "Trajectory",
    ]);
  });

  it("renders no view strip while the session is a centered hero", () => {
    renderHeader({ chrome: chromeOf(undefined, true) });

    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("renders no view strip before the page publishes the session's phase", () => {
    renderHeader();

    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("renders no view strip on the blank New Session route", () => {
    renderHeader({ path: "/dashboard/chat?new=1", rail: false });

    expect(screen.queryByRole("tablist")).toBeNull();
  });
});
