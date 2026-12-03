import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JsonTree, type JsonTreeLabels } from "./json-tree.tsx";

const here = dirname(fileURLToPath(import.meta.url));
const SHEET = readFileSync(join(here, "json-tree.module.css"), "utf8");
/** Prose may cite the deleted selectors; only the declarations are the subject. */
const CODE = SHEET.replace(/\/\*[\s\S]*?\*\//g, "");

const LABELS: JsonTreeLabels = {
  copyValue: "Copy value",
  copyJson: "Copy JSON",
  copyPath: "Copy path",
  copyPrettyJson: "Copy formatted JSON",
  copyCompactJson: "Copy compact JSON",
  copied: "Copied",
  copyFailed: "Copy failed",
  collapseNode: "Collapse",
  expandNode: "Expand",
  copyButtonTitle: (action) => action,
};

const NESTED = { alpha: 1, beta: { gamma: ["x", "y"] }, note: "hello" };

const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight");

afterEach(() => {
  vi.restoreAllMocks();
  if (scrollHeightDescriptor === undefined)
    delete (Element.prototype as unknown as Record<string, unknown>).scrollHeight;
  else Object.defineProperty(Element.prototype, "scrollHeight", scrollHeightDescriptor);
});

/** Force the collapsed-string measurement to see an overflowing block. */
function withMeasuredString(contentHeight: number): void {
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    lineHeight: "16px",
    overflowY: "visible",
    paddingBottom: "0px",
    // Role queries read computed display/visibility through the same stub.
    getPropertyValue: () => "",
  } as unknown as CSSStyleDeclaration);
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get: () => contentHeight,
  });
}

function clipboardSpy() {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

describe("JsonTree", () => {
  it("renders the parsed rows under one labelled tree, top level open", () => {
    render(<JsonTree data={NESTED} label="payload" labels={LABELS} />);
    expect(screen.getByRole("tree", { name: "payload" })).toBeTruthy();

    const rows = screen.getAllByRole("treeitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toBe("alpha:1,");
    expect(rows[2]?.textContent).toBe('note:"hello"');
    // The nested object and array preview inline, so a closed row still says what it holds.
    expect(rows[1]?.textContent).toBe('beta:{gamma: ["x", "y"]},');
    // One expander is the tab stop, the rest are reachable by arrow key only.
    const expanders = screen.getAllByRole("button", { name: "Expand" });
    expect(expanders).toHaveLength(1);
    expect(expanders.filter((expander) => expander.getAttribute("tabindex") === "0")).toHaveLength(
      1,
    );
  });

  it("opens and closes a container from its expander and from the arrow keys", () => {
    render(<JsonTree data={NESTED} label="payload" labels={LABELS} />);
    const expander = screen.getByRole("button", { name: "Expand" });
    expect(expander.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(expander);
    expect(expander.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("treeitem")).toHaveLength(4);
    expect(screen.getAllByRole("treeitem")[2]?.textContent).toBe('gamma:["x", "y"]');

    fireEvent.keyDown(expander, { key: "ArrowLeft" });
    expect(expander.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getAllByRole("treeitem")).toHaveLength(3);

    fireEvent.keyDown(expander, { key: "ArrowRight" });
    expect(expander.getAttribute("aria-expanded")).toBe("true");
  });

  it("walks the expander tab stop with up and down", () => {
    render(
      <JsonTree
        data={{ a: { deep: 1 }, b: { deep: 2 }, c: { deep: 3 } }}
        label="payload"
        labels={LABELS}
      />,
    );
    const expanders = screen.getAllByRole("button", { name: "Expand" });
    expect(expanders).toHaveLength(3);

    expanders[0]?.focus();
    expect(document.activeElement).toBe(expanders[0]);
    fireEvent.keyDown(expanders[0] as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(expanders[1]);
    fireEvent.keyDown(expanders[1] as HTMLElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(expanders[0]);
  });

  it("clamps a long string behind an expand toggle and unclamps it to a raw pre", () => {
    // Nothing is clamped until the row measures: the toggle is a measurement result, not chrome.
    const unmeasured = render(
      <JsonTree data={{ note: "a very long value" }} label="payload" labels={LABELS} />,
    );
    expect(within(unmeasured.container).queryByRole("button", { name: "Expand" })).toBeNull();
    unmeasured.unmount();

    withMeasuredString(400);
    render(<JsonTree data={{ note: "a very long value" }} label="payload" labels={LABELS} />);
    const toggle = screen.getByRole("button", { name: "Expand" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);
    // Expanded, the value is a raw scroll-bounded pre: the source text, not the JSON-quoted row.
    expect(screen.getByText("a very long value").textContent).toBe("a very long value");
    expect(screen.getByRole("button", { name: "Collapse" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Collapse" }));
    expect(screen.queryByText("a very long value")).toBeNull();
  });

  it("copies a row value from its hover affordance and reports the copied state", async () => {
    const writeText = clipboardSpy();
    render(<JsonTree data={NESTED} label="payload" labels={LABELS} />);
    expect(screen.queryByRole("button", { name: /^Copy/ })).toBeNull();

    const noteRow = screen.getAllByRole("treeitem")[2] as HTMLElement;
    fireEvent.mouseOver(noteRow);
    const button = within(noteRow).getByRole("button", { name: "Copy value" });

    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith("hello");
    await waitFor(() => expect(button.getAttribute("aria-label")).toBe("Copied"));
  });

  it("copies a container row as formatted JSON and drops the affordance when copy is off", () => {
    const writeText = clipboardSpy();
    const { unmount } = render(<JsonTree data={NESTED} label="payload" labels={LABELS} />);
    const betaRow = screen.getAllByRole("treeitem")[1] as HTMLElement;
    fireEvent.mouseOver(betaRow);
    fireEvent.click(within(betaRow).getByRole("button", { name: "Copy formatted JSON" }));
    expect(writeText).toHaveBeenCalledWith(JSON.stringify(NESTED.beta, null, 2));
    unmount();

    const plain = render(
      <JsonTree data={NESTED} label="payload" copyable={false} labels={LABELS} />,
    );
    const row = within(plain.container).getAllByRole("treeitem")[0] as HTMLElement;
    fireEvent.mouseOver(row);
    expect(within(plain.container).queryByRole("button", { name: /^Copy/ })).toBeNull();
  });

  it("deletes the per-sheet dark block and both modes’ literals, reading the ladder instead", () => {
    expect(SHEET).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\(|oklch\(/);
    // Upstream's body[data-ds-dark-theme] block held seven of the fourteen literals; dc has one selector.
    expect(CODE).not.toContain("dark-theme");
    expect(CODE).not.toContain("--json-tree-");
    // The ruling: property is the ladder's name role, not the keyword role.
    expect(CODE).toContain("--da-json-tree-property: var(--shiki-token-function)");
    expect(CODE).toContain("--da-json-tree-string: var(--shiki-token-string)");
    expect(CODE).toContain("--da-json-tree-number: var(--shiki-token-constant)");
    expect(CODE).toContain("--da-json-tree-keyword: var(--shiki-token-keyword)");
    expect(CODE).toContain("--da-json-tree-punctuation: var(--shiki-token-punctuation)");
    expect(CODE).toContain("--da-json-tree-icon: var(--da-muted-foreground)");
    expect(CODE).toContain("background: var(--da-card)");
  });
});
