import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { ToolCallBody } from "./chat-tool-call-body.js";
import type { LspRowModel } from "./lsp-row.js";

/**
 * The reference's body suite (`apps/web/src/features/ai/ui/chat-tool-call-body.test.tsx:1-132`)
 * on this port's highlighter. The render contract is the reference's — the escaped source is
 * the first paint, the token markup is injected asynchronously, the folded middle is not in
 * the DOM — and the engine behind it is this repo's own (spec 04's one named adaptation), so
 * the assertions read `[data-da-code-block]`/`[data-line]` and the token class names rather
 * than `pre.th-code`.
 */

describe("the In/Out vocabulary", () => {
  it("draws JSON arguments as labelled fields, never a raw JSON body", () => {
    const { container } = render(
      <ToolCallBody isFailed={false} inText={'{\n  "path": "src/a.ts",\n  "count": 2\n}'} />,
    );

    const card = container.querySelector("[data-tool-details]");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Arguments");
    expect(card?.textContent).toContain("path");
    expect(card?.textContent).toContain("src/a.ts");
    expect(card?.textContent).toContain("count");
    expect(container.querySelector("pre")).toBeNull();
  });

  it("leaves a shell command in the In block as plain text", () => {
    const { container } = render(<ToolCallBody isFailed={false} inText="$ rg TODO src" />);

    const block = container.querySelector("pre");
    expect(block?.textContent).toBe("$ rg TODO src");
    expect(block?.innerHTML).not.toContain('class="line"');
  });

  it("escapes raw markup in a text result", () => {
    const { container } = render(
      <ToolCallBody isFailed={false} outView={{ kind: "text", text: 'const pattern = "<b>";' }} />,
    );

    const out = container.querySelector("pre");
    expect(out?.innerHTML).not.toContain("<b>");
    expect(out?.textContent).toBe('const pattern = "<b>";');
  });

  it("states an absent state's own words, and a failure's sentence beside them", () => {
    const running = render(<ToolCallBody isFailed={false} emptyText="Running…" />);
    expect(running.container.textContent).toContain("Running…");
    running.unmount();

    const settled = render(<ToolCallBody isFailed={false} emptyText="Completed — no output" />);
    expect(settled.container.textContent).toContain("Completed — no output");
    settled.unmount();

    // A failed call with nothing else at all is the one-line fallback.
    const failed = render(<ToolCallBody isFailed={true} />);
    expect(failed.container.textContent).toContain("Failed.");
    failed.unmount();

    // A distinct error rides below whatever the body already states.
    const distinct = render(<ToolCallBody isFailed={false} outText="raw" distinctError="boom" />);
    expect(distinct.container.textContent).toContain("raw");
    expect(distinct.container.textContent).toContain("boom");
  });
});

describe("the structured cards", () => {
  it("replaces argument JSON and In/Out titles with the read path and one honest window note", async () => {
    const { container, getByRole } = render(
      <ToolCallBody
        isFailed={false}
        inText={'{"path":"src/a.ts","limit":65}'}
        fileInput={{ path: "src/a.ts", limit: 65 }}
        truncated
        outView={{
          kind: "read",
          path: "src/a.ts",
          binary: false,
          truncated: true,
          firstLineNumber: 1,
          totalLines: 361,
          lines: Array.from({ length: 65 }, (_, index) => ({
            number: index + 1,
            text: `line ${index + 1}`,
          })),
        }}
      />,
    );
    expect(getByRole("region", { name: "Read result" }).textContent).toContain("src/a.ts");
    await waitFor(() => expect(container.querySelectorAll("[data-line]")).toHaveLength(65));
    expect(container.textContent?.match(/Showing 65 of 361 lines\./g)).toHaveLength(1);
    expect(container.textContent).not.toMatch(/Show all|hidden|Output truncated|"path"/);
    expect(container.textContent).not.toContain("Out");
    expect(container.textContent).not.toContain("In");
  });

  it("shows the recorded search query and scope in the result card rather than argument JSON", () => {
    const { container, getByRole } = render(
      <ToolCallBody
        isFailed={false}
        inText={'{"pattern":"*.tsx","path":"src"}'}
        fileInput={{ pattern: "*.tsx", path: "src" }}
        outView={{ kind: "paths", paths: ["src/a.tsx"], total: 1, truncated: false }}
      />,
    );
    const card = getByRole("region", { name: "Search result" });
    expect(card.textContent).toContain("*.tsx");
    expect(card.textContent).toContain("src");
    expect(getByRole("region", { name: "Matching paths" }).textContent).toBe("src/a.tsx");
    expect(container.textContent).not.toMatch(/"pattern"|Out|In/);
  });

  it("keeps missing and undecodable search results honest", () => {
    for (const outView of [null, undefined]) {
      const result = render(
        <ToolCallBody
          isFailed={false}
          fileInput={{ pattern: "*.tsx" }}
          inText={'{"pattern":"*.tsx"}'}
          outView={outView}
          emptyText="Completed — no output"
        />,
      );
      expect(result.queryByRole("region", { name: "Search result" })).toBeNull();
      expect(result.container.textContent).toContain("Completed — no output");
      expect(result.container.textContent).not.toMatch(/No paths matched|0 paths/);
      result.unmount();
    }
    const raw = render(
      <ToolCallBody
        isFailed={false}
        fileInput={{ pattern: "*.tsx" }}
        outView={{ kind: "text", text: "Unrecognized result" }}
      />,
    );
    expect(raw.queryByRole("region", { name: "Search result" })).toBeNull();
    expect(raw.container.textContent).toContain("Unrecognized result");
  });

  it("keeps a pending or historical file query readable without inventing results", () => {
    for (const emptyText of [undefined, "Running…", "Stopped — no output"]) {
      const result = render(
        <ToolCallBody
          isFailed={false}
          fileToolName="glob_files"
          fileInput={{ pattern: "*.tsx", path: "src" }}
          inText={'{"pattern":"*.tsx"}'}
          emptyText={emptyText}
        />,
      );
      const card = result.getByRole("region", { name: "Search result" });
      expect(card.textContent).toContain("*.tsx");
      expect(card.textContent).toContain("src");
      expect(card.textContent).toContain(emptyText ?? "No recorded result.");
      expect(card.textContent).not.toMatch(/"pattern"|No paths matched|0 paths/);
      result.unmount();
    }
  });

  it("states a failed read beneath its path rather than restoring argument JSON", () => {
    const { container, getByRole } = render(
      <ToolCallBody
        isFailed
        fileToolName="read"
        fileInput={{ path: "missing.ts" }}
        inText={'{"path":"missing.ts"}'}
        distinctError="File does not exist"
      />,
    );
    expect(getByRole("region", { name: "Read result" }).textContent).toContain("missing.ts");
    expect(container.textContent).toContain("Failed.");
    expect(container.textContent).toContain("File does not exist");
    expect(container.textContent).not.toContain('"path"');
  });

  it("reads No paths matched. and No matches. for a zero-result search", () => {
    const paths = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "paths", paths: [], total: 0, truncated: false }}
      />,
    );
    expect(paths.container.textContent).toContain("No paths matched.");
    expect(paths.container.textContent).not.toContain("0 paths");
    paths.unmount();

    const matches = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "matches", groups: [], total: 0, truncated: false }}
      />,
    );
    expect(matches.container.textContent).toContain("No matches.");
  });

  it("renders every listed path through the shared PathLabel", () => {
    const path = "apps/web/src/features/ai/ui/chat-tool-call-body.tsx";
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "paths", paths: [path], total: 1, truncated: false }}
      />,
    );

    const labels = container.querySelectorAll("[data-slot='path-label']");
    expect(labels).toHaveLength(1);
    expect(labels[0]?.getAttribute("title")).toBe(path);
    expect(labels[0]?.textContent).toBe(path);
  });

  it("renders a listing result as an entries card with directories marked", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{
          kind: "entries",
          entries: [
            { path: "src", name: "src", kind: "dir" },
            { path: "a.ts", name: "a.ts", kind: "file" },
          ],
        }}
      />,
    );

    expect(container.textContent).toContain("src/");
    expect(container.textContent).toContain("a.ts");
  });

  it("routes a diff view through the shipped DiffBlock", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "diff", path: "src/a.ts", diff: "--- a/x\n+++ b/x\n-old\n+new" }}
      />,
    );
    expect(container.querySelector("[data-diff-block]")).not.toBeNull();
  });

  it("draws a diff as the whole body when the row marks it diff-only", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        inText={'{\n  "path": "src/a.ts"\n}'}
        outView={{ kind: "diff", path: "src/a.ts", diff: "--- a/x\n+++ b/x\n-old\n+new" }}
        diffOnly
      />,
    );

    expect(container.querySelector("[data-diff-block]")).not.toBeNull();
    // The diff already names the file and the change, so neither the arguments nor the
    // In/Out titles are restated.
    expect(container.textContent).not.toContain("In");
    expect(container.textContent).not.toContain("Out");
    expect(container.textContent).not.toContain('"path"');
  });

  it("renders a git-status card with its branch and dirty count", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "git-status", branch: "main", dirty: ["a.ts"] }}
      />,
    );
    expect(container.textContent).toContain("main · 1 dirty file");
  });

  it("wraps the free-form text card instead of scrolling long lines", () => {
    const { container } = render(
      <ToolCallBody isFailed={false} outView={{ kind: "text", text: "x".repeat(400) }} />,
    );
    expect(container.querySelector("pre")?.className).toMatch(/cardScrollRegion/);
  });

  it("draws a binary read as a statement, not a block", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{
          kind: "read",
          path: "a.bin",
          lines: [],
          binary: true,
          truncated: false,
          firstLineNumber: 1,
        }}
      />,
    );
    expect(container.textContent).toContain("Binary file");
    expect(container.querySelector("[data-da-code-block]")).toBeNull();
  });

  it("states an image read's committed facts with the no-downscale absence folded in", () => {
    // The host commits the block's media type, decoded size and header dimensions; the facts
    // line also carries this host's no-downscale absence, and D8 leaves the bytes unserveable.
    const sized = render(
      <ToolCallBody
        isFailed={false}
        outView={{
          kind: "image",
          path: "shots/pixel.png",
          mimeType: "image/png",
          bytes: 68,
          width: 240,
          height: 120,
        }}
      />,
    );
    expect(sized.container.textContent).toContain(
      "image/png · 240x120px · 68 bytes · not downscaled",
    );
    expect(sized.container.textContent).toContain("Image result — preview not shown");
    sized.unmount();

    // No committed fact: no facts line, so no number and no absence sentence either.
    const bare = render(
      <ToolCallBody isFailed={false} outView={{ kind: "image", path: "shots/pixel.png" }} />,
    );
    expect(bare.container.textContent).toContain("Image result — preview not shown");
    expect(bare.container.textContent).not.toContain("not downscaled");
    expect(bare.container.textContent).not.toMatch(/\d+x\d+px|\d+ bytes/);
    bare.unmount();
  });

  it("states how much of the file a windowed read returned", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{
          kind: "read",
          path: "src/a.ts",
          lines: [
            { number: 1, text: "a" },
            { number: 2, text: "b" },
          ],
          binary: false,
          truncated: true,
          firstLineNumber: 1,
          totalLines: 400,
        }}
      />,
    );

    // Upstream's ReadBlock toolbar note, drawn as this card's own note line.
    expect(container.textContent).toContain("Showing 2 of 400 lines.");
    expect(container.textContent).not.toContain("Showing the first 2 lines.");
  });

  it("renders the recovery line below a capped card", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        outView={{ kind: "paths", paths: ["a.ts", "b.ts"], total: 40, truncated: true }}
      />,
    );
    expect(container.querySelector("[data-tool-recovery]")?.textContent).toBe(
      "Showing the first 2 of 40 paths. Narrow the pattern or the path to see the rest.",
    );
  });
});

describe("the capped read card", () => {
  const longRead = {
    kind: "read" as const,
    path: "src/long.ts",
    binary: false,
    truncated: false,
    firstLineNumber: 1,
    lines: Array.from({ length: 40 }, (_, index) => ({
      number: index + 1,
      text: `L${index + 1}PAD`,
    })),
  };

  it("keeps every returned line in one keyboard-accessible scrollport, without a second fold", async () => {
    const { container, getByRole } = render(<ToolCallBody isFailed={false} outView={longRead} />);
    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());
    const contents = getByRole("region", { name: "File contents" });
    expect(contents.tabIndex).toBe(0);
    expect(contents.textContent).toContain("L1PAD");
    expect(contents.textContent).toContain("L20PAD");
    expect(contents.textContent).toContain("L40PAD");
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).not.toContain("hidden");
  });

  it("grows no fold control for a short read", async () => {
    const short = { ...longRead, lines: longRead.lines.slice(0, 4) };
    const { container } = render(<ToolCallBody isFailed={false} outView={short} />);

    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("[data-da-code-block]")?.textContent).toContain("L4PAD");
  });

  it("keeps the real line numbers on every returned line", async () => {
    const { container } = render(<ToolCallBody isFailed={false} outView={longRead} />);
    await waitFor(() =>
      expect(container.querySelectorAll("[data-line]").length).toBeGreaterThan(0),
    );

    const numbers = Array.from(container.querySelectorAll("[data-line]")).map((line) =>
      line.getAttribute("data-line"),
    );
    expect(numbers).toHaveLength(40);
    expect(numbers.slice(0, 10)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(numbers.slice(-10)).toEqual([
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
  });

  it("starts the read gutter at the call's offset", async () => {
    const readWindow = { ...longRead, firstLineNumber: 120, lines: longRead.lines.slice(0, 4) };
    const { container } = render(<ToolCallBody isFailed={false} outView={readWindow} />);

    await waitFor(() => expect(container.querySelector("[data-line-number]")).not.toBeNull());
    const gutter = Array.from(container.querySelectorAll("[data-line-number]")).map(
      (line) => line.textContent,
    );
    expect(gutter).toEqual(["120", "121", "122", "123"]);
    expect(container.querySelector("[data-line]")?.getAttribute("data-line")).toBe("120");
  });
});

describe("the lsp result card", () => {
  const model: LspRowModel = {
    title: "LSP hover src/a.ts:3:7",
    operation: "hover",
    path: "src/a.ts",
    location: { line: 3, character: 7 },
    result: { kind: "hover", contents: "x: number;", range: null },
  };

  it("draws the decoded card as the body, in place of the In/Out text", () => {
    const { container } = render(
      <ToolCallBody isFailed={false} inText={'{"operation":"hover"}'} lsp={model} />,
    );
    expect(container.querySelector("[data-tool-lsp]")).not.toBeNull();
    expect(container.textContent).toContain("LSP hover src/a.ts:3:7");
    expect(container.textContent).toContain("x: number;");
    // The card is the whole body: the In/Out labels do not render for this row.
    expect(container.textContent).not.toContain("Out");
    expect(container.querySelector("pre")?.textContent).toBe("x: number;");
  });

  it("keeps the In/Out fallback when no model decodes", () => {
    const explicitNull = render(<ToolCallBody isFailed={false} lsp={null} outText="raw result" />);
    expect(explicitNull.container.querySelector("[data-tool-lsp]")).toBeNull();
    expect(explicitNull.container.textContent).toContain("raw result");
    explicitNull.unmount();

    const absent = render(<ToolCallBody isFailed={false} outText="No results." />);
    expect(absent.container.querySelector("[data-tool-lsp]")).toBeNull();
    expect(absent.container.textContent).toContain("No results.");
  });
});
describe("the terminal card", () => {
  const sendView = {
    kind: "send" as const,
    sessionId: "t1",
    text: "ls\n",
    waitReason: "stdin_read" as const,
    sessionStatus: { kind: "running" as const },
    viewport: "file.txt",
    truncated: false,
  };

  it("draws the decoded terminal card as the body, in place of the In/Out text", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        inText={'{"sessionId":"t1","text":"ls"}'}
        outText="raw result"
        terminalView={sendView}
      />,
    );
    expect(container.querySelector("[data-tool-terminal='send']")).not.toBeNull();
    expect(container.textContent).toContain("Terminal t1");
    expect(container.textContent).toContain("file.txt");
    // The card is the whole body: the In/Out labels do not render for this row.
    expect(container.textContent).not.toContain("Out");
    expect(container.textContent).not.toContain("raw result");
  });

  it("keeps the In/Out fallback for a failure view and for no view at all", () => {
    const failure = render(
      <ToolCallBody
        isFailed={true}
        terminalView={{ kind: "failure", tool: "terminal_send" }}
        outText="terminal refused"
      />,
    );
    expect(failure.container.querySelector("[data-tool-terminal]")).toBeNull();
    expect(failure.container.textContent).toContain("terminal refused");
    failure.unmount();

    for (const absent of [null, undefined]) {
      const fallback = render(
        <ToolCallBody isFailed={false} terminalView={absent} outText="raw result" />,
      );
      expect(fallback.container.querySelector("[data-tool-terminal]")).toBeNull();
      expect(fallback.container.textContent).toContain("raw result");
      fallback.unmount();
    }
  });
});

describe("the Code row's two surfaces", () => {
  const program = "const answer: number = 42\nreturn answer";

  it("renders the program under its toolbar, then the output under OUT", async () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        inCode={{ code: program, lang: "ts" }}
        outText={"script done\nsecond line"}
      />,
    );

    const codeCard = container.querySelector("[data-code-card]");
    expect(codeCard).not.toBeNull();
    // The In surface's banner is the language, never the generic `In` heading.
    expect(codeCard?.querySelector("[data-code-block-banner]")?.textContent).toContain(
      "typescript",
    );
    expect(container.textContent).not.toContain("In");
    // The highlighter's numbered block is the program, not the argument JSON.
    await waitFor(() => {
      expect(codeCard?.querySelectorAll("[data-line-number]")).toHaveLength(2);
    });
    expect(codeCard?.textContent).toContain("const answer");

    const outCard = container.querySelector("[data-code-out]");
    expect(outCard?.textContent).toContain("OUT");
    expect(outCard?.textContent).toContain("script done");
    // The generic `Out` heading does not double the card's own label.
    expect(container.textContent).not.toContain("Out");
  });

  it("wraps the program by default and flips to nowrap from the toolbar", () => {
    const { container } = render(
      <ToolCallBody isFailed={false} inCode={{ code: program, lang: "ts" }} />,
    );

    const codeCard = container.querySelector("[data-code-card]");
    expect(codeCard?.getAttribute("data-code-wrap")).toBe("true");
    // The control names the action and carries the state, the Markdown fence's own contract.
    const toggle = screen.getByRole("button", { name: "No wrap" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(toggle);

    expect(codeCard?.getAttribute("data-code-wrap")).toBe("false");
    expect(screen.getByRole("button", { name: "Wrap lines" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("copies the program through the toolbar", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      render(<ToolCallBody isFailed={false} inCode={{ code: program, lang: "ts" }} />);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      });

      expect(writeText).toHaveBeenCalledWith(program);
      expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(window.navigator, "clipboard");
    }
  });

  it("states a failed script's output in the error tone", () => {
    const { container } = render(
      <ToolCallBody isFailed={true} inCode={{ code: program, lang: "ts" }} outText="boom" />,
    );

    const value = container.querySelector("[data-code-out] [data-error='true']");
    expect(value?.textContent).toContain("boom");
  });

  it("renders no OUT surface when the script recorded no output", () => {
    const { container } = render(
      <ToolCallBody
        isFailed={false}
        inCode={{ code: program, lang: "ts" }}
        emptyText="Completed — no output"
      />,
    );

    expect(container.querySelector("[data-code-out]")).toBeNull();
    expect(container.textContent).toContain("Completed — no output");
  });
});
