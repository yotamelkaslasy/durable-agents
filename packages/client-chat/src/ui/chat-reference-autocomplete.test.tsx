import { useRef, useState } from "react";
import type { FileReferenceCandidate, SkillListItem } from "@durable-agents/contracts";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ChatReferenceAutocomplete, type ReferenceItem } from "./chat-reference-autocomplete.tsx";
import {
  COMPACT_COMMAND,
  matchingChatCommands,
  type ChatCommand,
} from "../composer/chat-commands.ts";
import { extractMentions } from "../composer/mention-grammar.ts";
import { referenceItemsFromCandidates } from "../composer/reference-completions.ts";
import { matchingSkillItems } from "../composer/trigger-items.ts";
import menuStyles from "./chat-trigger-menu.module.css";

// jsdom runs no animations, and the vitest setup says so through a no-op
// getAnimations. base-ui still waits one animation frame before unmounting a
// closed popup, so a closed menu would remain in the DOM for the assertion that
// follows the closing keystroke or pick. This is base-ui's own "nothing is
// animating" switch and makes the close land in the same tick, which is what the
// reference's single-tick tests assert.
(globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;

beforeEach(() => {
  // The shared menu scrolls its highlighted row into view; jsdom has no layout.
  Element.prototype.scrollIntoView = () => {};
});

/** The host's ranked candidates for the test workspace; the resolver filters by query. */
const CANDIDATES: readonly FileReferenceCandidate[] = [
  { path: "docs", kind: "directory" },
  { path: "docs/My Notes", kind: "directory" },
  { path: "docs/My Notes/a.md", kind: "file" },
  { path: "src", kind: "directory" },
  { path: "src/features", kind: "directory" },
  { path: "src/features/a.ts", kind: "file" },
];

/** The host half of the seam, ranked already: the caller only projects the answer. */
function hostCandidates(query: string): FileReferenceCandidate[] {
  const slash = query.lastIndexOf("/");
  const directory = slash < 0 ? "" : query.slice(0, slash + 1);
  const fragment = (slash < 0 ? query : query.slice(slash + 1)).toLowerCase();
  return CANDIDATES.filter((candidate) => {
    if (!candidate.path.startsWith(directory)) return false;
    const name = candidate.path.slice(directory.length);
    return !name.includes("/") && name.toLowerCase().includes(fragment);
  });
}

const resolveHost = async (
  query: string,
  signal: AbortSignal,
): Promise<readonly ReferenceItem[]> => {
  signal.throwIfAborted();
  return referenceItemsFromCandidates(hostCandidates(query));
};

/** Settle the resolver's promise and the state updates it schedules. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** A resolver answer the test resolves by hand, for pending/abort assertions. */
function deferred() {
  let resolve!: (value: readonly ReferenceItem[]) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<readonly ReferenceItem[]>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const message = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
// jsdom does not move the caret when a value is written, so type in two steps:
// land the value (and React state), place the caret, then read the token.
const type = (text: string) => {
  const el = message();
  fireEvent.input(el, { target: { value: text } });
  el.setSelectionRange(text.length, text.length);
  fireEvent.input(el);
};
/** A row's visible text: the kind badge immediately followed by its label, e.g. directorysrc/.
    A drillable row appends its hint and keycap, which is not part of the label. */
const option = (text: string) => {
  const rows = screen.getAllByRole("option");
  const match = rows.find((row) => {
    const kind = row.querySelector("[data-kind]");
    return (kind?.textContent ?? "") + (kind?.nextElementSibling?.textContent ?? "") === text;
  });
  if (match) return match;
  throw new Error("no option " + text + " among " + rows.map((row) => row.textContent).join(" | "));
};
/** The row's drill affordance: the chevron that is Tab's pointer twin. */
const chevron = (row: HTMLElement) =>
  within(row).getByRole("button", { name: "Drill into this folder" });
/** The trail a drilled listing shows; a typed query has none. */
const breadcrumb = () => screen.queryByRole("navigation", { name: "Breadcrumb" });
/** The one listbox both triggers share; it is named for candidates, not for references. */
const listbox = () => screen.queryByRole("listbox", { name: "Suggestions" });

/** The composer slot: a controlled textarea plus the caret-anchored popover. */
function Composer({
  initialValue = "",
  commands,
  skills,
  onCommandPick,
  resolveReferences = resolveHost,
}: {
  initialValue?: string;
  /** The slash source as the app filters it: the current draft's matching commands. */
  commands?: (value: string) => ChatCommand[];
  /** The slash source's dynamic rows as the app filters them for the current draft. */
  skills?: (value: string) => readonly SkillListItem[];
  onCommandPick?: (command: ChatCommand) => void;
  resolveReferences?: (
    query: string,
    signal: AbortSignal,
    quoted: boolean,
  ) => Promise<readonly ReferenceItem[]>;
}) {
  const [value, setValue] = useState(initialValue);
  const [commandsDismissed, setCommandsDismissed] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const change = (next: string) => {
    // Typing clears the dismissal, as the draft store does.
    setValue(next);
    setCommandsDismissed(false);
  };
  return (
    <div>
      <textarea
        ref={inputRef}
        aria-label="Message"
        value={value}
        onChange={(event) => change(event.target.value)}
      />
      <ChatReferenceAutocomplete
        value={value}
        inputRef={inputRef}
        resolveReferences={resolveReferences}
        {...(commands ? { commands: commandsDismissed ? [] : commands(value) } : {})}
        {...(skills ? { skills: skills(value) } : {})}
        {...(commands ? { onCommandDismiss: () => setCommandsDismissed(true) } : {})}
        {...(onCommandPick ? { onCommandPick } : {})}
        onInsert={(before, after, replacement) =>
          change(value.slice(0, before) + replacement + value.slice(after))
        }
      />
    </div>
  );
}

describe("ChatReferenceAutocomplete host read", () => {
  it("tells the resolver whether the live token is a quoted path", async () => {
    const quotedCalls: boolean[] = [];
    render(
      <Composer
        resolveReferences={async (query, _signal, quoted) => {
          quotedCalls.push(quoted);
          return referenceItemsFromCandidates(hostCandidates(query));
        }}
      />,
    );

    type('Read @"docs');
    await settle();
    expect(quotedCalls.at(-1)).toBe(true);

    type("Read @src");
    await settle();
    expect(quotedCalls.at(-1)).toBe(false);
  });

  it("shows the loading footer while the first read is in flight", async () => {
    const answer = deferred();
    render(<Composer initialValue="Read @s" resolveReferences={() => answer.promise} />);
    type("Read @s");
    await settle();

    expect(listbox()).not.toBeNull();
    expect(screen.getByText("Loading workspace files…")).toBeTruthy();

    answer.resolve([{ id: "src", label: "src/", kind: "directory" }]);
    await settle();
    expect(option("directorysrc/")).toBeTruthy();
  });

  it("shows the error footer when the read failed", async () => {
    render(
      <Composer
        initialValue="Read @s"
        resolveReferences={() => Promise.reject(new Error("host read failed"))}
      />,
    );
    type("Read @s");
    await settle();

    expect(listbox()).not.toBeNull();
    expect(screen.getByText("Workspace files unavailable")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("stays closed when the host answers no candidates", async () => {
    render(<Composer initialValue="Read @s" resolveReferences={() => Promise.resolve([])} />);
    type("Read @s");
    await settle();

    expect(listbox()).toBeNull();
  });

  it("keeps the previous rows visible while a refinement is pending and refuses to settle them", async () => {
    const first = deferred();
    const second = deferred();
    const signals: AbortSignal[] = [];
    const resolver = (_query: string, signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? first.promise : second.promise;
    };
    render(<Composer initialValue="Read @s" resolveReferences={resolver} />);
    type("Read @s");
    await settle();
    first.resolve([{ id: "src", label: "src/", kind: "directory" }]);
    await settle();
    expect(option("directorysrc/")).toBeTruthy();

    type("Read @src/a");
    await settle();
    // The superseded rows keep painting, but this group is pending: Enter, Tab and a
    // pointer click all decline to settle a row the newer read has not answered yet.
    expect(option("directorysrc/")).toBeTruthy();
    expect(signals[0]?.aborted).toBe(true);
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(message().value).toBe("Read @src/a");
    fireEvent.keyDown(message(), { key: "Tab" });
    expect(message().value).toBe("Read @src/a");
    fireEvent.click(option("directorysrc/"));
    expect(message().value).toBe("Read @src/a");

    second.resolve([{ id: "src/a.ts", label: "a.ts", kind: "file" }]);
    await settle();
    expect(option("filea.ts")).toBeTruthy();
    fireEvent.click(option("filea.ts"));
    expect(message().value).toBe("Read @src/a.ts ");
  });

  it("ignores a stale answer that lands after its replacement", async () => {
    const first = deferred();
    const second = deferred();
    const answers = [first, second];
    render(
      <Composer
        initialValue="Read @s"
        resolveReferences={() => (answers.shift() ?? deferred()).promise}
      />,
    );
    type("Read @s");
    await settle();
    type("Read @b");
    await settle();

    second.resolve([{ id: "b.ts", label: "b.ts", kind: "file" }]);
    await settle();
    expect(option("fileb.ts")).toBeTruthy();

    // The first answer was aborted; even resolving it now must not replace the rows.
    first.resolve([{ id: "a.ts", label: "a.ts", kind: "file" }]);
    await settle();
    expect(option("fileb.ts")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toHaveLength(1);
  });

  it("aborts the in-flight read on dismiss and on unmount", async () => {
    const first = deferred();
    const dismissedSignals: AbortSignal[] = [];
    const dismissed = render(
      <Composer
        initialValue="Read @s"
        resolveReferences={(_query, signal) => {
          dismissedSignals.push(signal);
          return first.promise;
        }}
      />,
    );
    type("Read @s");
    await settle();
    expect(dismissedSignals[0]?.aborted).toBe(false);
    fireEvent.keyDown(message(), { key: "Escape" });
    expect(dismissedSignals[0]?.aborted).toBe(true);
    expect(listbox()).toBeNull();
    dismissed.unmount();

    // Unmount aborts a request the menu was still waiting on.
    const waiting = deferred();
    const unmountedSignals: AbortSignal[] = [];
    const second = render(
      <Composer
        initialValue="Read @s"
        resolveReferences={(_query, signal) => {
          unmountedSignals.push(signal);
          return waiting.promise;
        }}
      />,
    );
    type("Read @s");
    await settle();
    expect(unmountedSignals[0]?.aborted).toBe(false);
    second.unmount();
    expect(unmountedSignals[0]?.aborted).toBe(true);
  });
});

describe("ChatReferenceAutocomplete completion", () => {
  it("opens on an @ token and lists the current directory", async () => {
    render(<Composer initialValue="Read @s" />);
    type("Read @s");
    await settle();

    expect(listbox()).not.toBeNull();
    expect(option("directorysrc/")).toBeTruthy();
  });

  it("anchors the menu on the shared popover positioner rung", async () => {
    render(<Composer initialValue="Read @s" />);
    type("Read @s");
    await settle();

    // The caret menu can overlap the composer card, so its portal must ride the
    // primitive's popover rung rather than a bare, unlayered positioner.
    const positioner = document.querySelector('[data-slot="popover-positioner"]');
    expect(positioner).not.toBeNull();
    expect(positioner?.contains(listbox())).toBe(true);
  });

  it("does not open for an @ inside a word", () => {
    render(<Composer initialValue="mail user@example.com" />);
    type("mail user@example.com");

    expect(listbox()).toBeNull();
  });

  it("settles a folder on click/Enter and drills it on Tab, the row chevron or a crumb", async () => {
    render(<Composer initialValue="Read @s" />);
    type("Read @s");
    await settle();

    // Enter settles the highlighted folder: the closed mention, and the menu stands down.
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(message().value).toBe("Read @docs/ ");
    expect(listbox()).toBeNull();

    // Tab drills it instead: the token stays open and the next level lists in place.
    type("Read @s");
    await settle();
    fireEvent.keyDown(message(), { key: "Tab" });
    await settle();
    expect(message().value).toBe("Read @docs/");
    expect(option("directoryMy Notes/")).toBeTruthy();
    expect(listbox()).not.toBeNull();

    // The chevron is the same verb by pointer.
    type("Read @s");
    await settle();
    fireEvent.click(chevron(option("directorydocs/")));
    await settle();
    expect(message().value).toBe("Read @docs/");
    expect(option("directoryMy Notes/")).toBeTruthy();
  });

  it("inserts a file mention and closes", async () => {
    render(<Composer initialValue="Read @src/features/" />);
    type("Read @src/features/");
    await settle();

    fireEvent.click(option("filea.ts"));

    expect(message().value).toBe("Read @src/features/a.ts ");
    expect(listbox()).toBeNull();
    expect(extractMentions(message().value)).toEqual([{ kind: "file", path: "src/features/a.ts" }]);
  });

  it("keeps the quote open while drilling a spaced path, then closes it on the file pick", async () => {
    render(<Composer initialValue="Read @docs/M" />);
    type("Read @docs/M");
    await settle();

    fireEvent.click(chevron(option("directoryMy Notes/")));
    await settle();

    expect(message().value).toBe('Read @"docs/My Notes/');
    expect(option("filea.md")).toBeTruthy();

    fireEvent.click(option("filea.md"));

    expect(message().value).toBe('Read @"docs/My Notes/a.md" ');
    expect(extractMentions(message().value)).toEqual([
      { kind: "file", path: "docs/My Notes/a.md" },
    ]);
  });

  it("trails a drilled listing root-to-directory and re-opens a level from a crumb", async () => {
    render(<Composer initialValue="Read @docs/M" />);
    type("Read @docs/M");
    await settle();

    // The typed query names a directory prefix and still shows no header: the trail is the
    // drill's, never the path's.
    expect(breadcrumb()).toBeNull();

    fireEvent.click(chevron(option("directoryMy Notes/")));
    await settle();

    const trail = breadcrumb();
    expect(trail).not.toBeNull();
    expect(trail?.textContent).toContain("root");
    expect(trail?.textContent).toContain("docs");
    expect(trail?.textContent).toContain("My Notes");
    if (trail === null) return;
    // The level the reader stands in is current, and not a link back to itself.
    expect(within(trail).getByRole("button", { name: "My Notes" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(within(trail).getByRole("button", { name: "docs" }).hasAttribute("disabled")).toBe(
      false,
    );

    // A crumb re-opens its own level: the same write the chevron performs, one level up.
    fireEvent.click(within(trail).getByRole("button", { name: "docs" }));
    await settle();
    expect(message().value).toBe("Read @docs/");
    expect(option("directoryMy Notes/")).toBeTruthy();

    const reopened = breadcrumb();
    if (reopened === null) throw new Error("the trail must survive a crumb pick");
    fireEvent.click(within(reopened).getByRole("button", { name: "root" }));
    await settle();
    // The reader is back in a bare token here: the quote closed with the spaced path.
    expect(message().value).toBe("Read @");
    expect(option("directorydocs/")).toBeTruthy();
    expect(breadcrumb()).toBeNull();
  });

  it("selects with Enter and dismisses with Escape", async () => {
    render(<Composer initialValue="Read @src/features/" />);
    type("Read @src/features/");
    await settle();

    fireEvent.keyDown(message(), { key: "ArrowDown" });
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(message().value).toBe("Read @src/features/a.ts ");

    type("Read @src/features/");
    await settle();
    fireEvent.keyDown(message(), { key: "Escape" });
    expect(listbox()).toBeNull();
  });
});

describe("ChatReferenceAutocomplete announces the listbox relationship (sanctioned deviation)", () => {
  it("gives the textarea role=combobox, aria-expanded and the listbox's id", async () => {
    render(<Composer initialValue="Read @s" />);
    const el = message();
    type("Read @s");
    await settle();

    // The reference declares no combobox on the textarea that owns the listbox, so
    // the relationship is unannounced; these three attributes are the whole addition.
    expect(el.getAttribute("role")).toBe("combobox");
    expect(el.getAttribute("aria-expanded")).toBe("true");
    const listId = el.getAttribute("aria-controls");
    expect(listId).not.toBeNull();
    expect(screen.getByRole("listbox", { name: "Suggestions" }).id).toBe(listId);
  });

  it("reports the collapsed state and drops the dangling aria-controls when the menu is closed", async () => {
    render(<Composer initialValue="Read @s" />);
    const el = message();
    type("Read @s");
    await settle();
    expect(el.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(el, { key: "Escape" });

    expect(el.getAttribute("aria-expanded")).toBe("false");
    expect(el.hasAttribute("aria-controls")).toBe(false);
  });
});

describe("ChatReferenceAutocomplete leaves the keyboard in the composer", () => {
  // base-ui applies the popup's initial focus in an effect after the popup mounts, so an
  // assertion made in the same tick as the keystroke would pass even while the menu steals
  // focus. Every open step is followed by a tick before the active element is read.
  const settleTick = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  it("keeps DOM focus on the textarea through the whole slash flow", async () => {
    render(<Composer commands={matchingChatCommands} />);
    const el = message();
    el.focus();

    type("/");
    await settleTick();
    expect(listbox()).not.toBeNull();
    expect(document.activeElement).toBe(el);
    // The row the keyboard is on is painted by the menu's own highlight rule: with
    // DOM focus parked on the textarea, .active is the only visible indication.
    const activeRow = screen
      .getAllByRole("option")
      .find((row) => row.getAttribute("aria-selected") === "true");
    if (!activeRow) throw new Error("no row holds the shared highlight");
    expect(activeRow.classList.contains(menuStyles.active as string)).toBe(true);

    // Filtering keeps the menu open and the caret where it was; arrows move the
    // listbox's active descendant, and Enter picks, all from the textarea.
    type("/c");
    await settleTick();
    expect(document.activeElement).toBe(el);
    fireEvent.keyDown(el, { key: "ArrowDown" });
    await settleTick();
    expect(document.activeElement).toBe(el);
    expect(listbox()?.getAttribute("aria-activedescendant")).toContain("slash-");
    fireEvent.keyDown(el, { key: "Enter" });
    await settleTick();
    expect(document.activeElement).toBe(el);

    type("/");
    await settleTick();
    fireEvent.keyDown(el, { key: "Escape" });
    // The browser fires the keyup of the same keystroke; the caret listener must not
    // read the still-live token back into an open menu.
    fireEvent.keyUp(el, { key: "Escape" });
    await settleTick();
    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(el);
  });

  it("keeps DOM focus on the textarea through the whole at flow", async () => {
    render(<Composer />);
    const el = message();
    el.focus();

    type("Read @s");
    await settleTick();
    expect(listbox()).not.toBeNull();
    expect(document.activeElement).toBe(el);

    type("Read @src/features/");
    await settleTick();
    fireEvent.keyDown(el, { key: "ArrowDown" });
    await settleTick();
    expect(document.activeElement).toBe(el);
    fireEvent.keyDown(el, { key: "Enter" });
    await settleTick();
    expect(document.activeElement).toBe(el);

    type("Read @d");
    await settleTick();
    fireEvent.keyDown(el, { key: "Tab" });
    await settleTick();
    expect(document.activeElement).toBe(el);

    type("Read @d");
    await settleTick();
    fireEvent.keyDown(el, { key: "Escape" });
    fireEvent.keyUp(el, { key: "Escape" });
    await settleTick();
    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(el);
  });
});

describe("the composer's Skills group", () => {
  const CATALOG: readonly SkillListItem[] = [
    { name: "code-review", description: "Review the current change.", modelInvocable: true },
    { name: "deploy", description: "Ship the build.", modelInvocable: true },
    { name: "user-only", description: "User-explicit only.", modelInvocable: false },
  ];
  const skills = (value: string) => matchingSkillItems(CATALOG, value);

  it("lists the session's skill rows under a Skills heading", () => {
    render(<Composer initialValue="/co" skills={skills} />);
    type("/co");

    const list = listbox();
    expect(list).not.toBeNull();
    if (list === null) return;
    expect(within(list).getByText("Skills")).toBeTruthy();
    expect(within(list).getByRole("option", { name: /\/code-review/ })).toBeTruthy();
    // The command source stays its own group: no Commands heading when no command matches.
    expect(within(list).queryByText("Commands")).toBeNull();
  });

  it("marks a user-only skill with upstream's exact description prefix", () => {
    render(<Composer initialValue="/user" skills={skills} />);
    type("/user");

    const row = screen.getByRole("option", { name: /\/user-only/ });
    expect(row.textContent).toContain("user-only · User-explicit only.");
  });

  it("inserts the literal name text on a pick and stands the menu down", () => {
    render(<Composer initialValue="/co" skills={skills} />);
    type("/co");

    fireEvent.click(screen.getByRole("option", { name: /\/code-review/ }));

    // The plain-text-reference decision: the pick lands the literal token and one space,
    // no chip and no client claim; the next Enter is the ordinary prompt submit.
    expect(message().value).toBe("/code-review ");
    expect(listbox()).toBeNull();
  });

  it("closes the group once the draft carries an argument", () => {
    render(<Composer initialValue="/co" skills={skills} />);
    type("/co");
    expect(listbox()).not.toBeNull();

    type("/code-review now");

    expect(listbox()).toBeNull();
  });

  it("keeps a host command's row ahead of a same-named skill, and the command wins the pick", () => {
    const onCommandPick = vi.fn();
    const likeCommand: readonly SkillListItem[] = [
      { name: "compact", description: "A skill named like the command.", modelInvocable: true },
    ];
    render(
      <Composer
        initialValue="/comp"
        commands={matchingChatCommands}
        skills={(value) => matchingSkillItems(likeCommand, value)}
        onCommandPick={onCommandPick}
      />,
    );
    type("/comp");

    const rows = screen.getAllByRole("option");
    // Commands come first in the roster; the command row is the command's own copy.
    expect(rows[0]?.textContent).toContain("/compact");
    expect(rows[0]?.textContent).toContain("Condense earlier history");

    fireEvent.click(rows[0] as HTMLElement);
    expect(onCommandPick).toHaveBeenCalledWith(COMPACT_COMMAND);
    // The command path never inserts the slash text: the panel clears the draft instead.
    expect(message().value).toBe("/comp");
  });
});
