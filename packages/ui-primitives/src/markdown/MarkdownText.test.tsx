import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { MarkdownText, type MarkdownLabels } from "./MarkdownText.tsx";

const sheet = readFileSync(join(import.meta.dirname, "MarkdownText.module.css"), "utf8");

/** One class rule's body from the co-located sheet, for the layout invariants jsdom cannot check. */
function ruleBody(className: string): string {
  return new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`, "s").exec(sheet)?.[1] ?? "";
}

const LABELS: MarkdownLabels = {
  code: { copyLabel: "Copy", copiedLabel: "Copied" },
  footnotes: "Footnotes",
};

/** A resolver-shaped decorator: a node containing `TOKEN` becomes the owner's control. */
function decorateToken(value: string) {
  if (!value.includes("TOKEN")) return undefined;
  return value.split("TOKEN").flatMap((part, index) =>
    index === 0
      ? [part]
      : [
          <button key={index} type="button">
            TOKEN
          </button>,
          part,
        ],
  );
}

describe("MarkdownText", () => {
  it("folds a soft newline into a space when breaks is absent", () => {
    const { container } = render(<MarkdownText text={"one\ntwo"} labels={LABELS} />);
    expect(container.querySelector("br")).toBeNull();
    // The source newline stays in the text; the document's own whitespace rules fold it.
    expect(container.textContent).toBe("one\ntwo");
  });

  it("draws a soft newline as a break when breaks is on", () => {
    const { container } = render(<MarkdownText text={"one\ntwo"} labels={LABELS} breaks />);
    expect(container.querySelectorAll("br")).toHaveLength(1);
    expect(container.textContent).toBe("onetwo");
  });

  it("keeps a literal HTML block's lines when breaks is on", () => {
    const { container } = render(
      <MarkdownText text={"<details>\none\ntwo\n</details>"} labels={LABELS} breaks />,
    );

    // Raw HTML is literal text, never an element; its block still keeps its own lines.
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelectorAll("br")).toHaveLength(3);
    expect(container.textContent).toBe("<details>onetwo</details>");
  });

  it("replaces a resolved plain-text token with the owner's nodes", () => {
    const { container } = render(
      <MarkdownText text={"run TOKEN now"} labels={LABELS} decorateText={decorateToken} />,
    );
    expect(screen.getByRole("button", { name: "TOKEN" })).toBeTruthy();
    expect(container.textContent).toBe("run TOKEN now");
  });

  it("leaves text without a resolved token literal", () => {
    const { container } = render(
      <MarkdownText text={"plain words"} labels={LABELS} decorateText={decorateToken} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).toBe("plain words");
  });

  it("does not decorate inside an anchor", () => {
    render(
      <MarkdownText
        text={"[TOKEN](https://example.com)"}
        labels={LABELS}
        decorateText={decorateToken}
      />,
    );
    const link = screen.getByRole("link", { name: "TOKEN" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(link.textContent).toBe("TOKEN");
  });

  it("binds a glyph link's label to the glyph so the glyph cannot fill a line", () => {
    const { container } = render(
      <MarkdownText text={"[docs](https://example.com/docs)"} labels={LABELS} />,
    );
    const link = container.querySelector("a");
    const label = link?.querySelector("span");

    // The glyph is the anchor's first element and the label is its wrapping span, so the
    // whitespace reset cannot split the mark from the text it introduces.
    expect(link?.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(label?.textContent).toBe("docs");
    expect(link?.textContent).toBe("docs");
    expect(ruleBody("linkWithGlyph")).toContain("white-space: nowrap");
    expect(ruleBody("linkLabel")).toContain("white-space: normal");
    // The app preflight makes every svg a block; this mark must ride the text line instead.
    expect(ruleBody("linkIcon")).toContain("display: inline");
  });

  it("does not decorate an inline-code token", () => {
    const { container } = render(
      <MarkdownText text={"`TOKEN`"} labels={LABELS} decorateText={decorateToken} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("code")?.textContent).toBe("TOKEN");
  });

  it("decorates each line and keeps the break with both options on", () => {
    const { container } = render(
      <MarkdownText
        text={"run TOKEN\nnext line"}
        labels={LABELS}
        breaks
        decorateText={decorateToken}
      />,
    );
    expect(container.querySelectorAll("br")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "TOKEN" })).toBeTruthy();
    expect(container.textContent).toBe("run TOKENnext line");
  });
});
