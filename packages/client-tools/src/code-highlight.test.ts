import { describe, expect, it } from "vite-plus/test";
import {
  escapeHtml,
  foldCodeBlockHtml,
  renderCodeBlockHtml,
  renderCodeInnerHtml,
} from "./code-highlight.js";

/**
 * The reference's `code-highlight.ts` interface, on this repo's engine. What is pinned here is
 * the **render contract**, not the engine: the escaped source is always valid on its own, the
 * highlighted markup arrives asynchronously, the folded middle leaves the DOM, an unknown
 * language stays plain, and nothing emits a literal colour.
 */
describe("escapeHtml", () => {
  it("closes every markup channel the source could open", () => {
    expect(escapeHtml("<b>&\"x\"'y'</b>")).toBe("&lt;b&gt;&amp;&quot;x&quot;&#39;y&#39;&lt;/b&gt;");
  });
});

describe("the render contract", () => {
  it("leaves a language the repo's highlighter does not know as plain escaped text", async () => {
    const html = await renderCodeInnerHtml('{"a": "<b>"}', "no-such-language");

    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("numbers every line of a block, and can leave the numbers off", async () => {
    const numbered = await renderCodeBlockHtml("a\nb", { lang: "json" });
    const plain = await renderCodeBlockHtml("a\nb", { lang: "json", lineNumbers: false });

    expect(numbered.match(/data-line=/g)).toHaveLength(2);
    expect(numbered).toContain('data-line="1"');
    expect(numbered).toContain('data-line="2"');
    expect(plain).toBe(
      numbered.replace(/<span data-line-number aria-hidden="true">\d+<\/span>/g, ""),
    );
  });

  it("starts a window's numbers at its first line", async () => {
    const html = await renderCodeBlockHtml("a\nb", { lang: "json", firstLineNumber: 120 });

    expect(html).toContain('data-line="120"');
    expect(html).toContain('data-line="121"');
    expect(html).toContain('<span data-line-number aria-hidden="true">120</span>');
    // The window does not restart at 1: its first line is the file line it came from.
    expect(html).not.toContain('data-line="1"');
  });

  it("injects the facade's token markup for a language the repo highlights", async () => {
    const html = await renderCodeInnerHtml('{"path": "src/a.ts"}', "json");

    expect(html).toContain("--shiki-");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).toContain("src/a.ts");
  });

  it("folds nothing for a block that fits, and removes the middle from the DOM when it folds", async () => {
    const short = Array.from({ length: 12 }, (_, index) => `L${index + 1}`).join("\n");
    expect(await foldCodeBlockHtml(short, { lang: "json", head: 10, tail: 10 })).toBeNull();

    const long = Array.from({ length: 40 }, (_, index) => `L${index + 1}`).join("\n");
    const folded = await foldCodeBlockHtml(long, { lang: "json", head: 10, tail: 10 });
    expect(folded).not.toBeNull();

    // The token markup splits `L11` into spans, so the assertions read the fold's own line
    // numbers: exactly the ten head lines and the ten tail lines, the tail keeping its real
    // numbers instead of restarting at 1.
    const numbers = [...(folded as string).matchAll(/data-line="(\d+)"/g)].map((match) => match[1]);
    expect(numbers).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
      "31",
      "32",
      "33",
      "34",
      "35",
      "36",
      "37",
      "38",
      "39",
      "40",
    ]);
    // The hidden middle is absent from the markup, not hidden by CSS. The discriminator is
    // line 11's *number*: the unfurled markup carries all forty and the fold removes 11-30, so
    // this pair fails if the fold is deleted. (`not.toContain("L11")` would not: the tokenizer
    // splits `L` from `11` even in the unfolded markup.)
    expect(numbers).toHaveLength(20);
    expect(numbers).not.toContain("11");
    expect(numbers).toContain("10");
    expect(numbers).toContain("31");
  });

  it("numbers a folded window's head and tail from the same offset", async () => {
    const long = Array.from({ length: 40 }, (_, index) => `L${index + 1}`).join("\n");
    const folded = await foldCodeBlockHtml(long, {
      lang: "json",
      head: 10,
      tail: 10,
      firstLineNumber: 120,
    });
    expect(folded).not.toBeNull();

    const numbers = [...(folded as string).matchAll(/data-line="(\d+)"/g)].map((match) =>
      Number(match[1]),
    );
    // Ten head lines from the offset, and a tail that continues where the middle ended.
    expect(numbers.slice(0, 10)).toEqual([120, 121, 122, 123, 124, 125, 126, 127, 128, 129]);
    expect(numbers.slice(-10)).toEqual([150, 151, 152, 153, 154, 155, 156, 157, 158, 159]);
  });
});
