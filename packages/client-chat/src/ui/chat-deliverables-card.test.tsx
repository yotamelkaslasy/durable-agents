import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ChatDeliverablesCard } from "./chat-deliverables-card.tsx";

/**
 * Upstream's turn-tail delivered-files card, retyped onto the host's turn-scoped
 * `TurnView.delivered` prop. The cases that need a real preview destination (upstream
 * card's opening/opened/error line, the host desktop capability row, the right-Sidebar
 * preview) are not tested here because this host has none of them: the card ships
 * without a preview gesture, and the suite pins that absence rather than a fake one.
 */

const sheet = readFileSync(join(import.meta.dirname, "chat-deliverables-card.module.css"), "utf8");

const FILES = [
  { path: "reports/q3.pdf", description: "Quarterly report" },
  { path: "dist/app.zip" },
];

const FIVE = [
  { path: "out/a.md" },
  { path: "out/b.md" },
  { path: "out/c.md" },
  { path: "out/d.md" },
  { path: "out/e.md" },
];

function cardCount(container: HTMLElement): number {
  return container.querySelectorAll("[data-presented-file]").length;
}

describe("ChatDeliverablesCard", () => {
  it("renders nothing when the turn delivered no files", () => {
    const { container } = render(<ChatDeliverablesCard />);

    expect(container.firstChild).toBeNull();
  });

  it("renders nothing for an empty delivered list", () => {
    const { container } = render(<ChatDeliverablesCard files={[]} />);

    expect(container.firstChild).toBeNull();
  });

  it("renders a headerless card per file with its basename, description and path title", () => {
    const { container } = render(<ChatDeliverablesCard files={FILES} />);

    expect(container.querySelector("[data-chat-deliverables-card]")).not.toBeNull();
    expect(container.querySelector("[data-presented-files-row]")).not.toBeNull();
    expect(cardCount(container)).toBe(2);
    // Upstream's delivery section has no "Files" header or count.
    expect(container.querySelector("header")).toBeNull();
    expect(screen.queryByText("Files")).toBeNull();

    expect(screen.getByText("q3.pdf")).toBeTruthy();
    expect(screen.getByText("Quarterly report")).toBeTruthy();
    expect(screen.getByText("app.zip")).toBeTruthy();
    // A delivery without a description falls back to the uppercase extension.
    expect(screen.getByText("ZIP")).toBeTruthy();

    // The contract path is the card's own disambiguator, not a second label line.
    const cards = container.querySelectorAll("[data-presented-file]");
    expect(cards[0]?.getAttribute("title")).toBe("reports/q3.pdf");
    expect(cards[1]?.getAttribute("title")).toBe("dist/app.zip");
  });

  it("trims a trailing parenthetical before falling back, and reads an empty result as absent", () => {
    render(
      <ChatDeliverablesCard
        files={[
          { path: "reports/q3.pdf", description: "Quarterly report (final)" },
          { path: "reports/q4.pdf", description: "Quarterly report（final）" },
          { path: "reports/summary.pdf", description: "(see attachment)" },
          { path: "Makefile" },
        ]}
      />,
    );

    // Upstream `PresentedFileCard.tsx:12-15`: ASCII and full-width parentheses both trim.
    expect(screen.getAllByText("Quarterly report")).toHaveLength(2);
    // A description that trims to nothing reads as the uppercase extension.
    expect(screen.getByText("PDF")).toBeTruthy();
    // No extension either: upstream's `presented.file` fallback word.
    expect(screen.getByText("File")).toBeTruthy();
  });

  it("marks a single-file grid as the full-width row and leaves a multi-file grid unmarked", () => {
    const single = render(
      <ChatDeliverablesCard
        files={[{ path: "reports/q3.pdf", description: "Quarterly report" }]}
      />,
    );

    expect(
      single.container.querySelector("[data-presented-files-row]")?.getAttribute("data-single"),
    ).toBe("true");
    expect(cardCount(single.container)).toBe(1);
    single.unmount();

    const multiple = render(<ChatDeliverablesCard files={FILES} />);
    expect(
      multiple.container.querySelector("[data-presented-files-row]")?.hasAttribute("data-single"),
    ).toBe(false);
  });

  it("folds more than four files with upstream copy, then expands and collapses back", () => {
    const { container } = render(<ChatDeliverablesCard files={FIVE} />);

    expect(cardCount(container)).toBe(4);
    expect(screen.queryByText("e.md")).toBeNull();
    expect(screen.getByText("All 5 files")).toBeTruthy();
    const expand = screen.getByRole("button", { name: "Show all 5 delivered files" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(expand);
    expect(cardCount(container)).toBe(5);
    expect(screen.getByText("e.md")).toBeTruthy();
    expect(screen.getByText("Collapse")).toBeTruthy();
    const collapse = screen.getByRole("button", { name: "Collapse delivered files" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(collapse);
    expect(cardCount(container)).toBe(4);
    expect(screen.queryByText("e.md")).toBeNull();
    expect(screen.getByText("All 5 files")).toBeTruthy();
  });

  it("renders no preview control or hint, because this host has no preview destination", () => {
    const { container } = render(<ChatDeliverablesCard files={FILES} />);

    // Upstream card is one full-card preview target; here the card is plain content.
    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(screen.queryByText(/preview/i)).toBeNull();
    expect(container.querySelector("[aria-label*='Preview' i]")).toBeNull();
    expect(container.querySelector("a, [role='button'], [role='link']")).toBeNull();
  });

  it("renders contributed actions beside the file text, never nesting a button", () => {
    const { container } = render(
      <ChatDeliverablesCard
        files={FILES}
        renderActions={(file) => <button type="button">{`Act on ${file.path}`}</button>}
      />,
    );

    const action = screen.getByRole("button", { name: "Act on reports/q3.pdf" });
    // The nearest button ancestor is the action itself: it sits beside the file text,
    // so nothing renders a button inside another button.
    expect(action.closest("button")).toBe(action);
    expect(action.closest("[data-presented-file]")).not.toBeNull();
    for (const button of container.querySelectorAll("[data-presented-file] button")) {
      expect(button.querySelector("button")).toBeNull();
    }
    expect(container.querySelectorAll("[data-presented-file] button")).toHaveLength(2);
  });

  it("ports upstream card measurements, the fill/hover pair and token-only colour rules", () => {
    expect(sheet).toContain("--deliverable-fill: var(--da-turn-trigger-bg)");
    expect(sheet).toContain("--deliverable-hover: var(--da-turn-trigger-hover)");
    expect(sheet).toContain("container-type: inline-size");
    expect(sheet).toMatch(
      /@container \(max-width: 620px\)[\s\S]*?grid-template-columns: minmax\(0, 1fr\)/,
    );
    expect(sheet).toMatch(
      /\.presented\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
    );
    expect(sheet).toMatch(
      /\.presented\[data-single="true"\]\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/,
    );
    expect(sheet).toMatch(/\.root\s*\{[^}]*margin-top: var\(--da-space-4\)/);
    expect(sheet).toMatch(/\.file\s*\{[^}]*height: 60px/);
    expect(sheet).toMatch(/\.file\s*\{[^}]*padding: var\(--da-space-8\) var\(--da-space-10\)/);
    expect(sheet).toMatch(/\.file\s*\{[^}]*border: var\(--da-hairline\) solid var\(--da-border\)/);
    expect(sheet).toMatch(/\.file\s*\{[^}]*border-radius: var\(--da-radius-xl\)/);
    expect(sheet).toMatch(/\.file\s*\{[^}]*transition: background-color 120ms ease/);
    expect(sheet).toMatch(/\.file:hover\s*\{[^}]*background: var\(--deliverable-hover\)/);
    expect(sheet).toMatch(/\.fileIcon\s*\{[^}]*width: 40px/);
    expect(sheet).toMatch(/\.fileIcon\s*\{[^}]*height: 40px/);
    expect(sheet).toMatch(/\.fileName\s*\{[^}]*font-size: 13px/);
    expect(sheet).toMatch(/\.fileName\s*\{[^}]*font-weight: 500/);
    expect(sheet).toMatch(/\.description\s*\{[^}]*font-size: 10px/);
    expect(sheet).toMatch(/\.description\s*\{[^}]*color: var\(--da-label-caption\)/);
    expect(sheet).toMatch(/\.toggle\s*\{[^}]*font-size: var\(--da-text-xs\)/);
    expect(sheet).toMatch(/\.toggle:hover\s*\{[^}]*background: var\(--da-muted\)/);

    // The sheet reads tokens only: no retired dc aliases, no raw colour or z-index.
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toMatch(/z-index:/);
    expect(sheet).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });
});
