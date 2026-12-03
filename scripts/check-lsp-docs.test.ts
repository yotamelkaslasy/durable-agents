import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { LSP_DOC_FILES, RETIRED_LSP_DOC_TOKENS, findLspDocViolations } from "./check-lsp-docs.ts";

let root: string;

/** Write one document, creating its parent directories. */
function seed(relativePath: string, text: string): void {
  const path = join(root, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Seed every watched document with clean text. */
function seedCleanTree(): void {
  for (const file of LSP_DOC_FILES)
    seed(file, `# ${file}\n\nThe one vtsls backend and settings.lsp.vtsls.\n`);
}

beforeEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  root = mkdtempSync(join(tmpdir(), "da-lsp-docs-"));
});

after(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

describe("check-lsp-docs", () => {
  it("passes the clean documentation surface", () => {
    seedCleanTree();
    assert.deepEqual(findLspDocViolations(root), []);
  });

  it("names the document and line for a retired token", () => {
    seedCleanTree();
    seed("packages/host-lsp/README.md", "# host-lsp\n\nA provider registry: registerProvider.\n");
    assert.deepEqual(findLspDocViolations(root), [
      { file: "packages/host-lsp/README.md", line: 3, token: "registerProvider" },
    ]);
  });

  it("reports every retired token and a missing document", () => {
    seedCleanTree();
    seed("README.md", `${RETIRED_LSP_DOC_TOKENS.join(" ")}\n`);
    rmSync(join(root, "docs/architecture.md"));
    const violations = findLspDocViolations(root);
    assert.equal(violations.length, RETIRED_LSP_DOC_TOKENS.length + 1);
    assert.deepEqual(
      violations.filter((entry) => entry.file === "README.md").map((entry) => entry.token),
      [...RETIRED_LSP_DOC_TOKENS],
    );
    assert.deepEqual(
      violations.filter((entry) => entry.token === "(file missing)").map((entry) => entry.file),
      ["docs/architecture.md"],
    );
  });
});
