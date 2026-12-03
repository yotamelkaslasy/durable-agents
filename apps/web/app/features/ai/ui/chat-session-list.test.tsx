import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  ScheduleTaskView,
  SessionActivity,
  SessionSummary,
  WorkspaceRowView,
} from "@durable-agents/contracts";
import { PluginError } from "@durable-agents/client-connection";
import { TooltipProvider } from "@durable-agents/ui-primitives";

import { SidebarProvider } from "../../../components/layout/sidebar.tsx";
import type { TreeFirstPaint } from "../../../components/layout/tree-first-paint.ts";
import { writeStoredArchivedFilter } from "./archived-sessions.ts";
import { ChatSessionList } from "./chat-session-list.tsx";
import { SESSION_WATERMARK_AUTO_MAX } from "./session-list-watermark.ts";
import {
  DEFAULT_VIEW_OPTIONS,
  writeStoredViewOptions,
  type SessionViewOptions,
} from "./view-options.ts";

const sheet = readFileSync(join(import.meta.dirname, "chat-session-list.module.css"), "utf8");

/** The archive undo carrier: assert the sentence and action the product owns, not sonner. */
const sonner = vi.hoisted(() => ({ toast: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({
  toast: Object.assign(sonner.toast, {
    error: sonner.error,
    success: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

/** An actually-open hover card: base-ui keeps a closed popup mounted while it exits. */
const OPEN_CARD = '[data-slot="hover-card-content"][data-open]';

/** A UUID-shaped public session id. IDs are opaque to the page; this keeps fixtures honest. */
function uuid(suffix: string): string {
  return `session-00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
}

/** A UUID-shaped workspace id, as the registry mints them. */
function ws(suffix: string): string {
  return `workspace-00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
}

/** The client the list reads: a mutable holder, so each test states its own world. */
const client = vi.hoisted(() => {
  const calls: { id: string; method: string; args: unknown }[] = [];
  const state = {
    calls,
    sessions: [] as unknown[],
    schedules: [] as unknown[],
    workspaces: [] as unknown[],
    archivedSessionIds: [] as string[],
    pinnedSessionIds: [] as string[],
    home: "/home/u",
    listed: true,
    workspacesListed: true,
    runtimeReady: true,
    error: null as string | null,
    /** The host's refusal for the ordinary workspace/session mutations (not archive). */
    failure: null as string | null,
    /** A plain archive failure (not the active-session admission answer). */
    archiveFailure: null as string | null,
    /** The host's active-session admission refusal: a real plugin error. */
    sessionActive: false,
    /** The activity query's own failure. */
    activityFailure: null as string | null,
    /** The stop-and-archive refusal. */
    stopFailure: null as string | null,
    /** Holds the stop in flight so the pending state is observable. */
    archiveGate: null as Promise<void> | null,
    /** The work `sessionActivity` reports. */
    activity: [] as unknown[],
    createdId: "session-00000000-0000-4000-8000-000000000009",
    createdWorkspaceId: "workspace-00000000-0000-4000-8000-0000000000aa",
    /** The last session the fake fork answered. */
    forkedId: "session-00000000-0000-4000-8000-00000000000f",
    /** The hits `searchSessions` answers; the debounce effect reads them. */
    searchResults: [] as unknown[],
    /** A hard-delete refusal that is not the active-session admission. */
    deleteFailure: null as string | null,
    createSession: vi.fn(async (_workspaceId: string) => state.createdId),
    createWorkspace: vi.fn(async (path: string) => {
      calls.push({ id: path, method: "createWorkspace", args: { path } });
      if (state.failure !== null) throw new Error(state.failure);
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
    renameWorkspace: vi.fn(async (workspaceId: string, title: string) => {
      calls.push({ id: workspaceId, method: "renameWorkspace", args: { workspaceId, title } });
      if (state.failure !== null) throw new Error(state.failure);
      return { workspaceId, path: "/p", title, sessionIds: [], createdAt: 1, updatedAt: 2 };
    }),
    deleteWorkspace: vi.fn(async (workspaceId: string) => {
      calls.push({ id: workspaceId, method: "deleteWorkspace", args: { workspaceId } });
      if (state.failure !== null) throw new Error(state.failure);
      return true;
    }),
    moveWorkspace: vi.fn(async (workspaceId: string, beforeWorkspaceId?: string) => {
      calls.push({
        id: workspaceId,
        method: "moveWorkspace",
        args: { workspaceId, beforeWorkspaceId },
      });
      if (state.failure !== null) throw new Error(state.failure);
      return state.workspaces.map((row) => (row as WorkspaceRowView).workspaceId);
    }),
    moveSessionInWorkspace: vi.fn(
      async (workspaceId: string, sessionId: string, beforeSessionId?: string) => {
        calls.push({
          id: sessionId,
          method: "moveSessionInWorkspace",
          args: { workspaceId, sessionId, beforeSessionId },
        });
        if (state.failure !== null) throw new Error(state.failure);
        return {
          workspaceId,
          path: "/home/u/proj",
          title: "proj",
          sessionIds: [],
          createdAt: 1,
          updatedAt: 2,
        };
      },
    ),
    sessionActivity: vi.fn(async (sessionId: string) => {
      calls.push({ id: sessionId, method: "sessionActivity", args: { sessionId } });
      if (state.activityFailure !== null) throw new Error(state.activityFailure);
      return state.activity;
    }),
    archiveSession: vi.fn(async (sessionId: string, stopActivity?: boolean) => {
      calls.push({
        id: sessionId,
        method: "archiveSession",
        args: stopActivity === undefined ? { sessionId } : { sessionId, stopActivity },
      });
      if (state.archiveGate !== null && stopActivity === true) await state.archiveGate;
      if (stopActivity === true) {
        if (state.stopFailure !== null) throw new Error(state.stopFailure);
      } else if (state.sessionActive) {
        // The real wire shape: a plugin error with the gateway's `session-active` code.
        // The page's predicate checks the class, so a plain object cannot fake it.
        throw new PluginError("session-active", "the session is active");
      } else if (state.archiveFailure !== null) {
        throw new Error(state.archiveFailure);
      }
      return [...state.archivedSessionIds, sessionId];
    }),
    deleteSession: vi.fn(async (sessionId: string, stopActivity?: boolean) => {
      calls.push({
        id: sessionId,
        method: "deleteSession",
        args: stopActivity === undefined ? { sessionId } : { sessionId, stopActivity },
      });
      if (stopActivity === true) {
        if (state.stopFailure !== null) throw new Error(state.stopFailure);
      } else if (state.sessionActive) {
        throw new PluginError("session-active", "the session is active");
      } else if (state.deleteFailure !== null) {
        throw new Error(state.deleteFailure);
      }
      return [sessionId];
    }),
    forkSession: vi.fn(async (sessionId: string, entryId?: string) => {
      calls.push({
        id: sessionId,
        method: "forkSession",
        args: entryId === undefined ? { sessionId } : { sessionId, entryId },
      });
      if (state.failure !== null) throw new Error(state.failure);
      return state.forkedId;
    }),
    searchSessions: vi.fn(async (query: string, limit?: number) => {
      calls.push({
        id: query,
        method: "searchSessions",
        args: limit === undefined ? { query } : { query, limit },
      });
      if (state.failure !== null) throw new Error(state.failure);
      return state.searchResults;
    }),
    unarchiveSession: vi.fn(async (sessionId: string) => {
      calls.push({ id: sessionId, method: "unarchiveSession", args: { sessionId } });
      if (state.failure !== null) throw new Error(state.failure);
      return state.archivedSessionIds.filter((id) => id !== sessionId);
    }),
    pinSession: vi.fn(async (sessionId: string) => {
      calls.push({ id: sessionId, method: "pinSession", args: { sessionId } });
      if (state.failure !== null) throw new Error(state.failure);
      return [...state.pinnedSessionIds, sessionId];
    }),
    unpinSession: vi.fn(async (sessionId: string) => {
      calls.push({ id: sessionId, method: "unpinSession", args: { sessionId } });
      if (state.failure !== null) throw new Error(state.failure);
      return state.pinnedSessionIds.filter((id) => id !== sessionId);
    }),
    callDirectory: vi.fn(),
    /** The directory handle's one remaining rail verb: session rename. */
    link: {
      browseDirectory: async () => ({ path: "/", entries: [], truncated: false }),
    } as unknown,
  };
  const directory = {
    variant: "local" as const,
    rename: async (args: { id: string; title: string }) => {
      calls.push({ id: args.id, method: "rename", args });
      if (state.failure !== null) throw new Error(state.failure);
      return { title: args.title };
    },
  };
  state.callDirectory = vi.fn(
    async (run: (directory: unknown, ctx: unknown) => Promise<unknown>) => {
      try {
        const value = await run(directory, {});
        return { status: "ok", value };
      } catch (cause) {
        return { status: "failed", cause };
      }
    },
  );
  return state;
});

vi.mock("../../../client.tsx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../client.tsx")>();
  // Keep the real `isSessionActiveRefusal` (the rail's admission predicate); only the
  // provider surface is faked.
  return { ...actual, useClient: () => client };
});

/** The app's one browse picker is its own suite; here it is the Add-workspace seam. */
vi.mock("./chat-directory-picker.tsx", () => ({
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

function session(suffix: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: uuid(suffix),
    role: "session",
    createdAt: Number(suffix),
    title: `Session ${suffix}`,
    ...patch,
  };
}

/** One scheduled task as the host view carries it; the rail reads the target and status. */
function scheduleTask(patch: Partial<ScheduleTaskView> = {}): ScheduleTaskView {
  const status = patch.status ?? "active";
  return {
    id: "task-1",
    title: "Morning digest",
    prompt: "Summarize the night",
    record: {
      kind: "daily",
      time: "09:00",
      timeZone: "Asia/Jerusalem",
      scheduledAt: "2026-11-21T07:00:00.000Z",
    },
    target: { kind: "session", sessionId: uuid("1") },
    status,
    ...(status === "active" ? { nextScheduledAt: "2026-11-21T07:00:00.000Z" } : {}),
    deliveries: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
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
    createdAt: Number(suffix),
    updatedAt: Number(suffix),
  };
}

/** Three sessions whose recency differs from their durable membership order. */
function recencyWorld() {
  client.sessions = [
    session("1", { updatedAt: 20 }),
    session("2", { updatedAt: 30 }),
    session("3", { updatedAt: 20 }),
  ];
  client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
}

/** Registry rows whose paths nest: a root, its child, the child's child, and an unrelated row. */
function nestedWorld() {
  client.sessions = [session("1"), session("2"), session("3"), session("4")];
  client.workspaces = [
    workspace("1", "root", "/home/u/proj", [uuid("1")]),
    workspace("2", "child", "/home/u/proj/sub", [uuid("2")]),
    workspace("3", "deep", "/home/u/proj/sub/deep", [uuid("3")]),
    workspace("4", "other", "/home/u/other", [uuid("4")]),
  ];
}

function PathProbe() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

/** The dashboard loader's tree first-paint value, complete unless a test overrides a field. */
function treeFirstPaint(
  overrides: {
    foldersClosed?: readonly string[];
    archivedFilter?: "default" | "show" | "only";
    viewOptions?: SessionViewOptions;
    source?: "cookie" | "default";
  } = {},
): TreeFirstPaint {
  return {
    foldersClosed: overrides.foldersClosed ?? [],
    archivedFilter: overrides.archivedFilter ?? "default",
    viewOptions: overrides.viewOptions ?? DEFAULT_VIEW_OPTIONS,
    source: overrides.source ?? "cookie",
  };
}

function renderList(
  route = "/dashboard/home",
  {
    open = true,
    firstPaint,
    topRow,
  }: { open?: boolean; firstPaint?: TreeFirstPaint; topRow?: ReactNode } = {},
) {
  const list =
    firstPaint === undefined ? (
      <ChatSessionList {...(topRow === undefined ? {} : { topRow })} />
    ) : (
      <ChatSessionList firstPaint={firstPaint} {...(topRow === undefined ? {} : { topRow })} />
    );
  return render(
    <MemoryRouter initialEntries={[route]}>
      <TooltipProvider delay={0}>
        <SidebarProvider open={open}>
          <Routes>
            <Route
              path="/dashboard/chat/:sessionId"
              element={
                <>
                  {list}
                  <PathProbe />
                </>
              }
            />
            <Route
              path="*"
              element={
                <>
                  {list}
                  <PathProbe />
                </>
              }
            />
          </Routes>
        </SidebarProvider>
      </TooltipProvider>
    </MemoryRouter>,
  );
}

/** The rendered sub lists, in document order: the list primitive's own marker. */
function subLists(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-slot="sidebar-menu-sub"]')].map(
    (list) => list.textContent ?? "",
  );
}

/**
 * The rendered session titles per sub list, in document order. A row whose summary
 * carries an `updatedAt` also paints its age, so a recency fixture asserts the titles
 * rather than the whole sub list's text.
 */
function subListTitles(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-slot="sidebar-menu-sub"]')].map((list) =>
    [...list.querySelectorAll("[data-session-title]")]
      .map((title) => title.textContent ?? "")
      .join(""),
  );
}

/**
 * base-ui keeps a popup mounted until its exit animation ends, which jsdom never
 * plays, so "open" is read from the state attribute it publishes.
 */
function dialogContentOpen(): boolean {
  const content = document.querySelector('[data-slot="dialog-content"]');
  return content !== null && content.hasAttribute("data-open");
}

function dialogOpen(): boolean {
  const content = document.querySelector('[data-slot="alert-dialog-content"]');
  return content !== null && content.hasAttribute("data-open");
}

/** Open one session's menu and click one of its items. */
async function pickSessionMenuItem(ariaName: string, item: string) {
  const trigger = screen.getByRole("button", { name: ariaName });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

async function openSessionMenu(ariaName: string) {
  const trigger = screen.getByRole("button", { name: ariaName });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  return screen.findByRole("menuitem", { name: "Rename" });
}

async function openWorkspaceMenu(name: string) {
  const trigger = screen.getByRole("button", { name: `Workspace actions for ${name}` });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  return screen.findByRole("menuitem", { name: "Rename…" });
}

/** One native drag event's data transfer, shared across the events of one gesture. */
function transfer(): DataTransfer {
  return {
    effectAllowed: "none",
    dropEffect: "none",
    setData: vi.fn(),
    getData: vi.fn(() => ""),
    setDragImage: vi.fn(),
    types: [],
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    clearData: vi.fn(),
  } as unknown as DataTransfer;
}

/**
 * One native drag event. jsdom cannot init a `DragEvent` with coordinates, so the
 * event is an `Event` carrying the two native fields React's synthetic drag interface
 * reads: `dataTransfer` and `clientY`.
 */
function dispatchDrag(
  type: "dragstart" | "dragover" | "drop" | "dragend",
  node: HTMLElement,
  init: { readonly dataTransfer: DataTransfer; readonly clientY?: number },
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: init.dataTransfer },
    clientY: { value: init.clientY ?? 0 },
    relatedTarget: { value: null },
  });
  act(() => {
    node.dispatchEvent(event);
  });
}

function stubRect(node: HTMLElement, top = 100) {
  node.getBoundingClientRect = () =>
    ({
      top,
      height: 32,
      bottom: top + 32,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: top,
    }) as DOMRect;
}

/** The row line a workspace header button belongs to: the drag handle. */
function rowLine(name: string): HTMLElement {
  const button = screen.getByRole("button", { name });
  const line = button.closest<HTMLElement>("[data-workspace-row-line]");
  if (line === null) throw new Error(`no row line for ${name}`);
  return line;
}

/** The list item a workspace header belongs to: the row the tree depth lives on. */
function workspaceItem(name: string): HTMLElement {
  const item = rowLine(name).parentElement;
  if (item === null) throw new Error(`no list item for ${name}`);
  return item;
}

/** A workspace header's rendered tree depth, or null at the top level. */
function workspaceDepth(name: string): string | null {
  return workspaceItem(name).getAttribute("data-depth");
}

/** The rendered workspace headers, top to bottom, by their own displayed names. */
function workspaceOrder(container: HTMLElement): string[] {
  return [...container.querySelectorAll("[data-workspace-row-line]")].map(
    (line) => line.textContent?.trim() ?? "",
  );
}

/** Open the Workspaces band's view-options menu. */
async function openViewOptions() {
  const trigger = screen.getByRole("button", { name: "View options" });
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
  await screen.findByText("Group by");
}

/** Drag one workspace header over another's top or bottom half. */
async function dragWorkspace(from: string, to: string, half: "before" | "after") {
  const dataTransfer = transfer();
  const target = rowLine(to);
  stubRect(target);
  dispatchDrag("dragstart", rowLine(from), { dataTransfer });
  const clientY = half === "before" ? 104 : 128;
  dispatchDrag("dragover", target, { dataTransfer, clientY });
  dispatchDrag("drop", target, { dataTransfer, clientY });
}

/** The row link by its exact title text: a pin marker's label can trail the name. */
function rowLink(name: string): HTMLElement {
  const title = screen.getByText(name, { selector: "[data-session-title]" });
  const row = title.closest("a");
  if (row === null) throw new Error(`no row link for ${name}`);
  return row;
}

/** Drag one session row over another's top or bottom half. */
async function dragSession(from: string, to: string, half: "before" | "after") {
  const dataTransfer = transfer();
  const fromRow = rowLink(from);
  const target = rowLink(to);
  stubRect(target);
  dispatchDrag("dragstart", fromRow, { dataTransfer });
  const clientY = half === "before" ? 104 : 128;
  dispatchDrag("dragover", target, { dataTransfer, clientY });
  dispatchDrag("drop", target, { dataTransfer, clientY });
}

/**
 * Drag a session row over a target's half and release without a drop: the reference
 * commits the last hovered marker from `dragend` (`Rows.tsx:610`).
 */
async function dragSessionEnd(from: string, to: string, half: "before" | "after") {
  const dataTransfer = transfer();
  const fromRow = rowLink(from);
  const target = rowLink(to);
  stubRect(target);
  dispatchDrag("dragstart", fromRow, { dataTransfer });
  const clientY = half === "before" ? 104 : 128;
  dispatchDrag("dragover", target, { dataTransfer, clientY });
  dispatchDrag("dragend", fromRow, { dataTransfer });
}

/** Open one row's card the way the base-ui preview does: a real 800ms dwell. */
async function hoverSessionRow(name: string) {
  fireEvent.mouseEnter(rowLink(name));
  await waitFor(
    () => {
      expect(document.querySelector(OPEN_CARD)).not.toBeNull();
    },
    { timeout: 2_500 },
  );
}

/** Stub the async clipboard the primitives' `writeClipboard` prefers. */
function stubClipboard(accepted: boolean) {
  const writeText = vi.fn(async () => {
    if (!accepted) throw new Error("denied");
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

beforeEach(() => {
  client.calls.length = 0;
  client.sessions = [];
  client.schedules = [];
  client.workspaces = [];
  client.archivedSessionIds = [];
  client.pinnedSessionIds = [];
  client.home = "/home/u";
  client.listed = true;
  client.workspacesListed = true;
  client.runtimeReady = true;
  client.error = null;
  client.failure = null;
  client.archiveFailure = null;
  client.sessionActive = false;
  client.activityFailure = null;
  client.stopFailure = null;
  client.archiveGate = null;
  client.activity = [];
  client.createSession.mockClear();
  client.createWorkspace.mockClear();
  client.renameWorkspace.mockClear();
  client.deleteWorkspace.mockClear();
  client.moveWorkspace.mockClear();
  client.moveSessionInWorkspace.mockClear();
  client.sessionActivity.mockClear();
  client.archiveSession.mockClear();
  client.unarchiveSession.mockClear();
  client.pinSession.mockClear();
  client.unpinSession.mockClear();
  client.callDirectory.mockClear();
  sonner.toast.mockClear();
  sonner.error.mockClear();
  localStorage.clear();
  writeStoredArchivedFilter("default");
});

afterEach(() => {
  localStorage.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
});

describe("the registry tree", () => {
  it("keeps local navigation and folder toggles while host mutations are disabled", () => {
    client.runtimeReady = false;
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList();
    expect(
      (screen.getByRole("button", { name: "Add workspace" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "New session in proj" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "proj" }));
    expect(screen.getByRole("button", { name: "proj" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(client.createSession).not.toHaveBeenCalled();
    expect(client.moveWorkspace).not.toHaveBeenCalled();
  });
  it("draws one group per registry row in durable order, with members by sessionIds", () => {
    client.sessions = [session("1"), session("2"), session("3"), session("4")];
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("4")]),
      workspace("2", "other", "/home/u/other", [uuid("2")]),
    ];
    const { container } = renderList();

    expect(screen.getByRole("button", { name: "proj" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "other" })).toBeTruthy();
    expect(subLists(container)).toEqual(["Session 1Session 4", "Session 2", "Session 3"]);
  });

  it("renders an empty workspace row with its own empty state", () => {
    client.workspaces = [workspace("1", "Empty", "/home/u/empty")];
    renderList();

    expect(screen.getByRole("button", { name: "Empty" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New session in Empty" })).toBeTruthy();
    expect(screen.getByText("No sessions yet")).toBeTruthy();
  });

  it("appends Ungrouped last only for sessions the registry does not name", () => {
    client.sessions = [session("1"), session("2")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    const { container } = renderList();

    expect(screen.getByRole("button", { name: "Ungrouped" })).toBeTruthy();
    expect(subLists(container)).toEqual(["Session 1", "Session 2"]);
  });

  it("draws no Ungrouped bucket when every session has a registry row", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList();

    expect(screen.queryByRole("button", { name: "Ungrouped" })).toBeNull();
  });

  it("renders the empty state when the registry and the session list are both empty", () => {
    renderList();

    expect(screen.queryByRole("button", { name: "Ungrouped" })).toBeNull();
    expect(screen.getByText("No sessions yet")).toBeTruthy();
  });

  it("hides subagent-origin sessions, whether a member or a stray", () => {
    client.sessions = [
      session("1"),
      session("2", { origin: "subagent", parentId: uuid("1") }),
      session("3", { origin: "subagent" }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    const { container } = renderList();

    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Session 3" })).toBeNull();
    expect(subLists(container)).toEqual(["Session 1"]);
    expect(screen.queryByRole("button", { name: "Ungrouped" })).toBeNull();
  });

  it("keeps the Worker mark on a parent row", () => {
    client.sessions = [session("1", { role: "worker" })];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList();

    expect(screen.getByText("Worker")).toBeTruthy();
  });

  it("navigates to the session when its row is clicked", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList();

    fireEvent.click(screen.getByRole("link", { name: "Session 1" }));

    expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("1")}`);
  });

  it("partitions pinned rows to the front of their group", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
    client.pinnedSessionIds = [uuid("2")];
    const { container } = renderList();

    // Pinned first, each partition keeping its membership order.
    expect(subLists(container)).toEqual(["Session 2Session 1Session 3"]);
    expect(screen.getByRole("img", { name: "Pinned" })).toBeTruthy();
  });

  it("fronts pinned stray sessions in the Ungrouped bucket", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    client.pinnedSessionIds = [uuid("3")];
    const { container } = renderList();

    expect(subLists(container)).toEqual(["Session 1", "Session 3Session 2"]);
  });
});

/**
 * The reference's per-workspace watermark: five rows, raised for rows that claim the
 * reader's attention, with the rail's "Show N more sessions" control. The session
 * titles are the assertion surface; every fixture orders by id.
 */
describe("the session watermark", () => {
  /** One group whose membership and titles agree: Session 1..count, in that order. */
  function manySessionWorld(count: number) {
    client.sessions = Array.from({ length: count }, (_, index) => session(String(index + 1)));
    client.workspaces = [
      workspace(
        "1",
        "proj",
        "/home/u/proj",
        Array.from({ length: count }, (_, index) => uuid(String(index + 1))),
      ),
    ];
  }

  /** The concatenated titles of the first `count` fixture rows. */
  function titles(count: number): string {
    return Array.from({ length: count }, (_, index) => `Session ${index + 1}`).join("");
  }

  it("shows five rows and reveals five more at a time", () => {
    manySessionWorld(12);
    const { container } = renderList();

    expect(subListTitles(container)).toEqual([titles(5)]);
    fireEvent.click(screen.getByRole("button", { name: "Show 7 more sessions" }));
    expect(subListTitles(container)).toEqual([titles(10)]);
    expect(screen.getByRole("button", { name: "Show 2 more sessions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more sessions" }));
    expect(subListTitles(container)).toEqual([titles(12)]);
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(subListTitles(container)).toEqual([titles(5)]);
    expect(screen.getByRole("button", { name: "Show 7 more sessions" })).toBeTruthy();
  });

  it("reveals a remainder that fits one step, in the singular", () => {
    manySessionWorld(6);
    const { container } = renderList();

    fireEvent.click(screen.getByRole("button", { name: "Show 1 more session" }));
    expect(subListTitles(container)).toEqual([titles(6)]);
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });

  it("raises the mark for a live run, a waiting run and an unread completion", () => {
    manySessionWorld(12);
    client.sessions[5] = session("6", { runStatus: "running" });
    client.sessions[6] = session("7", { runStatus: "interrupted" });
    client.sessions[7] = session("8", { runStatus: "completed", completionUnread: true });
    const { container } = renderList();

    expect(subListTitles(container)).toEqual([titles(8)]);
    expect(screen.getByRole("button", { name: "Show 4 more sessions" })).toBeTruthy();
  });

  it("raises the mark for the open session", () => {
    manySessionWorld(12);
    const { container } = renderList(`/dashboard/chat/${uuid("8")}`);

    expect(subListTitles(container)).toEqual([titles(8)]);
  });

  it("does not raise for a finished run the reader acknowledged", () => {
    manySessionWorld(12);
    client.sessions[7] = session("8", { runStatus: "completed" });
    const { container } = renderList();

    expect(subListTitles(container)).toEqual([titles(5)]);
    expect(screen.getByRole("button", { name: "Show 7 more sessions" })).toBeTruthy();
  });

  it("drops a group's reveal when the folder closes and reopens", () => {
    manySessionWorld(12);
    const { container } = renderList();

    fireEvent.click(screen.getByRole("button", { name: "Show 7 more sessions" }));
    expect(subListTitles(container)).toEqual([titles(10)]);
    fireEvent.click(screen.getByRole("button", { name: "proj" }));
    expect(subLists(container)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "proj" }));
    expect(subListTitles(container)).toEqual([titles(5)]);
  });

  it("opens a search hit's folders and reveals it past the automatic maximum", async () => {
    manySessionWorld(SESSION_WATERMARK_AUTO_MAX + 1);
    client.searchResults = [];
    const { container } = renderList(undefined, {
      firstPaint: treeFirstPaint({ foldersClosed: [ws("1")] }),
    });
    expect(subLists(container)).toEqual([]);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), {
      target: { value: "Session 51" },
    });
    await waitFor(() => expect(client.searchSessions).toHaveBeenCalledWith("Session 51", 20));
    fireEvent.click(await screen.findByRole("button", { name: /Session 51/u }));

    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("51")}`),
    );
    await waitFor(() => expect(subListTitles(container)).toEqual([titles(51)]));
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });
});

/**
 * The archived filter replaces the separate Archived section: `default` hides archived
 * rows, `show` keeps them in their recorded slot (grayed, not openable), and `only`
 * restricts the tree to them.
 */
describe("the archived filter", () => {
  function archivedWorld() {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")]),
      workspace("2", "other", "/home/u/other", [uuid("3")]),
    ];
    client.archivedSessionIds = [uuid("2")];
  }

  it("hides archived rows by default and draws no archived section", () => {
    archivedWorld();
    const { container } = renderList();

    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archived" })).toBeNull();
    expect(subLists(container)).toEqual(["Session 1", "Session 3"]);
  });

  it("keeps archived rows in their recorded slot under show", () => {
    archivedWorld();
    writeStoredArchivedFilter("show");
    const { container } = renderList();

    expect(subLists(container)).toEqual(["Session 1Session 2", "Session 3"]);
    // Grayed, in place, not a link: a click raises the reference's notice instead.
    const archivedRow = screen.getByRole("button", { name: "Session 2" });
    expect(archivedRow.getAttribute("aria-description")).toBe(
      "Archived sessions cannot be opened. Unarchive it to view.",
    );
    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();
  });

  it("raises the archived notice on click and navigates nowhere", () => {
    archivedWorld();
    writeStoredArchivedFilter("show");
    renderList(`/dashboard/chat/${uuid("1")}`);

    fireEvent.click(screen.getByRole("button", { name: "Session 2" }));

    expect(screen.getByRole("status").textContent).toBe(
      "Archived sessions cannot be opened. Unarchive it to view.",
    );
    expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("1")}`);
  });

  it("keeps a refused journal as a visible, non-openable row that states why", () => {
    client.sessions = [
      session("1"),
      session("2", { refusal: { kind: "corrupt" } }),
      session("3", { refusal: { kind: "unsupported" } }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
    renderList(`/dashboard/chat/${uuid("1")}`);

    // Both refused sessions are rows, not omissions; neither is a link, and their one
    // action is the hard delete that can clean up a journal the store refused.
    const corrupt = screen.getByRole("button", { name: "Session 2" });
    const unsupported = screen.getByRole("button", { name: "Session 3" });
    expect(screen.getAllByText("Unreadable").length).toBe(2);
    expect(corrupt.getAttribute("aria-description")).toBe(
      "This session's journal is damaged and cannot be opened. The host log names the file.",
    );
    expect(unsupported.getAttribute("aria-description")).toBe(
      "This session was written by a newer version of the host. Upgrade to open it.",
    );
    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();
    expect(screen.getByRole("button", { name: "Session actions for Session 2" })).toBeTruthy();

    fireEvent.click(corrupt);
    expect(screen.getByRole("status").textContent).toBe(
      "This session's journal is damaged and cannot be opened. The host log names the file.",
    );
    expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("1")}`);
  });

  it("restricts the tree to archived rows under only", () => {
    archivedWorld();
    writeStoredArchivedFilter("only");
    const { container } = renderList();

    // `proj` keeps its archived member; `other` has no archived member and drops.
    expect(subLists(container)).toEqual(["Session 2"]);
    expect(screen.getByRole("button", { name: "proj" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "other" })).toBeNull();
  });

  it("keeps archived strays in Ungrouped under only", () => {
    client.sessions = [session("1"), session("2")];
    client.archivedSessionIds = [uuid("2")];
    writeStoredArchivedFilter("only");
    const { container } = renderList();

    expect(screen.getByRole("button", { name: "Ungrouped" })).toBeTruthy();
    expect(subLists(container)).toEqual(["Session 2"]);
  });

  it("offers the way back when the archived-only view is empty", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    writeStoredArchivedFilter("only");
    renderList();

    expect(screen.getByText("No archived sessions yet")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Session 1" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View other sessions" }));

    expect(screen.getByRole("link", { name: "Session 1" })).toBeTruthy();
    expect(screen.queryByText("No archived sessions yet")).toBeNull();
  });

  it("marks archived rows with no row status mark", () => {
    archivedWorld();
    writeStoredArchivedFilter("show");
    const { container } = renderList();

    const archivedRow = screen.getByRole("button", { name: "Session 2" });
    expect(archivedRow.querySelector("[data-session-status]")).toBeNull();
    expect(container.querySelectorAll("[data-session-status]").length).toBe(0);
  });

  it("offers unarchive from the archived row's hover action", async () => {
    archivedWorld();
    writeStoredArchivedFilter("show");
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Unarchive session" }));

    await waitFor(() => expect(client.unarchiveSession).toHaveBeenCalledWith(uuid("2")));
  });

  it("seeds the tree from the loader's archived filter", () => {
    archivedWorld();

    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ archivedFilter: "show" }),
    });

    expect(subLists(container)).toEqual(["Session 1Session 2", "Session 3"]);
  });

  it("does not adopt the stored record when the loader supplies a cookie value", () => {
    archivedWorld();
    writeStoredArchivedFilter("show");

    renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ archivedFilter: "default" }),
    });

    expect(screen.queryByRole("button", { name: "Session 2" })).toBeNull();
  });

  it("migrates the stored filter when the loader reports a default source", () => {
    archivedWorld();
    writeStoredArchivedFilter("show");

    renderList("/dashboard/home", { firstPaint: treeFirstPaint({ source: "default" }) });

    expect(screen.getByRole("button", { name: "Session 2" })).toBeTruthy();
  });

  it("migrates the legacy boolean into the record and the mirror", () => {
    archivedWorld();
    localStorage.removeItem("da-archived-filter");
    localStorage.setItem("da-show-archived-sessions", "true");

    renderList("/dashboard/home", { firstPaint: treeFirstPaint({ source: "default" }) });

    expect(screen.getByRole("button", { name: "Session 2" })).toBeTruthy();
    expect(localStorage.getItem("da-archived-filter")).toBe("show");
    expect(localStorage.getItem("da-show-archived-sessions")).toBeNull();
    expect(document.cookie).toContain("archived_filter=show");
  });
});

/**
 * The workspace folders are the tree's other persisted preference: the closed set is
 * plain state seeded from the dashboard loader's `folders_closed` cookie mirror, and a
 * change writes the localStorage record plus the mirror.
 */
describe("the folder tree's first paint", () => {
  function folderedWorld() {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  }

  function folderHeader(): HTMLElement {
    return screen.getByRole("button", { name: "proj" });
  }

  it("seeds a closed folder from the loader's cookie value", () => {
    folderedWorld();

    renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ foldersClosed: [ws("1")] }),
    });

    expect(folderHeader().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Session 1" })).toBeNull();
  });

  it("migrates the stored folders when the loader reports a default source", () => {
    folderedWorld();
    localStorage.setItem("da-closed-workspace-folders", JSON.stringify({ [ws("1")]: true }));

    renderList("/dashboard/home", { firstPaint: treeFirstPaint({ source: "default" }) });

    expect(folderHeader().getAttribute("aria-expanded")).toBe("false");
    expect(localStorage.getItem("da-closed-workspace-folders")).toBe(
      JSON.stringify({ [ws("1")]: true }),
    );
    expect(document.cookie).toContain("folders_closed=");
  });

  it("writes the record and the mirror when a folder toggles", () => {
    folderedWorld();
    renderList("/dashboard/home", { firstPaint: treeFirstPaint() });
    const header = folderHeader();

    fireEvent.click(header);

    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(localStorage.getItem("da-closed-workspace-folders")).toBe(
      JSON.stringify({ [ws("1")]: true }),
    );
    expect(document.cookie).toContain("folders_closed=");
  });
});

/**
 * Upstream blue-highlights the folder icons on the path from the root down to the
 * session that is open: the folder that directly contains it, then every
 * ancestor up the tree. Folders not on that path keep the regular folder color.
 */
describe("folder highlight on the path to the open session", () => {
  it("highlights the folder that directly contains the open session", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList(`/dashboard/chat/${uuid("1")}`);

    const folder = screen.getByRole("button", { name: "proj" });
    expect(folder.getAttribute("data-active")).toBe("");
    // The CSS rule `.workspaceRow[data-active] .workspaceIcon` drives the blue
    // primary-ink highlight; jsdom does not resolve custom properties through
    // getComputedStyle, so the attribute is the testable fact.
    expect(sheet).toContain(".workspaceRow[data-active] .workspaceIcon");
  });

  it("does not highlight a folder when no session is open", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList("/dashboard/home");

    const folder = screen.getByRole("button", { name: "proj" });
    expect(folder.getAttribute("data-active")).toBeNull();
  });

  it("highlights every ancestor folder in tree mode", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [
      workspace("1", "root", "/home/u/proj", [uuid("1")]),
      workspace("2", "child", "/home/u/proj/sub", [uuid("2")]),
      workspace("3", "deep", "/home/u/proj/sub/deep", [uuid("3")]),
    ];
    renderList(`/dashboard/chat/${uuid("3")}`, {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "manual" },
      }),
    });

    expect(screen.getByRole("button", { name: "root" }).getAttribute("data-active")).toBe("");
    expect(screen.getByRole("button", { name: "child" }).getAttribute("data-active")).toBe("");
    expect(screen.getByRole("button", { name: "deep" }).getAttribute("data-active")).toBe("");
  });

  it("does not highlight an unrelated folder", () => {
    client.sessions = [session("1"), session("2")];
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj", [uuid("1")]),
      workspace("2", "other", "/home/u/other", [uuid("2")]),
    ];
    renderList(`/dashboard/chat/${uuid("1")}`);

    const other = screen.getByRole("button", { name: "other" });
    expect(other.getAttribute("data-active")).toBeNull();
  });
});

/**
 * The rail's Settings entry is a shell-owned row handed to the list as `topRow`.
 * The list owns its place: after New Session, before the Workspaces header band.
 */
describe("the shell's top row", () => {
  function headerWorld() {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
  }

  it("seats the top row after New Session and before the Workspaces header", () => {
    headerWorld();
    renderList("/dashboard/home", {
      topRow: <a href="/dashboard/settings">Settings</a>,
    });

    const newSession = screen.getByRole("button", { name: "New Session" });
    const settings = screen.getByRole("link", { name: "Settings" });
    const header = screen.getByText("Workspaces");

    expect(
      newSession.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      settings.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("renders no top row when the shell passes none", () => {
    headerWorld();
    renderList("/dashboard/home");

    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  });
});

describe("the view-options menu", () => {
  it("offers the sections in the reference's order with the exclusive choices", async () => {
    renderList();
    await openViewOptions();

    const groupBy = screen.getByText("Group by");
    const orderBy = screen.getByText("Order by");
    const filter = screen.getByText("Filter sessions");
    const follows = (first: HTMLElement, second: HTMLElement) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(groupBy, orderBy)).toBe(true);
    expect(follows(orderBy, filter)).toBe(true);
    // One separator between each neighbouring section, as in the reference.
    expect(screen.getAllByRole("separator").length).toBe(2);

    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "WorkSpace",
      "Workspace Tree",
      "Manual",
      "Last updated",
      "Hide archived",
      "All conversations (show archived)",
      "Archived only",
    ]);
    // The reference's defaults: sibling Workspaces, newest-updated first, archived hidden.
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
      "true",
      "true",
      "false",
      "false",
    ]);
  });

  it("switches the tree to the chosen filter", async () => {
    client.sessions = [session("1"), session("2")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    client.archivedSessionIds = [uuid("2")];
    renderList();
    await openViewOptions();

    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "All conversations (show archived)" }),
    );

    expect(screen.getByRole("button", { name: "Session 2" })).toBeTruthy();
    expect(localStorage.getItem("da-archived-filter")).toBe("show");
    expect(document.cookie).toContain("archived_filter=show");
  });

  it("persists a grouping change through the record and the mirror", async () => {
    nestedWorld();
    renderList("/dashboard/home", { firstPaint: treeFirstPaint() });
    expect(workspaceDepth("child")).toBeNull();

    await openViewOptions();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Workspace Tree" }));

    expect(workspaceDepth("child")).toBe("1");
    expect(JSON.parse(localStorage.getItem("da-view-options") ?? "null")).toEqual({
      groupBy: "workspace-tree",
      orderBy: "updated",
    });
    expect(document.cookie).toContain("view_options=workspace-tree.updated");
  });

  it("nests forks under their creator when the flag is on", () => {
    client.sessions = [
      session("1", { title: "Parent", updatedAt: 10 }),
      session("2", { title: "Child", parentId: uuid("1"), updatedAt: 30 }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "updated", nestForks: true },
      }),
    });

    // The child sorts first by recency; nesting must still draw the parent first.
    const titles = [...container.querySelectorAll("[data-session-title]")].map(
      (node) => node.textContent,
    );
    expect(titles).toEqual(["Parent", "Child"]);
    expect(
      screen
        .getByRole("link", { name: /Child/ })
        .closest("[data-fork-depth]")
        ?.getAttribute("data-fork-depth"),
    ).toBe("1");
    expect(screen.getByRole("link", { name: /Parent/ }).closest("[data-fork-depth]")).toBeNull();
    expect(screen.getAllByRole("img", { name: "Forked session" })).toHaveLength(1);
  });

  it("shows the Nest forks checkbox only in Workspace Tree and toggles it", async () => {
    renderList();
    await openViewOptions();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Nest forks" })).toBeNull();

    fireEvent.click(screen.getByRole("menuitemradio", { name: "Workspace Tree" }));
    const checkbox = await screen.findByRole("menuitemcheckbox", { name: "Nest forks" });
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(checkbox);

    // The menu item's checked state settles through Base UI's transition, so a synchronous read can
    // still see the previous frame on a loaded runner; wait for it, then check what it persisted.
    await waitFor(() => expect(checkbox.getAttribute("aria-checked")).toBe("true"));
    expect(JSON.parse(localStorage.getItem("da-view-options") ?? "null")).toMatchObject({
      nestForks: true,
    });
    expect(document.cookie).toContain("view_options=workspace-tree.updated.1");
  });

  it("persists an order change through the record and the mirror", async () => {
    recencyWorld();
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ viewOptions: { groupBy: "workspace", orderBy: "manual" } }),
    });
    expect(subListTitles(container)).toEqual(["Session 1Session 2Session 3"]);

    await openViewOptions();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Last updated" }));

    expect(subListTitles(container)).toEqual(["Session 2Session 1Session 3"]);
    expect(JSON.parse(localStorage.getItem("da-view-options") ?? "null")).toEqual({
      groupBy: "workspace",
      orderBy: "updated",
    });
    expect(document.cookie).toContain("view_options=workspace.updated");
  });
});

/**
 * The view options ride the same first-paint seam as the archived filter: the loader's
 * cookie seeds the first render, and the one-time default-source migration adopts the
 * reader's own record.
 */
describe("the view options' first paint", () => {
  it("seeds the grouping from the loader's cookie value", () => {
    nestedWorld();
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "manual" },
      }),
    });

    expect(workspaceOrder(container)).toEqual(["root", "child", "deep", "other"]);
    expect(workspaceDepth("child")).toBe("1");
    expect(workspaceDepth("deep")).toBe("2");
  });

  it("seeds the order from the loader's cookie value", () => {
    recencyWorld();
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ viewOptions: { groupBy: "workspace", orderBy: "manual" } }),
    });

    expect(subListTitles(container)).toEqual(["Session 1Session 2Session 3"]);
  });

  it("does not adopt the stored record when the loader supplies a cookie value", () => {
    nestedWorld();
    writeStoredViewOptions({ groupBy: "workspace", orderBy: "manual" });

    renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "updated" },
      }),
    });

    expect(workspaceDepth("child")).toBe("1");
  });

  it("migrates the stored pair when the loader reports a default source", () => {
    nestedWorld();
    writeStoredViewOptions({ groupBy: "workspace-tree", orderBy: "manual" });

    renderList("/dashboard/home", { firstPaint: treeFirstPaint({ source: "default" }) });

    expect(workspaceDepth("child")).toBe("1");
    expect(localStorage.getItem("da-view-options")).toBe(
      JSON.stringify({ groupBy: "workspace-tree", orderBy: "manual" }),
    );
    expect(document.cookie).toContain("view_options=workspace-tree.manual");
  });
});

/**
 * Group by Workspace Tree: each rendered row nests under its nearest registered
 * ancestor path. Siblings keep registry order, Ungrouped stays a root row last, and a
 * row whose ancestors the archived-only filter dropped re-roots instead of vanishing.
 */
describe("Group by Workspace Tree", () => {
  function renderTree(overrides: Parameters<typeof treeFirstPaint>[0] = {}) {
    return renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "updated" },
        ...overrides,
      }),
    });
  }

  it("nests each row under its nearest registered ancestor and keeps unrelated rows at the root", () => {
    nestedWorld();
    const { container } = renderTree();

    expect(workspaceOrder(container)).toEqual(["root", "child", "deep", "other"]);
    expect(workspaceDepth("root")).toBeNull();
    expect(workspaceDepth("child")).toBe("1");
    expect(workspaceDepth("deep")).toBe("2");
    expect(workspaceDepth("other")).toBeNull();
    expect(subLists(container)).toEqual(["Session 1", "Session 2", "Session 3", "Session 4"]);
  });

  it("keeps siblings in registry order rather than alphabetical", () => {
    client.workspaces = [
      workspace("1", "root", "/home/u/proj"),
      workspace("2", "zeta", "/home/u/proj/zeta"),
      workspace("3", "alpha", "/home/u/proj/alpha"),
    ];
    const { container } = renderTree();

    expect(workspaceOrder(container)).toEqual(["root", "zeta", "alpha"]);
    expect(workspaceDepth("zeta")).toBe("1");
    expect(workspaceDepth("alpha")).toBe("1");
  });

  it("does not treat a shared path prefix as a parent", () => {
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj"),
      workspace("2", "project", "/home/u/project"),
      workspace("3", "sub", "/home/u/proj/sub"),
    ];
    const { container } = renderTree();

    // Pre-order: proj, its nested subtree, then the next root row.
    expect(workspaceOrder(container)).toEqual(["proj", "sub", "project"]);
    expect(workspaceDepth("project")).toBeNull();
    expect(workspaceDepth("sub")).toBe("1");
  });

  it("keeps pinned rows first inside a nested group", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [
      workspace("1", "root", "/home/u/proj", [uuid("1")]),
      workspace("2", "child", "/home/u/proj/sub", [uuid("2"), uuid("3")]),
    ];
    client.pinnedSessionIds = [uuid("3")];
    const { container } = renderTree();

    expect(subLists(container)).toEqual(["Session 1", "Session 3Session 2"]);
  });

  it("keeps Ungrouped at the top level last", () => {
    client.sessions = [session("1"), session("9")];
    client.workspaces = [workspace("1", "root", "/home/u/proj", [uuid("1")])];
    const { container } = renderTree();

    expect(workspaceOrder(container)).toEqual(["root", "Ungrouped"]);
    expect(workspaceDepth("Ungrouped")).toBeNull();
  });

  it("re-roots a row whose ancestors the archived-only filter dropped", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.archivedSessionIds = [uuid("3")];
    client.workspaces = [
      workspace("1", "top", "/home/u/a"),
      workspace("2", "middle", "/home/u/a/b"),
      workspace("3", "deep", "/home/u/a/b/c", [uuid("3")]),
    ];
    writeStoredArchivedFilter("only");
    const { container } = renderTree({ archivedFilter: "only" });

    // Both ancestors have no visible archived member, so `deep` is a root row, not gone.
    expect(workspaceOrder(container)).toEqual(["deep"]);
    expect(workspaceDepth("deep")).toBeNull();
  });

  it("nests under the nearest rendered ancestor when an intermediate row drops", () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.archivedSessionIds = [uuid("1"), uuid("3")];
    client.workspaces = [
      workspace("1", "top", "/home/u/a", [uuid("1")]),
      workspace("2", "middle", "/home/u/a/b"),
      workspace("3", "deep", "/home/u/a/b/c", [uuid("3")]),
    ];
    writeStoredArchivedFilter("only");
    const { container } = renderTree({ archivedFilter: "only" });

    expect(workspaceOrder(container)).toEqual(["top", "deep"]);
    expect(workspaceDepth("deep")).toBe("1");
  });

  it("closing a parent hides its descendants, and reopening restores them", () => {
    nestedWorld();
    renderTree();

    fireEvent.click(screen.getByRole("button", { name: "root" }));

    expect(screen.queryByRole("button", { name: "child" })).toBeNull();
    expect(screen.queryByRole("button", { name: "deep" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Session 1" })).toBeNull();
    // The unrelated top-level row is untouched.
    expect(screen.getByRole("button", { name: "other" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "root" }));
    expect(screen.getByRole("button", { name: "child" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "deep" })).toBeTruthy();
  });

  it("keeps a hidden descendant's own closed state", () => {
    nestedWorld();
    renderTree();

    fireEvent.click(screen.getByRole("button", { name: "child" }));
    expect(screen.getByRole("button", { name: "child" }).getAttribute("aria-expanded")).toBe(
      "false",
    );

    fireEvent.click(screen.getByRole("button", { name: "root" }));
    expect(screen.queryByRole("button", { name: "child" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "root" }));

    // Reopening the parent brings the child back exactly as it was: still closed, so it
    // still hides its own descendant.
    expect(screen.getByRole("button", { name: "child" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();
    expect(screen.queryByRole("button", { name: "deep" })).toBeNull();
  });
});

/**
 * Order by Last updated: the reference's orderByRecency — updatedAt descending with the
 * session id ascending as the tie-break — applied inside the existing pinned/rest
 * partitions, after the archived filter has decided who is visible.
 */
describe("Order by Last updated", () => {
  it("orders each group newest first and breaks a timestamp tie by session id", () => {
    recencyWorld();
    const { container } = renderList();

    expect(subListTitles(container)).toEqual(["Session 2Session 1Session 3"]);
  });

  it("keeps the host's membership order under Manual", () => {
    recencyWorld();
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({ viewOptions: { groupBy: "workspace", orderBy: "manual" } }),
    });

    expect(subListTitles(container)).toEqual(["Session 1Session 2Session 3"]);
  });

  it("keeps pinned rows first and orders each partition", () => {
    recencyWorld();
    client.pinnedSessionIds = [uuid("3")];
    const { container } = renderList();

    expect(subListTitles(container)).toEqual(["Session 3Session 2Session 1"]);
  });

  it("still applies the archived filter first", () => {
    recencyWorld();
    client.archivedSessionIds = [uuid("2")];
    const { container } = renderList();

    // The archived row is hidden by default, so recency orders the two remaining rows.
    expect(subListTitles(container)).toEqual(["Session 1Session 3"]);
  });

  it("orders a nested group's sessions in tree mode", () => {
    client.sessions = [
      session("1", { updatedAt: 10 }),
      session("2", { updatedAt: 30 }),
      session("3", { updatedAt: 20 }),
    ];
    client.workspaces = [
      workspace("1", "root", "/home/u/proj", [uuid("1")]),
      workspace("2", "child", "/home/u/proj/sub", [uuid("2"), uuid("3")]),
    ];
    const { container } = renderList("/dashboard/home", {
      firstPaint: treeFirstPaint({
        viewOptions: { groupBy: "workspace-tree", orderBy: "updated" },
      }),
    });

    expect(subListTitles(container)).toEqual(["Session 1", "Session 2Session 3"]);
  });
});

/**
 * The global New Session entry is the upstream staged flow's entry: it opens the blank
 * workspace-chip state (`?new=1`) instead of creating a session with no workspace.
 */
describe("the New Session action", () => {
  it("opens the blank workspace state without creating anything", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList(`/dashboard/chat/${uuid("1")}`);

    fireEvent.click(screen.getByRole("button", { name: /New Session/ }));

    expect(client.createSession).not.toHaveBeenCalled();
    expect(screen.getByTestId("path").textContent).toBe("/dashboard/chat");
  });
});

describe("workspace header rows", () => {
  it("maps the stored default title to the reader-facing copy", () => {
    client.workspaces = [
      workspace("1", "default-workspace", "/home/u/Documents/default-workspace"),
    ];
    renderList();

    expect(screen.getByRole("button", { name: "Default workspace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New session in Default workspace" })).toBeTruthy();
  });

  it("toggles its group through the hover-card trigger render chain", () => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList();

    const header = screen.getByRole("button", { name: "proj" });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Session 1" })).toBeTruthy();

    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Session 1" })).toBeNull();

    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Session 1" })).toBeTruthy();
  });

  it("New session in {name} creates in that workspace id and opens it", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "New session in proj" }));

    await waitFor(() => expect(client.createSession).toHaveBeenCalledTimes(1));
    expect(client.createSession).toHaveBeenCalledWith(ws("1"));
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("9")}`),
    );
  });

  it("offers exactly Rename… and Delete… in the workspace menu", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderList();

    await openWorkspaceMenu("proj");

    expect(screen.getByRole("menuitem", { name: "Rename…" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Delete…" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();
  });

  it("opens the workspace card from its header row after the dwell", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [])];
    renderList();

    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
    fireEvent.mouseEnter(screen.getByRole("button", { name: "proj" }));

    // The base-ui preview opens on its own hover timer (800ms here), so this waits on
    // the real clock rather than stepping fake timers under floating-ui.
    await waitFor(
      () => {
        expect(document.querySelector('[data-slot="hover-card-content"]')).not.toBeNull();
      },
      { timeout: 2_500 },
    );
    expect(screen.getByText("~/proj")).toBeTruthy();
  });

  it("draws no actions, hover card or drag handle for the Ungrouped bucket", () => {
    client.sessions = [session("1")];
    renderList();

    expect(screen.queryByRole("button", { name: "Workspace actions for Ungrouped" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^New session in / })).toBeNull();
    expect(rowLine("Ungrouped").getAttribute("draggable")).toBeNull();
    expect(rowLine("Ungrouped").querySelector('[data-slot="hover-card-trigger"]')).toBeNull();
  });
});

describe("Add workspace", () => {
  it("opens the picker and creates the picked path as one registry row", async () => {
    renderList();

    expect(screen.getByTestId("picker").getAttribute("data-open")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));
    expect(screen.getByTestId("picker").getAttribute("data-open")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "pick directory" }));

    await waitFor(() => expect(client.createWorkspace).toHaveBeenCalledWith("/picked/dir"));
    expect(client.createSession).not.toHaveBeenCalled();
  });

  it("renders the host's refusal verbatim, never a fabricated sentence", async () => {
    client.failure = "path is outside the allowed directories";
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "pick directory" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("path is outside the allowed directories");
  });
});

describe("workspace rename", () => {
  it("seeds the draft with the displayed label and renames through the host", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderList();

    fireEvent.click(await openWorkspaceMenu("proj"));
    expect(screen.getByText("Rename workspace")).toBeTruthy();
    const input = document.getElementById("workspace-rename-title") as HTMLInputElement;
    expect(input.value).toBe("proj");

    fireEvent.change(input, { target: { value: "  Payments  " } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(client.renameWorkspace).toHaveBeenCalledWith(ws("1"), "Payments"));
    await waitFor(() => expect(dialogContentOpen()).toBe(false));
  });

  it("refuses a blank title before the host sees it", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderList();

    fireEvent.click(await openWorkspaceMenu("proj"));
    const input = document.getElementById("workspace-rename-title") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });

    expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(client.renameWorkspace).not.toHaveBeenCalled();
  });

  it("refuses a duplicate title with the conflict copy, before the host sees it", async () => {
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj"),
      workspace("2", "Payments", "/home/u/payments"),
    ];
    renderList();

    fireEvent.click(await openWorkspaceMenu("proj"));
    const input = document.getElementById("workspace-rename-title") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Payments" } });

    expect(screen.getByRole("alert").textContent).toBe(
      "A workspace with this name already exists.",
    );
    expect((screen.getByRole("button", { name: "Rename" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("keeps the dialog open and states the host's refusal in place", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    client.failure = "a workspace with this name already exists";
    renderList();

    fireEvent.click(await openWorkspaceMenu("proj"));
    const input = document.getElementById("workspace-rename-title") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Payments" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "a workspace with this name already exists",
    );
    expect(dialogContentOpen()).toBe(true);
  });
});

describe("workspace delete", () => {
  it("asks first, names the workspace, and keeps files and sessions on disk", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    renderList();

    await openWorkspaceMenu("proj");
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await waitFor(() => expect(dialogOpen()).toBe(true));

    const description = document.querySelector('[data-slot="alert-dialog-description"]');
    expect(description?.textContent).toContain("proj");
    expect(description?.textContent).toContain("appear under Ungrouped");
    expect(client.deleteWorkspace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(client.deleteWorkspace).toHaveBeenCalledWith(ws("1")));
  });

  it("renders a refused delete without removing the row", async () => {
    client.workspaces = [workspace("1", "proj", "/home/u/proj")];
    client.failure = "workspace is not known";
    renderList();

    await openWorkspaceMenu("proj");
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await waitFor(() => expect(dialogOpen()).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect((await screen.findByRole("alert")).textContent).toBe("workspace is not known");
    expect(screen.getByRole("button", { name: "proj" })).toBeTruthy();
  });
});

describe("workspace drag reorder", () => {
  it("moves a row before the row it is dropped on", async () => {
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj"),
      workspace("2", "other", "/home/u/other"),
    ];
    renderList();

    await dragWorkspace("proj", "other", "before");

    await waitFor(() => expect(client.moveWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveWorkspace).toHaveBeenCalledWith(ws("1"), ws("2"));
  });

  it("appends a row dropped on the last row's lower half", async () => {
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj"),
      workspace("2", "other", "/home/u/other"),
    ];
    renderList();

    await dragWorkspace("proj", "other", "after");

    await waitFor(() => expect(client.moveWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveWorkspace).toHaveBeenCalledWith(ws("1"), undefined);
  });

  it("renders a moved-nowhere gesture as no host call", async () => {
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj"),
      workspace("2", "other", "/home/u/other"),
    ];
    renderList();

    await dragWorkspace("proj", "proj", "before");

    expect(client.moveWorkspace).not.toHaveBeenCalled();
  });
});

describe("session row menu parity", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  });

  it("orders pin → rename → archive → copy ID", async () => {
    renderList();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions for Session 1" }), {
      button: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "Session actions for Session 1" }));

    await screen.findByRole("menuitem", { name: "Pin session" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Pin session",
      "Rename",
      "Archive session",
      "Fork session",
      "Copy Session ID",
      "Delete session…",
    ]);
  });

  it("pins from the menu", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Pin session");
    await waitFor(() => expect(client.pinSession).toHaveBeenCalledWith(uuid("1")));
  });

  it("unpins from the menu of a pinned row", async () => {
    client.pinnedSessionIds = [uuid("1")];
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Unpin session");
    await waitFor(() => expect(client.unpinSession).toHaveBeenCalledWith(uuid("1")));
  });

  it("pins and unpins from the hover action strip", async () => {
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Pin session" }));
    await waitFor(() => expect(client.pinSession).toHaveBeenCalledWith(uuid("1")));
  });

  it("states a pinned row with its marker and never fronts it above the workspace", () => {
    client.pinnedSessionIds = [uuid("1")];
    renderList();

    expect(screen.getByRole("img", { name: "Pinned" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpin session" })).toBeTruthy();
  });

  it("passes the host's pin failure through verbatim", async () => {
    client.failure = "pin writes are disabled";
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Pin session" }));

    expect((await screen.findByRole("alert")).textContent).toBe("pin writes are disabled");
  });

  it("falls back to its own pin copy for a failure that carries no message", async () => {
    client.pinSession.mockRejectedValueOnce(undefined);
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Pin session" }));

    // `errorMessage`'s non-Error fallback; the fixture is a deliberate non-Error throw.
    expect((await screen.findByRole("alert")).textContent).toBe("Pin failed. Try again later.");
  });

  it("renames from the row menu and closes when the host accepts", async () => {
    renderList();

    await openSessionMenu("Session actions for Session 1");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    await waitFor(() => expect(dialogContentOpen()).toBe(true));

    const input = document.getElementById("session-rename-title") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Launch plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));

    await waitFor(() => {
      expect(client.calls).toEqual([
        { id: uuid("1"), method: "rename", args: { id: uuid("1"), title: "Launch plan" } },
      ]);
    });
    await waitFor(() => expect(dialogContentOpen()).toBe(false));
  });

  it("opens the rename dialog on a title double click", async () => {
    renderList();

    fireEvent.doubleClick(screen.getByText("Session 1"));

    await waitFor(() => expect(dialogContentOpen()).toBe(true));
    expect((document.getElementById("session-rename-title") as HTMLInputElement).value).toBe(
      "Session 1",
    );
  });

  it("copies the session id and states the accepted copy", async () => {
    const writeText = stubClipboard(true);
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Copy Session ID");

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(uuid("1")));
    expect(screen.getByRole("status").textContent).toBe("Session ID copied");
  });

  it("never claims a refused copy", async () => {
    stubClipboard(false);
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Copy Session ID");

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Copy failed. Try again."),
    );
  });
});

describe("session hard delete and fork", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  });

  it("asks for the typed confirmation, then deletes the lineage", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Delete session…");
    expect(await screen.findByText("Delete session?")).toBeTruthy();
    const input = screen.getByPlaceholderText("delete");
    fireEvent.change(input, { target: { value: "delete" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete session" }));

    await waitFor(() => expect(client.deleteSession).toHaveBeenCalledWith(uuid("1")));
  });

  it("opens the stop-and-delete dialog when the host reports live work", async () => {
    client.sessionActive = true;
    client.activity = [{ kind: "turn" }];
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Delete session…");
    fireEvent.change(screen.getByPlaceholderText("delete"), { target: { value: "delete" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete session" }));

    expect(await screen.findByText("Stop and delete this session?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop and delete" }));

    await waitFor(() => expect(client.deleteSession).toHaveBeenLastCalledWith(uuid("1"), true));
  });

  it("forks from the row menu and opens the child", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Fork session");

    await waitFor(() => expect(client.forkSession).toHaveBeenCalledWith(uuid("1")));
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${client.forkedId}`),
    );
  });
});

describe("session search", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    client.searchResults = [
      {
        sessionId: uuid("1"),
        role: "session",
        createdAt: 1,
        title: "Quarry notes",
        titleMatched: true,
        matches: [{ entryId: "7", kind: "pi.user", snippet: "the quartz seam", rank: -1.5 }],
      },
    ];
  });

  it("opens the pill with its clear control before anything is typed", async () => {
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Search sessions" }));

    expect(await screen.findByRole("button", { name: "Clear search" })).not.toBeNull();
  });

  it("draws the pending mark on a search hit whose subagent still runs", async () => {
    client.searchResults = [];
    client.sessions = [
      session("1", { title: "Parent session", runStatus: "completed" }),
      session("2", { parentId: uuid("1"), origin: "subagent", runStatus: "running" }),
    ];
    renderList();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), {
      target: { value: "Parent" },
    });

    const hit = await screen.findByRole("button", { name: /Parent session/u });
    expect(hit.querySelector('[data-session-activity="subagents"]')).not.toBeNull();
    expect(hit.querySelector("[data-session-status]")).toBeNull();
  });

  it("searches the committed logs and opens a hit", async () => {
    renderList();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), {
      target: { value: "quartz" },
    });

    await waitFor(() => expect(client.searchSessions).toHaveBeenCalledWith("quartz", 20));
    fireEvent.click(await screen.findByRole("button", { name: /Quarry notes/u }));
    await waitFor(() =>
      expect(screen.getByTestId("path").textContent).toBe(`/dashboard/chat/${uuid("1")}`),
    );
  });
});

/**
 * The row card is suppressed while the row's menu is open or while the row is a drag
 * target (upstream `disabled={menuOpen || drag.active}`), and the controlled root must not
 * pop open again by itself once the row re-enables without a new dwell.
 */
describe("session hover card suppression", () => {
  beforeEach(() => {
    client.sessions = [session("1"), session("2")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
  });

  it("closes the open card when the row's menu opens and never pops it back", async () => {
    renderList();
    await hoverSessionRow("Session 1");
    expect(document.querySelector(OPEN_CARD)).not.toBeNull();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions for Session 1" }), {
      button: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "Session actions for Session 1" }));

    await waitFor(() => expect(document.querySelector(OPEN_CARD)).toBeNull());
    // A short settle confirms nothing re-opens from the stale controlled state.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(document.querySelector(OPEN_CARD)).toBeNull();
  });

  it("closes the open card when the row becomes a drag target", async () => {
    renderList();
    await hoverSessionRow("Session 2");

    const dataTransfer = transfer();
    const source = rowLink("Session 1");
    const target = rowLink("Session 2");
    stubRect(target);
    dispatchDrag("dragstart", source, { dataTransfer });
    dispatchDrag("dragover", target, { dataTransfer, clientY: 104 });

    await waitFor(() => expect(document.querySelector(OPEN_CARD)).toBeNull());
    dispatchDrag("dragend", source, { dataTransfer });
  });
});

/**
 * The rail's two added facts: a session row is marked when a host-global task targets
 * it, and the 800ms card is the per-task and per-subagent detail surface. Neither is
 * an action and neither claims the session created the schedule.
 */
describe("session rail facts", () => {
  beforeEach(() => {
    client.sessions = [session("1", { title: "Target session" })];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  });

  it("marks a session a live schedule targets and names each task in the card", async () => {
    client.schedules = [
      scheduleTask({ id: "task-active", title: "Morning digest" }),
      scheduleTask({ id: "task-paused", title: "Weekly review", status: "paused" }),
    ];
    renderList();

    const marker = document.querySelector<HTMLElement>('[data-schedule-marker="active"]');
    expect(marker?.getAttribute("aria-label")).toBe("1 active schedule, 1 paused schedule");
    expect(marker?.textContent).toBe("2");
    // The marker trails the title, not the leading run-status seat: every title
    // starts on the same x whether or not a schedule targets the session.
    const title = screen.getByText("Target session", { selector: "[data-session-title]" });
    expect(title.nextElementSibling).toBe(marker);

    await hoverSessionRow("Target session");

    expect(screen.getByText("Schedules")).toBeTruthy();
    expect(screen.getByText("Morning digest")).toBeTruthy();
    expect(screen.getByText("Weekly review")).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText(/^Next /)).toBeTruthy();
  });

  it("draws no marker for a task that creates its own sessions", () => {
    client.schedules = [scheduleTask({ target: { kind: "new", workspaceId: ws("1") } })];
    renderList();

    expect(document.querySelector("[data-schedule-marker]")).toBeNull();
  });

  it("names direct subagents and how many of them are running in the card", async () => {
    client.sessions = [
      session("1", { title: "Parent session" }),
      session("2", { origin: "subagent", parentId: uuid("1"), runStatus: "running" }),
      session("3", { origin: "subagent", parentId: uuid("1"), runStatus: "completed" }),
    ];
    renderList();

    await hoverSessionRow("Parent session");

    expect(screen.getByText("2 subagents · 1 running")).toBeTruthy();
    expect(document.querySelector("[data-session-subagents]")).not.toBeNull();
  });
});

describe("archived row actions", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    client.archivedSessionIds = [uuid("1")];
    writeStoredArchivedFilter("show");
  });

  it("offers rename, unarchive and copy ID but no pin", async () => {
    renderList();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Session actions for Session 1" }), {
      button: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "Session actions for Session 1" }));

    await screen.findByRole("menuitem", { name: "Rename" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename",
      "Unarchive session",
      "Fork session",
      "Copy Session ID",
      "Delete session…",
    ]);
  });

  it("unarchives from the menu", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Unarchive session");
    await waitFor(() => expect(client.unarchiveSession).toHaveBeenCalledWith(uuid("1")));
  });

  it("draws no pin glyph and no pin action strip entry", () => {
    renderList();

    expect(screen.queryByRole("img", { name: "Pinned" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pin session" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Unpin session" })).toBeNull();
  });

  it("is not draggable", () => {
    renderList();

    const row = screen.getByRole("button", { name: "Session 1" });
    expect(row.getAttribute("draggable")).toBeNull();
  });
});

describe("the archive admission flow", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  });

  it("archives an inactive session immediately, with no confirmation", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");

    await waitFor(() => expect(client.archiveSession).toHaveBeenCalledWith(uuid("1")));
    expect(client.calls.filter((call) => call.method === "archiveSession")).toEqual([
      { id: uuid("1"), method: "archiveSession", args: { sessionId: uuid("1") } },
    ]);
    expect(client.sessionActivity).not.toHaveBeenCalled();
    expect(dialogContentOpen()).toBe(false);
  });

  it("offers Undo on the toast and restores the archived session", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    await waitFor(() => expect(client.archiveSession).toHaveBeenCalledWith(uuid("1")));
    await waitFor(() => expect(sonner.toast).toHaveBeenCalledTimes(1));
    const [message, rawOptions] = sonner.toast.mock.calls[0] ?? [];
    expect(message).toBe("Session archived.");
    const options = rawOptions as {
      description?: string;
      action?: { label: string; onClick?: () => void };
    };
    expect(options.description).toBe("Session 1");
    expect(options.action?.label).toBe("Undo");
    act(() => options.action?.onClick?.());
    await waitFor(() => expect(client.unarchiveSession).toHaveBeenCalledWith(uuid("1")));
    expect(client.calls.filter((call) => call.method === "unarchiveSession")).toEqual([
      { id: uuid("1"), method: "unarchiveSession", args: { sessionId: uuid("1") } },
    ]);
  });

  it("states a refused Undo on the toast", async () => {
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    await waitFor(() => expect(sonner.toast).toHaveBeenCalledTimes(1));
    client.failure = "the registry refused the restore";
    const options = sonner.toast.mock.calls[0]?.[1] as {
      action?: { onClick?: () => void };
    };
    act(() => options.action?.onClick?.());
    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith("the registry refused the restore"),
    );
  });

  it("offers Undo after the stop-and-archive too", async () => {
    client.sessionActive = true;
    client.activity = [{ kind: "turn" }];
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    fireEvent.click(await screen.findByRole("button", { name: "Stop and archive" }));
    await waitFor(() =>
      expect(client.calls.filter((call) => call.method === "archiveSession")).toEqual([
        { id: uuid("1"), method: "archiveSession", args: { sessionId: uuid("1") } },
        {
          id: uuid("1"),
          method: "archiveSession",
          args: { sessionId: uuid("1"), stopActivity: true },
        },
      ]),
    );
    await waitFor(() => expect(sonner.toast).toHaveBeenCalledTimes(1));
    expect(sonner.toast.mock.calls[0]?.[0]).toBe("Session archived.");
  });

  it("opens the stop dialog when the admission reports running work", async () => {
    client.sessionActive = true;
    client.activity = [
      { kind: "turn" },
      {
        kind: "subagent",
        items: [{ id: uuid("2"), label: "Worker one" }],
      },
    ] satisfies SessionActivity[];
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Stop and archive this session?" })).toBeTruthy(),
    );
    expect(client.sessionActivity).toHaveBeenCalledWith(uuid("1"));
    const list = screen.getByRole("list", { name: "Work that will be stopped" });
    expect([...list.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "The turn in progress",
      "1 running subagent: Worker one",
    ]);
  });

  it("confirms the stop-and-archive with stopActivity", async () => {
    client.sessionActive = true;
    client.activity = [{ kind: "turn" }];
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    fireEvent.click(await screen.findByRole("button", { name: "Stop and archive" }));

    await waitFor(() =>
      expect(client.calls.filter((call) => call.method === "archiveSession")).toEqual([
        { id: uuid("1"), method: "archiveSession", args: { sessionId: uuid("1") } },
        {
          id: uuid("1"),
          method: "archiveSession",
          args: { sessionId: uuid("1"), stopActivity: true },
        },
      ]),
    );
  });

  it("states the stop in flight while the host works", async () => {
    client.sessionActive = true;
    client.activity = [{ kind: "turn" }];
    let release = () => {};
    client.archiveGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    fireEvent.click(await screen.findByRole("button", { name: "Stop and archive" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Stopping and archiving…"),
    );

    release();
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Stop and archive this session?" })).toBeNull(),
    );
  });

  it("states a refused stop inside the dialog", async () => {
    client.sessionActive = true;
    client.activity = [{ kind: "turn" }];
    client.stopFailure = "the turn could not be stopped";
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");
    fireEvent.click(await screen.findByRole("button", { name: "Stop and archive" }));

    expect((await screen.findByRole("alert")).textContent).toBe("the turn could not be stopped");
    expect(screen.getByRole("heading", { name: "Stop and archive this session?" })).toBeTruthy();
  });

  it("states the admission refusal when the session reports no activity", async () => {
    client.sessionActive = true;
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("the session is active"),
    );
    expect(client.sessionActivity).toHaveBeenCalledWith(uuid("1"));
    expect(dialogContentOpen()).toBe(false);
  });

  it("never asks for activity on a failure that is not the active refusal", async () => {
    client.archiveFailure = "the registry write failed";
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("the registry write failed"),
    );
    // Only the session-active plugin code names a stop list; every other failure is the
    // host's own words and must not trigger the admission query or the stop dialog.
    expect(client.sessionActivity).not.toHaveBeenCalled();
    expect(dialogContentOpen()).toBe(false);
  });

  it("renders the archive refusal when the activity query itself fails", async () => {
    client.sessionActive = true;
    client.activityFailure = "the activity read failed";
    renderList();

    await pickSessionMenuItem("Session actions for Session 1", "Archive session");

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("the session is active"),
    );
    expect(client.sessionActivity).toHaveBeenCalledWith(uuid("1"));
    expect(dialogContentOpen()).toBe(false);
  });

  it("archives from the hover action strip, not only the menu", async () => {
    renderList();

    fireEvent.click(screen.getByRole("button", { name: "Archive session" }));

    await waitFor(() => expect(client.archiveSession).toHaveBeenCalledWith(uuid("1")));
  });
});

describe("session drag reorder", () => {
  function dragWorld() {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
  }

  it("moves a row before the row it is dropped on", async () => {
    dragWorld();
    renderList();

    await dragSession("Session 3", "Session 1", "before");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveSessionInWorkspace).toHaveBeenCalledWith(ws("1"), uuid("3"), uuid("1"));
  });

  it("appends a row dropped on the last row's lower half", async () => {
    dragWorld();
    renderList();

    await dragSession("Session 1", "Session 3", "after");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveSessionInWorkspace).toHaveBeenCalledWith(ws("1"), uuid("1"), undefined);
  });

  it("commits the last hovered marker when dragend arrives without a drop", async () => {
    dragWorld();
    renderList();

    await dragSessionEnd("Session 3", "Session 1", "before");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveSessionInWorkspace).toHaveBeenCalledWith(ws("1"), uuid("3"), uuid("1"));
  });

  it("clears without a host call when dragend has no hovered marker", async () => {
    dragWorld();
    renderList();

    dispatchDrag("dragstart", rowLink("Session 1"), { dataTransfer: transfer() });
    dispatchDrag("dragend", rowLink("Session 1"), { dataTransfer: transfer() });

    expect(client.moveSessionInWorkspace).not.toHaveBeenCalled();
  });

  it("calls nothing when the computed order is unchanged", async () => {
    dragWorld();
    renderList();

    await dragSession("Session 1", "Session 2", "before");

    expect(client.moveSessionInWorkspace).not.toHaveBeenCalled();
  });

  it("paints the before/after insert marker while hovering", () => {
    dragWorld();
    renderList();

    const dataTransfer = transfer();
    const from = screen.getByRole("link", { name: "Session 1" });
    const target = screen.getByRole("link", { name: "Session 3" });
    stubRect(target);
    dispatchDrag("dragstart", from, { dataTransfer });
    dispatchDrag("dragover", target, { dataTransfer, clientY: 104 });

    expect(target.getAttribute("data-drop")).toBe("before");
  });

  it("gates pinned rows to pinned targets and unpinned rows to unpinned targets", async () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
    client.pinnedSessionIds = [uuid("1")];
    renderList();

    // A pinned row over an unpinned one: no host call.
    await dragSession("Session 1", "Session 3", "before");
    expect(client.moveSessionInWorkspace).not.toHaveBeenCalled();

    // An unpinned row over a pinned one: no host call either.
    await dragSession("Session 3", "Session 1", "before");
    expect(client.moveSessionInWorkspace).not.toHaveBeenCalled();
  });

  it("reorders inside the pinned partition", async () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
    client.pinnedSessionIds = [uuid("1"), uuid("3")];
    renderList();

    // Displayed order is [1, 3, 2]; Session 3 dropped before Session 1 keeps [3, 1, …].
    await dragSession("Session 3", "Session 1", "before");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveSessionInWorkspace).toHaveBeenCalledWith(ws("1"), uuid("3"), uuid("1"));
  });

  it("states a refused session move", async () => {
    dragWorld();
    client.failure = "session is not known";
    renderList();

    await dragSession("Session 3", "Session 1", "before");

    expect((await screen.findByRole("alert")).textContent).toBe("session is not known");
  });

  it("does not reorder the Ungrouped bucket, which has no host account", async () => {
    client.sessions = [session("1"), session("2")];
    renderList();

    await dragSession("Session 2", "Session 1", "before");

    expect(client.moveSessionInWorkspace).not.toHaveBeenCalled();
  });

  it("reorders across an archived sibling in the shown filter", async () => {
    client.sessions = [session("1"), session("2"), session("3")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2"), uuid("3")])];
    client.archivedSessionIds = [uuid("2")];
    writeStoredArchivedFilter("show");
    renderList();

    // Displayed [1, 2(archived), 3]; dragging 3 before 1 keeps the archived slot in the
    // computed order, so the anchor is session 1.
    await dragSession("Session 3", "Session 1", "before");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    expect(client.moveSessionInWorkspace).toHaveBeenCalledWith(ws("1"), uuid("3"), uuid("1"));
  });

  it("selects Manual after a committed drop so the edit stays visible", async () => {
    dragWorld();
    renderList();

    await dragSession("Session 3", "Session 1", "before");

    await waitFor(() => expect(client.moveSessionInWorkspace).toHaveBeenCalledTimes(1));
    // The host now holds the dragged order; a recency sort would immediately hide the
    // edit, so the drop selects the reference's Manual order and mirrors that choice.
    expect(JSON.parse(localStorage.getItem("da-view-options") ?? "null")).toEqual({
      groupBy: "workspace",
      orderBy: "manual",
    });
    expect(document.cookie).toContain("view_options=workspace.manual");
  });
});

describe("list failure", () => {
  it("renders the reference empty state with a Retry control, not a bare line", () => {
    client.listed = false;
    client.error = "Could not connect";
    renderList();

    expect(screen.queryByLabelText("Loading sessions")).toBeNull();
    expect(screen.getByText("Could not connect")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

/**
 * The sub-list geometry is the reference's RENDERED geometry: the base list
 * primitive plus the base row box, with no feature override.
 */
describe("session sub-list sheet", () => {
  it("leaves the list and the row box to the sidebar sheet", () => {
    expect(sheet).not.toContain("data-chat-sub-list");
    expect(sheet).not.toContain(".subList");
    // The only pseudo elements this sheet draws are the two insert rules (workspace
    // and session drag); the removed indent guide must not come back as a row pseudo.
    expect(sheet).not.toMatch(/\.subList/);
  });

  it("positions the action strip against the row's trailing edge", () => {
    expect(sheet).toMatch(
      /\.rowActions\s*\{[^}]*position: absolute;[^}]*right: var\(--da-space-8\);[^}]*display: flex;/s,
    );
    expect(sheet).toMatch(/\.rowActions\[data-open\]\s*\{[^}]*opacity: 1;/s);
    expect(sheet).toMatch(/\.sessionMenuPopup\s*\{\s*min-width: 11rem;/);
  });

  it("draws the session insert rule and the pinned marker cell", () => {
    expect(sheet).toMatch(/\.sessionRow\[data-drop="before"\]::before\s*\{[^}]*top: -1px;/s);
    expect(sheet).toMatch(/\.sessionRow\[data-drop="after"\]::after\s*\{[^}]*bottom: -1px;/s);
    expect(sheet).toMatch(/\.pinIndicator\s*\{[^}]*width: var\(--da-space-16\);/s);
  });

  it("draws archived sessions as grayed in-place rows with caption titles", () => {
    expect(sheet).toMatch(/\.archivedRow \.sessionTitle\s*\{[^}]*var\(--da-label-caption\)/s);
    expect(sheet).not.toContain(".archivedLabel");
    // Upstream only drops the title to caption color; the age keeps the base muted tone, so
    // no archived-specific timestamp rule is needed.
    expect(sheet).not.toContain(".archivedRow .timestamp");
    expect(sheet).toMatch(/\.timestamp\s*\{[^}]*font-variant-numeric: tabular-nums;/s);
  });

  it("hides the age and pin marker while the row is engaged", () => {
    // The strip replaces the resting cells by taking the row's trailing edge back:
    // the age and pin leave the box (display: none) on hover, focus-within and
    // while the menu is pinned open, rather than only fading out of it.
    expect(sheet).toMatch(/:hover \.timestamp\s*\{\s*display: none;/);
    expect(sheet).toMatch(/:focus-within \.timestamp\s*\{\s*display: none;/);
    expect(sheet).toMatch(/\.sessionRow\[data-open\] \.pinIndicator\s*\{\s*display: none;/);
  });

  it("fixes the leading seats and keeps the schedule marker trailing", () => {
    // The live seats match the skeleton's 16x20 slot and its comment, so a 10px
    // dot or 14px ring centres without meeting the title.
    expect(sheet).toMatch(
      /\.statusBadge\s*\{[^}]*width: var\(--da-space-16\);[^}]*height: var\(--da-space-20\);/s,
    );
    expect(sheet).toMatch(
      /\.refusedBadge\s*\{[^}]*width: var\(--da-space-16\);[^}]*height: var\(--da-space-20\);/s,
    );
    // The schedule marker is a trailing caption cell beside the age, and it yields
    // to the action strip exactly as the age and the pin do.
    expect(sheet).toMatch(
      /\.scheduleIndicator\s*\{[^}]*min-width: var\(--da-space-16\);[^}]*height: var\(--da-space-20\);/s,
    );
    // The first two selectors share one rule with the menu-open selector, so each
    // ends with a comma rather than the brace the other hide rules use.
    expect(sheet).toContain(":hover .scheduleIndicator,");
    expect(sheet).toContain(":focus-within .scheduleIndicator,");
    expect(sheet).toMatch(/\.sessionRow\[data-open\] \.scheduleIndicator \{\s*display: none;/);
  });

  it("guards the engaged-title clip with (hover: hover), as the reference does", () => {
    expect(sheet).toMatch(
      /@media \(hover: hover\) \{\s*\.sessionRow:hover \.sessionTitle,\s*\.sessionRow\[data-open\] \.sessionTitle \{\s*text-overflow: clip;/,
    );
  });
});

/**
 * The rail's run-status channel: the row's status seat and age, the band's running
 * count. Every fact is the summary's own (`runStatus`, `updatedAt`).
 */
describe("session run status", () => {
  beforeEach(() => {
    client.sessions = [session("1")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
  });

  it("draws a mark only for a status the host recorded", () => {
    const { container } = renderList();

    expect(container.querySelector("[data-session-status]")).toBeNull();
    const seat = container.querySelector(
      '[data-slot="sidebar-menu-sub-button"]',
    )?.firstElementChild;
    expect(seat?.tagName).toBe("SPAN");
    expect(seat?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps the local 14px running ring, not the primitive's ongoing spinner", () => {
    client.sessions = [session("1", { runStatus: "running" })];
    const { container } = renderList();

    const badge = container.querySelector('[data-session-status="running"]');
    expect(badge?.querySelector("svg")).not.toBeNull();
    expect(badge?.querySelector('[data-state="ongoing"]')).toBeNull();
    expect(screen.getByLabelText("Running")).toBe(badge);
  });

  it.each([
    ["interrupted", "warning", "Waiting for approval"],
    ["failed", "error", "Failed"],
  ] as const)("draws the %s row as the %s mark", (status, state, label) => {
    client.sessions = [session("1", { runStatus: status })];
    const { container } = renderList();

    const badge = container.querySelector(`[data-session-status="${status}"]`);
    expect(badge?.querySelector(`[data-state="${state}"]`)).not.toBeNull();
    expect(screen.getByLabelText(label)).toBe(badge);
  });

  it("draws the completed reminder only while completionUnread says it is unseen", () => {
    client.sessions = [session("1", { runStatus: "completed", completionUnread: true })];
    const unread = renderList();
    const badge = unread.container.querySelector('[data-session-status="completed"]');
    expect(badge?.querySelector('[data-state="done"]')).not.toBeNull();
    unread.unmount();

    client.sessions = [session("1", { runStatus: "completed" })];
    const read = renderList();
    expect(read.container.querySelector("[data-session-status]")).toBeNull();
  });

  it("marks a resting session with its running direct subagent activity", async () => {
    client.sessions = [
      session("1", { title: "Parent session", runStatus: "completed" }),
      session("2", { parentId: uuid("1"), origin: "subagent", runStatus: "running" }),
    ];
    const { container } = renderList();

    const badge = container.querySelector('[data-session-activity="subagents"]');
    expect(badge).not.toBeNull();
    expect(screen.getByLabelText("1 subagent running")).toBe(badge);
    // The subagent stays out of the tree: its parent's row is the only one.
    expect(screen.queryByRole("link", { name: "Session 2" })).toBeNull();

    await hoverSessionRow("Parent session");
    expect(screen.getByText("1 subagent running")).toBeTruthy();
    expect(screen.queryByText("Completed")).toBeNull();
    expect(screen.queryByText("Pending")).toBeNull();
  });

  it("keeps Running while the session's own turn is live beside a subagent", () => {
    client.sessions = [
      session("1", { title: "Parent session", runStatus: "running" }),
      session("2", { parentId: uuid("1"), origin: "subagent", runStatus: "running" }),
    ];
    const { container } = renderList();

    expect(container.querySelector('[data-session-status="running"]')).not.toBeNull();
    expect(container.querySelector('[data-session-activity="subagents"]')).toBeNull();
  });

  it("keeps the pending mark over the completed-unread reminder", () => {
    client.sessions = [
      session("1", { runStatus: "completed", completionUnread: true }),
      session("2", { parentId: uuid("1"), origin: "subagent", runStatus: "running" }),
    ];
    const { container } = renderList();

    expect(container.querySelector('[data-session-activity="subagents"]')).not.toBeNull();
    expect(container.querySelector('[data-session-status="completed"]')).toBeNull();
    // The band's count stays the sessions whose own turn is live, not delegated work.
    expect(screen.queryByText(/\d+ running/u)).toBeNull();
  });

  it("counts the running sessions in the Workspaces band", () => {
    client.sessions = [
      session("1", { runStatus: "running" }),
      session("2", { runStatus: "running" }),
      session("3", { runStatus: "completed" }),
    ];
    client.workspaces = [
      workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("3")]),
      workspace("2", "other", "/home/u/other", [uuid("2")]),
    ];
    renderList();

    expect(screen.getByText("2 running")).toBeTruthy();
  });

  it("leaves archived and subagent sessions out of the running count", () => {
    client.sessions = [
      session("1", { runStatus: "running" }),
      session("2", { runStatus: "running" }),
      session("3", { runStatus: "running", origin: "subagent" }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    client.archivedSessionIds = [uuid("2")];
    renderList();

    expect(screen.getByText("1 running")).toBeTruthy();
  });

  it("shows the age from updatedAt only", () => {
    client.sessions = [session("1", { updatedAt: Date.now() - 2 * 60 * 60 * 1000 }), session("2")];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    renderList();

    expect(screen.getByText("2h")).toBeTruthy();
    expect(screen.getAllByText(/^(now|\d+(min|h|d|mo|y))$/)).toHaveLength(1);
  });

  it("draws no running chip when nothing runs", () => {
    client.sessions = [session("1", { runStatus: "completed" })];
    const { container } = renderList();

    expect(container.textContent).not.toContain("running");
  });
});

describe("session title marquee", () => {
  it("crawls an overflowing title on pointer enter and returns it on leave", () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: false })),
    );
    try {
      client.sessions = [session("1")];
      client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
      renderList();

      const row = screen.getByRole("link", { name: "Session 1" });
      const title = screen.getByText("Session 1");
      expect(title.getAttribute("data-session-title")).toBe("");
      Object.defineProperty(title, "scrollWidth", { value: 320, configurable: true });
      Object.defineProperty(title, "clientWidth", { value: 180, configurable: true });

      fireEvent.pointerEnter(row);
      vi.advanceTimersByTime(16);
      expect(title.hasAttribute("data-clipped")).toBe(true);

      vi.advanceTimersByTime(1600);
      expect(title.scrollLeft).toBeCloseTo(48, 5);
      expect(title.hasAttribute("data-scrolled")).toBe(true);

      fireEvent.pointerLeave(row);
      expect(title.scrollLeft).toBe(0);
      expect(title.hasAttribute("data-clipped")).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("collapsed rail status seat", () => {
  it("shows the active session's dot with its title as the tooltip", async () => {
    client.sessions = [
      session("1", { title: "Session 1", runStatus: "running" }),
      session("2", { title: "Session 2", runStatus: "idle" }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1"), uuid("2")])];
    renderList(`/dashboard/chat/${uuid("1")}`, { open: false });

    const seat = screen.getByRole("button", { name: "Running" });
    expect(seat.getAttribute("data-active")).toBe("");
    expect(screen.queryByRole("button", { name: "proj" })).toBeNull();
    expect(screen.getByRole("button", { name: /New Session/ })).toBeTruthy();

    fireEvent.mouseEnter(seat);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toBe(
        "Session 1",
      );
    });
  });

  it("shows the running subagent activity when the active session rests", () => {
    client.sessions = [
      session("1", { title: "Session 1", runStatus: "completed" }),
      session("2", { parentId: uuid("1"), origin: "subagent", runStatus: "running" }),
    ];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList(`/dashboard/chat/${uuid("1")}`, { open: false });

    expect(screen.getByRole("button", { name: "1 subagent running" })).toBeTruthy();
  });

  it("keeps an empty seat when the active session has no status", () => {
    client.sessions = [session("1", { title: "Session 1" })];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList(`/dashboard/chat/${uuid("1")}`, { open: false });

    const seat = document.querySelector('[data-slot="sidebar-menu-button"][data-active]');
    expect(seat?.tagName).toBe("BUTTON");
    expect(seat?.querySelector("[data-session-status]")).toBeNull();
  });

  it("draws no seat when no chat is open", () => {
    client.sessions = [session("1", { runStatus: "running" })];
    client.workspaces = [workspace("1", "proj", "/home/u/proj", [uuid("1")])];
    renderList("/dashboard/home", { open: false });

    expect(screen.queryByLabelText("Running")).toBeNull();
  });
});
