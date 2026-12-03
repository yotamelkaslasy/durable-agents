import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { TerminalBlock } from "./index.ts";

/** jsdom applies no CSS: the card's caps and the head's own rule are read from the sheet. */
const sheet = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "terminal-block.module.css"),
  "utf8",
);

/** One class rule's declarations, so a sheet assertion reads the rule and never the prose. */
function declarations(css: string, selector: string): Record<string, string> {
  const body = new RegExp(`(?:^|\\n)\\.${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const entries: [string, string][] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim().replace(/;$/, "");
    const at = line.indexOf(":");
    if (at > 0) entries.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return Object.fromEntries(entries);
}

/**
 * The block's own default cap (terminal-block.tsx). Asserted through the
 * rendered output, not by exporting the constant from the package root.
 */
const DEFAULT_MAX_LINES = 16;

function outputLines(count: number): string {
  return Array.from({ length: count }, (_value, index) => `line ${index + 1}`).join("\n");
}

/** Every rendered body line whose text matches, in document order. */
function bodyLines(scope: HTMLElement, pattern: RegExp): HTMLElement[] {
  return within(scope).getAllByText(pattern);
}

/**
 * jsdom has no layout, so the scroll box's geometry is stubbed: the block's
 * anchoring is observable through the value it writes to scrollTop.
 */
function withGeometry(
  scroller: HTMLElement,
  geometry: { scrollHeight: number; clientHeight: number },
) {
  let scrollTop = 0;
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    get: () => geometry.scrollHeight,
  });
  Object.defineProperty(scroller, "clientHeight", {
    configurable: true,
    get: () => geometry.clientHeight,
  });
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  return {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(value: number) {
      scrollTop = value;
    },
  };
}

describe("TerminalBlock output", () => {
  it("renders every line verbatim", () => {
    const { container } = render(<TerminalBlock output={outputLines(3)} />);

    expect(bodyLines(container, /^line \d$/).map((line) => line.textContent)).toEqual([
      "line 1",
      "line 2",
      "line 3",
    ]);
    expect(container.firstElementChild?.hasAttribute("data-terminal")).toBe(true);
  });

  it("reads a trailing terminator as an end, not as an extra blank line", () => {
    const { container } = render(<TerminalBlock output={"first\nsecond\n"} />);

    expect(bodyLines(container, /^(first|second)$/).map((line) => line.textContent)).toEqual([
      "first",
      "second",
    ]);
  });

  it("renders stderr lines in the error tone under stdout", () => {
    const { container } = render(<TerminalBlock output="building" errorOutput="make: Error 1" />);

    const lines = bodyLines(container, /^(building|make: Error 1)$/);
    expect(lines.map((line) => line.textContent)).toEqual(["building", "make: Error 1"]);
    expect(lines.map((line) => line.getAttribute("data-tone"))).toEqual(["output", "error"]);
  });

  it("renders the head alone when a running command has not printed yet", () => {
    render(
      <TerminalBlock
        output=""
        running
        head={{ command: "npm test", cwd: "root", state: "ongoing", stateLabel: "Running" }}
      />,
    );

    expect(screen.getByText("root")).toBeTruthy();
    expect(screen.getByText("npm test")).toBeTruthy();
    // Banner only: no output region at all until something prints.
    expect(screen.queryByRole("log")).toBeNull();
  });

  it("states the head once, with one prompt row per command line and a bare $ after the first", () => {
    const { container } = render(
      <TerminalBlock
        output="done"
        head={{
          command: "cd /ws\necho hi",
          cwd: "root",
          state: "done",
          stateLabel: "Done",
          pill: "Exit 1",
          copy: { label: "Copy", copiedLabel: "Copied", copied: false, onCopy: () => {} },
        }}
      />,
    );

    // One prompt row per command line, and a bare $ after the first.
    expect(container.textContent).toContain("rootcd /ws");
    expect(container.textContent).toContain("$echo hi");
    expect(screen.getByText("Exit 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    // The output region follows the banner, and the hairline exists only then.
    expect(screen.getByRole("log")).toBeTruthy();
  });

  it("copies from the head through the owner-supplied control", () => {
    let copies = 0;
    const { rerender } = render(
      <TerminalBlock
        output="done"
        head={{
          command: "echo hi",
          copy: {
            label: "Copy",
            copiedLabel: "Copied",
            copied: false,
            onCopy: () => {
              copies += 1;
            },
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(copies).toBe(1);
    rerender(
      <TerminalBlock
        output="done"
        head={{
          command: "echo hi",
          copy: { label: "Copy", copiedLabel: "Copied", copied: true, onCopy: () => {} },
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });
});

describe("TerminalBlock bounds", () => {
  it(`caps at ${DEFAULT_MAX_LINES} lines as a head slice plus a tail slice, and names what it dropped`, () => {
    const total = DEFAULT_MAX_LINES + 14;
    const { container } = render(
      <TerminalBlock
        output={outputLines(total)}
        capText={(hidden) => `${hidden} earlier lines hidden`}
      />,
    );

    // The shared model keeps the head and the tail and drops the middle, so a long
    // result never stretches the card and both ends of the body stay readable.
    const shown = bodyLines(container, /^line \d+$/);
    expect(shown).toHaveLength(DEFAULT_MAX_LINES);
    expect(shown[0]?.textContent).toBe("line 1");
    expect(shown[DEFAULT_MAX_LINES / 2 - 1]?.textContent).toBe(`line ${DEFAULT_MAX_LINES / 2}`);
    expect(shown[DEFAULT_MAX_LINES / 2]?.textContent).toBe(
      `line ${String(total - DEFAULT_MAX_LINES / 2 + 1)}`,
    );
    expect(shown.at(-1)?.textContent).toBe(`line ${String(total)}`);

    expect(screen.getByText("14 earlier lines hidden")).toBeTruthy();
  });

  it("folds and unfolds the middle when the caller supplies the fold copy", () => {
    const total = DEFAULT_MAX_LINES + 14;
    const labels = {
      expand: (hidden: number) => `Show ${String(hidden)} more lines`,
      expandAria: (hidden: number) => `Show ${String(hidden)} hidden lines`,
      collapse: "Show less",
      collapseAria: "Collapse the output",
    };
    const { container, unmount } = render(
      <TerminalBlock output={outputLines(total)} foldLabels={labels} />,
    );

    const fold = screen.getByRole("button", { name: "Show 14 hidden lines" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(fold.textContent).toContain("Show 14 more lines");
    expect(bodyLines(container, /^line \d+$/)).toHaveLength(DEFAULT_MAX_LINES);

    fireEvent.click(fold);
    // Expanded, the whole body renders and the control offers the way back.
    expect(bodyLines(container, /^line \d+$/)).toHaveLength(total);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(fold.textContent).toContain("Show less");

    fireEvent.click(fold);
    expect(bodyLines(container, /^line \d+$/)).toHaveLength(DEFAULT_MAX_LINES);
    unmount();
  });

  it("has no marker while the output fits", () => {
    const { container } = render(<TerminalBlock output={outputLines(DEFAULT_MAX_LINES)} />);

    expect(bodyLines(container, /^line \d+$/)).toHaveLength(DEFAULT_MAX_LINES);
    expect(within(container).queryByText("⋯")).toBeNull();
  });

  it("marks the caller-supplied excerpt flag even when the block itself dropped nothing", () => {
    render(
      <TerminalBlock
        output="short"
        truncated
        capText={(hidden) =>
          hidden > 0 ? `Output truncated · ${hidden} more lines` : "Output truncated"
        }
      />,
    );

    expect(screen.getByText("Output truncated")).toBeTruthy();
  });

  it("honors a caller cap and an uncapped block", () => {
    const capped = render(<TerminalBlock output={outputLines(9)} maxLines={2} />);
    // ceil(2 / 2) = 1 head row, then the tail row.
    expect(bodyLines(capped.container, /^line \d$/).map((line) => line.textContent)).toEqual([
      "line 1",
      "line 9",
    ]);
    expect(within(capped.container).getByText("⋯")).toBeTruthy();

    const uncapped = render(<TerminalBlock output={outputLines(40)} maxLines={Infinity} />);
    expect(bodyLines(uncapped.container, /^line \d{1,2}$/)).toHaveLength(40);
    expect(within(uncapped.container).queryByText("⋯")).toBeNull();
  });

  it("renders the empty copy for a body with nothing visible in it", () => {
    const { rerender } = render(<TerminalBlock output="" emptyText="Completed — no output" />);
    expect(screen.getByText("Completed — no output")).toBeTruthy();

    rerender(<TerminalBlock output={"\n\n"} emptyText="Completed — no output" />);
    expect(screen.getByText("Completed — no output")).toBeTruthy();

    rerender(<TerminalBlock output="" />);
    expect(screen.queryByText("Completed — no output")).toBeNull();
  });
});

describe("TerminalBlock streaming stability", () => {
  it("appends a chunk to the same scroll box and the same line nodes, never a remount", () => {
    const { container, rerender } = render(<TerminalBlock output={"one\ntwo"} />);
    const wrapper = container.firstElementChild;
    const firstLine = screen.getByText("one");
    const secondLine = screen.getByText("two");
    const scroller = firstLine.parentElement;

    rerender(<TerminalBlock output={"one\ntwo\nthree"} />);

    expect(container.firstElementChild).toBe(wrapper);
    expect(screen.getByText("one")).toBe(firstLine);
    expect(screen.getByText("two")).toBe(secondLine);
    expect(screen.getByText("three").parentElement).toBe(scroller);
    expect(screen.getAllByText(/^(one|two|three)$/)).toHaveLength(3);
  });

  it("keeps following the end while the reader stays at the bottom", () => {
    const { rerender } = render(<TerminalBlock output="one" />);
    const scroller = screen.getByText("one").parentElement as HTMLElement;
    const geometry = withGeometry(scroller, { scrollHeight: 200, clientHeight: 40 });
    geometry.scrollTop = 160;

    rerender(<TerminalBlock output={"one\ntwo"} />);

    expect(geometry.scrollTop).toBe(200);
  });

  it("leaves a reader who scrolled away from the end where they are", () => {
    const { rerender } = render(<TerminalBlock output="one" />);
    const scroller = screen.getByText("one").parentElement as HTMLElement;
    const geometry = withGeometry(scroller, { scrollHeight: 200, clientHeight: 40 });
    geometry.scrollTop = 10;
    fireEvent.scroll(scroller);

    rerender(<TerminalBlock output={"one\ntwo"} />);

    expect(geometry.scrollTop).toBe(10);
  });
});

describe("the terminal card (UI-65)", () => {
  it("caps the banner at 150px and the output at upstream chat cap", () => {
    // jsdom cannot measure layout, so the caps are asserted where they are declarative.
    expect(declarations(sheet, "header")["max-height"]).toBe("150px");
    expect(declarations(sheet, "header")["overflow-y"]).toBe("auto");
    expect(declarations(sheet, "body")["max-height"]).toBe("14rem");
    expect(declarations(sheet, "body")["overflow"]).toBe("auto");
    // The card clips its own banner to the surface's radius (upstream ThemeBlock :14-23).
    expect(declarations(sheet, "block")["overflow"]).toBe("hidden");
  });

  it("states the run state in words beside the exit pill", () => {
    render(
      <TerminalBlock
        output="hi"
        head={{
          command: "echo hi",
          cwd: "root",
          state: "error",
          stateLabel: "Failed",
          pill: "Exit 1",
        }}
      />,
    );

    // The pill's own label and the state in words for assistive technology, not only the colour.
    expect(screen.getByText("Exit 1")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
  });

  it("parses escapes and carriage returns instead of printing the raw bytes", () => {
    // Reversed UI-65's leave-verbatim call: a PTY stream is rendered readably, so
    // SGR colour and the cursor-control traffic never reach the reader as text.
    const { container } = render(
      <TerminalBlock output={"\u001b[31mred\u001b[0m"} head={{ command: "ls" }} />,
    );
    expect(screen.getByText("red")).toBeTruthy();

    // A spinner redraws one line with CR + erase-in-line: only the last frame survives.
    const spinner = render(
      <TerminalBlock output={"\r\u001b[Kframe-1\r\u001b[Kframe-2\n"} head={{ command: "run" }} />,
    );
    expect(within(spinner.container).getByText("frame-2")).toBeTruthy();
    expect(spinner.container.textContent).not.toContain("frame-1");

    // A partial carriage-return write overwrites from column 0 and keeps the tail.
    const partial = render(<TerminalBlock output={"abc\rX"} head={{ command: "run" }} />);
    expect(within(partial.container).getByText("Xbc")).toBeTruthy();
    expect(container.textContent).not.toContain("\u001b");
  });
});
