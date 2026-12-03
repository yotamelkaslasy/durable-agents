import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";

import { ChatIndexPage } from "./index.tsx";

/** UUID-shaped public ids: the URL carries one and the page never parses it. */
function uuid(suffix: string): string {
  return `session-00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
}

/** UUID-shaped workspace ids, as the registry mints them. */
function ws(suffix: string): string {
  return `workspace-00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
}

/** The client the blank page reads: each test states its own registry world. */
const client = vi.hoisted(() => {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  const state = {
    calls,
    sessions: [] as unknown[],
    workspaces: [] as unknown[],
    archivedSessionIds: [] as string[],
    pinnedSessionIds: [] as string[],
    listed: true,
    workspacesListed: true,
    runtimeReady: true,
    error: null as string | null,
    /** The host's refusal when the picked folder cannot become a workspace. */
    workspaceFailure: null as string | null,
    createdId: "session-00000000-0000-4000-8000-000000000009",
    createdWorkspaceId: "workspace-00000000-0000-4000-8000-0000000000aa",
    createSession: vi.fn(async (workspaceId: string): Promise<string | null> => {
      calls.push({ method: "createSession", args: { workspaceId } });
      return state.createdId;
    }),
    createWorkspace: vi.fn(async (path: string) => {
      calls.push({ method: "createWorkspace", args: { path } });
      if (state.workspaceFailure !== null) throw new Error(state.workspaceFailure);
      return {
        workspace: {
          workspaceId: state.createdWorkspaceId,
          path,
          title: "picked",
          sessionIds: [],
          createdAt: 1,
          updatedAt: 1,
        },
        created: true,
      };
    }),
    link: {
      browseDirectory: async () => ({ path: "/", entries: [], truncated: false }),
    } as unknown,
  };
  return state;
});

vi.mock("../../../client.tsx", () => ({ useClient: () => client }));

/** The app's one browse picker is its own suite; here it is the seam the chip calls. */
vi.mock("../../../features/ai/ui/chat-directory-picker.tsx", () => ({
  ChatDirectoryPicker: ({
    open,
    onSelect,
  }: {
    open: boolean;
    onSelect: (path: string) => void;
  }) => (
    <div data-testid="picker" data-open={String(open)}>
      <button type="button" onClick={() => onSelect("/picked/dir")}>
        pick directory
      </button>
    </div>
  ),
}));

function session(suffix: string, createdAt: number): SessionSummary {
  return {
    id: uuid(suffix),
    role: "session",
    createdAt,
    title: `Session ${suffix}`,
  };
}

function workspace(
  suffix: string,
  title: string,
  path: string,
  sessionIds: readonly string[] = [],
): WorkspaceRowView {
  return {
    workspaceId: ws(suffix),
    path,
    title,
    sessionIds: [...sessionIds],
    createdAt: 1,
    updatedAt: 1,
  };
}

function PathProbe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

function SearchProbe() {
  return <span data-testid="search">{useLocation().search}</span>;
}

function renderIndex(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path="/dashboard/chat" element={<ChatIndexPage />} />
        <Route
          path="/dashboard/chat/:sessionId"
          element={
            <>
              <PathProbe />
              <SearchProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

/** Open the hero workspace chip's menu. */
async function openChip() {
  const trigger = screen.getByRole("button", { name: "Choose workspace" });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  return trigger;
}

beforeEach(() => {
  client.calls.length = 0;
  client.sessions = [];
  client.workspaces = [];
  client.archivedSessionIds = [];
  client.pinnedSessionIds = [];
  client.listed = true;
  client.workspacesListed = true;
  client.runtimeReady = true;
  client.error = null;
  client.workspaceFailure = null;
  client.createdId = uuid("9");
  client.createdWorkspaceId = ws("aa");
  client.createSession.mockClear();
  client.createWorkspace.mockClear();
});

describe("the chat index redirect", () => {
  it("shows an unavailable blank seat without creating or browsing workspaces", () => {
    client.runtimeReady = false;
    client.listed = false;
    client.workspacesListed = false;
    renderIndex("/dashboard/chat?new=1");
    expect(screen.queryByRole("status", { name: /Loading/ })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Message" }).getAttribute("placeholder")).toBe(
      "Host runtime unavailable",
    );
    expect(
      (screen.getByRole("button", { name: "Choose workspace" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "pick directory" }));
    expect(client.createSession).not.toHaveBeenCalled();
    expect(client.createWorkspace).not.toHaveBeenCalled();
  });
  it("opens the newest session by createdAt, not the array's first row", async () => {
    // Deliberately not in creation order: the page picks the maximum timestamp rather
    // than trusting a position (the host lists ascending, but a UUID carries no order).
    client.sessions = [session("5", 5), session("2", 2)];
    renderIndex("/dashboard/chat");

    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("5")}`),
    );
  });

  it("opens the newest of an ascending list, which is its last row", async () => {
    client.sessions = [session("1", 1), session("2", 2), session("3", 3)];
    renderIndex("/dashboard/chat");

    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("3")}`),
    );
  });

  it("does not redirect away from the explicit New Session state", () => {
    client.sessions = [session("1", 1)];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderIndex("/dashboard/chat?new=1");

    expect(screen.queryByTestId("path")).toBeNull();
    expect(screen.getByRole("button", { name: "Choose workspace" })).toBeTruthy();
  });

  it("renders the blank state when the directory lists no session", () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderIndex("/dashboard/chat");

    expect(screen.getByRole("button", { name: "Choose workspace" })).toBeTruthy();
    expect(screen.getByLabelText("Message")).toBeTruthy();
  });

  it("waits for the registry state before offering choices", () => {
    client.workspacesListed = false;
    renderIndex("/dashboard/chat?new=1");

    expect(screen.queryByRole("button", { name: "Choose workspace" })).toBeNull();
  });
});

describe("the New Session workspace chip", () => {
  it("lists the registry rows, empty workspaces included and in durable order", async () => {
    client.workspaces = [
      workspace("2", "Payments", "/home/u/payments"),
      workspace("1", "default-workspace", "/home/u/Documents/default-workspace"),
    ];
    renderIndex("/dashboard/chat?new=1");
    await openChip();

    // One row per registry row, labelled through the default-title mapping.
    expect(await screen.findByRole("menuitem", { name: "Payments" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Default workspace" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Choose folder…" })).toBeTruthy();
    // The chooser never invents a row from a session's cwd.
    expect(screen.queryByRole("menuitem", { name: "proj" })).toBeNull();
  });

  it("creates the session in the chosen registry row and clears the blank state", async () => {
    client.workspaces = [workspace("1", "Payments", "/home/u/payments")];
    renderIndex("/dashboard/chat?new=1");
    await openChip();

    fireEvent.click(await screen.findByRole("menuitem", { name: "Payments" }));

    await waitFor(() => expect(client.createSession).toHaveBeenCalledWith(ws("1")));
    expect(client.createWorkspace).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("9")}`),
    );
    // The blank `?new=1` state is gone: the session's address replaced it.
    expect(screen.getByTestId("search").textContent).toBe("");
  });

  it("Choose folder… creates the workspace first, then the session in it", async () => {
    renderIndex("/dashboard/chat?new=1");
    await openChip();

    fireEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));
    expect(screen.getByTestId("picker").getAttribute("data-open")).toBe("true");
    // Picking is what creates: opening the picker creates nothing.
    expect(client.createWorkspace).not.toHaveBeenCalled();
    expect(client.createSession).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "pick directory" }));

    await waitFor(() =>
      expect(client.calls).toEqual([
        { method: "createWorkspace", args: { path: "/picked/dir" } },
        { method: "createSession", args: { workspaceId: ws("aa") } },
      ]),
    );
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("9")}`),
    );
  });

  it("states a refused workspace and creates no session", async () => {
    client.workspaceFailure = "that path is not a directory";
    renderIndex("/dashboard/chat?new=1");
    await openChip();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Choose folder…" }));

    fireEvent.click(screen.getByRole("button", { name: "pick directory" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("that path is not a directory");
    expect(client.createSession).not.toHaveBeenCalled();
    expect(screen.queryByTestId("path")).toBeNull();
    expect(screen.getByRole("button", { name: "Choose workspace" })).toBeTruthy();
  });

  it("stays on the blank state when the host refused the session create", async () => {
    client.createSession.mockResolvedValueOnce(null);
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderIndex("/dashboard/chat?new=1");
    await openChip();

    fireEvent.click(await screen.findByRole("menuitem", { name: "proj" }));

    await waitFor(() => expect(client.createSession).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("path")).toBeNull();
    expect(screen.getByRole("button", { name: "Choose workspace" })).toBeTruthy();
  });
});
