/**
 * check-lsp-docs.ts
 *
 * Gate over the LSP documentation surface: every file that describes the capability must
 * not name the retired provider vocabulary or the legacy settings field. The token list
 * and the file list are the approved design's Documentation truth check; the three LSP
 * stages keep them true in the stage whose behavior makes each fact true.
 *
 * Usage: vpx scripts/check-lsp-docs.ts
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Repository root: the script lives in `scripts/`. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every document whose text describes the one-backend LSP capability. */
export const LSP_DOC_FILES = [
  "README.md",
  "docs/architecture.md",
  "docs/reference/dsh/execution-services.md",
  "packages/contracts/src/README.md",
  "packages/contracts/src/wire/README.md",
  "packages/host-lsp/README.md",
  "packages/host-lsp/src/README.md",
  "packages/host-lsp/src/stdio/README.md",
  "packages/host-tools/README.md",
  "apps/web/app/features/settings/ui/README.md",
  "apps/web/app/routes/dashboard/settings/lsp/README.md",
] as const;

/** The retired vocabulary: a provider registry, its ids and the legacy section path. */
export const RETIRED_LSP_DOC_TOKENS = [
  "settings.lsp.servers",
  "registerProvider",
  "LspProviderId",
  "hasProviders",
  "four-operation",
] as const;

/** One retired token found in one document. */
export interface LspDocViolation {
  /** Repository-relative document path. */
  readonly file: string;
  /** 1-based line, or 0 when the document is missing. */
  readonly line: number;
  /** The retired token, or `(file missing)` for an absent document. */
  readonly token: string;
}

/**
 * Find every retired-token occurrence across the LSP documentation surface.
 * @param root - repository root to resolve the documents against.
 * @returns one violation per occurrence, plus one per missing document.
 */
export function findLspDocViolations(root: string = ROOT): LspDocViolation[] {
  const violations: LspDocViolation[] = [];
  for (const file of LSP_DOC_FILES) {
    let text: string;
    try {
      text = readFileSync(resolve(root, file), "utf8");
    } catch {
      violations.push({ file, line: 0, token: "(file missing)" });
      continue;
    }
    for (const [index, line] of text.split("\n").entries()) {
      for (const token of RETIRED_LSP_DOC_TOKENS) {
        if (line.includes(token)) violations.push({ file, line: index + 1, token });
      }
    }
  }
  return violations;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const violations = findLspDocViolations();
  if (violations.length === 0) {
    console.log(
      `check-lsp-docs: ${String(LSP_DOC_FILES.length)} document(s) checked, no retired LSP vocabulary.`,
    );
    process.exitCode = 0;
  } else {
    for (const violation of violations) {
      console.error(`  ${violation.file}:${String(violation.line)}  ${violation.token}`);
    }
    console.error(`check-lsp-docs: ${String(violations.length)} retired LSP token(s) in the docs.`);
    process.exitCode = 1;
  }
}
