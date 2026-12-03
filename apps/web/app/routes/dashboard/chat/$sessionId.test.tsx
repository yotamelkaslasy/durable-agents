import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type {
  ApprovalRequestView,
  JobView,
  SessionQueueItemView,
  SessionSummary,
  PermissionView,
  PlanReviewView,
  QuestionView,
  SessionView,
  TodoItemView,
} from "@durable-agents/contracts";

import {
  attachmentsUnsupportedNotice,
  COMPACT_USAGE_TEXT,
  PLAN_USAGE_TEXT,
  refuseUnknownCommand,
  useComposerDraftsStore,
  useComposerHistoryStore,
  useComposerOutboxStore,
  useComposerParkedStore,
} from "@durable-agents/client-chat";
import { ChatSessionPage } from "./$sessionId.tsx";

const SESSION_ID = "session-00000000-0000-4000-8000-000000000042";
/** A well-formed UUID the directory does not list: the page's missing state. */
const UNKNOWN_SESSION_ID = "session-00000000-0000-4000-8000-0000000000ff";
/** A second directory session the navigation test opens while an earlier page is in flight. */
const OTHER_SESSION_ID = "session-00000000-0000-4000-8000-000000000043";
/** The send journal's key for the open session. */
const OUTBOX_KEY = `da.chat.outbox.${SESSION_ID}`;
const DRAFT_KEY = `da.chat.draft.${SESSION_ID}`;

type Recorded = { readonly method: string; readonly args: Record<string, unknown> };

/**
 * The transport seam: the route calls `callSession(id, (session, ctx) => session.x(...))`,
 * and this fake runs the caller's own closure against a session object that records the
 * method and its arguments. It mirrors the real `callSession`'s contract — a method that
 * throws becomes `{ status: "failed", cause }` — so the route's refusal paths run.
 */
const fake = vi.hoisted(() => {
  const state: {
    calls: { method: string; args: Record<string, unknown> }[];
    submitFailure: Error | null;
    /** An abort refusal a test asks the fake host to answer with. */
    abortFailure: Error | null;
    /** Returns `skipped` without running the closure: the page has no connected link. */
    callSkipped: boolean;
    /** The submission counter: each accepted send answers with its own submission id. */
    submitCount: number;
    /** Holds a submit open, so a test can look at the page while the wire call is in flight. */
    submitGate: Promise<void> | null;
    /** The submit answer the fake host returns: `queued` is the busy-run admission. */
    submitStatus: "done" | "queued";
    /** A queue mutation refusal a test asks the fake host to answer with. */
    updateQueueFailure: Error | null;
    compactFailure: Error | null;
    decisionFailure: Error | null;
    /** The earlier-page refusal a test asks the fake client to answer with. */
    loadEarlierFailure: Error | null;
    /** Holds an earlier-page call open, so a test can act while it is in flight. */
    loadEarlierGate: Promise<void> | null;
    generation: string;
    runtimeReady: boolean;
    recoveredPage: {
      items: { id: string; text: string; attachmentCount: number; source: string }[];
      total: number;
      nextCursor?: string;
    };
    recoveredFailure: Error | null;
    /** The frame the mocked `view.subscribe` delivers, when a test asks for one. */
    view: unknown;
    /** The open feed's listener while the route holds one: a later frame goes through it. */
    push: ((value: unknown) => void) | null;
    /** The last chrome value the route published, so the page's own action paths are callable. */
    published: unknown;
    /** The session list the page reads: a test may clear it to exercise the missing state. */
    sessions: SessionSummary[];
    listed: boolean;
    /** The catalog the mock's `loadSkills` answers; a test seeds the composer's rows here. */
    skills: { name: string; description: string; modelInvocable: boolean }[];
    /** The definition the mock's `loadSkillContent` answers; undefined is the host's miss. */
    skillContent:
      | {
          name: string;
          description: string;
          whenToUse?: string;
          path?: string;
          content: string;
        }
      | undefined;
    /** Refusals the skill reads answer with when a test wants the failure branches. */
    loadSkillsFailure: Error | null;
    loadSkillContentFailure: Error | null;
    /** The @ menu's host answer: ranked path-only candidates from `fileReferences`. */
    fileReferences: { path: string; kind: "file" | "directory" }[];
    /** The @ menu's refusal: a failing host read renders the footer's error copy. */
    fileReferencesFailure: Error | null;
    /** The @ menu's session rows: ranked metadata from `sessionReferences`. */
    sessionReferences: {
      sessionId: string;
      label: string;
      displayTitle?: string;
      cwd?: string;
      sameWorkspace: boolean;
      directSubagent: boolean;
      updatedAt?: number;
      createdAt: number;
    }[];
    /** The session read's refusal: both reads failing is the menu's error footer. */
    sessionReferencesFailure: Error | null;
  } = {
    calls: [],
    listed: true,
    submitFailure: null,
    abortFailure: null,
    callSkipped: false,
    submitCount: 0,
    submitGate: null,
    submitStatus: "done",
    updateQueueFailure: null,
    compactFailure: null,
    decisionFailure: null,
    loadEarlierFailure: null,
    loadEarlierGate: null,
    generation: "generation-1",
    runtimeReady: true,
    recoveredPage: { items: [], total: 0 },
    recoveredFailure: null,
    view: null,
    push: null,
    published: null,
    skills: [],
    skillContent: undefined,
    loadSkillsFailure: null,
    loadSkillContentFailure: null,
    fileReferences: [],
    fileReferencesFailure: null,
    sessionReferences: [],
    sessionReferencesFailure: null,
    sessions: [
      { id: "session-00000000-0000-4000-8000-000000000042", role: "session", createdAt: 0 },
    ],
  };
  return { state };
});

/** The panel's own toast carrier: assert the sentence the product passes, not sonner's chrome. */
const sonner = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { error: sonner.error, success: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
}));

vi.mock("../../../client.tsx", () => {
  // One link identity for the page's lifetime, as `ClientProvider` holds it in state. The
  // history-load guard reads a new link object as a reconnect, so a fake that minted one per
  // render would retire every in-flight earlier page.
  const link = {
    // The client's own earlier-page wrapper: it owns the session handle, so the page
    // calls it directly instead of going through `callSession`.
    loadEarlier: async (sessionId: string) => {
      fake.state.calls.push({ method: "loadEarlier", args: { sessionId } });
      if (fake.state.loadEarlierGate !== null) await fake.state.loadEarlierGate;
      const failure = fake.state.loadEarlierFailure;
      if (failure !== null) return { status: "failed", cause: failure };
      return { status: "ok", value: { hasMoreEarlier: true } };
    },
    // The app-owned skill hook's two reads: the wire wrappers own the session handle, so
    // the page calls them directly like `loadEarlier`.
    loadSkills: async (sessionId: string) => {
      fake.state.calls.push({ method: "loadSkills", args: { sessionId } });
      const failure = fake.state.loadSkillsFailure;
      if (failure !== null) return { status: "failed", cause: failure };
      return { status: "ok", value: fake.state.skills };
    },
    loadSkillContent: async (sessionId: string, name: string) => {
      fake.state.calls.push({ method: "loadSkillContent", args: { sessionId, name } });
      const failure = fake.state.loadSkillContentFailure;
      if (failure !== null) return { status: "failed", cause: failure };
      return { status: "ok", value: fake.state.skillContent };
    },
    // The @ menu's two host reads: path-only candidates and session candidates.
    loadFileReferences: async (sessionId: string, query: string) => {
      fake.state.calls.push({ method: "loadFileReferences", args: { sessionId, query } });
      const failure = fake.state.fileReferencesFailure;
      if (failure !== null) return { status: "failed", cause: failure };
      return { status: "ok", value: fake.state.fileReferences };
    },
    loadSessionReferences: async (sessionId: string, query: string) => {
      fake.state.calls.push({ method: "loadSessionReferences", args: { sessionId, query } });
      const failure = fake.state.sessionReferencesFailure;
      if (failure !== null) return { status: "failed", cause: failure };
      return { status: "ok", value: fake.state.sessionReferences };
    },
    recoveredInputsPage: async (sessionId: string, cursor?: string) => {
      fake.state.calls.push({ method: "recoveredInputsPage", args: { sessionId, cursor } });
      return fake.state.recoveredFailure === null
        ? { status: "ok", value: fake.state.recoveredPage }
        : { status: "failed", cause: fake.state.recoveredFailure };
    },
    resubmitRecoveredInput: async (sessionId: string, id: string) => {
      fake.state.calls.push({ method: "resubmitRecoveredInput", args: { sessionId, id } });
      return fake.state.recoveredFailure === null
        ? { status: "ok", value: { submissionId: "recovery-submission", status: "queued" } }
        : { status: "failed", cause: fake.state.recoveredFailure };
    },
    subscribeSessionView: (_sessionId: string, listener: (value: unknown) => void) => {
      // The host's open feed: the frame a test asked for is delivered the way a live
      // one would be, so the route's own `setView` path runs — and a frame a later
      // `showView` produces goes through the same live listener.
      fake.state.push = listener;
      const frame = fake.state.view;
      if (frame !== null) listener(frame);
      return () => {
        if (fake.state.push === listener) fake.state.push = null;
      };
    },
  };
  return {
    useClient: () => ({
      link,
      sessions: fake.state.sessions,
      listed: fake.state.listed,
      generation: fake.state.generation,
      runtimeReady: fake.state.runtimeReady,
      error: null,
      loadModels: async () => [],
      callSession: async (
        _sessionId: string,
        run: (session: Record<string, unknown>, ctx: unknown) => Promise<unknown>,
      ) => {
        if (fake.state.callSkipped) return { status: "skipped" };
        const record = (method: string, args: Record<string, unknown>) => {
          fake.state.calls.push({ method, args });
          if (fake.state.decisionFailure !== null) throw fake.state.decisionFailure;
        };
        const session = {
          submit: async (args: Record<string, unknown>) => {
            fake.state.calls.push({ method: "submit", args });
            if (fake.state.submitGate !== null) await fake.state.submitGate;
            if (fake.state.submitFailure !== null) throw fake.state.submitFailure;
            fake.state.submitCount += 1;
            return {
              submissionId: `submission-${fake.state.submitCount}`,
              status: fake.state.submitStatus,
            };
          },
          // The queue dock's one write; a test may refuse it to exercise the failure copy.
          updateQueue: async (args: Record<string, unknown>) => {
            fake.state.calls.push({ method: "updateQueue", args });
            if (fake.state.updateQueueFailure !== null) throw fake.state.updateQueueFailure;
            return {};
          },
          compact: async (args: Record<string, unknown>) => {
            fake.state.calls.push({ method: "compact", args });
            if (fake.state.compactFailure !== null) throw fake.state.compactFailure;
            return { taskId: "7" };
          },
          abort: async (args: Record<string, unknown>) => {
            record("abort", args);
            if (fake.state.abortFailure !== null) throw fake.state.abortFailure;
            return {};
          },
          // The header popover's two writing paths: the stop is a unary answer, the output
          // read is the host's non-consuming retained window.
          cancelJob: async (args: Record<string, unknown>) => {
            record("cancelJob", args);
            return {};
          },
          jobOutput: async (args: Record<string, unknown>) => {
            record("jobOutput", args);
            return { text: "retained output", lossy: true };
          },
          // The rail's completion reminder: the route acknowledges it on open and never
          // renders the call, so the fake only records it.
          acknowledgeRun: async () => {
            record("acknowledgeRun", {});
            return {};
          },
          setThinking: async () => ({}),
          setModel: async () => ({}),
          workspaceTree: async () => ({ entries: [], total: 0, truncated: false }),
          // The W6/W7 commands. Each only hands its answer over; the host's tool task
          // owns the follow-up writes, so the fake resolves with the wire's empty object.
          setPermission: async (args: Record<string, unknown>) => {
            record("setPermission", args);
            return {};
          },
          // Plan mode is host truth: the command answers with the new mode, and the fake
          // echoes the flag the route asked for.
          setPlanMode: async (args: Record<string, unknown>) => {
            record("setPlanMode", args);
            return { enabled: args["enabled"] === true };
          },
          // Goal truth is the host's: the command answers with its rendered copy and the
          // mutated goal arrives on the session view. The fake records the input only.
          goalCommand: async (args: Record<string, unknown>) => {
            record("goalCommand", args);
            return { ok: true, text: "Goal created" };
          },
          approve: async (args: Record<string, unknown>) => {
            record("approve", args);
            return {};
          },
          deny: async (args: Record<string, unknown>) => {
            record("deny", args);
            return {};
          },
          reviewPlan: async (args: Record<string, unknown>) => {
            record("reviewPlan", args);
            return {};
          },
          answerQuestion: async (args: Record<string, unknown>) => {
            record("answerQuestion", args);
            return {};
          },
        };
        try {
          return { status: "ok", value: await run(session, {}) };
        } catch (cause) {
          return { status: "failed", cause };
        }
      },
    }),
  };
});

vi.mock("../../../features/ai/ui/session-chrome.tsx", () => {
  // One stable pair, as the provider hands out: the route's publish effect and its cleanup
  // depend on these identities, so a fresh object per render would defeat the dedupe.
  const chromeState = {
    chrome: null,
    setChrome: (value: unknown) => {
      fake.state.published = value;
    },
  };
  return { useSessionChrome: () => chromeState };
});

function renderRoute(id: string = SESSION_ID) {
  return render(
    <MemoryRouter initialEntries={[`/dashboard/chat/${id}`]}>
      <Routes>
        <Route path="/dashboard/chat/:sessionId" element={<ChatSessionPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const messageBox = (): HTMLTextAreaElement =>
  screen.getByLabelText("Message") as HTMLTextAreaElement;

// The same control sends while idle and queues while a run is live; the reference names
// the queueing mode on it (its input.send.queue copy).
const sendButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: /^(Send|Queue) message$/ }) as HTMLButtonElement;

const callsOf = (method: string): Recorded[] =>
  fake.state.calls.filter((call) => call.method === method);

const PERMISSION: PermissionView = {
  preset: "auto",
  presets: [
    { key: "read-only", label: "Read-only", description: "Reads only." },
    { key: "ask", label: "Ask", description: "Mutating calls wait for approval." },
    { key: "auto", label: "Auto", description: "Every installed tool runs." },
  ],
  source: "default",
};

const APPROVAL: ApprovalRequestView = {
  id: "apv-1",
  toolName: "bash",
  callId: "call-1",
  summary: "Run: pnpm test",
  createdAt: 1_760_000_000_000,
};

const PLAN_REVIEW: PlanReviewView = {
  id: "pln-1",
  markdown: "# Ship the composer seat\n\nIts first paragraph.",
  status: "pending",
};

const QUESTION: QuestionView = {
  id: "qst-1",
  prompt: "Which surface should take the seat?",
  options: [
    { id: "opt-1", label: "Plan review" },
    { id: "opt-2", label: "Approval" },
  ],
  multiple: false,
  ownAnswer: true,
  index: 1,
  total: 1,
};

/** A loaded session frame, so the route's own subscription path hands the view to the panel. */
const SESSION_VIEW: SessionView = {
  sessionId: SESSION_ID,
  entries: [{ id: "u", kind: "pi.user", text: "hello" }],
  running: false,
  usage: null,
  model: { provider: "mock", modelId: "mock-1", name: "Mock", contextWindow: 128_000 },
  thinkingLevel: "off",
  thinkingLevels: ["off"],
  blank: false,
};

function showView(patch: Partial<SessionView> = {}): void {
  fake.state.view = { ...SESSION_VIEW, ...patch } as SessionView;
  // A test that calls this after mount drives the route's live subscription, exactly
  // like a host frame settling a pending decision; before mount it seeds the frame the
  // subscription delivers.
  fake.state.push?.(fake.state.view);
}

/** The interrupted frame a waiting decision arrives on: the run is live and stored as interrupted. */
function waitingView(patch: Partial<SessionView>): void {
  showView({ running: true, runStatus: "interrupted", ...patch });
}

/** A roster row: `origin` is a required wire fact even though the popover never prints it. */
const RUNNING_JOB: JobView = {
  id: "job-1",
  kind: "shell",
  label: "pnpm verify",
  origin: "background",
  status: "running",
  startedAt: 1_000,
  output: { total: 12, earliest: 0 },
};

/** The page's two job action paths, as published on the live chrome. */
type PublishedJobChrome = {
  onStopJob: (jobId: string) => Promise<boolean>;
  onReadJobOutput: (jobId: string) => Promise<{ text: string; lossy: boolean }>;
};

/** The chrome the route published for the open session, once its publish effect has run. */
async function publishedJobChrome(): Promise<PublishedJobChrome> {
  await waitFor(() => expect(fake.state.published).not.toBeNull());
  return fake.state.published as PublishedJobChrome;
}

/** React's own `input` event: the textarea's `onChange` and the menu's native listener both hear it. */
function typeDraft(text: string): void {
  fireEvent.input(messageBox(), { target: { value: text } });
}

/** One click through the submit button, with the route's async send settled inside `act`. */
async function send(): Promise<void> {
  await act(async () => {
    fireEvent.click(sendButton());
  });
}

/** The panel's hidden picker, driven the way its own change handler reads it. */
function attachFile(container: HTMLElement, file: File): void {
  const input = container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("the composer has no file input");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

async function attachTextFile(container: HTMLElement, name: string, body: string): Promise<void> {
  attachFile(container, new File([body], name, { type: "text/plain" }));
  await waitFor(() => expect(screen.getByLabelText(`Remove ${name}`)).toBeTruthy());
}

beforeEach(() => {
  fake.state.calls.length = 0;
  fake.state.listed = true;
  fake.state.submitFailure = null;
  fake.state.abortFailure = null;
  fake.state.callSkipped = false;
  fake.state.submitCount = 0;
  fake.state.submitGate = null;
  fake.state.submitStatus = "done";
  fake.state.updateQueueFailure = null;
  fake.state.compactFailure = null;
  fake.state.decisionFailure = null;
  fake.state.loadEarlierFailure = null;
  fake.state.loadEarlierGate = null;
  fake.state.generation = "generation-1";
  fake.state.runtimeReady = true;
  fake.state.recoveredPage = { items: [], total: 0 };
  fake.state.recoveredFailure = null;
  fake.state.fileReferences = [];
  fake.state.fileReferencesFailure = null;
  fake.state.sessionReferences = [];
  fake.state.sessionReferencesFailure = null;
  // Most cases mount no session frame; the decision cases call `showView` themselves.
  fake.state.view = null;
  fake.state.push = null;
  fake.state.published = null;
  fake.state.sessions = [{ id: SESSION_ID, role: "session", createdAt: 0 }];
  sonner.error.mockClear();
  window.localStorage.clear();
  useComposerDraftsStore.getState().clearAll();
  useComposerOutboxStore.setState({
    pending: Object.create(null) as never,
    failed: Object.create(null) as never,
    hasHydrated: false,
  });
  useComposerParkedStore.setState({
    parked: Object.create(null) as never,
    withdrawn: Object.create(null) as never,
  });
  useComposerHistoryStore.setState({
    histories: Object.create(null) as never,
    hasHydrated: false,
  });
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
  // The shared menu scrolls its highlighted row into view; jsdom has no layout.
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the completion acknowledgement", () => {
  it("acknowledges the completed run when the session opens", async () => {
    renderRoute();

    await waitFor(() => expect(callsOf("acknowledgeRun")).toHaveLength(1));
    expect(fake.state.calls).toContainEqual({ method: "acknowledgeRun", args: {} });
    // The ack is housekeeping, not conversation: opening the page issues no send.
    expect(callsOf("submit")).toHaveLength(0);
  });
});

/**
 * The address carries the public session UUID, and the chrome keys on the same value:
 * a frame for this session is published under it, and a well-formed UUID the directory
 * does not list renders the missing state instead of a fabricated session.
 */
describe("the session address", () => {
  it("renders a session addressed by its UUID and publishes its chrome under it", async () => {
    renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());
    act(() => {
      showView({ title: "Payments" });
    });

    await waitFor(() => expect((fake.state.published as { id: string }).id).toBe(SESSION_ID));
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("republishes checkout-only view changes and removes the fact after returning to primary", async () => {
    renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());
    const checkout = { path: "/srv/project/.agents/worktrees/manual", branch: "other" };
    act(() => showView({ checkout }));
    await waitFor(() => expect(fake.state.published).toMatchObject({ checkout }));
    const moved = { path: "/srv/project/.agents/worktrees/second", branch: "second" };
    act(() => showView({ checkout: moved }));
    await waitFor(() => expect(fake.state.published).toMatchObject({ checkout: moved }));
    act(() => showView());
    await waitFor(() => expect(fake.state.published).not.toHaveProperty("checkout"));
  });

  it("shows the missing state for a UUID the directory does not list", () => {
    renderRoute(UNKNOWN_SESSION_ID);

    expect(screen.getByRole("alert").textContent).toBe("This session is not in the directory.");
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).disabled).toBe(true);
  });
});

/**
 * The settling pane's own state: while the page holds no first snapshot it states that
 * history is loading instead of painting blank. The page fact is the module singleton
 * identity (`view === empty`), not an empty transcript, so a loaded empty session never
 * draws the line; the first frame is what ends it.
 */
describe("the pending-history line", () => {
  it("paints the page's loading line until the first frame lands", async () => {
    renderRoute();

    // Mounted on the empty singleton: the open is in flight, so the transcript says so.
    expect(screen.getByText("Loading history…")).toBeTruthy();

    await waitFor(() => expect(fake.state.push).not.toBeNull());
    act(() => {
      showView();
    });

    expect(screen.queryByText("Loading history…")).toBeNull();
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("never draws the line for a session whose frame already landed", async () => {
    showView();
    renderRoute();

    await waitFor(() => expect(screen.getByText("hello")).toBeTruthy());
    expect(screen.queryByText("Loading history…")).toBeNull();
  });
});

/**
 * The host's bounded window (C2): `hasMoreEarlier` is the only reason the control
 * exists, and the page holds its busy state until the re-presented frame grows the
 * loaded window, because that frame — not the call's answer — is the older page.
 */
describe("the earlier-page control", () => {
  it("draws the control only when the host's window has earlier entries", async () => {
    showView();
    renderRoute();
    await screen.findByText("hello");
    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();

    act(() => {
      showView({ hasMoreEarlier: true });
    });

    expect(await screen.findByRole("button", { name: "Load earlier" })).toBeTruthy();
  });

  it("loads one earlier page and keeps the busy label until the grown frame lands", async () => {
    showView({ hasMoreEarlier: true });
    renderRoute();
    const control = await screen.findByRole("button", { name: "Load earlier" });

    await act(async () => {
      fireEvent.click(control);
    });

    expect(screen.getByRole("button", { name: "Loading…" })).toBeTruthy();
    expect(callsOf("loadEarlier")).toEqual([
      { method: "loadEarlier", args: { sessionId: SESSION_ID } },
    ]);

    act(() => {
      showView({
        entries: [
          { id: "older-prompt", kind: "pi.user", text: "older prompt" },
          { id: "older-answer", kind: "pi.assistant", text: "older answer" },
          { id: "u", kind: "pi.user", text: "hello" },
        ],
        omittedTurns: 1,
        hasMoreEarlier: false,
      });
    });

    await waitFor(() => expect(screen.queryByRole("button", { name: "Loading…" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();
    expect(screen.getByText("older prompt")).toBeTruthy();
  });

  it("states the host's own refusal on the page's error line", async () => {
    fake.state.loadEarlierFailure = new Error("no earlier page");
    showView({ hasMoreEarlier: true });
    renderRoute();
    const control = await screen.findByRole("button", { name: "Load earlier" });

    await act(async () => {
      fireEvent.click(control);
    });

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("no earlier page"));
    expect(screen.queryByRole("button", { name: "Loading…" })).toBeNull();
  });

  it("drops a history-load failure that lands after the reader opens another session", async () => {
    let releaseEarlier!: () => void;
    fake.state.loadEarlierGate = new Promise<void>((resolve) => {
      releaseEarlier = resolve;
    });
    showView({ hasMoreEarlier: true });
    const router = createMemoryRouter(
      [{ path: "/dashboard/chat/:sessionId", element: <ChatSessionPage /> }],
      { initialEntries: [`/dashboard/chat/${SESSION_ID}`] },
    );
    render(<RouterProvider router={router} />);
    const control = await screen.findByRole("button", { name: "Load earlier" });

    await act(async () => {
      fireEvent.click(control);
    });
    expect(screen.getByRole("button", { name: "Loading…" })).toBeTruthy();

    // The other session is listed and its own feed has no frame yet; the failed call keeps
    // session A's page in flight while the route renders session B.
    fake.state.sessions.push({ id: OTHER_SESSION_ID, role: "session", createdAt: 0 });
    fake.state.view = null;
    fake.state.loadEarlierFailure = new Error("session A refused the earlier page");
    await act(async () => {
      await router.navigate(`/dashboard/chat/${OTHER_SESSION_ID}`);
    });
    expect(screen.queryByRole("button", { name: "Loading…" })).toBeNull();

    await act(async () => {
      releaseEarlier();
    });

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByText(/session A refused the earlier page/)).toBeNull();
  });
});

describe("an ordinary send", () => {
  it("submits the trimmed draft once, with no attachments key, and clears the draft", async () => {
    renderRoute();
    typeDraft("  hello host  ");
    expect(sendButton().disabled).toBe(false);

    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    const args = callsOf("submit")[0]?.args ?? {};
    expect(args["text"]).toBe("hello host");
    expect(typeof args["requestId"]).toBe("string");
    expect(args["clientTimeZone"]).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect("attachments" in args).toBe(false);
    expect(callsOf("compact")).toHaveLength(0);
    expect(messageBox().value).toBe("");
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
});

describe("a send with an attachment", () => {
  it("submits one call whose attachments are the wire shape", async () => {
    const view = renderRoute();
    await attachTextFile(view.container, "notes.txt", "hello world");
    typeDraft("see this");

    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    const args = callsOf("submit")[0]?.args ?? {};
    expect(args["text"]).toBe("see this");
    expect(args["attachments"]).toEqual([{ kind: "text", name: "notes.txt", text: "hello world" }]);
    expect(callsOf("compact")).toHaveLength(0);
    // The rail empties with the draft, not one step later.
    expect(screen.queryByLabelText("Remove notes.txt")).toBeNull();
  });
});

describe("a refused send", () => {
  it("restores the draft text and its attachments and states the failure", async () => {
    fake.state.submitFailure = new Error("the host refused the send");
    const view = renderRoute();
    await attachTextFile(view.container, "notes.txt", "hello world");
    typeDraft("keep me");

    await send();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the send"),
    );
    expect(callsOf("submit")).toHaveLength(1);
    expect(messageBox().value).toBe("keep me");
    expect(screen.getByLabelText("Remove notes.txt")).toBeTruthy();
  });
});

/**
 * The busy-run admission: the host answers `queued` and its own row follows on the view
 * feed. The page echoes the submission until that row arrives, and the dock mutates the
 * host queue through the page's one write.
 */
describe("a queued send", () => {
  it("echoes the admission until the host's queue row arrives, then mutates it", async () => {
    showView({ running: true });
    fake.state.submitStatus = "queued";
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("hello while busy");
    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    const echo = container.querySelector("[data-submission-echo]");
    expect(echo).not.toBeNull();
    expect((echo as HTMLElement).textContent).toContain("hello while busy");
    expect(within(echo as HTMLElement).getByRole("status").textContent).toBe("Sending…");

    // The host re-presents its queue carrying the returned submission id: the host row
    // takes over and the page's echo is gone.
    act(() => {
      showView({
        running: true,
        queue: [{ id: "submission-1", mode: "followUp", text: "hello while busy" }],
      });
    });
    await waitFor(() => expect(container.querySelector("[data-submission-echo]")).toBeNull());
    expect(container.querySelector("[data-queue-dock]")).not.toBeNull();
    expect(screen.getByText("hello while busy")).toBeTruthy();

    // The dock's remove is the page's `session.updateQueue` call.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove queued message" }));
    });
    await waitFor(() => expect(callsOf("updateQueue")).toHaveLength(1));
    expect(callsOf("updateQueue")[0]?.args).toEqual({
      itemId: "submission-1",
      action: { kind: "remove" },
    });
  });

  it("parks the echo Stop withdrew instead of dropping it", async () => {
    showView({ running: true });
    fake.state.submitStatus = "queued";
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("queued line");
    await send();
    await waitFor(() => expect(container.querySelector("[data-submission-echo]")).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });

    await waitFor(() => expect(callsOf("abort")).toHaveLength(1));
    // The host withdrew the queue with the abort, so the "Sending…" echo is gone — and the words
    // it carried are in the paused strip rather than nowhere.
    await waitFor(() => expect(container.querySelector("[data-submission-echo]")).toBeNull());
    expect(container.querySelector("[data-paused-queue]")).not.toBeNull();
    expect(screen.getByText("queued line")).toBeTruthy();
  });

  it("never shows the echo once the run settles without a host row", async () => {
    showView({ running: true });
    fake.state.submitStatus = "queued";
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("settled away");
    await send();
    await waitFor(() => expect(container.querySelector("[data-submission-echo]")).not.toBeNull());

    act(() => {
      showView({ running: false });
    });

    await waitFor(() => expect(container.querySelector("[data-submission-echo]")).toBeNull());
  });

  it("restores the draft when the host refuses the admission", async () => {
    showView({ running: true });
    fake.state.submitFailure = new Error("the host refused the queued send");
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("keep the queued draft");
    await send();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the queued send"),
    );
    expect(messageBox().value).toBe("keep the queued draft");
    expect(container.querySelector("[data-submission-echo]")).toBeNull();
  });

  it("still intercepts a typed command while a run is live", async () => {
    showView({ running: true });
    renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("/compact");
    await send();

    await waitFor(() => expect(callsOf("compact")).toHaveLength(1));
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("states upstream's queue failure copy on the page's error line", async () => {
    showView({ running: true, queue: [{ id: "q1", mode: "steer", text: "queued row" }] });
    fake.state.updateQueueFailure = new Error("queue-item-not-found");
    renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove queued message" }));
    });

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "Removal failed: this message may have already started sending.",
      ),
    );
  });
});

describe("durable stopped inputs", () => {
  const preview = {
    id: "42",
    text: "short preview",
    attachmentCount: 2,
    source: "storage-recovery",
  };

  it("pages explicitly and resubmits only the archive id, never preview text or image bytes", async () => {
    showView({
      recoveredInputs: [preview],
      recoveredInputCount: 2,
      recoveredInputsNextCursor: "older",
    });
    fake.state.recoveredPage = { items: [{ ...preview, id: "41", attachmentCount: 1 }], total: 2 };
    renderRoute();
    expect(await screen.findByText("2 attachments preserved")).toBeTruthy();
    expect(callsOf("resubmitRecoveredInput")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Older stopped inputs" }));
    await waitFor(() => expect(screen.getByText("1 attachment preserved")).toBeTruthy());
    expect(callsOf("recoveredInputsPage")[0]?.args).toEqual({
      sessionId: SESSION_ID,
      cursor: "older",
    });
    fireEvent.click(screen.getByRole("button", { name: "Resubmit stopped input 41" }));
    await waitFor(() => expect(callsOf("resubmitRecoveredInput")).toHaveLength(1));
    expect(callsOf("resubmitRecoveredInput")[0]?.args).toEqual({ sessionId: SESSION_ID, id: "41" });
    expect(screen.getByText("1 attachment preserved")).toBeTruthy();
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("keeps the last view visibly stale and disables recovered actions on runtime loss", async () => {
    showView({ running: true, recoveredInputs: [preview], recoveredInputCount: 1 });
    const route = renderRoute();
    expect(await screen.findByText("short preview")).toBeTruthy();
    fake.state.runtimeReady = false;
    route.rerender(
      <MemoryRouter initialEntries={[`/dashboard/chat/${SESSION_ID}`]}>
        <Routes>
          <Route path="/dashboard/chat/:sessionId" element={<ChatSessionPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("short preview")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("stale");
    expect(
      (screen.getByRole("button", { name: "Resubmit stopped input 42" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(callsOf("resubmitRecoveredInput")).toHaveLength(0);
  });

  it("shows a resubmit refusal without removing the preserved row", async () => {
    showView({ recoveredInputs: [preview], recoveredInputCount: 1 });
    fake.state.recoveredFailure = new Error("archive entry was refused");
    renderRoute();
    fireEvent.click(await screen.findByRole("button", { name: "Resubmit stopped input 42" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("archive entry was refused"),
    );
    expect(screen.getByText("short preview")).toBeTruthy();
  });
});

describe("the /compact command", () => {
  it("runs from the menu and issues no submit", async () => {
    renderRoute();
    typeDraft("/");

    const option = await screen.findByRole("option", { name: /\/compact/ });
    await act(async () => {
      fireEvent.click(option);
    });

    await waitFor(() => expect(callsOf("compact")).toHaveLength(1));
    expect(callsOf("compact")[0]?.args).toEqual({});
    expect(callsOf("submit")).toHaveLength(0);
    // A menu pick clears the composer too, which is the reference's own rule: its e2e
    // `client-commands.spec.ts:36-58` is named for exactly that.
    expect(messageBox().value).toBe("");
  });

  it("runs when typed bare and issues no submit", async () => {
    renderRoute();
    typeDraft("/compact");

    await send();

    await waitFor(() => expect(callsOf("compact")).toHaveLength(1));
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("");
  });

  it("refuses arguments with the usage sentence and calls neither method", async () => {
    renderRoute();
    typeDraft("/compact now");

    await send();

    await waitFor(() => expect(sonner.error).toHaveBeenCalledWith(COMPACT_USAGE_TEXT));
    expect(callsOf("compact")).toHaveLength(0);
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("");
  });
});

/** The typed command and the menu row are the same host write: `session.setPlanMode`. */
describe("the /plan command", () => {
  it("sends /plan on through session.setPlanMode and issues no submit", async () => {
    renderRoute();
    typeDraft("/plan on");

    await send();

    await waitFor(() => expect(callsOf("setPlanMode")).toHaveLength(1));
    expect(callsOf("setPlanMode")[0]?.args).toEqual({ enabled: true });
    expect(callsOf("submit")).toHaveLength(0);
    // The mode states itself through the chip and the host's next frame; no success toast.
    expect(sonner.error).not.toHaveBeenCalled();
    expect(messageBox().value).toBe("");
  });

  it("sends /plan off as the same write with the off payload", async () => {
    renderRoute();
    typeDraft("/plan off");

    await send();

    await waitFor(() => expect(callsOf("setPlanMode")).toHaveLength(1));
    expect(callsOf("setPlanMode")[0]?.args).toEqual({ enabled: false });
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("enters plan mode for a bare /plan and refuses an unknown verb", async () => {
    renderRoute();

    typeDraft("/plan");
    await send();
    await waitFor(() => expect(callsOf("setPlanMode")).toHaveLength(1));
    expect(callsOf("setPlanMode")[0]?.args).toEqual({ enabled: true });
    expect(sonner.error).not.toHaveBeenCalled();

    typeDraft("/plan sideways");
    await send();
    await waitFor(() => expect(sonner.error).toHaveBeenCalledWith(PLAN_USAGE_TEXT));
    expect(callsOf("setPlanMode")).toHaveLength(1);
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("");
  });

  it("runs the picked menu row as enter, not the usage line", async () => {
    renderRoute();

    fireEvent.click(screen.getByRole("button", { name: "Add files or run commands" }));
    const option = await screen.findByRole("option", { name: /\/plan/ });
    await act(async () => {
      fireEvent.click(option);
    });

    await waitFor(() => expect(callsOf("setPlanMode")).toHaveLength(1));
    expect(callsOf("setPlanMode")[0]?.args).toEqual({ enabled: true });
    expect(sonner.error).not.toHaveBeenCalled();
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("");
  });

  it("refuses a command that carries an attachment and keeps the draft", async () => {
    const view = renderRoute();
    await attachTextFile(view.container, "notes.txt", "hello world");
    typeDraft("/compact");

    await send();

    expect(sonner.error).toHaveBeenCalledWith(attachmentsUnsupportedNotice("compact"));
    expect(callsOf("compact")).toHaveLength(0);
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("/compact");
    expect(screen.getByLabelText("Remove notes.txt")).toBeTruthy();

    sonner.error.mockClear();
    typeDraft("/plan on");
    await send();
    expect(sonner.error).toHaveBeenCalledWith(attachmentsUnsupportedNotice("plan"));
    expect(callsOf("setPlanMode")).toHaveLength(0);
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("/plan on");
  });

  it("states a refused host write on the composer's error line, not as a made-up mode", async () => {
    fake.state.decisionFailure = new Error("the host refused the plan-mode write");
    renderRoute();
    typeDraft("/plan on");

    await send();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "the host refused the plan-mode write",
      ),
    );
    expect(callsOf("setPlanMode")).toHaveLength(1);
    // The refusal is the host's sentence on the error line; the command reports no mode.
    expect(sonner.error).not.toHaveBeenCalled();
  });
});

/** The typed `/goal` and the menu row are the same host command: `session.goalCommand`. */
describe("the /goal command", () => {
  it("sends the objective through session.goalCommand and issues no submit", async () => {
    renderRoute();
    typeDraft("/goal ship the release");

    await send();

    await waitFor(() => expect(callsOf("goalCommand")).toHaveLength(1));
    expect(callsOf("goalCommand")[0]?.args).toEqual({ input: "ship the release" });
    expect(callsOf("submit")).toHaveLength(0);
    expect(sonner.error).not.toHaveBeenCalled();
    expect(messageBox().value).toBe("");
  });

  it("sends bare /goal as the show command", async () => {
    renderRoute();
    typeDraft("/goal");

    await send();

    await waitFor(() => expect(callsOf("goalCommand")).toHaveLength(1));
    expect(callsOf("goalCommand")[0]?.args).toEqual({ input: "" });
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("sends the control words through the same command", async () => {
    renderRoute();
    typeDraft("/goal pause");
    await send();
    await waitFor(() => expect(callsOf("goalCommand")).toHaveLength(1));
    expect(callsOf("goalCommand")[0]?.args).toEqual({ input: "pause" });
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("refuses a command that carries an attachment and keeps the draft", async () => {
    const view = renderRoute();
    await attachTextFile(view.container, "notes.txt", "hello world");
    typeDraft("/goal ship it");

    await send();

    expect(sonner.error).toHaveBeenCalledWith(attachmentsUnsupportedNotice("goal"));
    expect(callsOf("goalCommand")).toHaveLength(0);
    expect(callsOf("submit")).toHaveLength(0);
    expect(messageBox().value).toBe("/goal ship it");
  });
});

describe("an unknown slash command", () => {
  it("is refused with the command's sentence, and the draft stays", async () => {
    renderRoute();
    typeDraft("/modle");

    await send();

    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith(refuseUnknownCommand("/modle")?.message),
    );
    expect(callsOf("submit")).toHaveLength(0);
    expect(callsOf("compact")).toHaveLength(0);
    // The draft survives the refusal, so the reader can remove the slash and resend.
    expect(messageBox().value).toBe("/modle");
  });

  it("sends a slash path as ordinary text", async () => {
    renderRoute();
    typeDraft("/etc/hosts is the resolver file");

    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    expect(callsOf("submit")[0]?.args.text).toBe("/etc/hosts is the resolver file");
    expect(sonner.error).not.toHaveBeenCalled();
  });
});

describe("the draft", () => {
  it("is written under da.chat.draft.<sessionId> as it is typed", async () => {
    renderRoute();
    typeDraft("a stored draft");

    await waitFor(() => expect(window.localStorage.getItem(DRAFT_KEY)).not.toBeNull());
    const parsed = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "{}") as {
      text?: unknown;
    };
    expect(parsed.text).toBe("a stored draft");
    expect(callsOf("submit")).toHaveLength(0);
    expect(callsOf("compact")).toHaveLength(0);
  });

  it("is shown again when the page mounts a second time", async () => {
    const first = renderRoute();
    typeDraft("kept across a remount");
    first.unmount();

    renderRoute();

    expect(messageBox().value).toBe("kept across a remount");
  });
});

/**
 * W6/W7: the route is the only place the view's decisions reach the session handle.
 * Each case mounts a waiting (or plain permission) frame through the mocked feed and
 * asserts the exact contract payload the host method receives.
 */
describe("the permission commands", () => {
  it("sends the chosen preset through session.setPermission", async () => {
    showView({ permission: PERMISSION });
    renderRoute();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Permissions: Auto (default). Change permissions",
      }),
    );
    fireEvent.click(await screen.findByRole("radio", { name: /Read-only/ }));

    await waitFor(() => expect(callsOf("setPermission")).toHaveLength(1));
    expect(callsOf("setPermission")[0]?.args).toEqual({ preset: "read-only" });
  });

  it("states a refused permission command on the composer's error line", async () => {
    fake.state.decisionFailure = new Error("the host refused the preset");
    showView({ permission: PERMISSION });
    renderRoute();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Permissions: Auto (default). Change permissions",
      }),
    );
    fireEvent.click(await screen.findByRole("radio", { name: /Read-only/ }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the preset"),
    );
    expect(callsOf("setPermission")).toHaveLength(1);
  });
});

describe("the plan-mode chip", () => {
  it("turns the mode off through session.setPlanMode", async () => {
    showView({ planMode: { enabled: true } });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Turn plan mode off" }));

    await waitFor(() => expect(callsOf("setPlanMode")).toHaveLength(1));
    expect(callsOf("setPlanMode")[0]?.args).toEqual({ enabled: false });
  });

  it("renders no chip while the host wrote no plan mode", async () => {
    showView();
    renderRoute();

    // Absent host data reads as off: the seat is the off switch only, so no chip exists.
    expect(screen.queryByRole("button", { name: "Turn plan mode off" })).toBeNull();
  });

  it("states a refused plan-mode change and leaves the chip where the host put it", async () => {
    fake.state.decisionFailure = new Error("the host refused the plan-mode change");
    showView({ planMode: { enabled: true } });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Turn plan mode off" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "the host refused the plan-mode change",
      ),
    );
    expect(callsOf("setPlanMode")).toHaveLength(1);
    // No local flag moved: the chip still shows the mode the host last wrote.
    expect(screen.getByRole("button", { name: "Turn plan mode off" })).toBeDefined();
  });
});

describe("the approval commands", () => {
  it("approves the seated request id", async () => {
    waitingView({ approval: APPROVAL });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    await waitFor(() => expect(callsOf("approve")).toHaveLength(1));
    expect(callsOf("approve")[0]?.args).toEqual({ requestId: "apv-1" });
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("denies the seated request id", async () => {
    waitingView({ approval: APPROVAL });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));

    await waitFor(() => expect(callsOf("deny")).toHaveLength(1));
    expect(callsOf("deny")[0]?.args).toEqual({ requestId: "apv-1" });
  });

  it("states a refused approval on the composer's error line", async () => {
    fake.state.decisionFailure = new Error("no pending approval: apv-1");
    waitingView({ approval: APPROVAL });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    // The host's own refusal words win over the route's fallback copy.
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("no pending approval: apv-1"),
    );
  });
});

describe("the plan review commands", () => {
  it("approves the review with the contract decision", async () => {
    waitingView({ planReview: PLAN_REVIEW });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Approve plan" }));

    await waitFor(() => expect(callsOf("reviewPlan")).toHaveLength(1));
    expect(callsOf("reviewPlan")[0]?.args).toEqual({ id: "pln-1", decision: "approve" });
  });

  it("denies the review with the contract decision", async () => {
    waitingView({ planReview: PLAN_REVIEW });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Deny plan" }));

    await waitFor(() => expect(callsOf("reviewPlan")).toHaveLength(1));
    expect(callsOf("reviewPlan")[0]?.args).toEqual({ id: "pln-1", decision: "deny" });
  });

  it("sends the reader's words with a denial", async () => {
    waitingView({ planReview: PLAN_REVIEW });
    renderRoute();

    fireEvent.change(await screen.findByLabelText(/Feedback for the model/), {
      target: { value: "Tighten the scope" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Deny plan" }));

    await waitFor(() => expect(callsOf("reviewPlan")).toHaveLength(1));
    expect(callsOf("reviewPlan")[0]?.args).toEqual({
      id: "pln-1",
      decision: "deny",
      feedback: "Tighten the scope",
    });
  });

  it("discusses the review and returns the raw plan to the composer draft", async () => {
    waitingView({ planReview: PLAN_REVIEW });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Discuss" }));

    await waitFor(() => expect(callsOf("reviewPlan")).toHaveLength(1));
    expect(callsOf("reviewPlan")[0]?.args).toEqual({ id: "pln-1", decision: "discuss" });
    // The host has not published the decided review yet, so the takeover still holds
    // the seat; the draft is already in the composer store the input will read.
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(useComposerDraftsStore.getState().drafts[SESSION_ID]?.text).toBe(PLAN_REVIEW.markdown);

    // The host's next frame settles the review: the input row returns with the draft,
    // and focus is restored to it (the takeover unmounted the control the reader had).
    await act(async () => {
      showView({ running: false, planReview: { ...PLAN_REVIEW, status: "approved" } });
    });

    await waitFor(() => expect(messageBox().value).toBe(PLAN_REVIEW.markdown));
    expect(document.activeElement).toBe(messageBox());
  });
});

describe("the question commands", () => {
  it("answers with the host option ids and the reader's own words", async () => {
    waitingView({ question: QUESTION });
    renderRoute();

    fireEvent.click(await screen.findByRole("radio", { name: /Approval/ }));
    fireEvent.change(await screen.findByLabelText("Your own answer (optional)"), {
      target: { value: "the second one, please" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    await waitFor(() => expect(callsOf("answerQuestion")).toHaveLength(1));
    expect(callsOf("answerQuestion")[0]?.args).toEqual({
      id: "qst-1",
      optionIds: ["opt-2"],
      answer: "the second one, please",
    });
  });

  it("skips with no option ids and no answer key", async () => {
    waitingView({ question: QUESTION });
    renderRoute();

    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));

    await waitFor(() => expect(callsOf("answerQuestion")).toHaveLength(1));
    expect(callsOf("answerQuestion")[0]?.args).toEqual({ id: "qst-1", optionIds: [] });
    expect("answer" in (callsOf("answerQuestion")[0]?.args ?? {})).toBe(false);
  });
});

/** The plan dock and the decision takeover ride the composer chain; both are view facts. */
describe("the composer seats and dock", () => {
  it("mounts the session's plan in the composer's 6px stack above the input card", async () => {
    const todos: TodoItemView[] = [
      { content: "Read the reference panel", status: "completed" },
      { content: "Port the dock strip", status: "in_progress" },
    ];
    showView({ todos });
    const { container } = renderRoute();

    await waitFor(() =>
      expect(
        container.querySelector('[data-composer-stack] [aria-label="To-do\'s"]'),
      ).not.toBeNull(),
    );
    expect(screen.getByText("1 completed · 1 in progress")).toBeTruthy();
  });

  it("takes the input row over with the decision card while the approval waits", async () => {
    waitingView({ approval: APPROVAL });
    const { container } = renderRoute();

    await waitFor(() =>
      expect(container.querySelector("[data-composer-seat-card]")).not.toBeNull(),
    );
    const seat = container.querySelector("[data-composer-seat-card]") as Element;
    // The takeover replaces the fallback: no input card and no textarea are mounted.
    expect(container.querySelector("[data-composer-surface]")).toBeNull();
    expect(screen.queryByLabelText("Message")).toBeNull();
    // The card is elected into the composer chain's own slot.
    expect(container.querySelector("[data-composer-stack]")?.contains(seat)).toBe(true);
    expect(container.querySelector("[data-chat-overlay-stack]")).not.toBeNull();
  });
});

/**
 * The header popover's two page-owned paths. The route publishes them on the session chrome and
 * owns the refusal copy; the popover only renders the answer (pending vs the failed hint), so the
 * boolean contract is pinned here.
 */
describe("the header's job action paths", () => {
  it("hands a stop to the host and resolves true when the call completed", async () => {
    showView({ jobs: [RUNNING_JOB] });
    renderRoute();
    const chrome = await publishedJobChrome();

    await expect(chrome.onStopJob("job-1")).resolves.toBe(true);

    expect(callsOf("cancelJob")).toEqual([{ method: "cancelJob", args: { jobId: "job-1" } }]);
  });

  it("resolves false on a refused stop and states the host's words on the error line", async () => {
    showView({ jobs: [RUNNING_JOB] });
    renderRoute();
    const chrome = await publishedJobChrome();
    fake.state.decisionFailure = new Error("the host refused the stop");

    await expect(chrome.onStopJob("job-1")).resolves.toBe(false);

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the stop"),
    );
  });

  it("reads the retained window through the published read path", async () => {
    showView({ jobs: [RUNNING_JOB] });
    renderRoute();
    const chrome = await publishedJobChrome();

    await expect(chrome.onReadJobOutput("job-1")).resolves.toEqual({
      text: "retained output",
      lossy: true,
    });
    expect(callsOf("jobOutput")).toEqual([{ method: "jobOutput", args: { jobId: "job-1" } }]);
  });
});

/**
 * The Phase 2 skills UI through the real page seam: the app-owned catalog read feeds the
 * composer's Skills group, a pick writes the literal `/name ` token, and a bubble chip opens
 * the preview dialog through the app-owned content read. The wire wrappers are faked at the
 * `LocalClient` seam; the entry's `skillNames` is the host-session-view projection fact the
 * contracts schema now carries.
 */
describe("the composer's skills", () => {
  it("lists the session's skills and inserts the literal token on a pick", async () => {
    fake.state.skills = [{ name: "deploy", description: "Ship the build.", modelInvocable: true }];
    renderRoute();
    await waitFor(() => expect(callsOf("loadSkills")).toHaveLength(1));

    typeDraft("/dep");

    const option = await screen.findByRole("option", { name: /\/deploy/ });
    await act(async () => {
      fireEvent.click(option);
    });

    // The plain-text-reference decision: the pick lands the literal token and one space,
    // with no submit and no wire call of its own.
    expect(messageBox().value).toBe("/deploy ");
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("sends a user-only skill's leading token instead of refusing it", async () => {
    fake.state.skills = [
      { name: "egm-review", description: "Review a design.", modelInvocable: false },
    ];
    renderRoute();
    await waitFor(() => expect(callsOf("loadSkills")).toHaveLength(1));

    // Open the menu first so the catalog has painted, then submit the token with its argument.
    typeDraft("/egm");
    await screen.findByRole("option", { name: /\/egm-review/ });
    typeDraft("/egm-review docs/designs/2026-11-13-egm-dispatch-conformance.md");

    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    expect(callsOf("submit")[0]?.args.text).toBe(
      "/egm-review docs/designs/2026-11-13-egm-dispatch-conformance.md",
    );
    expect(sonner.error).not.toHaveBeenCalled();
  });

  it("marks a user-only skill row with the user-only prefix", async () => {
    fake.state.skills = [
      { name: "user-only", description: "User-explicit only.", modelInvocable: false },
    ];
    renderRoute();
    await waitFor(() => expect(callsOf("loadSkills")).toHaveLength(1));

    typeDraft("/user");

    const option = await screen.findByRole("option", { name: /\/user-only/ });
    expect(option.textContent).toContain("user-only · User-explicit only.");
  });

  it("opens the preview dialog from a user bubble's skill chip", async () => {
    fake.state.skills = [{ name: "deploy", description: "Ship the build.", modelInvocable: true }];
    fake.state.skillContent = {
      name: "deploy",
      description: "Ship the build.",
      whenToUse: "Before a release.",
      path: "/skills/deploy/SKILL.md",
      content: "# Deploy\n\nRun the pipeline.",
    };
    showView({
      entries: [{ id: "u", kind: "pi.user", text: "please /deploy now", skillNames: ["deploy"] }],
    });
    renderRoute();

    const chip = await screen.findByRole("button", { name: "/deploy" });
    await act(async () => {
      fireEvent.click(chip);
    });

    await waitFor(() => expect(callsOf("loadSkillContent")).toHaveLength(1));
    expect(callsOf("loadSkillContent")[0]?.args).toEqual({
      sessionId: SESSION_ID,
      name: "deploy",
    });

    // The dialog carries the definition's facts and renders its markdown body.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "/deploy" })).toBeTruthy();
    expect(within(dialog).getByText("Ship the build.")).toBeTruthy();
    expect(within(dialog).getByText("Before a release.")).toBeTruthy();
    expect(within(dialog).getByText("/skills/deploy/SKILL.md")).toBeTruthy();
    expect(within(dialog).getByText("Run the pipeline.")).toBeTruthy();
  });
});

describe("the composer's @ file references", () => {
  it("resolves the menu through the host's fileReferences read", async () => {
    fake.state.fileReferences = [
      { path: "src", kind: "directory" },
      { path: "src/features", kind: "directory" },
    ];
    renderRoute();
    await waitFor(() => expect(messageBox()).toBeTruthy());

    await act(async () => {
      fireEvent.input(messageBox(), { target: { value: "Read @s" } });
    });

    const listbox = await screen.findByRole("listbox", { name: "Suggestions" });
    expect(within(listbox).getByRole("option", { name: /src\// })).toBeTruthy();
    // The page asked the host, not a page-side tree: one read per live query.
    expect(callsOf("loadFileReferences")[0]?.args).toEqual({
      sessionId: SESSION_ID,
      query: "s",
    });
  });

  it("states a failed host read in the menu footer when both reads fail", async () => {
    fake.state.fileReferencesFailure = new Error("file read failed");
    fake.state.sessionReferencesFailure = new Error("session read failed");
    renderRoute();
    await waitFor(() => expect(messageBox()).toBeTruthy());

    await act(async () => {
      fireEvent.input(messageBox(), { target: { value: "Read @s" } });
    });

    expect(await screen.findByText("Workspace files unavailable")).toBeTruthy();
  });

  it("merges files, then direct subagents, then the other sessions", async () => {
    fake.state.fileReferences = [{ path: "src", kind: "directory" }];
    fake.state.sessionReferences = [
      {
        sessionId: "session-other",
        label: "Beta",
        displayTitle: "Beta",
        sameWorkspace: true,
        directSubagent: false,
        createdAt: 1,
      },
      {
        sessionId: "session-child",
        label: "Child",
        displayTitle: "Child",
        sameWorkspace: true,
        directSubagent: true,
        createdAt: 2,
      },
    ];
    renderRoute();
    await waitFor(() => expect(messageBox()).toBeTruthy());

    await act(async () => {
      fireEvent.input(messageBox(), { target: { value: "Read @" } });
    });
    await waitFor(() => expect(screen.queryAllByRole("option").length).toBe(3));

    const labels = screen.getAllByRole("option").map((row) => row.textContent);
    // Upstream's deterministic order, carried by the row's own section: Files, Subagents,
    // Sessions (the menu title is suppressed because the rows carry sections).
    expect(labels[0]).toContain("src/");
    expect(labels[1]).toContain("Child");
    expect(labels[2]).toContain("Beta");
    expect(callsOf("loadSessionReferences")[0]?.args).toEqual({
      sessionId: SESSION_ID,
      query: "",
    });
  });

  it("inserts the @session scheme token on a session pick", async () => {
    fake.state.sessionReferences = [
      {
        sessionId: "session-other",
        label: "Beta",
        displayTitle: "Beta",
        sameWorkspace: true,
        directSubagent: false,
        createdAt: 1,
      },
    ];
    renderRoute();
    await waitFor(() => expect(messageBox()).toBeTruthy());

    await act(async () => {
      fireEvent.input(messageBox(), { target: { value: "Read @" } });
    });
    const row = await screen.findByRole("option", { name: /Beta/ });
    await act(async () => {
      fireEvent.click(row);
    });

    expect((messageBox() as HTMLTextAreaElement).value).toBe("Read @session:session-other ");
  });
});

describe("Stop parks the queue", () => {
  const QUEUED: SessionView["queue"] = [
    { id: "q1", mode: "followUp", text: "first queued" },
    { id: "q2", mode: "followUp", text: "second queued", attachments: 1 },
    { id: "q3", mode: "followUp", text: "third queued" },
  ];

  it("keeps every queued prompt and leaves the host queue empty", async () => {
    showView({ running: true, queue: QUEUED });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });

    await waitFor(() => expect(callsOf("abort")).toHaveLength(1));
    expect(container.querySelector("[data-paused-queue]")).not.toBeNull();
    expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(3);
    expect(screen.getByText("3 messages")).toBeTruthy();
    // The host withdrew them, so nothing is drawn as queued or sending.
    expect(container.querySelector('[aria-label="Remove queued message"]')).toBeNull();
    expect(container.querySelector("[data-submission-echo]")).toBeNull();
  });

  it("resumes all three in order and sends the attachment row's text alone", async () => {
    showView({ running: true, queue: QUEUED });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });
    await waitFor(() => expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(3));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resume paused messages" }));
    });

    await waitFor(() => expect(callsOf("submit")).toHaveLength(3));
    expect(callsOf("submit").map((call) => call.args["text"])).toEqual([
      "first queued",
      "second queued",
      "third queued",
    ]);
    // The wire carries the words only: the row's attachment count is a count, not parts.
    for (const call of callsOf("submit")) expect("attachments" in call.args).toBe(false);
    // Every row was accepted, so the paused strip is gone.
    await waitFor(() => expect(container.querySelector("[data-paused-queue]")).toBeNull());
  });

  it("deletes one parked row without sending it", async () => {
    showView({ running: true, queue: QUEUED });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });
    await waitFor(() => expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(3));

    const deletes = screen.getAllByRole("button", { name: "Delete paused message" });
    await act(async () => {
      fireEvent.click(deletes[1] as HTMLElement);
    });

    expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(2);
    expect(screen.queryByText("second queued")).toBeNull();
    expect(screen.getByText("first queued")).toBeTruthy();
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("leaves the live rows alone when the host refuses the abort", async () => {
    fake.state.abortFailure = new Error("the host refused to stop");
    // One queued row renders directly; several would be folded under the count header.
    showView({ running: true, queue: [QUEUED[0] as SessionQueueItemView] });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused to stop"),
    );
    // Nothing was withdrawn, so nothing is parked and the queue is still the host's.
    expect(container.querySelector("[data-paused-queue]")).toBeNull();
    expect(screen.getByText("first queued")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove queued message" })).toBeTruthy();
  });

  it("parks nothing and keeps the queued row when the page is not connected", async () => {
    fake.state.callSkipped = true;
    // One queued row renders directly; several would be folded under the count header.
    showView({ running: true, queue: [QUEUED[0] as SessionQueueItemView] });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "The page is not connected to the host",
      ),
    );
    // The skipped call never reached the host: its queue is still the host's, not the reader's.
    expect(container.querySelector("[data-paused-queue]")).toBeNull();
    expect(screen.getByText("first queued")).toBeTruthy();
    expect(callsOf("abort")).toHaveLength(0);

    // Reconnect re-presents the same running frame: nothing was parked, so nothing can resend.
    act(() => {
      showView({ running: true, queue: [QUEUED[0] as SessionQueueItemView] });
    });
    expect(container.querySelector("[data-paused-queue]")).toBeNull();
    expect(callsOf("submit")).toHaveLength(0);
  });
});

const WORKTREE_VIEW: Partial<SessionView> = {
  entries: [],
  blank: true,
  permission: PERMISSION,
  git: {
    repository: true,
    workspaceIsRoot: true,
    head: "attached",
    branch: "main",
    changes: [],
    total: 0,
    omitted: 0,
    truncated: false,
  },
};

const worktreeCheckbox = () =>
  screen.getByRole("checkbox", { name: "New worktree" }) as HTMLInputElement;

describe("the new-session worktree hero", () => {
  it("offers the current branch and carries only a checked first-submit intent", async () => {
    showView(WORKTREE_VIEW);
    renderRoute();
    expect(screen.getByText("main")).toBeTruthy();
    expect(worktreeCheckbox().checked).toBe(false);
    fireEvent.click(worktreeCheckbox());
    expect(callsOf("submit")).toHaveLength(0);
    typeDraft("isolate the first turn");
    await send();
    expect(callsOf("submit")[0]?.args["checkout"]).toBe(true);
    act(() =>
      showView({
        ...WORKTREE_VIEW,
        checkout: { path: "/repo/.agents/worktrees/wt-00000000", branch: "wt-00000000" },
      }),
    );
    expect(screen.queryByRole("checkbox", { name: "New worktree" })).toBeNull();
  });
  it("labels a detached HEAD from its state", () => {
    showView({
      ...WORKTREE_VIEW,
      git: { ...WORKTREE_VIEW.git!, head: "detached", branch: "HEAD" },
    });
    renderRoute();
    expect(screen.getByText("Detached HEAD")).toBeTruthy();
    expect(worktreeCheckbox().disabled).toBe(false);
  });
  it.each(["unlisted", "missing row", "subagent"])("does not offer creation for %s", (state) => {
    showView(WORKTREE_VIEW);
    if (state === "unlisted") fake.state.listed = false;
    else if (state === "missing row") fake.state.sessions = [];
    else
      fake.state.sessions = [{ id: SESSION_ID, role: "session", createdAt: 0, origin: "subagent" }];
    renderRoute();
    expect(screen.queryByRole("checkbox", { name: "New worktree" })).toBeNull();
  });
  it.each(["/plan on", "/compact", "/goal"])(
    "keeps checked intent through %s without submitting",
    async (command) => {
      showView(WORKTREE_VIEW);
      renderRoute();
      fireEvent.click(worktreeCheckbox());
      typeDraft(command);
      await send();
      expect(callsOf("submit")).toHaveLength(0);
      expect(worktreeCheckbox().checked).toBe(true);
      typeDraft("now create it");
      await send();
      expect(callsOf("submit")[0]?.args["checkout"]).toBe(true);
    },
  );
  it("keeps a creation refusal's draft and durable failed entry without a live restored notice", async () => {
    const message =
      'Cannot create a worktree: the branch or path "wt-00000000" already exists. Remove it with git worktree remove and git branch -D, or choose another session.';
    fake.state.submitFailure = new Error(message);
    showView(WORKTREE_VIEW);
    renderRoute();
    fireEvent.click(worktreeCheckbox());
    typeDraft("keep these words");
    await send();
    expect(screen.getByRole("alert").textContent).toContain(message);
    expect(messageBox().value).toBe("keep these words");
    expect(useComposerOutboxStore.getState().failed[SESSION_ID]?.text).toBe("keep these words");
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();
    expect(screen.queryByText(/^Not sent — /)).toBeNull();
  });
  it("drops checked intent when Router reuses the page for another ready session", async () => {
    showView(WORKTREE_VIEW);
    fake.state.sessions.push({ id: OTHER_SESSION_ID, role: "session", createdAt: 1 });
    const router = createMemoryRouter(
      [{ path: "/dashboard/chat/:sessionId", element: <ChatSessionPage /> }],
      { initialEntries: [`/dashboard/chat/${SESSION_ID}`] },
    );
    const mounted = render(<RouterProvider router={router} />);
    fireEvent.click(worktreeCheckbox());
    expect(worktreeCheckbox().checked).toBe(true);
    fake.state.view = { ...SESSION_VIEW, ...WORKTREE_VIEW, sessionId: OTHER_SESSION_ID };
    await act(async () => {
      await router.navigate(`/dashboard/chat/${OTHER_SESSION_ID}`);
    });
    expect(worktreeCheckbox().checked).toBe(false);
    typeDraft("ordinary other session");
    await send();
    expect(callsOf("submit")[0]?.args["checkout"]).not.toBe(true);
    mounted.unmount();
    router.dispose();
  });
});

describe("the send journal", () => {
  it("writes the words before the wire call and retires them only on the host receipt", async () => {
    let release: () => void = () => {};
    fake.state.submitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderRoute();
    typeDraft("cut off mid-send");

    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));

    // The wire call is still open and the box is already empty, so the journal ran first — it is
    // the only record of the words between the clear and the send.
    expect(messageBox().value).toBe("");
    expect(useComposerOutboxStore.getState().pending[SESSION_ID]?.text).toBe("cut off mid-send");
    // Dispatch is not admission: the durable copy stays until a view carries its receipt.
    expect(useComposerOutboxStore.getState().pending[SESSION_ID]?.sent).toBe(true);
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();

    await act(async () => {
      release();
    });
    expect(useComposerOutboxStore.getState().pending[SESSION_ID]).toBeDefined();
    const requestId = String(callsOf("submit")[0]?.args["requestId"]);
    act(() => showView({ submission: { requestId, submissionId: "submission-1" } }));
    await waitFor(() =>
      expect(useComposerOutboxStore.getState().pending[SESSION_ID]).toBeUndefined(),
    );
    expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("keeps a refused send's entry and gives the draft back", async () => {
    fake.state.submitFailure = new Error("the host refused the send");
    renderRoute();
    typeDraft("refused words");

    await send();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the send"),
    );
    expect(useComposerOutboxStore.getState().failed[SESSION_ID]?.text).toBe("refused words");
    expect(useComposerOutboxStore.getState().pending[SESSION_ID]).toBeUndefined();
    expect(messageBox().value).toBe("refused words");
    // A failure is not proof the host never admitted: keep its durable receipt holder.
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();
  });

  it("restores an unconfirmed send on open, and sends nothing on its own", async () => {
    window.localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify({ requestId: "req-from-a-dead-page", text: "never reached", at: 1 }),
    );
    renderRoute();

    await waitFor(() => expect(messageBox().value).toBe("never reached"));
    expect(screen.getByText(/^Not sent — /)).toBeTruthy();
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("retries restored words under the same request id without checkout intent", async () => {
    window.localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify({ requestId: "req-from-a-dead-page", text: "never reached", at: 1 }),
    );
    renderRoute();
    await waitFor(() => expect(messageBox().value).toBe("never reached"));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry sending this message" }));
    });

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    expect(callsOf("submit")[0]?.args["text"]).toBe("never reached");
    expect(callsOf("submit")[0]?.args["requestId"]).toBe("req-from-a-dead-page");
    expect(callsOf("submit")[0]?.args["checkout"]).not.toBe(true);
    await waitFor(() => expect(screen.queryByText(/^Not sent — /)).toBeNull());
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();
    act(() =>
      showView({ submission: { requestId: "req-from-a-dead-page", submissionId: "submission-1" } }),
    );
    await waitFor(() => expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull());
  });

  it("keeps a dispatched checkout send across reload until the matching receipt arrives", async () => {
    let release: () => void = () => {};
    fake.state.submitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    showView(WORKTREE_VIEW);
    const first = renderRoute();
    fireEvent.click(worktreeCheckbox());
    typeDraft("reload during creation");
    await send();
    const requestId = String(callsOf("submit")[0]?.args["requestId"]);
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();
    first.unmount();
    useComposerOutboxStore.setState({
      pending: Object.create(null) as never,
      failed: Object.create(null) as never,
      hasHydrated: false,
    });
    fake.state.submitGate = null;
    renderRoute();
    await waitFor(() => expect(messageBox().value).toBe("reload during creation"));
    expect(screen.getByRole("button", { name: "Retry sending this message" })).toBeTruthy();
    expect(worktreeCheckbox().checked).toBe(false);
    act(() =>
      showView({
        ...WORKTREE_VIEW,
        submission: { requestId: "other-send", submissionId: "other" },
      }),
    );
    expect(window.localStorage.getItem(OUTBOX_KEY)).not.toBeNull();
    act(() => showView({ submission: { requestId, submissionId: "submission-1" } }));
    await waitFor(() => expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull());
    expect(messageBox().value).toBe("");
    expect(screen.queryByText(/^Not sent — /)).toBeNull();
    await act(async () => {
      release();
    });
  });

  it("retires a restored entry on the opening receipt frame without leaving its draft", async () => {
    window.localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify({ requestId: "already-admitted", text: "already owned", at: 1, sent: true }),
    );
    showView({ submission: { requestId: "already-admitted", submissionId: "submission-1" } });
    renderRoute();
    await waitFor(() => expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull());
    expect(messageBox().value).toBe("");
    expect(screen.queryByText(/^Not sent — /)).toBeNull();
    expect(callsOf("submit")).toHaveLength(0);
  });

  it("retires a failed call on a late host receipt and clears only its restored words", async () => {
    fake.state.submitFailure = new Error("connection lost after admission");
    renderRoute();
    typeDraft("the admitted words");
    await send();
    const requestId = String(callsOf("submit")[0]?.args["requestId"]);
    expect(messageBox().value).toBe("the admitted words");
    act(() => showView({ submission: { requestId, submissionId: "submission-1" } }));
    await waitFor(() =>
      expect(useComposerOutboxStore.getState().failed[SESSION_ID]).toBeUndefined(),
    );
    expect(messageBox().value).toBe("");
    expect(window.localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("drops the notice on Dismiss and keeps the reader's words in the box", async () => {
    window.localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify({ requestId: "req-from-a-dead-page", text: "never reached", at: 1 }),
    );
    renderRoute();
    await waitFor(() => expect(messageBox().value).toBe("never reached"));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Dismiss the not-sent notice" }));
    });

    expect(screen.queryByText(/^Not sent — /)).toBeNull();
    expect(messageBox().value).toBe("never reached");
  });
});

describe("a send that is still unanswered", () => {
  it("queues the reader's next prompt instead of refusing it", async () => {
    let release: () => void = () => {};
    fake.state.submitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    showView({ running: true });
    renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());

    typeDraft("first");
    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));

    // `submit` answers when the run settles, so the first send can stay open for minutes. The
    // sent entry may be replaced by the next Enter, which belongs to the run's queue.
    typeDraft("second");
    await act(async () => {
      fireEvent.click(sendButton());
    });

    await waitFor(() => expect(callsOf("submit")).toHaveLength(2));
    expect(callsOf("submit").map((call) => call.args["text"])).toEqual(["first", "second"]);
    expect(screen.queryByRole("alert")).toBeNull();
    release();
  });

  it("does not overwrite words the reader typed while it was open", async () => {
    let release: () => void = () => {};
    fake.state.submitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.state.submitFailure = new Error("the host refused the send");
    renderRoute();
    typeDraft("first");
    await act(async () => {
      fireEvent.click(sendButton());
    });
    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));

    typeDraft("second");
    release();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("the host refused the send"),
    );
    // The refusal gives the reader their words back only into the box it emptied.
    expect(messageBox().value).toBe("second");
  });

  it("sends a message whose only content is an attachment", async () => {
    const view = renderRoute();
    await attachTextFile(view.container, "notes.txt", "hello world");
    expect(messageBox().value).toBe("");

    await send();

    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));
    expect(callsOf("submit")[0]?.args["text"]).toBe("");
    expect(callsOf("submit")[0]?.args["attachments"]).toEqual([
      { kind: "text", name: "notes.txt", text: "hello world" },
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Resume and Stop", () => {
  it("stops the walk where the reader halted it", async () => {
    showView({
      running: true,
      queue: [
        { id: "q1", mode: "followUp", text: "first queued" },
        { id: "q2", mode: "followUp", text: "second queued" },
        { id: "q3", mode: "followUp", text: "third queued" },
      ],
    });
    const { container } = renderRoute();
    await waitFor(() => expect(fake.state.push).not.toBeNull());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });
    await waitFor(() => expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(3));

    let release: () => void = () => {};
    fake.state.submitGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resume paused messages" }));
    });
    await waitFor(() => expect(callsOf("submit")).toHaveLength(1));

    // The row in flight answers only when its run settles, so a walk without a halt signal would
    // start a fresh run right after the reader stopped one.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop generating" }));
    });
    await waitFor(() => expect(callsOf("abort")).toHaveLength(2));
    release();

    await waitFor(() => expect(screen.getByRole("button", { name: "Resume paused messages" })));
    expect(callsOf("submit")).toHaveLength(1);
    expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(3);
  });
});
