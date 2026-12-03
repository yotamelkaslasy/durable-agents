/**
 * verify-docs-index.ts
 *
 * Gate over the documentation tree: the docs/README.md index lists every
 * docs/ file and every entry names a real file (both directions), the tree
 * stays inside its file and line budgets, the AGENTS.md files stay inside
 * their line caps, and every package carries a README.
 *
 * Usage: tsx scripts/verify-docs-index.ts
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Budgets. docs/AGENTS.md states these; keep them in sync.
// Raised from 26 files / 8,000 lines on 2026-11-08 for the Hermes reference tier
// (a second surveyed upstream, one page per subsystem), then from 40 / 12,000 on
// 2026-11-09 for that tier's second pass: three pages for package policy, the
// operator CLI and the interaction layer. Raised from 43 to 45 on 2026-11-18 for
// the two React performance reports.
export const DOCS_MAX_FILES = 45;
export const DOCS_MAX_LINES = 13_500;
export const FILE_MAX_LINES = 500;
/** The design tier under docs/; governed by its own header and sitemap rules, not this index. */
const DESIGN_PREFIX = "designs/";

function isCuratedDoc(path: string): boolean {
  return !path.startsWith(DESIGN_PREFIX);
}
export const ROOT_AGENTS_MAX_LINES = 100;
export const SUBTREE_AGENTS_MAX_LINES = 40;

export interface Violation {
  message: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function repoRel(root: string, p: string): string {
  return relative(root, p).split("\\").join("/");
}

function lineCount(p: string): number {
  return readFileSync(p, "utf8").split("\n").length;
}

/** Paths listed in docs/README.md, relative to docs/ (no fragment/query). */
export function indexedPaths(root: string): string[] {
  const index = join(root, "docs", "README.md");
  if (!existsSync(index)) return [];
  const paths: string[] = [];
  for (const line of readFileSync(index, "utf8").split("\n")) {
    const m = line.match(/\[[^\]]*\]\(([^)]+)\)/);
    if (!m) continue;
    const target = m[1];
    if (!target || target.startsWith("http") || target.startsWith("#")) continue;
    paths.push(target.split("#")[0]!.split("?")[0]!);
  }
  return paths;
}

/** Markdown files under docs/, relative to docs/. */
export function docsFiles(root: string): string[] {
  const docs = join(root, "docs");
  if (!existsSync(docs)) return [];
  return walk(docs)
    .filter((p) => p.endsWith(".md"))
    .map((p) => repoRel(root, p).replace(/^docs\//, ""));
}

export function checkIndex(root: string): Violation[] {
  const v: Violation[] = [];
  const listed = new Set(indexedPaths(root).filter(isCuratedDoc));
  const actual = new Set(docsFiles(root).filter(isCuratedDoc));
  actual.delete("README.md"); // the index does not list itself
  for (const f of actual) {
    if (!listed.has(f)) v.push({ message: "docs/README.md is missing an entry for docs/" + f });
  }
  for (const f of listed) {
    if (!actual.has(f))
      v.push({ message: "docs/README.md lists docs/" + f + ", which does not exist" });
  }
  return v;
}

export function checkBudgets(root: string): Violation[] {
  const v: Violation[] = [];
  const files = docsFiles(root).filter(isCuratedDoc);
  if (files.length + 1 > DOCS_MAX_FILES) {
    v.push({
      message: "docs/ has " + (files.length + 1) + " files, over the " + DOCS_MAX_FILES + " budget",
    });
  }
  let totalLines = 0;
  for (const rel of files) {
    const n = lineCount(join(root, "docs", rel));
    totalLines += n;
    if (n > FILE_MAX_LINES) {
      v.push({
        message:
          "docs/" +
          rel +
          " is " +
          n +
          " lines, over the " +
          FILE_MAX_LINES +
          "-line per-file budget",
      });
    }
  }
  totalLines += lineCount(join(root, "docs", "README.md"));
  if (totalLines > DOCS_MAX_LINES) {
    v.push({
      message: "docs/ is " + totalLines + " lines, over the " + DOCS_MAX_LINES + " budget",
    });
  }
  const rootAgents = lineCount(join(root, "AGENTS.md"));
  if (rootAgents > ROOT_AGENTS_MAX_LINES) {
    v.push({
      message: "AGENTS.md is " + rootAgents + " lines, over the " + ROOT_AGENTS_MAX_LINES + " cap",
    });
  }
  for (const f of ["docs/AGENTS.md", "packages/AGENTS.md"]) {
    const n = lineCount(join(root, f));
    if (n > SUBTREE_AGENTS_MAX_LINES) {
      v.push({ message: f + " is " + n + " lines, over the " + SUBTREE_AGENTS_MAX_LINES + " cap" });
    }
  }
  return v;
}

export function checkPackageReadmes(root: string): Violation[] {
  const v: Violation[] = [];
  const packages = join(root, "packages");
  if (!existsSync(packages)) return v;
  for (const entry of readdirSync(packages)) {
    const dir = join(packages, entry);
    if (!statSync(dir).isDirectory()) continue;
    if (existsSync(join(dir, "package.json")) && !existsSync(join(dir, "README.md"))) {
      v.push({ message: "packages/" + entry + " has no README.md" });
    }
  }
  return v;
}

export function findViolations(root: string = process.cwd()): Violation[] {
  return [...checkIndex(root), ...checkBudgets(root), ...checkPackageReadmes(root)];
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  const violations = findViolations();
  if (violations.length === 0) {
    console.log("verify-docs-index: docs index, budgets and package READMEs all pass.");
    process.exitCode = 0;
  } else {
    for (const v of violations) console.log("verify-docs-index: " + v.message);
    process.exitCode = 1;
  }
}
