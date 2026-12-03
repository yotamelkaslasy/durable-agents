import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useChatTriggerMenu, type ChatTriggerSource } from "../hooks/use-chat-trigger-menu.ts";
import { CHAT_COMMANDS, type ChatCommand } from "../composer/chat-commands.ts";
import { capTriggerGroups, commandGroup } from "../composer/trigger-items.ts";
import type { TriggerGroup, TriggerVerb } from "../composer/trigger-items.ts";
import { ChatTriggerMenu } from "./chat-trigger-menu.tsx";

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no layout, so the menu's scroll-into-view and overflow measure
  // need the two element APIs it does not implement.
  Element.prototype.scrollIntoView = () => {};
});

/** Commands are always looked up by identity or name, never by position: a new entry must not break these. */
function commandById(id: string): ChatCommand {
  const command = CHAT_COMMANDS.find((entry) => entry.id === id);
  if (!command) throw new Error(`the ${id} command must stay registered`);
  return command;
}

/** The composer's composition: one textarea, one keyboard owner, one menu for every source. */
function Composer({
  sources,
  onDismiss = vi.fn(),
}: {
  sources: ChatTriggerSource[];
  onDismiss?: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const menu = useChatTriggerMenu({ textareaRef: inputRef, sources, onDismiss });
  return (
    <div>
      <textarea ref={inputRef} aria-label="composer" defaultValue="" />
      <ChatTriggerMenu {...menu} />
    </div>
  );
}

function slashSources({
  commands = CHAT_COMMANDS,
  onSelect = vi.fn(),
}: { commands?: ChatCommand[]; onSelect?: (command: ChatCommand) => void } = {}): {
  sources: ChatTriggerSource[];
  onSelect: (command: ChatCommand) => void;
} {
  return {
    sources: [
      {
        group: commandGroup(commands),
        active: commands.length > 0,
        onPick: (item) => {
          const command = commands.find((entry) => entry.id === item.id);
          if (command) onSelect(command);
        },
      },
    ],
    onSelect,
  };
}

function renderMenu({ commands = CHAT_COMMANDS, onSelect = vi.fn(), onDismiss = vi.fn() } = {}) {
  const { sources } = slashSources({ commands, onSelect });
  const view = render(<Composer sources={sources} onDismiss={onDismiss} />);
  return {
    ...view,
    onSelect,
    onDismiss,
    textarea: screen.getByLabelText("composer") as HTMLTextAreaElement,
  };
}

function selectedOptions(): HTMLElement[] {
  return screen
    .getAllByRole("option")
    .filter((option) => option.getAttribute("aria-selected") === "true");
}

function presentation(): (string | null)[] {
  return screen.getAllByRole("presentation").map((node) => node.textContent);
}

describe("ChatTriggerMenu slash source", () => {
  it("calls onSelect for a registered command", () => {
    const { onSelect } = renderMenu();
    fireEvent.click(screen.getByRole("option", { name: /\/compact/ }));
    expect(onSelect).toHaveBeenCalledWith(commandById("compact"));
  });

  it("dismisses on Escape and outside click", () => {
    const { onDismiss, textarea } = renderMenu();

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(document.body);
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("selects via keyboard only, scoped to the textarea, whatever the command order", () => {
    const { onSelect, textarea } = renderMenu();
    const compactOption = screen.getByRole("option", { name: /\/compact/ });

    // Bring the highlight to /compact by name, so appending a command cannot move it.
    for (
      let step = 0;
      step < CHAT_COMMANDS.length && compactOption.getAttribute("aria-selected") !== "true";
      step += 1
    ) {
      fireEvent.keyDown(textarea, { key: "ArrowDown" });
    }
    expect(compactOption.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(commandById("compact"));
  });

  it("marks exactly the arrowed-to option aria-selected", () => {
    const { textarea } = renderMenu();
    const compactOption = screen.getByRole("option", { name: /\/compact/ });

    // The first registered command owns the highlight before any arrow key.
    expect(compactOption.getAttribute("aria-selected")).toBe("true");
    expect(selectedOptions()).toHaveLength(1);

    // One press walks to the next registered command, and the list clamps at its end.
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    const planOption = screen.getByRole("option", { name: /\/plan/ });
    expect(planOption.getAttribute("aria-selected")).toBe("true");
    expect(compactOption.getAttribute("aria-selected")).toBe("false");
    expect(selectedOptions()).toHaveLength(1);

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    const goalOption = screen.getByRole("option", { name: /\/goal/ });
    expect(goalOption.getAttribute("aria-selected")).toBe("true");
    expect(planOption.getAttribute("aria-selected")).toBe("false");
    expect(selectedOptions()).toHaveLength(1);

    // The list clamps at its last registered command.
    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    expect(goalOption.getAttribute("aria-selected")).toBe("true");
    expect(selectedOptions()).toHaveLength(1);
  });

  it("does not swallow document-level keys outside the textarea", () => {
    const { onSelect, onDismiss } = renderMenu();
    fireEvent.keyDown(document, { key: "Enter" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

/** The `@` source's shape: a title row and kind-badged rows. */
function referenceSource(): ChatTriggerSource {
  return {
    group: {
      source: "references",
      title: "References",
      status: "ready",
      items: [
        { id: "src", label: "src/", icon: "directory", section: "session" },
        { id: "src/a.ts", label: "a.ts", icon: "file" },
      ],
    },
    active: true,
    onPick: vi.fn(),
  };
}

describe("ChatTriggerMenu contract", () => {
  it("puts the listbox on the scrolling viewport, not the menu shell, and mints one addressable active row", () => {
    const { sources } = slashSources({ onSelect: vi.fn() });
    render(<Composer sources={[...sources, referenceSource()]} />);

    const listbox = screen.getByRole("listbox", { name: "Suggestions" });
    const shell = listbox.closest("[data-trigger-menu]");
    expect(shell).not.toBeNull();
    expect(shell).not.toBe(listbox);

    // The minted id is only worth anything if it addresses the highlighted row,
    // and it can only do that while the mint is unique across every source.
    const activeId = listbox.getAttribute("aria-activedescendant");
    expect(activeId).toBe("dc-trigger-option-slash-0");
    const rowIds = screen.getAllByRole("option").map((row) => row.id);
    expect(new Set(rowIds).size).toBe(rowIds.length);
    const activeRow = document.getElementById(activeId as string);
    expect(activeRow).not.toBeNull();
    expect(activeRow?.getAttribute("aria-selected")).toBe("true");
    expect(selectedOptions()).toHaveLength(1);
  });

  it("owns the keyboard with exactly one keydown listener on the textarea for every source", () => {
    const addEventListener = vi.spyOn(HTMLTextAreaElement.prototype, "addEventListener");
    const { sources } = slashSources({ onSelect: vi.fn() });
    render(<Composer sources={[...sources, referenceSource()]} />);

    const keydowns = addEventListener.mock.calls.filter((call) => call[0] === "keydown");
    expect(keydowns).toHaveLength(1);
    expect(keydowns[0]?.[2]).toMatchObject({ capture: true });
    addEventListener.mockRestore();
  });

  it("settles one pick per key, not one per listener", () => {
    const onPick = vi.fn();
    const { sources } = slashSources({ onSelect: onPick });
    render(<Composer sources={sources} onDismiss={vi.fn()} />);

    fireEvent.keyDown(screen.getByLabelText("composer"), { key: "Enter" });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(commandById("compact"));
  });

  it("drills a drillable row on Tab and settles every other row", () => {
    const onPick = vi.fn<(item: unknown, verb?: TriggerVerb) => void>();
    const drillGroup: TriggerGroup = {
      source: "references",
      status: "ready",
      items: [
        { id: "src", label: "src/", icon: "directory", drill: true },
        { id: "README.md", label: "README.md", icon: "file" },
      ],
    };
    render(
      <Composer sources={[{ group: drillGroup, active: true, onPick }]} onDismiss={vi.fn()} />,
    );
    const textarea = screen.getByLabelText("composer") as HTMLTextAreaElement;

    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]?.[1]).toBe("drill");

    fireEvent.keyDown(textarea, { key: "ArrowDown" });
    fireEvent.keyDown(textarea, { key: "Tab" });
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick.mock.calls[1]?.[1]).toBeUndefined();
  });

  it("refuses to settle a row while a refinement is pending", () => {
    // Upstream's pending-refinement rule: the previous rows stay visible (and highlighted)
    // while the read they belong to is superseded, so Enter/Tab/click must not settle
    // one of them. The pick resumes on the group's next ready state.
    const onPick = vi.fn();
    const pendingGroup: TriggerGroup = {
      source: "references",
      status: "pending",
      items: [
        { id: "src", label: "src/", icon: "directory", drill: true },
        { id: "a.ts", label: "a.ts", icon: "file" },
      ],
      note: "Loading workspace files…",
    };
    render(<Composer sources={[{ group: pendingGroup, active: true, onPick }]} />);
    const textarea = screen.getByLabelText("composer") as HTMLTextAreaElement;

    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.keyDown(textarea, { key: "Tab" });
    fireEvent.click(screen.getAllByRole("option")[1] as HTMLElement);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("leaves on Shift+Tab without settling", () => {
    const onPick = vi.fn();
    const onDismiss = vi.fn();
    const { sources } = slashSources({ onSelect: onPick });
    render(<Composer sources={sources} onDismiss={onDismiss} />);

    fireEvent.keyDown(screen.getByLabelText("composer"), { key: "Tab", shiftKey: true });
    expect(onPick).not.toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("renders group titles and section headings from the groups it is given", () => {
    // Data, not a branch: one group publishes a section heading on its rows, the
    // other publishes a title and no sections. Both rows are `presentation`.
    render(
      <Composer
        sources={[
          {
            group: {
              source: "slash",
              title: "Commands",
              status: "ready",
              items: [{ id: "compact", label: "Compact history", section: "session" }],
            },
            active: true,
            onPick: vi.fn(),
          },
          {
            group: {
              source: "references",
              title: "Files",
              status: "ready",
              items: [{ id: "a.ts", label: "a.ts" }],
            },
            active: true,
            onPick: vi.fn(),
          },
        ]}
      />,
    );

    // The first group's own title is suppressed because its rows carry a section.
    expect(presentation()).toEqual(["session", "Files"]);
  });

  it("renders a row's own text and nothing that is only a source comment", () => {
    const { sources } = slashSources({ onSelect: vi.fn() });
    render(<Composer sources={sources} />);

    // A `//` inside JSX children renders as visible text and pollutes the
    // accessible name, so every row's textContent is exactly its own parts.
    const row = screen.getByRole("option", { name: /\/compact/ });
    expect(row.textContent).toBe("/compactCondense earlier history into a durable checkpoint");
  });

  it("renders a truncated source's withheld count after its rows, never as an option", () => {
    const skills: TriggerGroup = {
      source: "skills",
      title: "Skills",
      status: "ready",
      items: Array.from({ length: 9 }, (_, index) => ({
        id: `skill:${index}`,
        label: `/skill-${index}`,
      })),
    };
    const capped = capTriggerGroups([skills])[0];
    if (capped === undefined) throw new Error("the skills group must survive the cap");
    render(<Composer sources={[{ group: capped, active: true, onPick: vi.fn() }]} />);

    // Eight rows plus the honest footer: the ninth row is withheld and stated, and the
    // keyboard walk never lands on the note.
    expect(screen.getAllByRole("option")).toHaveLength(8);
    const note = screen.getByRole("status");
    expect(note.textContent).toBe("1 more — keep typing to narrow");
    expect(note.closest('[role="option"]')).toBeNull();
  });

  it("renders the name alias only when the label is not the name", () => {
    const group: TriggerGroup = {
      source: "slash",
      status: "ready",
      items: [
        { id: "compact", label: "Compact history", name: "/compact" },
        { id: "new", label: "/new", name: "/new" },
      ],
    };
    render(<Composer sources={[{ group, active: true, onPick: vi.fn() }]} />);

    expect(screen.getByText("/compact")).toBeTruthy();
    expect(screen.getAllByText("/new")).toHaveLength(1);
  });

  it("replaces skeleton rows with the rows when the source turns ready", () => {
    const { container, rerender } = render(
      <Composer
        sources={[
          {
            group: {
              source: "references",
              status: "pending",
              items: [],
              note: "Loading workspace files…",
            },
            active: true,
            onPick: vi.fn(),
          },
        ]}
      />,
    );

    expect(screen.getByRole("status").textContent).toContain("Loading workspace files…");
    expect(container.querySelectorAll('[data-source] [role="status"]')).toHaveLength(1);
    expect(screen.queryAllByRole("option")).toHaveLength(0);

    rerender(
      <Composer
        sources={[
          {
            group: {
              source: "references",
              status: "ready",
              items: [{ id: "a.ts", label: "a.ts", icon: "file" }],
            },
            active: true,
            onPick: vi.fn(),
          },
        ]}
      />,
    );

    expect(container.querySelectorAll('[data-source] [role="status"]')).toHaveLength(0);
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("raises the overflow hint only while the viewport has rows below it", () => {
    const { sources } = slashSources({ onSelect: vi.fn() });
    render(<Composer sources={sources} />);
    const listbox = screen.getByRole("listbox", { name: "Suggestions" });
    const shell = listbox.closest("[data-trigger-menu]") as HTMLElement;

    Object.defineProperty(listbox, "scrollHeight", { value: 200, configurable: true });
    Object.defineProperty(listbox, "clientHeight", { value: 100, configurable: true });
    Object.defineProperty(listbox, "scrollTop", { value: 0, configurable: true });

    fireEvent.scroll(listbox);
    expect(shell.hasAttribute("data-overflow-below")).toBe(true);

    Object.defineProperty(listbox, "scrollTop", { value: 100, configurable: true });
    fireEvent.scroll(listbox);
    expect(shell.hasAttribute("data-overflow-below")).toBe(false);
  });

  it("renders the breadcrumb trail a drilled source publishes", () => {
    const onCrumb = vi.fn();
    const group: TriggerGroup = {
      source: "references",
      status: "ready",
      items: [{ id: "src/a.ts", label: "a.ts" }],
    };
    render(
      <Composer
        sources={[
          {
            group,
            active: true,
            onPick: vi.fn(),
            onCrumb,
            crumbs: [
              { label: "root", value: "" },
              { label: "src", value: "src/", current: true },
            ],
          },
        ]}
      />,
    );

    expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toContain("rootsrc");
    fireEvent.click(screen.getByRole("button", { name: "root" }));
    expect(onCrumb).toHaveBeenCalledWith({ label: "root", value: "" }, 0);
  });
});
