/**
 * verify-md-links.ts
 *
 * Gate over the repository's Markdown prose: every relative link, image and
 * reference definition must resolve — its target path must exist, and a
 * `#fragment` onto a Markdown target (a same-file `#anchor` included) must name
 * a GitHub heading slug or an explicit `<a id="…">` there.
 *
 * Sources: `AGENTS.md`, `README.md`, `packages/AGENTS.md`, and every Markdown
 * file under `docs/`, `.agents/`, `apps/` and `packages/`. The design tier's
 * review evidence `docs/designs/reviews/` and the vendored `.agents/egm/` text
 * are not sources — their prose is review evidence or upstream — but a link INTO
 * one is resolved like any other. The walk skips `node_modules`, `build`, `.git`
 * and `tmp` directories, and the nested checkouts under `.agents/worktrees/`:
 * another checkout's copied or historical prose is not this tree's authored
 * text, though links INTO those paths still resolve like any other.
 *
 * The scanner is hand-written: the reference implementation parses a Markdown
 * AST and this repository has no Markdown parser. Fenced code blocks, inline
 * code spans and HTML comments are blanked before scanning; then inline links
 * and images `[x](url)`, `[x](url "title")` and reference definitions at 0–3
 * leading spaces `[id]: url` are read. Scheme URLs (`https:`, `mailto:`),
 * protocol-relative `//host` and root-absolute `/path` targets are excluded; a
 * `?query` does not affect resolution; paths and fragments are percent-decoded;
 * a bare `#fragment` resolves against the source file itself.
 *
 * Deviations from the reference, named:
 * - `#L<digits>` and `#L<digits>-L<digits>` fragments are renderer-owned line
 *   references, never heading anchors, so they are accepted without an anchor
 *   lookup on a Markdown target as well.
 * - Only ATX headings register an anchor; the reference's Markdown AST also
 *   slugs a setext heading. No link in this tree targets one.
 * - A reference definition whose id starts with `^` is a GitHub footnote, not
 *   a link definition, so its payload is not read as a destination.
 *
 * Usage: tsx scripts/verify-md-links.ts
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Repository root: the script lives in `scripts/`. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Authored Markdown checked for relative links, by exact path. */
const SOURCE_FILES = ["AGENTS.md", "README.md", "packages/AGENTS.md"];
/** Authored Markdown checked for relative links, by directory tree. */
const SOURCE_DIRECTORIES = ["docs", ".agents", "apps", "packages"];
/** Frozen records and vendored third-party text: never a source, but links INTO them resolve. */
const FROZEN_SOURCE_PREFIXES = [".agents/egm/", "docs/designs/reviews/"];
/** Directories the source walk never descends into, by bare name. */
const SKIPPED_DIRECTORIES = new Set(["node_modules", "build", ".git", "tmp"]);
/**
 * Nested repository checkouts the source walk never descends into, by
 * repository-relative path. A bare `worktrees` name would skip an authored
 * directory of that name; only another checkout's root is excluded.
 */
const SKIPPED_SOURCE_PATHS = new Set([".agents/worktrees"]);
/** `[id]: url` reference definition, at most three leading spaces. */
const REFERENCE_DEFINITION = /^ {0,3}\[([^\]]+)\]:[ \t]*(?:<([^>]*)>|(\S+))/;
/** A renderer-owned line reference, not a heading anchor. */
const LINE_RANGE_FRAGMENT = /^L\d+(?:-L\d+)?$/;
/** GitHub keeps only letters, numbers, underscores, spaces and hyphens in a slug. */
const SLUG_KEPT = /[^\p{L}\p{N}_ -]/gu;

/** One link, image or reference definition destination in a Markdown file. */
export interface MarkdownLinkDestination {
  /** Destination as authored, before any decoding. */
  readonly url: string;
  /** 1-based line of the `[` / definition start. */
  readonly line: number;
}

/** One Markdown file's link inputs and exposed anchors, collected from one read. */
export interface MarkdownLinkDocument {
  readonly destinations: readonly MarkdownLinkDestination[];
  /** Fragments that a link into this document may name. */
  readonly anchors: ReadonlySet<string>;
}

/** Per-run file reads and target probes shared by every scanned source. */
export interface MarkdownLinkCache {
  /** Read and scan one Markdown file at most once per run. */
  readonly document: (absPath: string) => MarkdownLinkDocument;
  /** Whether a resolved link target exists, probed at most once per path. */
  readonly exists: (absPath: string) => boolean;
}

/** A broken relative link: a missing target path or a missing anchor on it. */
export interface MarkdownLinkViolation {
  /** Source path relative to the scan root, forward slashes. */
  readonly file: string;
  /** 1-based line where the link, image or definition starts. */
  readonly line: number;
  /** The destination as authored. */
  readonly url: string;
  /** What failed: the target file or the fragment onto it. */
  readonly reason: "target" | "anchor";
}

/** The whole corpus checked, and every broken link found in it. */
export interface MarkdownLinkReport {
  readonly checked: number;
  readonly violations: MarkdownLinkViolation[];
}

/**
 * True for targets the gate must NOT check: scheme-qualified URLs (`https:`,
 * `mailto:`, …), protocol-relative (`//host`) and root-absolute (`/path`).
 * A pure in-page anchor (`#frag`) IS checked, against the source file itself.
 */
function isExternal(url: string): boolean {
  if (url.startsWith("//")) return true;
  if (url.startsWith("/")) return true;
  // A scheme like `https:` / `mailto:` — a colon before any slash, dot or hash.
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url);
}

/**
 * Percent-decode a path or fragment. A malformed escape (`%zz`) names no file
 * or anchor anyone meant to link, so the raw text is kept and the lookup
 * reports it missing rather than the gate crashing.
 */
function decodePercent(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The percent-decoded path of a link target, with `#fragment` and `?query` gone. */
function pathPart(url: string): string {
  return decodePercent(url.replace(/[#?].*$/, ""));
}

/** The percent-decoded `#fragment` of a link target, or null when it has none. */
function fragmentPart(url: string): string | null {
  const hash = url.indexOf("#");
  if (hash === -1) return null;
  return decodePercent(url.slice(hash + 1).replace(/\?.*$/, ""));
}

/** Replace every character but newlines with a space, preserving offsets and lines. */
function blankText(match: string): string {
  return match.replace(/[^\n]/g, " ");
}

/** Lines inside (and delimiting) a fenced code block, blanked out. */
function stripFencedCode(source: string): string {
  let fence: string | undefined;
  return source
    .split("\n")
    .map((line) => {
      const match = /^\s*(`{3,}|~{3,})/.exec(line);
      if (!match) return fence === undefined ? line : blankText(line);
      const marker = (match[1] ?? "").charAt(0);
      if (fence === undefined) {
        fence = marker;
      } else if (marker !== fence) {
        return blankText(line);
      } else {
        fence = undefined;
      }
      return blankText(line);
    })
    .join("\n");
}

/** HTML comments — terminated or running to EOF — blanked out. */
function stripHtmlComments(source: string): string {
  return source.replace(/<!--[\s\S]*?(?:-->|$)/g, blankText);
}

/** Inline code spans blanked out, so a sample `[x](y)` is not read as a link. */
function stripInlineCode(source: string): string {
  return source
    .split("\n")
    .map((line) => line.replace(/(`+)([\s\S]*?)\1/g, blankText))
    .join("\n");
}

/**
 * GitHub's heading-slug algorithm: lowercase, drop everything but letters,
 * numbers, underscores, spaces and hyphens, then turn spaces into hyphens.
 * Underscores survive (`## Showcase: web_fetch` → `#showcase-web_fetch`).
 * @param heading - the RENDERED heading text (Markdown syntax already gone).
 */
export function githubSlug(heading: string): string {
  return heading.toLowerCase().replace(SLUG_KEPT, "").replaceAll(" ", "-");
}

/**
 * The rendered text of a heading: inline code keeps its content, links and
 * images keep their label, HTML tags and underscore emphasis markers go away.
 * Backticks, asterisks and other syntax characters need no separate removal —
 * {@link githubSlug} drops them anyway.
 */
function renderedHeadingText(raw: string): string {
  const code: string[] = [];
  let text = raw.replace(/(`+)([\s\S]*?)\1/g, (_match: string, _ticks: string, content: string) => {
    code.push(content);
    // Private-use sentinels survive the syntax stripping below without being control characters.
    return `\uE000${code.length - 1}\uE001`;
  });
  text = text
    .replace(/<[^>]*>/g, "")
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  // Paired underscores at word boundaries render as emphasis; intraword ones do not.
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text.replace(
      /(^|[^\p{L}\p{N}_])_{1,2}(?=\S)([\s\S]*?\S)_{1,2}(?![\p{L}\p{N}_])/gu,
      "$1$2",
    );
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/\uE000(\d+)\uE001/g, (_match: string, index: string) => code[Number(index)] ?? "")
    .trim();
}

/**
 * Every anchor one Markdown document exposes: each ATX heading's GitHub slug,
 * computed from the rendered text, plus every explicit `<a id="…">` in real
 * HTML flow (a fenced code sample, an inline code span and a commented-out
 * anchor register nothing). Repeated slugs get GitHub's occupied-set `-1`,
 * `-2`, … suffixes in document order. Matching is exact; ids are
 * case-sensitive.
 * @param source - the document's full Markdown text.
 * @returns the set of valid fragments for links into this document.
 */
export function documentAnchors(source: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  const withoutFences = stripFencedCode(source);
  for (const line of stripHtmlComments(withoutFences).split("\n")) {
    const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(line);
    if (!match) continue;
    const raw = (match[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "").trim();
    const base = githubSlug(renderedHeadingText(raw));
    let result = base;
    let bump = counts.get(base) ?? 0;
    while (anchors.has(result)) {
      bump += 1;
      result = `${base}-${bump}`;
    }
    counts.set(base, bump);
    anchors.add(result);
  }
  const htmlFlow = stripInlineCode(stripHtmlComments(withoutFences));
  for (const match of htmlFlow.matchAll(/<a\s+id="([^"]+)"/g)) anchors.add(match[1] ?? "");
  return anchors;
}

/** Index of the `]` matching the `[` at `open`, or -1 when unbalanced. */
function matchingBracketEnd(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "\\") {
      index += 1;
    } else if (char === "[") {
      depth += 1;
    } else if (char === "]") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * The destination of an inline link whose `(` is at `open`, following the
 * CommonMark shape: optional whitespace, `<…>` or a bare run (balanced
 * parentheses allowed), optional title, closing `)`. Returns undefined when
 * this is not a link.
 */
function inlineDestination(text: string, open: number): string | undefined {
  let index = open;
  while (index < text.length && /\s/.test(text.charAt(index))) index += 1;
  let url: string;
  if (text.charAt(index) === "<") {
    const end = text.indexOf(">", index + 1);
    if (end === -1) return undefined;
    url = text.slice(index + 1, end);
    index = end + 1;
  } else {
    const start = index;
    let depth = 0;
    while (index < text.length) {
      const char = text.charAt(index);
      if (char === "\\") {
        index += 2;
        continue;
      }
      if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        if (depth === 0) break;
        depth -= 1;
      } else if (/\s/.test(char)) {
        break;
      }
      index += 1;
    }
    url = text.slice(start, index);
  }
  while (index < text.length && /\s/.test(text.charAt(index))) index += 1;
  const quote = text.charAt(index);
  if (quote === '"' || quote === "'" || quote === "(") {
    const closer = quote === "(" ? ")" : quote;
    const end = text.indexOf(closer, index + 1);
    if (end === -1) return undefined;
    index = end + 1;
    while (index < text.length && /\s/.test(text.charAt(index))) index += 1;
  }
  return text.charAt(index) === ")" ? url : undefined;
}

/** Start offset of every line; index is the 1-based line minus one. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

/** 1-based line of a character offset. */
function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const start = starts[middle];
    if (start !== undefined && start <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

/** Every inline link/image and reference definition in already-stripped text. */
function scanDestinations(cleaned: string): MarkdownLinkDestination[] {
  const starts = lineStarts(cleaned);
  const found: { readonly url: string; readonly offset: number }[] = [];

  for (let index = 0; index < cleaned.length; index += 1) {
    if (cleaned.charAt(index) !== "[") continue;
    if (cleaned.charAt(index - 1) === "\\") continue;
    const close = matchingBracketEnd(cleaned, index);
    if (close === -1 || cleaned.charAt(close + 1) !== "(") continue;
    const url = inlineDestination(cleaned, close + 2);
    if (url !== undefined) found.push({ url, offset: index });
  }

  let offset = 0;
  for (const line of cleaned.split("\n")) {
    const match = REFERENCE_DEFINITION.exec(line);
    const id = match?.[1] ?? "";
    if (match && !id.startsWith("^")) {
      const url = match[2] ?? match[3];
      if (url !== undefined)
        found.push({ url, offset: offset + (line.length - line.trimStart().length) });
    }
    offset += line.length + 1;
  }

  found.sort((left, right) => left.offset - right.offset);
  return found.map(({ url, offset: at }) => ({ url, line: lineOf(starts, at) }));
}

/** One document's destinations and anchors, read from its text once. */
function markdownLinkDocument(source: string): MarkdownLinkDocument {
  const cleaned = stripInlineCode(stripHtmlComments(stripFencedCode(source)));
  return { destinations: scanDestinations(cleaned), anchors: documentAnchors(source) };
}

/** Read a Markdown file with BOM and CRLF normalized, so line numbers are stable. */
function readMarkdown(absPath: string): string {
  return readFileSync(absPath, "utf-8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n");
}

/**
 * Create the memoized reads and existence probes for one checker run. A file
 * that is both a scanned source and a fragment target is read once; the tree
 * is assumed not to change while the run lasts.
 */
export function markdownLinkCache(): MarkdownLinkCache {
  const documents = new Map<string, MarkdownLinkDocument>();
  const existence = new Map<string, boolean>();
  return {
    document: (absPath) => {
      const hit = documents.get(absPath);
      if (hit !== undefined) return hit;
      const document = markdownLinkDocument(readMarkdown(absPath));
      documents.set(absPath, document);
      return document;
    },
    exists: (absPath) => {
      const hit = existence.get(absPath);
      if (hit !== undefined) return hit;
      const found = existsSync(absPath);
      existence.set(absPath, found);
      return found;
    },
  };
}

/** True when a repository-relative path is a frozen record excluded as a source. */
function isFrozenSource(path: string): boolean {
  return FROZEN_SOURCE_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** Every `.md` file under one directory, skipping build and vendor directories. */
function walkMarkdown(directory: string, scanRoot: string, found: Set<string>): void {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const child = join(directory, entry.name);
      const childPath = relative(scanRoot, child).replaceAll("\\", "/");
      if (SKIPPED_SOURCE_PATHS.has(childPath)) continue;
      walkMarkdown(child, scanRoot, found);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      const path = relative(scanRoot, join(directory, entry.name)).replaceAll("\\", "/");
      if (!isFrozenSource(path)) found.add(path);
    }
  }
}

/**
 * Every authored Markdown source the gate checks, as forward-slash paths
 * relative to `scanRoot`, sorted. A source file that does not exist is skipped
 * (the tier files `packages/AGENTS.md` and `docs/AGENTS.md` may land later).
 * @param scanRoot - repository root to discover and report against.
 */
export function markdownLinkSourcePaths(scanRoot: string = REPO_ROOT): string[] {
  const found = new Set<string>();
  for (const file of SOURCE_FILES) {
    if (existsSync(resolve(scanRoot, file))) found.add(file);
  }
  for (const directory of SOURCE_DIRECTORIES) {
    walkMarkdown(resolve(scanRoot, directory), scanRoot, found);
  }
  return [...found].sort();
}

/**
 * Find every broken relative link in one Markdown file: a relative target that
 * does not exist, or a fragment onto a Markdown file (a same-file `#anchor`
 * included) that names no heading slug or explicit `<a id>` there. Fragments
 * onto non-Markdown targets (`file.ts#L10`) carry renderer-owned semantics and
 * are not judged.
 * @param absPath - absolute path of the Markdown source to scan.
 * @param cache - reads and target probes shared across files for one run.
 * @param scanRoot - root the reported file paths are relative to.
 * @returns one entry per broken link, in document order.
 */
export function findViolations(
  absPath: string,
  cache: MarkdownLinkCache = markdownLinkCache(),
  scanRoot: string = REPO_ROOT,
): MarkdownLinkViolation[] {
  const file = relative(scanRoot, absPath).replaceAll("\\", "/");
  const directory = dirname(absPath);
  const violations: MarkdownLinkViolation[] = [];

  for (const destination of cache.document(absPath).destinations) {
    if (isExternal(destination.url)) continue;
    const target = pathPart(destination.url);
    const resolved = target === "" ? absPath : resolve(directory, target);
    if (!cache.exists(resolved)) {
      violations.push({ file, line: destination.line, url: destination.url, reason: "target" });
      continue;
    }
    const fragment = fragmentPart(destination.url);
    if (fragment === null || LINE_RANGE_FRAGMENT.test(fragment)) continue;
    if (!resolved.endsWith(".md")) continue;
    if (!cache.document(resolved).anchors.has(fragment)) {
      violations.push({ file, line: destination.line, url: destination.url, reason: "anchor" });
    }
  }

  return violations;
}

/**
 * Check every source Markdown file (or the given list) for broken relative
 * links.
 * @param scanRoot - repository root to discover against and report relative to.
 * @param sourcePaths - explicit source list, relative to `scanRoot`; discovery by default.
 */
export function checkMarkdownLinks(
  scanRoot: string = REPO_ROOT,
  sourcePaths?: readonly string[],
): MarkdownLinkReport {
  const files = sourcePaths ?? markdownLinkSourcePaths(scanRoot);
  const cache = markdownLinkCache();
  return {
    checked: files.length,
    violations: files.flatMap((file) => findViolations(resolve(scanRoot, file), cache, scanRoot)),
  };
}

function isMain(): boolean {
  return import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href;
}

if (isMain()) {
  const report = checkMarkdownLinks();
  if (report.violations.length === 0) {
    console.log(
      `verify-md-links: ${report.checked} file(s) checked, all relative links and fragments resolve.`,
    );
    process.exit(0);
  }
  console.error("verify-md-links: broken relative links found:");
  for (const violation of report.violations) {
    const reason =
      violation.reason === "target" ? "target does not exist" : "no such anchor in target";
    console.error(`  ${violation.file}:${violation.line}  ${violation.url}  (${reason})`);
  }
  process.exit(1);
}
