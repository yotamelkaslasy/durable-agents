import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import {
  checkMarkdownLinks,
  documentAnchors,
  githubSlug,
  markdownLinkSourcePaths,
} from "./verify-md-links.ts";

let temp: string;

function seed(relativePath: string, content: string): void {
  const file = join(temp, relativePath);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

function violations(sourcePaths: readonly string[]): string[] {
  return checkMarkdownLinks(temp, sourcePaths).violations.map((violation) => {
    const reason =
      violation.reason === "target" ? "target does not exist" : "no such anchor in target";
    return `${violation.file}:${violation.line}  ${violation.url}  (${reason})`;
  });
}

before(() => {
  temp = mkdtempSync(join(tmpdir(), "da-md-links-"));
});

beforeEach(() => {
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp);
});

after(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe("the Markdown link gate", () => {
  it("accepts a relative file, an image, a definition and a heading anchor", () => {
    seed(
      "docs/page.md",
      [
        "# Page",
        "",
        "## A Section",
        "",
        "[target](./target.md)",
        "![image](./image.png)",
        "[definition][one] and [anchor](#a-section)",
        "",
        "[one]: ./target.md",
        "",
      ].join("\n"),
    );
    seed("docs/target.md", "# Target\n");
    seed("docs/image.png", "");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("rejects a relative target that does not exist", () => {
    seed("docs/page.md", "# Page\n\n[broken](./missing.md)\n");
    assert.deepEqual(violations(["docs/page.md"]), [
      "docs/page.md:3  ./missing.md  (target does not exist)",
    ]);
  });

  it("checks an image destination too", () => {
    seed("docs/page.md", "# Page\n\n![logo](./missing.png)\n");
    assert.deepEqual(violations(["docs/page.md"]), [
      "docs/page.md:3  ./missing.png  (target does not exist)",
    ]);
  });

  it("rejects a fragment that names no heading or explicit anchor", () => {
    seed("docs/page.md", "# Page\n\n[broken](./target.md#absent)\n");
    seed("docs/target.md", "# Target\n\n## Present\n");
    assert.deepEqual(violations(["docs/page.md"]), [
      "docs/page.md:3  ./target.md#absent  (no such anchor in target)",
    ]);
  });

  it("accepts an explicit <a id> anchor in the target", () => {
    seed("docs/page.md", "# Page\n\n[custom](./target.md#custom-anchor)\n");
    seed("docs/target.md", '# Target\n\n<a id="custom-anchor"></a>\n');
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("accepts renderer-owned #L line-range fragments on any target", () => {
    seed(
      "docs/page.md",
      "# Page\n\n[one](./target.md#L10)\n[two](./target.md#L10-L20)\n[three](./code.ts#L5)\n",
    );
    seed("docs/target.md", "# Target\n");
    seed("docs/code.ts", "");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("ignores links in fenced code, inline code and HTML comments", () => {
    seed(
      "docs/page.md",
      [
        "# Page",
        "",
        "```markdown",
        "[fenced](./missing-fenced.md)",
        "```",
        "",
        "`[inline](./missing-inline.md)`",
        "",
        "<!-- [comment](./missing-comment.md)",
        "[also](./missing-comment-2.md) -->",
        "",
      ].join("\n"),
    );
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("skips scheme, protocol-relative and root-absolute targets, and strips a query", () => {
    seed(
      "docs/page.md",
      [
        "# Page",
        "",
        "[web](https://example.com/missing.md)",
        "[mail](mailto:docs@example.com)",
        "[relative](//example.com/missing.md)",
        "[root](/missing.md)",
        "[query](./target.md?plain=1)",
        "",
      ].join("\n"),
    );
    seed("docs/target.md", "# Target\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("percent-decodes a path and a fragment", () => {
    seed("docs/page.md", "# Page\n\n[file](./My%20File.md)\n[fragment](./target.md#c%2Dsharp)\n");
    seed("docs/My File.md", "# My File\n");
    seed("docs/target.md", "# Target\n\n## C# Sharp\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("reads destinations carrying a title, bare or angle-bracketed", () => {
    seed(
      "docs/page.md",
      [
        "# Page",
        "",
        '[one](./target.md "Title")',
        "[two](<./target.md>)",
        "[three][ref]",
        "",
        '[ref]: ./target.md "Title"',
        "",
      ].join("\n"),
    );
    seed("docs/target.md", "# Target\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("reports a reference definition whose target is missing", () => {
    seed("docs/page.md", "# Page\n\n[one]: ./missing.md\n");
    assert.deepEqual(violations(["docs/page.md"]), [
      "docs/page.md:3  ./missing.md  (target does not exist)",
    ]);
  });

  it("does not read a four-space-indented line as a reference definition", () => {
    seed("docs/page.md", "# Page\n\n    [one]: ./missing.md\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("does not read an escaped bracket as a link", () => {
    seed("docs/page.md", "# Page\n\n\\[not a link](./missing.md)\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("reads both the link and the image in a nested image link", () => {
    seed("docs/page.md", "# Page\n\n[![logo](./logo.png)](./target.md)\n");
    seed("docs/logo.png", "");
    seed("docs/target.md", "# Target\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("keeps underscore content inside an inline code span in the slug", () => {
    assert.deepEqual(
      [...documentAnchors("## Publishing packages (PAT, not `GITEA_TOKEN`)\n")],
      ["publishing-packages-pat-not-gitea_token"],
    );
    seed(
      "docs/page.md",
      "# Page\n\n[token](./target.md#publishing-packages-pat-not-gitea_token)\n",
    );
    seed("docs/target.md", "## Publishing packages (PAT, not `GITEA_TOKEN`)\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("slugs a heading through a markdown link's text", () => {
    assert.deepEqual(
      [...documentAnchors("## See [the guide](./guide.md) here\n")],
      ["see-the-guide-here"],
    );
    seed("docs/page.md", "# Page\n\n[guide](./target.md#see-the-guide-here)\n");
    seed("docs/target.md", "## See [the guide](./guide.md) here\n");
    seed("docs/guide.md", "# Guide\n");
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("drops emphasis markers from a heading", () => {
    assert.deepEqual(
      [...documentAnchors("## A *bold* and ~~struck~~ title\n")],
      ["a-bold-and-struck-title"],
    );
    assert.deepEqual([...documentAnchors("## Title ##\n")], ["title"]);
  });

  it("suffixes duplicate headings in document order", () => {
    assert.deepEqual(
      [...documentAnchors("# Repeat\n\n# Repeat-1\n\n# Repeat\n")],
      ["repeat", "repeat-1", "repeat-2"],
    );
    seed("docs/page.md", "# Page\n\n[ok](./target.md#repeat-2)\n[bad](./target.md#repeat-3)\n");
    seed("docs/target.md", "# Repeat\n\n# Repeat-1\n\n# Repeat\n");
    assert.deepEqual(violations(["docs/page.md"]), [
      "docs/page.md:4  ./target.md#repeat-3  (no such anchor in target)",
    ]);
  });

  it("registers no anchor from fenced code, inline code or a comment", () => {
    const source = [
      "```html",
      '<a id="fenced"></a>',
      "```",
      "",
      '`<a id="inline"></a>`',
      "",
      '<!-- <a id="commented"></a> -->',
      "",
    ].join("\n");
    assert.deepEqual([...documentAnchors(source)], []);
  });

  it("slugs the way GitHub does", () => {
    assert.equal(githubSlug("Showcase: web_fetch"), "showcase-web_fetch");
    assert.equal(githubSlug("Upstream behavior (verified)"), "upstream-behavior-verified");
  });
});

describe("the Markdown link corpus", () => {
  it("walks the authored tree and skips frozen records and vendor directories", () => {
    seed("AGENTS.md", "# Root\n");
    seed("README.md", "# Readme\n");
    seed("packages/AGENTS.md", "# Packages\n");
    seed("packages/host-system-prompt/README.md", "# Readme\n");
    seed("apps/web/PRODUCT.md", "# Product\n");
    seed("docs/a.md", "# A\n");
    seed("docs/nested/deep.md", "# Deep\n");
    seed("docs/reviews/archive/old.md", "# Old\n");
    seed("docs/reviews/active.md", "# Active\n");
    seed("docs/designs/2026-01-02-design.md", "# Design\n");
    seed("docs/designs/reviews/2026-01-02-design/1/consolidated_review_report.md", "# Review\n");
    seed(".agents/egm/vendored.md", "# Vendored\n");
    seed(".agents/skills/demo/SKILL.md", "# Skill\n");
    seed("node_modules/pkg/readme.md", "# Vendor\n");
    seed("docs/build/out.md", "# Build\n");
    seed("docs/.git/config.md", "# Git\n");
    seed("docs/tmp/scratch.md", "# Tmp\n");
    assert.deepEqual(markdownLinkSourcePaths(temp), [
      ".agents/skills/demo/SKILL.md",
      "AGENTS.md",
      "README.md",
      "apps/web/PRODUCT.md",
      "docs/a.md",
      "docs/designs/2026-01-02-design.md",
      "docs/nested/deep.md",
      "docs/reviews/active.md",
      "docs/reviews/archive/old.md",
      "packages/AGENTS.md",
      "packages/host-system-prompt/README.md",
    ]);
  });

  it("skips a source file that does not exist", () => {
    seed("docs/a.md", "# A\n");
    assert.deepEqual(markdownLinkSourcePaths(temp), ["docs/a.md"]);
  });

  it("skips nested agent worktrees but keeps scanning primary .agents sources", () => {
    seed(".agents/worktrees/design-96/docs/copied.md", "# Copied\n\n[broken](./missing.md)\n");
    seed(".agents/skills/demo/SKILL.md", "# Skill\n\n[guide](../../../docs/guide.md)\n");
    seed("docs/guide.md", "# Guide\n");
    seed("docs/worktrees/kept.md", "# Kept\n");
    seed("docs/page.md", "# Page\n\n[broken](./missing.md)\n");
    assert.deepEqual(markdownLinkSourcePaths(temp), [
      ".agents/skills/demo/SKILL.md",
      "docs/guide.md",
      "docs/page.md",
      "docs/worktrees/kept.md",
    ]);
    assert.deepEqual(violations(markdownLinkSourcePaths(temp)), [
      "docs/page.md:3  ./missing.md  (target does not exist)",
    ]);
  });

  it("excludes design review evidence as a source but resolves links into it", () => {
    seed(
      "docs/designs/reviews/2026-01-02-design/1/resolution.md",
      "[broken](../../../../nowhere.md)\n",
    );
    seed("docs/page.md", "[evidence](designs/reviews/2026-01-02-design/1/resolution.md)\n");
    assert.deepEqual(markdownLinkSourcePaths(temp), ["docs/page.md"]);
    assert.deepEqual(violations(["docs/page.md"]), []);
  });

  it("excludes vendored EGM text as a source", () => {
    seed(".agents/egm/vendored.md", "[broken](../../../nowhere.md)\n");
    seed("docs/a.md", "# A\n");
    assert.deepEqual(markdownLinkSourcePaths(temp), ["docs/a.md"]);
  });

  it("reports how many files it checked", () => {
    seed("docs/a.md", "# A\n");
    seed("docs/b.md", "# B\n");
    assert.equal(checkMarkdownLinks(temp, ["docs/a.md", "docs/b.md"]).checked, 2);
  });
});

describe("the repository Markdown tree", () => {
  it("accepts the repository tree", () => {
    assert.deepEqual(checkMarkdownLinks().violations, []);
  });
});
