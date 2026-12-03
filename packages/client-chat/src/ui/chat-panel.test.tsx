import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import type {
  ApprovalRequestView,
  PermissionView,
  PlanReviewView,
  QuestionView,
  SessionModel,
  TodoItemView,
  TranscriptEntry,
} from "@durable-agents/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ConversationProvider, type ConversationTarget } from "@durable-agents/client-conversation";
import { COMPACT_COMMAND } from "../composer/chat-commands.ts";
import { useQuestionDraftsStore } from "../question-drafts-store.ts";
import { CHAT_TARGET } from "../target.tsx";
import { useComposerHistoryStore } from "../composer-history-store.ts";
import { useChatScrollPositionStore } from "../chat-scroll-position-store.ts";
import { ChatPanel } from "./chat-panel.tsx";
import type {
  ChatPanelActions,
  ChatPanelChrome,
  ChatPanelComposer,
  ChatPanelModels,
  ChatPanelPreferences,
  ChatPanelSkills,
  ChatPanelTranscript,
  ChatPanelView,
} from "./chat-panel.types.ts";
import { useChatViewStore } from "@durable-agents/client-store";

/**
 * The panel is the toast's only caller in this file's graph, and a mounted Toaster
 * would add a second `role="status"` region to every assertion below. The spy is the
 * seam: the sentence asserted is the one the panel passes, not one sonner rendered.
 */
const sonner = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("sonner", () => ({
  toast: {
    error: sonner.error,
    success: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn(),
  },
}));

beforeEach(() => {
  // jsdom has no layout, so the trigger menu's scroll-into-view needs the element
  // API it does not implement. The same stub `chat-trigger-menu.test.tsx` installs.
  Element.prototype.scrollIntoView = () => {};
  // The view preference is module state shared by the header strip and the panel;
  // pin it hydrated at the default so each render starts from one known view.
  useChatViewStore.setState({ view: null, hasHydrated: true });
  // The question drafts are module state too: every render starts with no stored or live
  // draft, and a test that wants one seeds storage before it renders.
  window.localStorage.clear();
  useQuestionDraftsStore.getState().clearAll();
});

afterEach(() => {
  sonner.error.mockClear();
  vi.restoreAllMocks();
  useChatViewStore.setState({ view: null, hasHydrated: false });
});

const model: SessionModel = {
  provider: "mock",
  modelId: "mock-1",
  name: "Mock",
  contextWindow: 128000,
};
const userEntry: TranscriptEntry = { id: "u", kind: "pi.user", text: "hello" };
const readTool = {
  id: "read-1",
  name: "read",
  rowState: "ok" as const,
  input: JSON.stringify({ path: "note.txt" }),
  output: "ok",
};
const workedTurn: TranscriptEntry[] = [
  userEntry,
  { id: "a1", kind: "pi.assistant", text: "", thinking: "look at it" },
  { id: "a2", kind: "pi.assistant", text: "", tools: [readTool] },
  { id: "a3", kind: "pi.assistant", text: "the answer" },
];

/**
 * The test seam: each case names the flat facts it cares about, and this helper assembles
 * the panel's grouped contract. The grouped API is exercised by rendering the component, so
 * the cases stay about behavior rather than prop plumbing.
 *
 * The one semantic kept from the flat contract: a case that names no `model` is the blank
 * hero — the helper passes a view whose optional `model` is absent, the panel's
 * "no session record" state.
 */
type PanelFacts = Partial<ChatPanelView> &
  Partial<ChatPanelTranscript> &
  Partial<ChatPanelComposer> &
  Partial<ChatPanelModels> &
  Partial<ChatPanelActions> &
  Partial<ChatPanelSkills> &
  Partial<ChatPanelPreferences> &
  Partial<ChatPanelChrome>;

/**
 * A second target so the panel's switch path is observable without depending on the
 * trajectory package (the app composes the real one). It declares the overlay layout, which
 * is the only thing the panel reads from a target besides its pane.
 */
const TEST_TRAJECTORY_TARGET: ConversationTarget = {
  id: "trajectory",
  label: "Trajectory",
  order: 10,
  layout: "overlay",
  Pane: () => <div data-trajectory-view="" />,
};
const TEST_TARGETS = [CHAT_TARGET, TEST_TRAJECTORY_TARGET];

/** The conversation seat the app layout provides, over the same stored preference. */
function ConversationSeat({ children }: { children: ReactNode }) {
  const view = useChatViewStore((state) => state.view);
  const select = useChatViewStore((state) => state.selectView);
  return (
    <ConversationProvider targets={TEST_TARGETS} selectedId={view} onSelect={select}>
      {children}
    </ConversationProvider>
  );
}

function panel(facts: PanelFacts = {}) {
  const {
    loadingHistory,
    loadingEarlier,
    onLoadEarlier,
    pendingTranscriptSubmit,
    text = "",
    attachments,
    onRemoveAttachment,
    onAddFiles,
    onDraftChange = () => {},
    onSubmit = () => {},
    onStop,
    onCommandPick,
    resolveReferences,
    models,
    modelsError,
    modelsLoading,
    refreshModels,
    onOpenModels,
    onSelectModel,
    onSelectThinking,
    onUpdateQueue,
    onGoalCommand,
    onSelectPermissionPreset,
    onSetPlanMode,
    onApprove,
    onDeny,
    onReviewPlan,
    onDiscussPlan,
    onAnswerQuestion,
    catalog = [],
    onOpenSkill,
    mode,
    collapseTiming,
    foldedReplies,
    error = null,
    disabled = false,
    viewStale,
    heroAccessory,
    placeholder,
    pendingQueue,
    onError,
    model,
    entries = [],
    running = false,
    usage = null,
    sessionId,
    thinkingLevel = "off",
    thinkingLevels = ["off"],
    blank = false,
    ...optionalView
  } = facts;
  const view: ChatPanelView = {
    sessionId,
    entries,
    running,
    usage,
    model,
    thinkingLevel,
    thinkingLevels,
    blank,
    ...optionalView,
  };
  return (
    <ConversationSeat>
      <ChatPanel
        view={view}
        transcript={{
          ...(loadingHistory === undefined ? {} : { loadingHistory }),
          ...(loadingEarlier === undefined ? {} : { loadingEarlier }),
          ...(onLoadEarlier === undefined ? {} : { onLoadEarlier }),
          ...(pendingTranscriptSubmit === undefined ? {} : { pendingTranscriptSubmit }),
        }}
        composer={{
          text,
          ...(attachments === undefined ? {} : { attachments }),
          ...(onRemoveAttachment === undefined ? {} : { onRemoveAttachment }),
          ...(onAddFiles === undefined ? {} : { onAddFiles }),
          onDraftChange,
          onSubmit,
          ...(onStop === undefined ? {} : { onStop }),
          ...(onCommandPick === undefined ? {} : { onCommandPick }),
          ...(resolveReferences === undefined ? {} : { resolveReferences }),
        }}
        models={{
          ...(models === undefined ? {} : { models }),
          ...(modelsError === undefined ? {} : { modelsError }),
          ...(modelsLoading === undefined ? {} : { modelsLoading }),
          ...(refreshModels === undefined ? {} : { refreshModels }),
          ...(onOpenModels === undefined ? {} : { onOpenModels }),
          ...(onSelectModel === undefined ? {} : { onSelectModel }),
          ...(onSelectThinking === undefined ? {} : { onSelectThinking }),
        }}
        actions={{
          ...(onUpdateQueue === undefined ? {} : { onUpdateQueue }),
          ...(onGoalCommand === undefined ? {} : { onGoalCommand }),
          ...(onSelectPermissionPreset === undefined ? {} : { onSelectPermissionPreset }),
          ...(onSetPlanMode === undefined ? {} : { onSetPlanMode }),
          ...(onApprove === undefined ? {} : { onApprove }),
          ...(onDeny === undefined ? {} : { onDeny }),
          ...(onReviewPlan === undefined ? {} : { onReviewPlan }),
          ...(onDiscussPlan === undefined ? {} : { onDiscussPlan }),
          ...(onAnswerQuestion === undefined ? {} : { onAnswerQuestion }),
        }}
        skills={{ catalog, ...(onOpenSkill === undefined ? {} : { onOpenSkill }) }}
        preferences={{
          ...(mode === undefined ? {} : { mode }),
          ...(collapseTiming === undefined ? {} : { collapseTiming }),
          ...(foldedReplies === undefined ? {} : { foldedReplies }),
        }}
        chrome={{
          error,
          disabled,
          ...(viewStale === undefined ? {} : { viewStale }),
          ...(heroAccessory === undefined ? {} : { heroAccessory }),
          ...(placeholder === undefined ? {} : { placeholder }),
          ...(pendingQueue === undefined ? {} : { pendingQueue }),
          ...(onError === undefined ? {} : { onError }),
        }}
      />
    </ConversationSeat>
  );
}

function renderPanel(props: PanelFacts = {}) {
  const view = render(panel(props));
  return {
    ...view,
    phase: () => (view.container.firstElementChild as HTMLElement).dataset.phase,
    layout: () => (view.container.firstElementChild as HTMLElement).dataset.chatLayout,
    rerenderPanel: (next: PanelFacts) => view.rerender(panel({ ...props, ...next })),
  };
}

it("stops a live run on a double Escape", () => {
  const onStop = vi.fn();
  renderPanel({ model, entries: [userEntry], running: true, onStop });

  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.keyDown(window, { key: "Escape" });

  expect(onStop).toHaveBeenCalledTimes(1);
});

it("never forwards Stop, queue writes or approval from a disabled stale panel", () => {
  const onStop = vi.fn();
  const onUpdateQueue = vi.fn(async () => {});
  const onApprove = vi.fn();
  renderPanel({
    model,
    entries: [userEntry],
    running: true,
    disabled: true,
    viewStale: true,
    onStop,
    onUpdateQueue,
    queue: [{ id: "q1", mode: "steer", text: "queued input" }],
    approval: {
      id: "apv1",
      toolName: "bash",
      callId: "call1",
      summary: "Run command",
      createdAt: 1,
    },
    runStatus: "interrupted",
    onApprove,
  });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(onStop).not.toHaveBeenCalled();
  expect(onUpdateQueue).not.toHaveBeenCalled();
  expect(onApprove).not.toHaveBeenCalled();
  expect(screen.queryByText("Working...")).toBeNull();
  expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

it("draws current projected pressure instead of cumulative usage input", () => {
  renderPanel({
    usage: { input: 96_000, output: 12_000, cost: 1, costFromProvider: true },
    contextPressure: {
      pressureTokens: 24_000,
      projectedTokens: 32_000,
      contextWindow: 128_000,
    },
  });

  expect(screen.getByRole("button", { name: "25% of context used" })).toBeTruthy();
});

it("forwards the host's context breakdown to the ring's panel", () => {
  renderPanel({
    contextPressure: {
      projectedTokens: 32_000,
      contextWindow: 128_000,
    },
    contextBreakdown: { systemTokens: 4_000, messageTokens: 28_000 },
  });

  fireEvent.click(screen.getByRole("button", { name: "25% of context used" }));
  const panel = screen.getByRole("dialog", { name: /context used/ });
  expect([...panel.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
    "System prompt",
    "Tool definitions",
    "Messages",
  ]);
});

it("forwards the host's whole-log session statistics to the dock", () => {
  renderPanel({
    sessionStats: {
      turns: 2,
      steps: 6,
      llmMs: 30_000,
      toolMs: 0,
      ttftMs: 0,
      ttftSteps: 0,
      decodeMs: 0,
      decodeTokens: 0,
    },
  });

  const pill = screen.getByRole("button", { name: "Session statistics: 2 turns 6 steps" });
  fireEvent.click(pill);
  const panel = screen.getByRole("dialog", { name: "Session statistics" });
  expect(panel.textContent).toContain("30s");
});

describe("ChatPanel shell phase", () => {
  it("settles until the first snapshot lands: seat mounted, layout undecided", () => {
    const { container, phase, layout } = renderPanel({ model: null, blank: true });

    expect(phase()).toBe("settling");
    // `data-chat-layout="empty"` belongs to the hero alone, never to settling.
    expect(layout()).toBe("session");
    expect(container.querySelector("[data-composer-seat]")).not.toBeNull();
    // `combobox`, not `textbox`: the caret-anchored menu owns the textarea, so the
    // panel adds role="combobox" with aria-expanded/aria-controls (spec 03's one
    // sanctioned deviation from the reference).
    expect(screen.getByRole("combobox", { name: "Message" })).toBeTruthy();
  });

  it("lands on the hero once the snapshot says the session is blank", () => {
    const { container, phase, layout } = renderPanel({ model, blank: true });

    expect(phase()).toBe("hero");
    expect(layout()).toBe("empty");
    expect(container.querySelector("[data-chat-view-host]")).toBeNull();
    expect(screen.getByText("What are we building?")).toBeTruthy();
  });

  it("re-classes the seat from hero to docked instead of remounting it", () => {
    const { container, phase, rerenderPanel } = renderPanel({ model, blank: true });
    const seat = container.querySelector("[data-composer-seat]");
    const field = screen.getByRole("combobox", { name: "Message" });

    // The first message ends blank: the host's marker flips with the entry.
    rerenderPanel({ entries: [userEntry], blank: false });

    expect(phase()).toBe("active");
    expect(container.querySelector("[data-composer-seat]")).toBe(seat);
    expect(screen.getByRole("combobox", { name: "Message" })).toBe(field);
    expect(container.querySelector("[data-chat-view-host]")).not.toBeNull();
  });

  it("treats a seat with no session record at all as the hero", () => {
    const { phase, layout } = renderPanel({ blank: true });

    expect(phase()).toBe("hero");
    expect(layout()).toBe("empty");
  });

  it("stops waiting when the session reports a failure", () => {
    const { phase } = renderPanel({ model: null, blank: true, error: "Could not load" });

    expect(phase()).toBe("hero");
    expect(screen.getByRole("alert").textContent).toContain("Could not load");
  });

  it("runs an already-loaded session as active", () => {
    const { phase, layout } = renderPanel({ model, entries: [userEntry] });

    expect(phase()).toBe("active");
    expect(layout()).toBe("session");
  });
});

/**
 * jsdom ships no `DataTransfer`, and dom-testing-library installs whatever object a
 * drag event is given. This is exactly the shape `ChatDropOverlay` reads: `types` for
 * the `Files` gate, `files` for the intake, and `items` for the entry API that is the
 * only way a dropped directory can be told apart from an empty file.
 */
function transfer({
  files = [new File(["a"], "a.txt")],
  directory = false,
}: { files?: File[]; directory?: boolean } = {}): DataTransfer {
  return {
    types: ["Files"],
    files,
    items: files.map(() => ({
      kind: "file",
      webkitGetAsEntry: () => ({ isDirectory: directory }),
    })),
    dropEffect: "none",
  } as unknown as DataTransfer;
}

function composerSurface(container: HTMLElement): Element {
  const surface = container.querySelector("[data-composer-surface]");
  expect(surface).not.toBeNull();
  return surface as Element;
}

function dropOverlay(): Element | null {
  return document.querySelector("[data-chat-drop-overlay]");
}

/**
 * The settling pane's pending line: the page's open-in-flight fact reaches the
 * transcript only while the phase is `settling`. A loaded session never draws it,
 * because its transcript has nothing left to load (upstream's openState is `loading` only
 * before the first snapshot).
 */
describe("ChatPanel pending-history line", () => {
  it("draws the page's pending line while settling", () => {
    renderPanel({ model: null, blank: true, loadingHistory: true });

    expect(screen.getByText("Loading history…")).toBeTruthy();
  });

  it("draws no pending line without the page's fact", () => {
    renderPanel({ model: null, blank: true });

    expect(screen.queryByText("Loading history…")).toBeNull();
  });

  it("drops the line with the first snapshot, even while the page fact is stale", () => {
    const { rerenderPanel } = renderPanel({ model: null, blank: true, loadingHistory: true });
    expect(screen.getByText("Loading history…")).toBeTruthy();

    rerenderPanel({ model, entries: [userEntry], blank: false });

    expect(screen.queryByText("Loading history…")).toBeNull();
    expect(screen.getByText("hello")).toBeTruthy();
  });
});

describe("ChatPanel composer inputs", () => {
  it("names the in-flight run over the composer, and adds nothing on a drop", () => {
    const onAddFiles = vi.fn();
    const { container } = renderPanel({ model, entries: [userEntry], running: true, onAddFiles });
    const surface = composerSurface(container);
    const payload = transfer();

    fireEvent.dragEnter(surface, { dataTransfer: payload });
    fireEvent.dragOver(surface, { dataTransfer: payload });

    // The overlay's sentence is the refusal the panel hands it, and the limits line it
    // renders beside "Drop files onto the composer" is deliberately absent here.
    expect(dropOverlay()?.textContent).toBe("A run is in flight — wait for it to settle");
    expect(dropOverlay()?.textContent).not.toContain("Up to");

    fireEvent.drop(surface, { dataTransfer: payload });

    expect(onAddFiles).not.toHaveBeenCalled();
    expect(sonner.error).not.toHaveBeenCalled();
    // The drop stands the overlay down, accepted or not.
    expect(dropOverlay()).toBeNull();
  });

  it("shows the drop sentence and the limits line while the composer can accept a drop", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });
    const surface = composerSurface(container);
    const payload = transfer();

    fireEvent.dragEnter(surface, { dataTransfer: payload });
    fireEvent.dragOver(surface, { dataTransfer: payload });

    expect(dropOverlay()?.textContent).toContain("Drop files onto the composer");
    expect(dropOverlay()?.textContent).toContain("Up to");
    // The acceptable drop is the one the browser is told to copy.
    expect(payload.dropEffect).toBe("copy");
  });

  it("refuses a dropped folder with the reference's sentence and calls no intake", () => {
    const onAddFiles = vi.fn();
    const { container } = renderPanel({ model, entries: [userEntry], onAddFiles });
    const surface = composerSurface(container);
    const payload = transfer({ files: [new File([""], "folder")], directory: true });

    fireEvent.drop(surface, { dataTransfer: payload });

    expect(onAddFiles).not.toHaveBeenCalled();
    expect(sonner.error).toHaveBeenCalledTimes(1);
    expect(sonner.error).toHaveBeenCalledWith("Folders can't be attached — drop files instead");
  });

  it("opens the Add menu from the + launcher and reaches the picker through File", () => {
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { container } = renderPanel({ model, entries: [userEntry] });

    const launcher = screen.getByRole("button", { name: "Add files or run commands" });
    expect(launcher.getAttribute("aria-haspopup")).toBe("listbox");
    expect(launcher.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(launcher);

    expect(launcher.getAttribute("aria-expanded")).toBe("true");
    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    expect((input as HTMLInputElement).multiple).toBe(true);
    // The Add section is the heading the `+`'s own row is filed under.
    const listbox = screen.getByRole("listbox", { name: "Suggestions" });
    expect(listbox.textContent).toContain("Add");

    fireEvent.click(screen.getByRole("option", { name: /File/ }));

    // The row's action is the panel's own hidden input, and it is clicked as itself.
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0]).toBe(input);
    expect(launcher.getAttribute("aria-expanded")).toBe("false");
  });

  it("hands a picked /compact to the caller, clears the composer, and does not submit", () => {
    const onCommandPick = vi.fn();
    const onSubmit = vi.fn();
    const onDraftChange = vi.fn();
    renderPanel({ model, entries: [userEntry], onCommandPick, onSubmit, onDraftChange });

    fireEvent.click(screen.getByRole("button", { name: "Add files or run commands" }));
    fireEvent.click(screen.getByRole("option", { name: /\/compact/ }));

    expect(onCommandPick).toHaveBeenCalledWith(COMPACT_COMMAND);
    expect(onSubmit).not.toHaveBeenCalled();
    // A component-dispatched command clears the box, which is the reference's own rule
    // (`dispatchCommand` calls `drafts.setInput('')`; its e2e asserts the empty value).
    expect(onDraftChange).toHaveBeenCalledWith("");
  });
});

/**
 * The one overlay panel the reference mounts immediately above the composer, inside
 * `data-chat-content` (reference `ui/chat-panel.tsx:490-492`): Code Mode's activity.
 * The delivered-files card has moved out of this site to each closing Turn's tail;
 * the describe below pins that seat. The Code Mode component is wired here rather
 * than only in its own suite because the mount site is the fact that can go missing.
 */
describe("ChatPanel overlay panel", () => {
  it("mounts no Code Mode strip while the session has nothing to state", () => {
    const { container } = renderPanel({ entries: [userEntry], model, blank: false });

    expect(screen.queryByLabelText("Code Mode activity")).toBeNull();
    // The panels container itself is the reference's, and stays present and empty.
    expect(container.querySelector("[data-chat-overlay-panels]")).not.toBeNull();
  });

  it("reaches the Code Mode component at the same site, which draws once it has events", () => {
    // The events are the route's job to adapt; given them, the component the panel holds
    // renders them here.
    const { container } = renderPanel({
      entries: [userEntry],
      model,
      blank: false,
      codeModeActivity: [{ callId: "call-1", name: "read", status: "running" }],
    });

    const panels = container.querySelector("[data-chat-overlay-panels]");
    expect(panels).not.toBeNull();
    expect(screen.getByLabelText("Code Mode activity")).toBeTruthy();
    expect(panels?.firstElementChild?.getAttribute("aria-label")).toBe("Code Mode activity");
    // No delivery surface is mounted at the composer overlay any more.
    expect(container.querySelector("[data-chat-deliverables-card]")).toBeNull();
  });

  it("carries no overlay panels in the hero phase, which has no overlay", () => {
    // No `model` key at all is the blank index hero; `model: undefined` is not assignable
    // under `exactOptionalPropertyTypes`.
    const { container } = render(panel({ entries: [], blank: true }));

    expect(container.querySelector("[data-chat-overlay-panels]")).toBeNull();
  });
});

/**
 * The delivered-files card's seat: the closing Turn's tail, after the body and before
 * the assistant action row. The panel test is the mount-site gate; the card's anatomy
 * and the absent state are the card suite's and the message list's.
 */
describe("ChatPanel turn-tail delivery", () => {
  const closingTurn: readonly TranscriptEntry[] = [
    userEntry,
    { id: "a", kind: "pi.assistant", text: "the answer" },
  ];

  it("mounts the card at the closing Turn's tail, not above the composer", () => {
    const { container } = renderPanel({
      entries: closingTurn,
      model,
      blank: false,
      turns: [
        {
          index: 1,
          kind: "human",
          delivered: [{ path: "reports/q3.pdf", description: "Quarterly report" }],
        },
      ],
    });

    const tail = container.querySelector("[data-turn-tail]");
    expect(tail).not.toBeNull();
    expect(tail?.textContent).toContain("q3.pdf");
    expect(tail?.textContent).toContain("Quarterly report");
    // The composer overlay stack holds Code Mode only: the card is not there.
    expect(
      container.querySelector("[data-chat-overlay-panels] [data-chat-deliverables-card]"),
    ).toBeNull();
  });

  it("renders no tail when the closing Turn declared nothing", () => {
    const { container } = renderPanel({
      entries: closingTurn,
      model,
      blank: false,
      turns: [{ index: 1, kind: "human" }],
    });
    expect(container.querySelector("[data-turn-tail]")).toBeNull();
  });
});

/**
 * The Chat/Trajectory view switch. The header strip and the panel read one stored
 * preference; this file locks the panel's half: which pane hosts, that the
 * transcript stays mounted (its scrollport and subscriptions must survive a
 * switch), and that a hero session always reads Chat because it has nothing to
 * leave.
 */
describe("ChatPanel view switch", () => {
  it("hosts the Chat view with only the transcript pane mounted", () => {
    const { container } = renderPanel({ entries: [userEntry], model, blank: false });

    expect(
      container.querySelector("[data-chat-view-host]")?.getAttribute("data-chat-view-host"),
    ).toBe("chat");
    expect(container.querySelector('[data-chat-view-pane="chat"]')).not.toBeNull();
    expect(container.querySelector('[data-chat-view-pane="trajectory"]')).toBeNull();
  });

  it("switches to the trajectory pane and keeps the transcript mounted, hidden and inert", () => {
    useChatViewStore.setState({ view: "trajectory", hasHydrated: true });
    const { container } = renderPanel({ entries: [userEntry], model, blank: false });

    expect(
      container.querySelector("[data-chat-view-host]")?.getAttribute("data-chat-view-host"),
    ).toBe("trajectory");
    const transcript = container.querySelector('[data-chat-view-pane="chat"]');
    expect(transcript?.getAttribute("aria-hidden")).toBe("true");
    expect(transcript?.hasAttribute("inert")).toBe(true);
    expect(container.querySelector("[data-trajectory-view]")).not.toBeNull();
  });

  it("returns to Chat without unmounting the visited trajectory pane", () => {
    useChatViewStore.setState({ view: "trajectory", hasHydrated: true });
    const { container, rerenderPanel } = renderPanel({ entries: [userEntry], model, blank: false });

    act(() => {
      useChatViewStore.setState({ view: "chat" });
    });
    rerenderPanel({});

    expect(
      container.querySelector("[data-chat-view-host]")?.getAttribute("data-chat-view-host"),
    ).toBe("chat");
    const trajectory = container.querySelector('[data-chat-view-pane="trajectory"]');
    expect(trajectory?.getAttribute("aria-hidden")).toBe("true");
    expect(trajectory?.hasAttribute("inert")).toBe(true);
    // The visited pane stays mounted so a second visit does not rebuild the ledger.
    expect(container.querySelector("[data-trajectory-view]")).not.toBeNull();
  });

  it("clears the shared scrollport for the trajectory branch and restores the Chat position", () => {
    const { container } = renderPanel({ entries: [userEntry], model, blank: false });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    // jsdom has no layout: give the port a scrollable box, then move it up as a reader
    // who is no longer pinned to the tail would.
    Object.defineProperty(scroll, "scrollHeight", { value: 900, configurable: true });
    Object.defineProperty(scroll, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(scroll, "scrollTop", {
      value: 100,
      writable: true,
      configurable: true,
    });
    fireEvent.scroll(scroll);
    expect(screen.getByRole("button", { name: "Scroll to latest message" })).toBeTruthy();

    // The trajectory branch reuses this element as its containing box; the Chat offset
    // must not survive into it, or the whole view paints above the viewport.
    act(() => {
      useChatViewStore.setState({ view: "trajectory" });
    });
    expect(scroll.scrollTop).toBe(0);

    // Back in Chat, the reader's place comes back rather than snapping to the tail.
    act(() => {
      useChatViewStore.setState({ view: "chat" });
    });
    expect(scroll.scrollTop).toBe(100);
  });

  it("reads Chat in the hero phase even when the preference is Trajectory", () => {
    useChatViewStore.setState({ view: "trajectory", hasHydrated: true });
    const { container } = render(panel({ entries: [], blank: true }));

    expect(container.querySelector("[data-chat-view-host]")).toBeNull();
  });
});

/**
 * The bounded window's prepend anchor: loading earlier adds rows above the reader, so
 * the one scrollport must be restored by exactly the prepended height — once, on the
 * frame that added the page. jsdom has no layout, so its two facts are stubbed.
 */
describe("ChatPanel earlier-page anchor", () => {
  it("keeps the reader's place when the earlier page is prepended", () => {
    const onLoadEarlier = vi.fn();
    const { container, rerenderPanel } = renderPanel({
      entries: [userEntry],
      model,
      hasMoreEarlier: true,
      onLoadEarlier,
    });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    let scrollHeight = 900;
    Object.defineProperty(scroll, "scrollHeight", {
      configurable: true,
      get: () => scrollHeight,
    });
    Object.defineProperty(scroll, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(scroll, "scrollTop", { value: 120, writable: true, configurable: true });

    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    // The older page lands: 500px of rows are prepended above the reader's place.
    scrollHeight = 1_400;
    rerenderPanel({
      entries: [{ id: "older", kind: "pi.user", text: "older prompt" }, userEntry],
      loadingEarlier: true,
    });

    expect(scroll.scrollTop).toBe(620);
  });
});

/**
 * The pending run's footer: the host's live `running` fact decides whether it
 * mounts, the recorded start (if any) decides whether it clocks, and the durable
 * status names the wait. A stored status alone is never a claim of work.
 */
describe("ChatPanel pending run footer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function runTurns(openedAt?: number) {
    return [{ index: 1, kind: "human" as const, ...(openedAt === undefined ? {} : { openedAt }) }];
  }

  it("clocks the live run from the last turn's openedAt", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const startMs = Date.now() - 65_000;
    renderPanel({
      model,
      entries: [userEntry],
      blank: false,
      running: true,
      runStatus: "running",
      turns: runTurns(startMs),
    });

    expect(screen.getByRole("status").textContent).toContain("Working...");
    expect(screen.getByText(/Working\.\.\. 1:05/)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText(/Working\.\.\. 1:10/)).toBeTruthy();
  });

  it("states the run label-only when no start was recorded, never a fabricated 0:00", () => {
    renderPanel({
      model,
      entries: [userEntry],
      blank: false,
      running: true,
      runStatus: "running",
      turns: runTurns(),
    });

    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Working...");
    expect(status.textContent).not.toContain("0:00");
  });

  it("names the interrupted wait with the same recorded clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const startMs = Date.now() - 65_000;
    renderPanel({
      model,
      entries: [userEntry],
      blank: false,
      running: true,
      runStatus: "interrupted",
      turns: runTurns(startMs),
    });

    expect(screen.getByText(/Waiting for approval 1:05/)).toBeTruthy();
    // The pending footer is one row: the transcript's own fallback never doubles it.
    expect(screen.queryByText(/Working\.\.\./)).toBeNull();
  });

  it("does not mount a footer from a stored status while no run is live", () => {
    renderPanel({
      model,
      entries: [userEntry],
      blank: false,
      running: false,
      runStatus: "running",
      turns: runTurns(Date.now() - 1000),
    });

    expect(screen.queryByRole("status")).toBeNull();
  });
});

/**
 * The run-end marker's own seam: the panel forwards the host's recorded reason into the Chat
 * target's pane facts (the object every target receives), and the transcript states it after
 * its last row. Absent is the normal case and draws nothing.
 */
describe("ChatPanel run end", () => {
  it("forwards the harness's recorded reason to the Chat pane", () => {
    renderPanel({ model, entries: [userEntry], blank: false, runFailure: { reason: "aborted" } });

    expect(screen.getByRole("status").textContent).toBe("Run stopped — aborted");
  });

  it("draws no marker while the host recorded no failure", () => {
    renderPanel({ model, entries: [userEntry], blank: false });

    expect(screen.queryByRole("status")).toBeNull();
  });
});

/**
 * W6/W7 wiring: the panel owns the mount sites, not the facts. A decision field with
 * no producer renders nothing; with one, it reaches the seat above the card, the
 * composer's leading group or its dock strip and hands each answer back to the caller.
 */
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
};

/** The session the panel is mounted for; the answer draft key starts with it. */
const QUESTION_SESSION = "sess-question";
const QUESTION_DRAFTS_KEY = "da.chat.question-drafts.v1";

const TODOS: TodoItemView[] = [
  { content: "Read the reference panel", status: "completed" },
  { content: "Port the dock strip", status: "in_progress" },
];

describe("ChatPanel permission controls", () => {
  it("mounts the permission chip after the +, and no Code chip", () => {
    renderPanel({
      model,
      entries: [userEntry],
      permission: PERMISSION,
      onSelectPermissionPreset: vi.fn(),
    });

    const add = screen.getByRole("button", { name: "Add files or run commands" });
    const chip = screen.getByRole("button", {
      name: "Permissions: Auto (default). Change permissions",
    });
    expect(add.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The reference's Code chip has no local dimension to control: the permission model has
    // no Code Mode preset or dimension, and Code Mode is always installed. Plan mode is off
    // here, so its off-switch chip renders nothing (the host wrote no plan-mode document).
    expect(screen.queryByRole("button", { name: /Code mode/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Plan mode/ })).toBeNull();
  });

  it("mounts the Plan chip after the permission chip and hands its off click to the caller", () => {
    const onSetPlanMode = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      permission: PERMISSION,
      onSelectPermissionPreset: vi.fn(),
      planMode: { enabled: true },
      onSetPlanMode,
    });

    const chip = screen.getByRole("button", {
      name: "Permissions: Auto (default). Change permissions",
    });
    const plan = screen.getByRole("button", { name: "Turn plan mode off" });
    // Reference order: permission -> Plan; the reference's Shell seat has no local control.
    expect(chip.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plan.textContent).toContain("Plan · writes held");

    fireEvent.click(plan);

    expect(onSetPlanMode).toHaveBeenCalledTimes(1);
    expect(onSetPlanMode).toHaveBeenCalledWith(false);
  });

  it("renders no Plan chip while the host says the mode is off", () => {
    renderPanel({
      model,
      entries: [userEntry],
      planMode: { enabled: false },
      onSetPlanMode: vi.fn(),
    });

    expect(screen.queryByRole("button", { name: "Turn plan mode off" })).toBeNull();
  });

  it("renders no Plan chip when the caller holds no command for it", () => {
    renderPanel({
      model,
      entries: [userEntry],
      planMode: { enabled: true },
    });

    // A chip with no handler could not act, so it is not mounted at all.
    expect(screen.queryByRole("button", { name: "Turn plan mode off" })).toBeNull();
  });

  it("renders no permission control for old data with no permission view", () => {
    renderPanel({ model, entries: [userEntry] });

    expect(screen.queryByRole("button", { name: /Change permissions/ })).toBeNull();
  });
});

describe("ChatPanel decision seat", () => {
  it("draws no seat while no decision is pending", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });

    expect(container.querySelector("[data-composer-seat-card]")).toBeNull();
  });

  it("elects the highest-priority card as a takeover that replaces the input row", () => {
    const { container } = renderPanel({
      model,
      entries: [userEntry],
      running: true,
      approval: APPROVAL,
      planReview: PLAN_REVIEW,
      onApprove: vi.fn(),
      onDeny: vi.fn(),
      onReviewPlan: vi.fn(),
      onDiscussPlan: vi.fn(),
    });

    const seat = container.querySelector("[data-composer-seat-card]");
    expect(seat?.getAttribute("data-seat-kind")).toBe("plan-review");
    expect(screen.getByLabelText("Plan review")).toBeTruthy();
    expect(screen.queryByText("Needs approval")).toBeNull();
    // The takeover chain replaces the fallback (upstream `renderSlotChain`): the input row
    // and the plan dock are gone while the decision is pending…
    expect(container.querySelector("[data-composer-surface]")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    // …and the card is elected into the same chain slot the input row would take.
    const stack = container.querySelector("[data-composer-stack]");
    expect(stack?.querySelector("[data-composer-seat-card]")).toBe(seat);
  });

  it("hands an approval decision back with the host request id", () => {
    const onApprove = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      approval: APPROVAL,
      onApprove,
      onDeny: vi.fn(),
    });

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    expect(onApprove).toHaveBeenCalledWith("apv-1");
  });

  it("hands a plan review decision and the discussion text back", async () => {
    const onReviewPlan = vi.fn();
    const onDiscussPlan = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      planReview: PLAN_REVIEW,
      onReviewPlan,
      onDiscussPlan,
    });

    fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "approve");

    // The decision locks the others until its command settles.
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    expect(onDiscussPlan).toHaveBeenCalledWith("pln-1", PLAN_REVIEW.markdown);
  });

  it("hands a question answer back with the host option ids", () => {
    const onAnswerQuestion = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      sessionId: QUESTION_SESSION,
      question: QUESTION,
      onAnswerQuestion,
    });

    fireEvent.click(screen.getByRole("radio", { name: /Approval/ }));
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", ["opt-2"], undefined);
  });

  it("restores a saved answer draft before the reader answers", () => {
    window.localStorage.setItem(
      QUESTION_DRAFTS_KEY,
      JSON.stringify({
        [`${QUESTION_SESSION}:${QUESTION.id}`]: { selected: ["opt-2"], own: "", at: 1 },
      }),
    );
    const onAnswerQuestion = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      sessionId: QUESTION_SESSION,
      question: QUESTION,
      onAnswerQuestion,
    });

    expect((screen.getByRole("radio", { name: /Approval/ }) as HTMLInputElement).checked).toBe(
      true,
    );

    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", ["opt-2"], undefined);
  });

  it("keeps the question draft when the panel unmounts and restores it on the next mount", () => {
    const first = renderPanel({
      model,
      entries: [userEntry],
      running: true,
      sessionId: QUESTION_SESSION,
      question: QUESTION,
    });

    fireEvent.click(screen.getByRole("radio", { name: /Approval/ }));
    first.unmount();

    // A panel unmount is navigation, not a resolution: the store and its storage entry stay.
    expect(
      useQuestionDraftsStore.getState().drafts[`${QUESTION_SESSION}:${QUESTION.id}`],
    ).toBeTruthy();

    // Drop the memory copy so the next mount has to restore the draft from storage.
    useQuestionDraftsStore.setState({
      drafts: Object.create(null) as Record<string, never>,
      hasHydrated: false,
    });
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      sessionId: QUESTION_SESSION,
      question: QUESTION,
    });

    expect((screen.getByRole("radio", { name: /Approval/ }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("clears the resolved question's draft so the host cannot replay it", () => {
    const { rerenderPanel } = renderPanel({
      model,
      entries: [userEntry],
      running: true,
      sessionId: QUESTION_SESSION,
      question: QUESTION,
    });

    fireEvent.click(screen.getByRole("radio", { name: /Approval/ }));
    expect(
      useQuestionDraftsStore.getState().drafts[`${QUESTION_SESSION}:${QUESTION.id}`],
    ).toBeTruthy();

    // The host settles the question: the next pending question (or none at all) resolves it.
    rerenderPanel({ question: undefined });

    expect(
      useQuestionDraftsStore.getState().drafts[`${QUESTION_SESSION}:${QUESTION.id}`],
    ).toBeUndefined();
    expect(window.localStorage.getItem(QUESTION_DRAFTS_KEY) ?? "").not.toContain(QUESTION.id);

    // A republished question of the same id starts clean.
    rerenderPanel({ question: QUESTION });
    expect((screen.getByRole("radio", { name: /Approval/ }) as HTMLInputElement).checked).toBe(
      false,
    );
  });
});

describe("ChatPanel composer stack", () => {
  it("mounts the plan dock in the one 6px stack above the input card", () => {
    const { container } = renderPanel({ model, entries: [userEntry], todos: TODOS });

    const stack = container.querySelector("[data-composer-stack]");
    const plan = stack?.querySelector('[aria-label="To-do\'s"]');
    expect(plan).not.toBeNull();
    expect(screen.getByText("1 completed · 1 in progress")).toBeTruthy();
    // The dock comes before the input card, as the reference's composerStack orders it.
    const surface = stack?.querySelector("[data-composer-surface]");
    expect(surface).not.toBeNull();
    expect(
      (plan as Element).compareDocumentPosition(surface as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The readings dock stays under the card, inside the input item, not between
    // stack surfaces.
    const readings = stack?.querySelector("[data-composer-dock]");
    expect(readings).not.toBeNull();
    expect(
      (surface as Element).compareDocumentPosition(readings as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("leaves the stack to the input card when the session has no plan document", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });

    const stack = container.querySelector("[data-composer-stack]");
    expect(stack?.querySelector('[aria-label="To-do\'s"]')).toBeNull();
    expect(stack?.children).toHaveLength(1);
    expect(stack?.querySelector("[data-composer-surface]")).not.toBeNull();
  });

  it("seats the host queue after the plan dock and hands its writes through", async () => {
    const onUpdateQueue = vi.fn(async () => {});
    const { container } = renderPanel({
      model,
      entries: [userEntry],
      todos: TODOS,
      queue: [{ id: "q1", mode: "followUp", text: "queued while busy" }],
      onUpdateQueue,
    });

    const stack = container.querySelector("[data-composer-stack]");
    const dock = stack?.querySelector("[data-queue-dock]");
    expect(dock).not.toBeNull();
    const plan = stack?.querySelector('[aria-label="To-do\'s"]');
    const surface = stack?.querySelector("[data-composer-surface]");
    // The reference's dock order — Todo (0) then Queue (20) — above the input card.
    expect(
      (plan as Element).compareDocumentPosition(dock as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      (dock as Element).compareDocumentPosition(surface as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove queued message" }));
    });
    expect(onUpdateQueue).toHaveBeenCalledExactlyOnceWith("q1", { kind: "remove" });
  });

  it("passes the page's pending echoes and the queue failure line through", async () => {
    const onUpdateQueue = vi.fn(async () => {
      throw new Error("queue-item-not-found");
    });
    const onQueueError = vi.fn();
    renderPanel({
      model,
      entries: [userEntry],
      running: true,
      queue: [{ id: "q1", mode: "steer", text: "queued while busy" }],
      pendingQueue: [{ id: "submission-1", text: "still sending" }],
      onUpdateQueue,
      onError: onQueueError,
    });

    // Two rows collapse under the count header, and the pending echo is still sending.
    const header = screen.getByRole("button", { name: /2 queued messages/ });
    expect(header.querySelector("[role='status']")?.textContent).toBe("Sending…");

    fireEvent.click(screen.getByRole("button", { name: /2 queued messages/ }));
    const hostActions = screen.getAllByRole("button", { name: "Remove queued message" });
    await act(async () => {
      fireEvent.click(hostActions[0] as HTMLButtonElement);
    });
    expect(onQueueError).toHaveBeenCalledExactlyOnceWith(
      "Removal failed: this message may have already started sending.",
    );
  });
});

/**
 * jsdom has no layout and the global setup installs a no-op ResizeObserver, so this
 * suite installs a controllable one. The panel must publish exactly the observed seat
 * `offsetHeight` — never a guess — and must re-publish it when the real height moves
 * (a plan strip expanding, a decision card replacing the input row).
 */
class ControllableResizeObserver {
  static instances: ControllableResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;
  readonly elements = new Set<Element>();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ControllableResizeObserver.instances.push(this);
  }
  observe(element: Element): void {
    this.elements.add(element);
  }
  unobserve(element: Element): void {
    this.elements.delete(element);
  }
  disconnect(): void {
    this.elements.clear();
  }
  emit(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
  /**
   * Fire a size change for one observed element. The scrollport's transcript
   * observer reads the callback's entries to ignore a hidden pane, so an empty
   * callback (the seat observer's shape) is not enough for that path.
   */
  emitFor(element: Element): void {
    const target = [...this.elements].find((candidate) => candidate === element);
    if (target === undefined) throw new Error("the element is not observed");
    const size = { blockSize: 0, inlineSize: 0 };
    const entry = {
      target,
      contentRect: { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 },
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size],
    } as unknown as ResizeObserverEntry;
    this.callback([entry], this as unknown as ResizeObserver);
  }
}

function observedBy(seat: Element): ControllableResizeObserver {
  const observer = ControllableResizeObserver.instances.find((candidate) =>
    candidate.elements.has(seat),
  );
  if (observer === undefined) throw new Error("the seat is not observed");
  return observer;
}

/** Fire a size change for any observed element (the transcript root, not just the seat). */
function triggerResize(element: Element): void {
  const observer = ControllableResizeObserver.instances.find((candidate) =>
    candidate.elements.has(element),
  );
  if (observer === undefined) throw new Error("the element is not observed");
  observer.emitFor(element);
}

function setSeatHeight(seat: HTMLElement, height: number): void {
  Object.defineProperty(seat, "offsetHeight", { value: height, configurable: true });
}

describe("ChatPanel composer seat geometry", () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  beforeEach(() => {
    ControllableResizeObserver.instances = [];
    globalThis.ResizeObserver =
      ControllableResizeObserver as unknown as typeof globalThis.ResizeObserver;
  });
  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it("publishes the measured seat height as --chat-overlay-height and follows its changes", () => {
    const { container, rerenderPanel } = renderPanel({
      model,
      entries: [userEntry],
      todos: TODOS,
    });
    const root = container.firstElementChild as HTMLElement;
    const seat = container.querySelector("[data-composer-seat]") as HTMLElement;
    const observer = observedBy(seat);

    // The published value is the seat's real offsetHeight, not a constant.
    setSeatHeight(seat, 152);
    observer.emit();
    expect(root.style.getPropertyValue("--chat-overlay-height")).toBe("152px");

    // The plan strip expands: the seat is taller, and the published value follows.
    setSeatHeight(seat, 224);
    observer.emit();
    expect(root.style.getPropertyValue("--chat-overlay-height")).toBe("224px");

    // A decision card mounts in the same seat (the takeover) and its height is published.
    rerenderPanel({
      approval: APPROVAL,
      running: true,
      onApprove: vi.fn(),
      onDeny: vi.fn(),
    });
    // Same observed element: the takeover swaps the stack's contents, not the seat.
    expect(container.querySelector("[data-composer-seat]")).toBe(seat);
    setSeatHeight(seat, 336);
    observedBy(seat).emit();
    expect(root.style.getPropertyValue("--chat-overlay-height")).toBe("336px");
  });

  it("puts the transcript and the seat in one scrollport, the seat in flow after the views", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });

    const scroll = container.querySelector("[data-conversation-scroll]");
    const transcript = scroll?.querySelector("[data-chat-view-pane='chat']");
    const seat = scroll?.querySelector("[data-composer-seat]");
    expect(scroll).not.toBeNull();
    expect(transcript).not.toBeNull();
    expect(seat).not.toBeNull();
    // The seat is inside the same scroller as the transcript and follows it: the seat
    // itself is the tail room, so the transcript needs no static bottom padding.
    expect(scroll?.contains(seat as Element)).toBe(true);
    expect(
      (transcript as Element).compareDocumentPosition(seat as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The fade is the seat's own background; no overlay element paints above the
    // scroller (and so none paints over its scrollbar column).
    expect(container.querySelector("[data-chat-overlay-fade]")).toBeNull();
  });

  it("preserves the draft and restores focus to the composer when the decision resolves", () => {
    const { rerenderPanel } = renderPanel({
      model,
      entries: [userEntry],
      running: true,
      text: "half-written message",
      approval: APPROVAL,
      onApprove: vi.fn(),
      onDeny: vi.fn(),
    });

    expect(screen.queryByRole("combobox", { name: "Message" })).toBeNull();

    // The host settles the approval: the input row returns with the route-held draft…
    rerenderPanel({ approval: undefined, running: false });
    const field = screen.getByRole("combobox", { name: "Message" }) as HTMLTextAreaElement;
    expect(field.value).toBe("half-written message");
    // …and focus comes back to the composer the takeover unmounted.
    expect(document.activeElement).toBe(field);
  });
});

/**
 * The transcript root is not the scroller, so its growth cannot move the scroller's
 * own box. The scrollport observes every mounted transcript root and writes the tail
 * in the observer's callback — after layout, before paint — so the new line is never
 * painted below the tail. jsdom has no layout, so the port's three facts are stubbed.
 */
describe("ChatPanel transcript growth follow", () => {
  let originalResizeObserver: typeof globalThis.ResizeObserver;
  beforeEach(() => {
    originalResizeObserver = globalThis.ResizeObserver;
    ControllableResizeObserver.instances = [];
    globalThis.ResizeObserver =
      ControllableResizeObserver as unknown as typeof globalThis.ResizeObserver;
  });
  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  function scrollportStub(
    scroll: HTMLElement,
    init: { scrollHeight: number; clientHeight: number; scrollTop: number },
  ) {
    let height = init.scrollHeight;
    let top = init.scrollTop;
    const writes: number[] = [];
    Object.defineProperty(scroll, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(scroll, "clientHeight", { value: init.clientHeight, configurable: true });
    Object.defineProperty(scroll, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (next: number) => {
        top = next;
        writes.push(next);
      },
    });
    return {
      writes,
      setHeight(next: number): void {
        height = next;
      },
      get top(): number {
        return top;
      },
    };
  }

  it("writes the tail in the growth callback, so the new line paints at the tail", () => {
    const { container, rerenderPanel } = renderPanel({ model, entries: [userEntry] });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    const transcript = container.querySelector("[data-chat-transcript]") as HTMLElement;
    const port = scrollportStub(scroll, { scrollHeight: 900, clientHeight: 300, scrollTop: 0 });

    rerenderPanel({
      entries: [userEntry, { id: "a", kind: "pi.assistant", text: "streamed answer" }],
    });
    // The commit follows the height it measured; the throttled paint comes later.
    expect(port.top).toBe(900);

    port.setHeight(1_200);
    port.writes.length = 0;
    act(() => triggerResize(transcript));
    // No frame to flush: the observer callback is the write. A deferred write would
    // paint the new line below the tail for one frame and snap afterwards.
    expect(port.writes).toEqual([1_200]);

    port.setHeight(1_400);
    act(() => triggerResize(transcript));
    expect(port.writes).toEqual([1_200, 1_400]);
  });

  it("keeps a disclosure's header in place when opening it grows the transcript", () => {
    const { container } = renderPanel({
      model,
      entries: workedTurn,
      mode: "standard",
      running: true,
    });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    const transcript = container.querySelector("[data-chat-transcript]") as HTMLElement;
    const port = scrollportStub(scroll, { scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    const trigger = container.querySelector(
      "[data-chat-process-group] [data-disclosure-row]",
    ) as HTMLElement;
    const header = trigger.closest("[data-disclosure-header]") as HTMLElement;
    const rect = (top: number): DOMRect =>
      ({ x: 0, y: top, top, bottom: top + 24, left: 0, right: 0, width: 0, height: 24 }) as DOMRect;
    const headerRect = vi.spyOn(header, "getBoundingClientRect").mockReturnValue(rect(120));

    fireEvent.click(trigger);
    // The opened body lays out below the header; a tail write would move the header up
    // and lose the reader's place. The anchor restores its original viewport offset.
    headerRect.mockReturnValue(rect(80));
    port.setHeight(1_400);
    act(() => triggerResize(transcript));

    expect(port.writes).toEqual([-40]);
  });

  it("leaves a reader who scrolled up exactly where they were", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    const transcript = container.querySelector("[data-chat-transcript]") as HTMLElement;
    const port = scrollportStub(scroll, { scrollHeight: 900, clientHeight: 300, scrollTop: 0 });

    // 900 - 0 - 300 = 600px from the tail; the pin is off and the jump control shows.
    fireEvent.scroll(scroll);
    expect(screen.getByRole("button", { name: "Scroll to latest message" })).toBeTruthy();

    port.writes.length = 0;
    port.setHeight(1_400);
    act(() => triggerResize(transcript));
    expect(port.writes).toEqual([]);
  });

  it("never writes for a transcript inside a hidden pane", () => {
    const { container } = renderPanel({ model, entries: [userEntry] });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    const transcript = container.querySelector("[data-chat-transcript]") as HTMLElement;
    const port = scrollportStub(scroll, { scrollHeight: 900, clientHeight: 300, scrollTop: 0 });

    act(() => {
      useChatViewStore.setState({ view: "trajectory" });
    });
    expect(transcript.closest('[aria-hidden="true"]')).not.toBeNull();

    // Entering the overlay writes the branch's own offset (0); growth after that is not ours.
    port.writes.length = 0;
    port.setHeight(1_400);
    act(() => triggerResize(transcript));
    expect(port.writes).toEqual([]);
  });

  it("leaves the earlier-page anchor to own a loading commit", () => {
    const onLoadEarlier = vi.fn();
    const { container, rerenderPanel } = renderPanel({
      model,
      entries: [userEntry],
      hasMoreEarlier: true,
      onLoadEarlier,
    });
    const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;
    const port = scrollportStub(scroll, { scrollHeight: 300, clientHeight: 300, scrollTop: 0 });

    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    // The reader is pinned in a short transcript, so the old follow rule would write the
    // tail in the same commit; the earlier-page anchor owns this frame and the height
    // did not change, so no write is the correct outcome.
    port.writes.length = 0;
    rerenderPanel({
      entries: [{ id: "older", kind: "pi.user", text: "older prompt" }, userEntry],
      loadingEarlier: true,
    });
    expect(port.writes).toEqual([]);
  });

  it("stops observing a transcript root that unmounted", () => {
    const { container, rerenderPanel } = renderPanel({ model, entries: [userEntry] });
    const transcript = container.querySelector("[data-chat-transcript]") as HTMLElement;
    expect(
      ControllableResizeObserver.instances.some((observer) => observer.elements.has(transcript)),
    ).toBe(true);

    // Hero mode unmounts the transcript while the scrollport hook stays mounted.
    rerenderPanel({ entries: [], blank: true });
    expect(container.querySelector("[data-chat-transcript]")).toBeNull();
    expect(
      ControllableResizeObserver.instances.some((observer) => observer.elements.has(transcript)),
    ).toBe(false);
  });
});

describe("ChatPanel reading position", () => {
  const SESSION = "session-reading-position";
  const OTHER = "session-reading-position-other";

  /**
   * jsdom has no layout, and the restore reads the scroller's metrics in the commit that mounts the
   * transcript — before a test could stub one element. The prototype carries them for the duration
   * of a case, and the tail write is clamped the way a real scroller clamps it.
   */
  function stubMetrics(init: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
    const metrics = { ...init };
    const proto = HTMLElement.prototype;
    Object.defineProperty(proto, "scrollHeight", {
      configurable: true,
      get() {
        return this instanceof HTMLElement && this.hasAttribute("data-conversation-scroll")
          ? metrics.scrollHeight
          : 0;
      },
    });
    Object.defineProperty(proto, "clientHeight", {
      configurable: true,
      get() {
        return this instanceof HTMLElement && this.hasAttribute("data-conversation-scroll")
          ? metrics.clientHeight
          : 0;
      },
    });
    Object.defineProperty(proto, "scrollTop", {
      configurable: true,
      get: () => metrics.scrollTop,
      set: (next: number) => {
        metrics.scrollTop = Math.max(
          0,
          Math.min(next, metrics.scrollHeight - metrics.clientHeight),
        );
      },
    });
    return {
      metrics,
      get top(): number {
        return metrics.scrollTop;
      },
      restore(): void {
        Reflect.deleteProperty(proto, "scrollHeight");
        Reflect.deleteProperty(proto, "clientHeight");
        Reflect.deleteProperty(proto, "scrollTop");
      },
    };
  }

  function saved(sessionId: string, distance: number): void {
    useChatScrollPositionStore.setState({
      positions: { [sessionId]: { distance, at: 1 } },
      hasHydrated: true,
    });
  }

  beforeEach(() => {
    useChatViewStore.setState({ view: "chat" });
    useChatScrollPositionStore.setState({
      positions: Object.create(null) as never,
      hasHydrated: true,
    });
  });

  it("opens a session at the distance it was left, not at the tail", () => {
    saved(SESSION, 400);
    const port = stubMetrics({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    try {
      renderPanel({ sessionId: SESSION, model, entries: [userEntry] });

      // 900 - 300 - 400: the distance from the tail is what a reader holds, so the tail is what a
      // transcript that grew behind them still keeps.
      expect(port.top).toBe(200);
      expect(screen.getByRole("button", { name: "Scroll to latest message" })).toBeTruthy();
    } finally {
      port.restore();
    }
  });

  it("opens a session left at the tail at the tail", () => {
    saved(SESSION, 0);
    const port = stubMetrics({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    try {
      renderPanel({ sessionId: SESSION, model, entries: [userEntry] });

      expect(port.top).toBe(600);
      expect(screen.queryByRole("button", { name: "Scroll to latest message" })).toBeNull();
    } finally {
      port.restore();
    }
  });

  it("does not carry the previous session's offset into the next one", () => {
    saved(SESSION, 400);
    const port = stubMetrics({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    try {
      const { rerenderPanel } = renderPanel({ sessionId: SESSION, model, entries: [userEntry] });
      expect(port.top).toBe(200);

      // The pin and the offset refs outlive the id: a session with no stored position must open at
      // the tail rather than inherit the one the reader just left.
      rerenderPanel({ sessionId: OTHER, entries: [userEntry] });
      expect(port.top).toBe(600);
      expect(screen.queryByRole("button", { name: "Scroll to latest message" })).toBeNull();
    } finally {
      port.restore();
    }
  });

  it("clamps a distance the transcript no longer holds to its tail", () => {
    saved(SESSION, 5_000);
    const port = stubMetrics({ scrollHeight: 900, clientHeight: 300, scrollTop: 0 });
    try {
      renderPanel({ sessionId: SESSION, model, entries: [userEntry] });

      // The place is gone; the tail is where the reader can still read, and where output arrives.
      expect(port.top).toBe(600);
      expect(screen.queryByRole("button", { name: "Scroll to latest message" })).toBeNull();
    } finally {
      port.restore();
    }
  });

  it("writes the distance a reader left when the page leaves the session", () => {
    const port = stubMetrics({ scrollHeight: 900, clientHeight: 300, scrollTop: 600 });
    try {
      const { container, unmount } = renderPanel({
        sessionId: SESSION,
        model,
        entries: [userEntry],
      });
      const scroll = container.querySelector("[data-conversation-scroll]") as HTMLElement;

      // Scrolled up: 900 - 200 - 300 = 400 from the tail, saved on the way out.
      port.metrics.scrollTop = 200;
      fireEvent.scroll(scroll);
      unmount();

      expect(useChatScrollPositionStore.getState().positions[SESSION]?.distance).toBe(400);
    } finally {
      port.restore();
    }
  });
});

describe("ChatPanel prompt history", () => {
  const SESSION = "session-prompt-history";
  // `combobox`, not `textbox`: the caret-anchored menu owns the field (see the panel's own note).
  const box = (): HTMLTextAreaElement =>
    screen.getByRole("combobox", { name: "Message" }) as HTMLTextAreaElement;

  beforeEach(() => {
    useChatViewStore.setState({ view: "chat" });
    useComposerHistoryStore.setState({
      histories: { [SESSION]: { prompts: ["an earlier prompt"], at: 1 } },
      hasHydrated: true,
    });
  });

  it("recalls a prompt with ArrowUp from the empty composer", () => {
    const onDraftChange = vi.fn();
    renderPanel({ sessionId: SESSION, model, entries: [userEntry], text: "", onDraftChange });

    fireEvent.keyDown(box(), { key: "ArrowUp" });

    expect(onDraftChange).toHaveBeenCalledWith("an earlier prompt");
  });

  it("leaves ArrowUp to the open menu, which owns it while it lists rows", () => {
    const onDraftChange = vi.fn();
    renderPanel({ sessionId: SESSION, model, entries: [userEntry], text: "", onDraftChange });

    fireEvent.click(screen.getByRole("button", { name: "Add files or run commands" }));
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();

    fireEvent.keyDown(box(), { key: "ArrowUp" });

    // The trigger menu's capture listener consumes the key, so the composer never sees it: the
    // history walk must not steal a keystroke that moves a menu highlight.
    expect(onDraftChange).not.toHaveBeenCalled();
  });
});
