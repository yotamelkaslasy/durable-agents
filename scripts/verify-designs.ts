/**
 * verify-designs.ts
 *
 * Gate over the design record tier (`docs/designs/`): every design has a valid
 * header and status, the required sections for its status, a matching
 * `docs/designs/reviews/<stem>/<cycle>/` folder when approved or implemented,
 * one retained review cycle once a design leaves draft/proposed,
 * the tier stays inside its file and line budget, the rules summary
 * (`docs/designs/README.md`) points at the rules, and `docs/designs/SITEMAP.md`
 * equals the table regenerated from the design headers.
 *
 * Usage: tsx scripts/verify-designs.ts [--write-sitemap]
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Repository root: the script lives in `scripts/`. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Tier budget. docs/designs/README.md states these; keep them in sync. */
export const DESIGN_MAX_FILES = 200;
export const DESIGN_MAX_LINES = 60_000;
/** The rules summary is short; the design holds the detail. */
export const RULES_MAX_LINES = 100;
/** An archived design compacts to its summary. */
export const ARCHIVED_MAX_LINES = 15;

export const DESIGN_DIR = "docs/designs";
export const REVIEWS_DIR = "docs/designs/reviews";
export const SITEMAP_PATH = "docs/designs/SITEMAP.md";
export const RULES_PATH = "docs/designs/README.md";

export const STATUSES = [
  "draft",
  "proposed",
  "approved",
  "implemented",
  "superseded",
  "archived",
  "rejected",
] as const;
export type DesignStatus = (typeof STATUSES)[number];

/** The required H2 sections for every reviewed status, in order. */
export const REQUIRED_SECTIONS = [
  "## Overview",
  "## The Problem",
  "## Goals",
  "## Non-Goals",
  "## Open Questions",
  "## Critical User Journeys (CUJs)",
  "## Technical Plan (Architecture)",
  "## Alternatives Considered",
  "## Detailed Implementation Plan",
  "## Verification Plan",
  "## Risks and Mitigations",
] as const;

/** The rules summary's H2 sections. */
export const RULES_SECTIONS = [
  "## When a design is required",
  "## Header",
  "## Statuses",
  "## Required sections",
  "## Review gate",
  "## Review artifacts",
  "## Sitemap",
  "## Supersession",
  "## Archived designs",
  "## Tier budget",
  "## Memory",
] as const;

/**
 * The header keys, in order. `Supersedes` and `Superseded by` are optional; `Reviewed` is
 * conditional on the status.
 */
const HEADER_KEYS = [
  "Status",
  "Date",
  "Author",
  "Supersedes",
  "Superseded by",
  "Reviewed",
] as const;

/** One state's required review files. */
const RETAINED_SET = ["intake.md", "consolidated_review_report.md", "resolution.md"];

/** The raw report names a retained cycle must not keep. */
const RAW_REPORTS = [
  "zoom_out_report.md",
  "comprehension_report.md",
  "critic_report.md",
  "intermediate_zoom_out_report.md",
  "implementation_readiness_report.md",
  "goldfish_review_report.md",
];

export interface Violation {
  message: string;
}

/** A parsed design header. */
export interface DesignHeader {
  readonly status: DesignStatus;
  readonly date: string;
  readonly author: string;
  readonly supersedes: string | undefined;
  readonly supersededBy: string | undefined;
  readonly reviewed: string | undefined;
}

/** One top-level design record. */
export interface DesignRecord {
  readonly file: string;
  readonly title: string;
  readonly header: DesignHeader;
  readonly h2: readonly string[];
}

function repoRel(root: string, path: string): string {
  return relative(root, path).split("\\").join("/");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** wc -l semantics: the number of newlines. */
export function lineCount(text: string): number {
  return (text.match(/\n/g) ?? []).length;
}

function parseDate(value: string): { year: number; month: number; day: number } | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return { year, month, day };
}

/** The H1 title, or an empty string. */
function h1Of(text: string): string {
  const match = /^# (.+)$/m.exec(text);
  return match?.[1]?.trim() ?? "";
}

/** The H2 headings, in order. Fenced code is blanked first. */
function h2Of(text: string): string[] {
  return blankFencedCode(text)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => /^## /.test(line))
    .map((line) => line.replace(/\s+$/, ""));
}

/** Blank fenced code blocks so their contents are never read as headings or links. */
function blankFencedCode(text: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  for (const line of text.split("\n")) {
    const marker = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (fence === undefined) {
      if (marker !== undefined) fence = marker.charAt(0).repeat(3);
      out.push(line);
    } else {
      out.push("");
      if (marker !== undefined && marker.startsWith(fence.charAt(0).repeat(3))) fence = undefined;
    }
  }
  return out.join("\n");
}

/** Parse the header block: the first non-blank lines after the H1, no blanks inside. */
function parseHeader(text: string): { header: DesignHeader; errors: string[] } | undefined {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && !/^# /.test(lines[i]!)) i += 1;
  if (i === lines.length) return undefined;
  i += 1;
  while (i < lines.length && lines[i]!.trim() === "") i += 1;
  const fields = new Map<string, string>();
  const order: string[] = [];
  const errors: string[] = [];
  for (; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === "") break;
    const match = /^([A-Za-z][A-Za-z ]*): ?(.*)$/.exec(line);
    if (match === null) {
      errors.push("header line is not `Key: value`: " + JSON.stringify(line.trim()));
      continue;
    }
    const key = match[1]!;
    const value = match[2]!.trim();
    if (!(HEADER_KEYS as readonly string[]).includes(key)) {
      errors.push("unknown header key `" + key + "`");
      continue;
    }
    if (fields.has(key)) {
      errors.push("duplicate header key `" + key + "`");
      continue;
    }
    fields.set(key, value);
    order.push(key);
  }
  const indexes = order.map((key) => HEADER_KEYS.indexOf(key as (typeof HEADER_KEYS)[number]));
  if (indexes.some((value, i) => i > 0 && value < indexes[i - 1]!)) {
    errors.push("header keys are out of order: " + order.join(", "));
  }
  if (!fields.has("Status")) errors.push("header is missing `Status`");
  if (!fields.has("Date")) errors.push("header is missing `Date`");
  if (!fields.has("Author")) errors.push("header is missing `Author`");
  const status = fields.get("Status") ?? "";
  if (!(STATUSES as readonly string[]).includes(status)) {
    errors.push("unknown status `" + status + "`");
  }
  const header: DesignHeader = {
    status: status as DesignStatus,
    date: fields.get("Date") ?? "",
    author: fields.get("Author") ?? "",
    supersedes: fields.get("Supersedes"),
    supersededBy: fields.get("Superseded by"),
    reviewed: fields.get("Reviewed"),
  };
  return { header, errors };
}

/** The design files one level under docs/designs/, sorted by name. */
export function designFiles(root: string): string[] {
  const dir = join(root, DESIGN_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((entry) => entry.endsWith(".md") && entry !== "README.md" && entry !== "SITEMAP.md")
    .filter((entry) => statSync(join(dir, entry)).isFile())
    .sort()
    .map((entry) => join(dir, entry));
}

/** Read every top-level design, returning records and per-file parse errors. */
export function readDesigns(root: string): {
  designs: DesignRecord[];
  errors: Map<string, string[]>;
} {
  const designs: DesignRecord[] = [];
  const errors = new Map<string, string[]>();
  for (const file of designFiles(root)) {
    const name = repoRel(root, file).slice(DESIGN_DIR.length + 1);
    const text = readFileSync(file, "utf8");
    const parsed = parseHeader(text);
    if (parsed === undefined) {
      errors.set(name, ["missing H1 title"]);
      continue;
    }
    const fileErrors = [...parsed.errors];
    const stemDate = /^(\d{4}-\d{2}-\d{2})-/.exec(name)?.[1];
    if (stemDate === undefined || parseDate(stemDate) === undefined) {
      fileErrors.push("filename is not `yyyy-mm-dd-topic.md` with a valid date");
    } else if (parsed.header.date !== stemDate) {
      fileErrors.push(
        "Date `" + parsed.header.date + "` does not match the filename date `" + stemDate + "`",
      );
    }
    if (parseDate(parsed.header.date) === undefined && parsed.header.date !== "") {
      fileErrors.push("Date `" + parsed.header.date + "` is not a valid calendar date");
    }
    if (fileErrors.length > 0) {
      errors.set(name, fileErrors);
      continue;
    }
    designs.push({ file, title: h1Of(text), header: parsed.header, h2: h2Of(text) });
  }
  return { designs, errors };
}

/** Check one design's status-specific rules. */
function checkDesign(root: string, design: DesignRecord): Violation[] {
  const violations: Violation[] = [];
  const name = repoRel(root, design.file).slice(DESIGN_DIR.length + 1);
  const stem = name.replace(/\.md$/, "");
  const text = readFileSync(design.file, "utf8");
  const reason = (message: string): void => {
    violations.push({ message: name + ": " + message });
  };
  const status = design.header.status;
  if (status === "draft") return violations;
  if (status === "archived") {
    const lines = lineCount(text);
    if (lines > ARCHIVED_MAX_LINES) {
      reason("is archived at " + lines + " lines, over the " + ARCHIVED_MAX_LINES + "-line cap");
    }
    if (!design.h2.includes("## Summary")) reason("is archived without `## Summary`");
    if (/\]\(/.test(blankFencedCode(text)))
      reason("is archived but contains a Markdown link destination");
    return violations;
  }
  const required = design.h2.filter((h) => (REQUIRED_SECTIONS as readonly string[]).includes(h));
  if (required.join("|") !== REQUIRED_SECTIONS.join("|")) {
    const missing = REQUIRED_SECTIONS.filter((section) => !design.h2.includes(section));
    reason(
      missing.length > 0
        ? "is missing required sections: " + missing.join(", ")
        : "required sections are out of order",
    );
  }
  if (status === "superseded") {
    if (design.header.supersededBy === undefined) {
      reason("is superseded without a `Superseded by` header");
    } else {
      const target = lastParentheticalPath(design.header.supersededBy);
      const targetPath = target === undefined ? undefined : join(root, DESIGN_DIR, target);
      if (targetPath === undefined || !existsSync(targetPath)) {
        reason("`Superseded by` does not name an existing design file");
      } else {
        const targetText = readFileSync(targetPath, "utf8");
        if (!targetText.includes(stem + ".md") && !targetText.includes("/" + stem + ".md")) {
          reason("`Superseded by` target does not name this design in its `Supersedes`");
        }
      }
    }
  }
  if (status === "approved" || status === "implemented") {
    if (design.header.reviewed === undefined) {
      reason("is " + status + " without a `Reviewed` header");
    } else {
      violations.push(...checkReviewed(root, stem, design.header.reviewed, name));
    }
  }
  if (design.header.supersedes !== undefined && design.header.supersedes !== "none") {
    const target = lastParentheticalPath(design.header.supersedes);
    const targetPath = target === undefined ? undefined : join(root, DESIGN_DIR, target);
    if (targetPath === undefined || !existsSync(targetPath)) {
      reason("`Supersedes` does not name an existing design file");
    }
  }
  return violations;
}

/** The last `(path)` in a header value, or undefined. */
function lastParentheticalPath(value: string): string | undefined {
  const matches = [...value.matchAll(/\(([^()]+)\)/g)];
  const last = matches[matches.length - 1]?.[1];
  return last === undefined ? undefined : last.trim();
}

/** Check `Reviewed:` names the latest cycle folder with its retained set. */
function checkReviewed(root: string, stem: string, reviewed: string, name: string): Violation[] {
  const violations: Violation[] = [];
  const reason = (message: string): void => {
    violations.push({ message: name + ": " + message });
  };
  const expectedPrefix = DESIGN_DIR + "/reviews/" + stem + "/";
  if (!reviewed.startsWith(expectedPrefix)) {
    reason("`Reviewed` must name `" + expectedPrefix + "<cycle>`");
    return violations;
  }
  const cycle = reviewed.slice(expectedPrefix.length).replace(/\/$/, "");
  if (!/^\d+$/.test(cycle)) {
    reason("`Reviewed` cycle `" + cycle + "` is not a number");
    return violations;
  }
  const dir = join(root, reviewed);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    reason("`Reviewed` folder " + reviewed + " does not exist");
    return violations;
  }
  const latest = latestCycle(root, stem);
  if (latest === undefined || latest !== Number(cycle)) {
    reason("`Reviewed` names cycle " + cycle + " but the latest cycle is " + String(latest));
  }
  for (const file of RETAINED_SET) {
    if (!existsSync(join(dir, file))) reason("`Reviewed` folder is missing " + file);
  }
  return violations;
}

/** The highest numeric cycle directory under reviews/<stem>/, if any. */
export function latestCycle(root: string, stem: string): number | undefined {
  const dir = join(root, REVIEWS_DIR, stem);
  if (!existsSync(dir)) return undefined;
  const cycles = readdirSync(dir)
    .filter((entry) => /^\d+$/.test(entry) && statSync(join(dir, entry)).isDirectory())
    .map((entry) => Number(entry));
  if (cycles.length === 0) return undefined;
  return Math.max(...cycles);
}

/**
 * Check the one-cycle retention rule.
 *
 * A review in flight is a design still in `draft` or `proposed`: its cycle folders and raw reports
 * stay in the tree, because the review-evidence commit carries them. Once a design is approved or
 * rejected, the approval commit keeps only the latest cycle's retained set and removes the raw
 * reports and earlier cycles; the gate enforces that state from then on. An approved design that
 * needs changes is a new design, so there is no approved re-review flow to allow for.
 */
function checkRetention(root: string, designs: readonly DesignRecord[]): Violation[] {
  const violations: Violation[] = [];
  const reviews = join(root, REVIEWS_DIR);
  if (!existsSync(reviews)) return violations;
  const statuses = new Map<string, DesignStatus>();
  for (const design of designs) {
    const stem = repoRel(root, design.file)
      .slice(DESIGN_DIR.length + 1)
      .replace(/\.md$/, "");
    statuses.set(stem, design.header.status);
  }
  for (const stem of readdirSync(reviews)) {
    const dir = join(reviews, stem);
    if (!statSync(dir).isDirectory()) continue;
    const status = statuses.get(stem);
    // A design still being reviewed keeps its whole folders and raw reports.
    if (status === "draft" || status === "proposed") continue;
    const cycles = readdirSync(dir)
      .filter((entry) => /^\d+$/.test(entry) && statSync(join(dir, entry)).isDirectory())
      .map(Number)
      .sort((left, right) => left - right);
    const latest = cycles.length === 0 ? undefined : cycles[cycles.length - 1];
    if (cycles.length > 1) {
      violations.push({
        message:
          "reviews/" +
          stem +
          "/: retains " +
          cycles.length +
          " review cycles; keep only the latest (" +
          String(latest) +
          ")",
      });
    }
    for (const cycle of cycles) {
      const raw = RAW_REPORTS.filter((file) => existsSync(join(dir, String(cycle), file)));
      if (raw.length > 0) {
        violations.push({
          message:
            "reviews/" +
            stem +
            "/" +
            cycle +
            "/: keeps raw reports (" +
            raw.join(", ") +
            "); they stay in git",
        });
      }
    }
  }
  return violations;
}

/** Check the tier budget over every file under docs/designs/. */
function checkBudget(root: string): Violation[] {
  const violations: Violation[] = [];
  const dir = join(root, DESIGN_DIR);
  if (!existsSync(dir)) return violations;
  let files = 0;
  let lines = 0;
  for (const file of walk(dir)) {
    const rel = repoRel(root, file);
    if (rel === RULES_PATH || rel === SITEMAP_PATH) continue;
    files += 1;
    lines += lineCount(readFileSync(file, "utf8"));
  }
  if (files > DESIGN_MAX_FILES) {
    violations.push({
      message: "design tier is " + files + " files, over the " + DESIGN_MAX_FILES + "-file budget",
    });
  }
  if (lines > DESIGN_MAX_LINES) {
    violations.push({
      message: "design tier is " + lines + " lines, over the " + DESIGN_MAX_LINES + "-line budget",
    });
  }
  return violations;
}

/** Check the rules summary: short, and carrying its topic sections. */
function checkRulesSummary(root: string): Violation[] {
  const violations: Violation[] = [];
  const path = join(root, RULES_PATH);
  if (!existsSync(path)) {
    violations.push({ message: RULES_PATH + " is missing" });
    return violations;
  }
  const text = readFileSync(path, "utf8");
  const lines = lineCount(text);
  if (lines > RULES_MAX_LINES) {
    violations.push({
      message: RULES_PATH + " is " + lines + " lines, over the " + RULES_MAX_LINES + "-line cap",
    });
  }
  const h2 = h2Of(text);
  for (const section of RULES_SECTIONS) {
    if (!h2.includes(section))
      violations.push({ message: RULES_PATH + " is missing `" + section + "`" });
  }
  return violations;
}

/** A header fact read for the sitemap. */
interface SitemapRow {
  readonly date: string;
  readonly status: string;
  readonly title: string;
  readonly author: string;
  readonly file: string;
}

/** Render the expected sitemap from the design headers. */
export function renderSitemap(root: string): string {
  const { designs } = readDesigns(root);
  const rows: SitemapRow[] = designs.map((design) => ({
    date: design.header.date,
    status: design.header.status,
    title: design.title,
    author: design.header.author,
    file: repoRel(root, design.file).slice(DESIGN_DIR.length + 1),
  }));
  rows.sort((a, b) =>
    a.date === b.date ? a.file.localeCompare(b.file) : b.date.localeCompare(a.date),
  );
  const escape = (value: string): string => value.replace(/\|/g, "\\|");
  const lines = [
    "# Design sitemap",
    "",
    "Generated from the design headers by `pnpm run update-design-sitemap`; do not edit by hand.",
    "",
    "| Date | Status | Design | Author |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        "| " +
        row.date +
        " | " +
        row.status +
        " | [" +
        escape(row.title) +
        "](" +
        row.file +
        ") | " +
        escape(row.author) +
        " |",
    ),
  ];
  return lines.join("\n") + "\n";
}

/** Check the committed sitemap equals the generated one. */
function checkSitemap(root: string): Violation[] {
  const path = join(root, SITEMAP_PATH);
  const expected = renderSitemap(root);
  if (!existsSync(path)) {
    return [{ message: SITEMAP_PATH + " is missing; run `pnpm run update-design-sitemap`" }];
  }
  if (readFileSync(path, "utf8") !== expected) {
    return [{ message: SITEMAP_PATH + " is stale; run `pnpm run update-design-sitemap`" }];
  }
  return [];
}

/** Write the sitemap. */
export function writeSitemap(root: string): void {
  const path = join(root, SITEMAP_PATH);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, renderSitemap(root));
}

/** All design-tier violations for a repository root. */
export function findViolations(root: string): Violation[] {
  const violations: Violation[] = [];
  const { designs, errors } = readDesigns(root);
  for (const [name, messages] of errors) {
    for (const message of messages) violations.push({ message: name + ": " + message });
  }
  for (const design of designs) violations.push(...checkDesign(root, design));
  violations.push(...checkRetention(root, designs));
  violations.push(...checkBudget(root));
  violations.push(...checkRulesSummary(root));
  violations.push(...checkSitemap(root));
  return violations;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  try {
    const writeIndex = process.argv.indexOf("--write-sitemap");
    if (writeIndex >= 0) {
      writeSitemap(ROOT);
      console.log("verify-designs: wrote " + SITEMAP_PATH);
    }
    const violations = findViolations(ROOT);
    if (violations.length === 0) {
      const { designs } = readDesigns(ROOT);
      console.log(
        "verify-designs: " +
          designs.length +
          " design(s), sitemap current, tier within budget, rules summary present.",
      );
      process.exitCode = 0;
    } else {
      for (const violation of violations) console.log("verify-designs: " + violation.message);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
