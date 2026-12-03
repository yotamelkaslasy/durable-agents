import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { DOCS_MAX_FILES, DOCS_MAX_LINES, findViolations } from "./verify-docs-index.ts";

let temp: string;

function seed(relativePath: string, content: string): void {
  const file = join(temp, relativePath);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

function messages(): string[] {
  return findViolations(temp).map((v) => v.message);
}

function seedValidTree(): void {
  seed(
    "docs/README.md",
    "# Docs index\n\n| [AGENTS.md](AGENTS.md) | C |\n| [architecture.md](architecture.md) | A |\n| [reference/guide.md](reference/guide.md) | G |\n",
  );
  seed("docs/architecture.md", "arch\n");
  seed("docs/reference/guide.md", "guide\n");
  seed("AGENTS.md", "root\n");
  seed("docs/AGENTS.md", "docs\n");
  seed("packages/AGENTS.md", "packages\n");
  seed("packages/foo/package.json", "{}\n");
  seed("packages/foo/README.md", "foo\n");
}

before(() => {
  temp = mkdtempSync(join(tmpdir(), "da-docs-index-"));
});

beforeEach(() => {
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp);
});

after(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe("verify-docs-index", () => {
  it("passes a complete tree", () => {
    seedValidTree();
    assert.deepEqual(messages(), []);
  });

  it("excludes design records from the curated file and line budgets", () => {
    seedValidTree();
    seed("docs/designs/2026-11-12-example.md", "x\n".repeat(600));
    assert.deepEqual(messages(), []);
  });

  it("ignores a design entry in the docs index", () => {
    seedValidTree();
    seed("docs/designs/2026-11-12-example.md", "x\n");
    seed(
      "docs/README.md",
      "# Docs index\n\n| [AGENTS.md](AGENTS.md) | C |\n| [architecture.md](architecture.md) | A |\n| [reference/guide.md](reference/guide.md) | G |\n| [design](designs/2026-11-12-example.md) | D |\n",
    );
    assert.deepEqual(messages(), []);
  });

  it("fails on an unindexed docs file", () => {
    seedValidTree();
    seed("docs/roadmap.md", "roadmap\n");
    assert.ok(messages().some((m) => m.includes("missing an entry for docs/roadmap.md")));
  });

  it("fails on a dangling index entry", () => {
    seedValidTree();
    seed(
      "docs/README.md",
      "# Docs index\n\n| [architecture.md](architecture.md) | A |\n| [gone.md](gone.md) | G |\n",
    );
    assert.ok(messages().some((m) => m.includes("lists docs/gone.md, which does not exist")));
  });

  it("fails on an over-budget file", () => {
    seedValidTree();
    seed("docs/architecture.md", "x\n".repeat(501));
    assert.ok(messages().some((m) => m.includes("over the 500-line per-file budget")));
  });

  it("applies the per-file budget to nested reference files", () => {
    seedValidTree();
    seed("docs/reference/guide.md", "x\n".repeat(501));
    assert.ok(
      messages().some(
        (m) => m.includes("docs/reference/guide.md") && m.includes("per-file budget"),
      ),
    );
  });

  it("fails when the docs file budget is exceeded", () => {
    seedValidTree();
    for (let index = 1; index <= DOCS_MAX_FILES - 3; index += 1) {
      seed(`docs/page-${index}.md`, "page\n");
    }
    assert.ok(messages().some((m) => m.includes(`over the ${DOCS_MAX_FILES} budget`)));
  });

  it("fails when the docs line budget is exceeded", () => {
    seedValidTree();
    seed("docs/architecture.md", "x\n".repeat(DOCS_MAX_LINES - 300));
    seed("docs/reference/guide.md", "x\n".repeat(400));
    assert.ok(messages().some((m) => m.includes(`over the ${DOCS_MAX_LINES} budget`)));
  });

  it("fails on a package without a README", () => {
    seedValidTree();
    seed("packages/bar/package.json", "{}\n");
    assert.ok(messages().some((m) => m === "packages/bar has no README.md"));
  });

  it("fails on an over-cap root AGENTS.md", () => {
    seedValidTree();
    seed("AGENTS.md", "x\n".repeat(100));
    assert.ok(messages().some((m) => m.includes("AGENTS.md is 101 lines, over the 100 cap")));
  });

  it("fails on an over-cap subtree AGENTS.md", () => {
    seedValidTree();
    seed("docs/AGENTS.md", "x\n".repeat(40));
    assert.ok(messages().some((m) => m.includes("docs/AGENTS.md is 41 lines, over the 40 cap")));
  });
});
