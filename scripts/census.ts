/** Read-only, non-gating source facts. No ownership inference or module resolution. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createScanner, SyntaxKind } from "typescript/unstable/ast";
import { readWorkspaceManifests } from "./check-workspace-constraints.ts";
import { markdownLinkCache } from "./verify-md-links.ts";

export class CensusInputError extends Error {
  readonly code = "CENSUS_INPUT_FAILED";
  readonly field: string | undefined;
  readonly path: string | undefined;
  constructor(message: string, details: { field?: string; path?: string; cause?: unknown } = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "CensusInputError";
    this.field = details.field;
    this.path = details.path;
  }
}
export interface CensusRoot {
  path: string;
  name: string;
  sourceRoot: string;
  sourceFiles: number;
  architectureKinds: string[];
}
export interface CensusReference {
  fromRoot: string;
  fromFile: string;
  kind: "import" | "reexport";
  specifier: string;
  targetRoot: string;
  mapping: "manifest-name" | "relative-lexical";
}
export interface CensusFunction {
  file: string;
  name: string;
  line: number;
  hash: string;
}
export type CensusOtherForm =
  | "dynamic-import"
  | "import-type"
  | "require"
  | "import-equals"
  | "nonliteral-import"
  | "nonliteral-reexport";
export type CensusChurn =
  | { status: "available"; files: { file: string; commits: number }[] }
  | { status: "unavailable"; reason: string };
export interface CensusResult {
  roots: CensusRoot[];
  references: CensusReference[];
  consumers: { root: string; count: number }[];
  unmapped: { specifier: string; count: number }[];
  otherForms: { fromRoot: string; fromFile: string; form: CensusOtherForm; count: number }[];
  identical: { name: string; hash: string; functions: CensusFunction[] }[];
  differing: { name: string; functions: CensusFunction[] }[];
  readmes: {
    root: string;
    readme: "present" | "absent";
    applicable: string[];
    files: number;
    notMentioned: number;
    examples: string[];
  }[];
  churn: CensusChurn | null;
}
export interface CensusOptions {
  churn?: boolean;
  /** Read-only process seam for deterministic optional-history tests. */
  git?: (args: readonly string[]) => string;
}
const compare = (a: string, b: string): number => {
  const left = Array.from(a, (character) => character.codePointAt(0)!),
    right = Array.from(b, (character) => character.codePointAt(0)!);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const difference = left[index]! - right[index]!;
    if (difference) return difference;
  }
  return left.length - right.length;
};
const contained = (path: string, directory: string): boolean =>
  path === directory || path.startsWith(`${directory}/`);

export function parseCensusArgs(argv: readonly string[]): { churn: boolean } {
  let churn = false;
  for (const argument of argv) {
    if (argument !== "--churn" || churn)
      throw new CensusInputError(`Unknown or repeated argument: ${argument}`, { field: "argv" });
    churn = true;
  }
  return { churn };
}
function input(root: string, path: string): string {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch (cause) {
    throw new CensusInputError(`Cannot read required input ${path}`, { path, cause });
  }
}
function optionalRegularFile(root: string, path: string): boolean {
  try {
    return lstatSync(join(root, path)).isFile();
  } catch (cause) {
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "ENOENT")
      return false;
    throw new CensusInputError(`Cannot inspect ${path}`, { path, cause });
  }
}

/** Split authored table cells without treating escaped or code-span pipes as columns. */
function tableCells(line: string): string[] {
  const cells: string[] = [];
  let cell = "",
    code = 0;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === "\\" && i + 1 < line.length) {
      cell += char + line[++i];
      continue;
    }
    if (char === "`") {
      let count = 1;
      while (line[i + 1] === "`") {
        count++;
        i++;
      }
      if (code === count) code = 0;
      else if (!code) code = count;
      cell += "`".repeat(count);
    } else if (char === "|" && !code) {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  cells.push(cell.trim());
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells;
}
export function architectureOwnerKinds(
  source: string,
  roots: readonly Pick<CensusRoot, "name" | "path">[],
): Map<string, string[]> {
  const section = source.split(/^## Where new behavior goes\s*$/m)[1]?.split(/^## /m)[0];
  if (section === undefined)
    throw new CensusInputError("Missing Where new behavior goes section", {
      path: "docs/architecture.md",
      field: "architecture",
    });
  const lines = section.split(/\r?\n/);
  const header = lines.findIndex((line) => {
    const cells = tableCells(line);
    return cells[0] === "Kind" && cells[1] === "Owner now";
  });
  if (header < 0)
    throw new CensusInputError("Missing Kind / Owner now architecture table", {
      path: "docs/architecture.md",
      field: "architecture",
    });
  const result = new Map(roots.map((root) => [root.path, [] as string[]]));
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const line of lines.slice(header + 2)) {
    if (!line.trim().startsWith("|")) break;
    const cells = tableCells(line);
    if (cells.length !== 3)
      throw new CensusInputError("Malformed architecture owner row", {
        path: "docs/architecture.md",
        field: "architecture",
      });
    for (const root of roots) {
      const match = [root.name, root.path].some((value) =>
        new RegExp(`(?<![\\p{L}\\p{N}_@./-])${escape(value)}(?![\\p{L}\\p{N}_@./-])`, "u").test(
          cells[1]!,
        ),
      );
      if (match) result.get(root.path)!.push(cells[0]!);
    }
  }
  for (const [path, kinds] of result) result.set(path, [...new Set(kinds)].sort(compare));
  return result;
}

function discover(root: string): {
  roots: CensusRoot[];
  files: Map<string, string[]>;
  readmes: Map<string, string[]>;
} {
  let manifests;
  try {
    manifests = readWorkspaceManifests(root);
  } catch (cause) {
    throw new CensusInputError(
      `Cannot read workspace manifests: ${cause instanceof Error ? cause.message : String(cause)}`,
      { field: "manifest", cause },
    );
  }
  const roots: CensusRoot[] = [];
  const files = new Map<string, string[]>(),
    readmes = new Map<string, string[]>();
  const names = new Set<string>();
  for (const member of manifests) {
    const path = posix.dirname(member.path);
    const name = member.manifest.name;
    if (typeof name !== "string" || !name.trim() || names.has(name))
      throw new CensusInputError("Workspace member name must be nonempty and unique", {
        path: member.path,
        field: "name",
      });
    names.add(name);
    const source =
      /^packages\/[^/]+$/.test(path) || path === "apps/backend"
        ? "src"
        : path === "apps/web"
          ? "app"
          : null;
    if (source === null)
      throw new CensusInputError(`Unknown source layout for ${path}`, {
        path,
        field: "sourceRoot",
      });
    const sourceRoot = `${path}/${source}`;
    try {
      if (
        lstatSync(join(root, path)).isSymbolicLink() ||
        !lstatSync(join(root, sourceRoot)).isDirectory()
      )
        throw new Error("Required source root is not a real directory");
    } catch (cause) {
      throw new CensusInputError(`Required source root is missing or unsupported: ${sourceRoot}`, {
        path: sourceRoot,
        field: "sourceRoot",
        cause,
      });
    }
    const sources: string[] = [],
      markdown: string[] = [];
    const visit = (directory: string) => {
      let entries;
      try {
        entries = readdirSync(join(root, directory), { withFileTypes: true });
      } catch (cause) {
        throw new CensusInputError(`Cannot read source directory ${directory}`, {
          path: directory,
          cause,
        });
      }
      for (const entry of entries) {
        const file = `${directory}/${entry.name}`;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) visit(file);
        else if (entry.isFile()) {
          if (entry.name === "README.md") markdown.push(file);
          if (
            /\.tsx?$/.test(entry.name) &&
            !/\.test\./.test(entry.name) &&
            !/\.d\.ts$/.test(entry.name)
          )
            sources.push(file);
        }
      }
    };
    visit(sourceRoot);
    if (optionalRegularFile(root, `${path}/README.md`)) markdown.push(`${path}/README.md`);
    sources.sort(compare);
    markdown.sort(compare);
    roots.push({ path, name, sourceRoot, sourceFiles: sources.length, architectureKinds: [] });
    files.set(path, sources);
    readmes.set(path, markdown);
  }
  roots.sort((a, b) => compare(a.path, b.path));
  return { roots, files, readmes };
}

/** Structural slice of the installed Oxc native parser boundary, not a second AST model. */
interface SyntaxNode {
  type: string;
  start: number;
  end: number;
  [field: string]: unknown;
}
interface InstalledParser {
  parseSync(
    file: string,
    source: string,
    options: { lang: "ts" | "tsx"; sourceType: "unambiguous" },
  ): {
    program: SyntaxNode;
    errors: { message: string; labels: { start: number }[] }[];
  };
  visitorKeys: Record<string, string[]>;
}
function installedParser(): InstalledParser {
  try {
    const require = createRequire(import.meta.url);
    // Knip already owns Oxc. No undeclared root dependency, copied parser or versioned store path.
    return createRequire(require.resolve("knip"))("oxc-parser");
  } catch (cause) {
    throw new CensusInputError("Cannot load the installed Knip-owned Oxc parser", {
      field: "parser",
      cause,
    });
  }
}
function node(value: unknown): SyntaxNode | null {
  return value !== null &&
    typeof value === "object" &&
    "type" in value &&
    typeof value.type === "string" &&
    "start" in value &&
    typeof value.start === "number" &&
    "end" in value &&
    typeof value.end === "number"
    ? (value as SyntaxNode)
    : null;
}
function nodeList(value: unknown): SyntaxNode[] {
  return Array.isArray(value)
    ? value.map(node).filter((item): item is SyntaxNode => item !== null)
    : [];
}
function children(value: SyntaxNode, parser: InstalledParser): SyntaxNode[] {
  // Oxc's syntax vocabulary is extensible: unhandled kinds still traverse their declared children.
  return (parser.visitorKeys[value.type] ?? []).flatMap((key) => {
    const child = value[key];
    const single = node(child);
    return single ? [single] : nodeList(child);
  });
}
interface TokenSpan {
  start: number;
  end: number;
  text: string;
}
interface LiteralSpan {
  start: number;
  end: number;
}
function tokenSequence(
  text: string,
  start: number,
  end: number,
  literals: readonly LiteralSpan[],
): TokenSpan[] {
  const result: TokenSpan[] = [];
  const scanner = createScanner(true);
  const scan = (from: number, to: number) => {
    scanner.setText(text, from, to - from);
    while (scanner.scan() !== SyntaxKind.EndOfFile)
      result.push({
        start: scanner.getTokenStart(),
        end: scanner.getTokenEnd(),
        text: scanner.getTokenText(),
      });
  };
  let position = start;
  for (const literal of literals) {
    if (literal.start < start || literal.end > end) continue;
    scan(position, literal.start);
    result.push({ ...literal, text: text.slice(literal.start, literal.end) });
    position = literal.end;
  }
  scan(position, end);
  return result;
}
function functionHash(fn: SyntaxNode, text: string, literals: readonly LiteralSpan[]): string {
  const body = node(fn.body),
    name = node(fn.id)!;
  const header = tokenSequence(
    text,
    node(fn.typeParameters)?.end ?? name.end,
    body?.start ?? fn.end,
    literals,
  );
  const opening = header.findIndex((token) => token.text === "(");
  let closing = opening,
    depth = 0;
  for (; closing < header.length; closing++) {
    if (header[closing]!.text === "(") depth++;
    else if (header[closing]!.text === ")" && --depth === 0) break;
  }
  if (opening < 0 || closing >= header.length)
    throw new CensusInputError("Parser function parameter range is unavailable", {
      field: "parser",
    });
  const parameters = header.slice(opening, closing + 1).map((token) => token.text);
  const bodyTokens = body
    ? tokenSequence(text, body.start, body.end, literals).map((token) => token.text)
    : null;
  return createHash("sha256")
    .update(JSON.stringify([parameters, bodyTokens]))
    .digest("hex");
}
function literalPath(value: string): string | null {
  if (!value || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(value)) return null;
  const path = value.split(/[?#]/, 1)[0]!;
  if (!path) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}
/** Literal inline code only; fenced examples and comments are not authored path mentions. */
function backtickPaths(source: string): string[] {
  const lines = source.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  let fence: { marker: string; count: number } | null = null;
  const prose: string[] = [];
  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (match) {
      const marker = match[1]![0]!,
        count = match[1]!.length;
      if (!fence) fence = { marker, count };
      else if (fence.marker === marker && count >= fence.count) fence = null;
      continue;
    }
    if (!fence) prose.push(line);
  }
  return [...prose.join("\n").matchAll(/(?<!`)(`+)([^`\n]+)\1(?!`)/g)].map((match) =>
    match[2]!.trim(),
  );
}

export function readCensusChurn(
  root: string,
  files: readonly string[],
  git?: CensusOptions["git"],
): CensusChurn {
  const run =
    git ??
    ((args: readonly string[]) =>
      execFileSync("git", [...args], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 64 * 1024 * 1024,
      }));
  try {
    if (run(["rev-parse", "--is-shallow-repository"]).trim() === "true")
      return { status: "unavailable", reason: "shallow repository history" };
    const output = run([
      "log",
      "--since=180.days",
      "--no-merges",
      "--numstat",
      "--no-renames",
      "-z",
      "--format=%x1e%H%x00",
    ]);
    const commits = new Map(files.map((file) => [file, new Set<string>()]));
    let commit: string | null = null;
    for (const raw of output.split("\0")) {
      const part = raw.replace(/^\n+/, "");
      if (!part) continue;
      if (part.startsWith("\x1e")) {
        const hash = part.slice(1);
        if (!/^[a-f\d]{40,64}$/.test(hash)) throw new Error("malformed git commit header");
        commit = hash;
      } else {
        const stat = /^(?:\d+|-)\t(?:\d+|-)\t([\s\S]+)$/.exec(part);
        if (!stat || !commit) throw new Error("malformed git numstat history");
        commits.get(stat[1]!)?.add(commit);
      }
    }
    return {
      status: "available",
      files: [...commits]
        .sort(([a], [b]) => compare(a, b))
        .map(([file, ids]) => ({ file, commits: ids.size })),
    };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message.split("\n", 1)[0]! : String(cause);
    return { status: "unavailable", reason: `git history unavailable: ${reason}` };
  }
}

export function collectCensus(root: string, options: CensusOptions = {}): CensusResult {
  const discovered = discover(root);
  const { roots, files, readmes } = discovered;
  const ownerKinds = architectureOwnerKinds(input(root, "docs/architecture.md"), roots);
  for (const item of roots) item.architectureKinds = ownerKinds.get(item.path)!;
  const references: CensusReference[] = [];
  const unmapped = new Map<string, number>();
  const otherForms = new Map<string, CensusResult["otherForms"][number]>();
  const functions: CensusFunction[] = [];
  const names = [...roots].sort((a, b) => b.name.length - a.name.length || compare(a.name, b.name));
  const parser = installedParser();
  for (const owner of roots)
    for (const file of files.get(owner.path)!) {
      const text = input(root, file);
      let parsed: ReturnType<InstalledParser["parseSync"]>;
      try {
        parsed = parser.parseSync(file, text, {
          lang: file.endsWith(".tsx") ? "tsx" : "ts",
          sourceType: "unambiguous",
        });
      } catch (cause) {
        throw new CensusInputError("Source parser failed", { path: file, field: "source", cause });
      }
      if (parsed.errors.length) {
        const first = parsed.errors[0]!;
        const line = text.slice(0, first.labels[0]?.start ?? 0).split(/\r\n|\r|\n/).length;
        throw new CensusInputError(`Source parse error on line ${line}: ${first.message}`, {
          path: file,
          field: "source",
        });
      }
      const source = parsed.program;
      const literals: LiteralSpan[] = [];
      const other = (form: CensusOtherForm) => {
        const key = `${file}\0${form}`;
        const previous = otherForms.get(key);
        if (previous) previous.count++;
        else otherForms.set(key, { fromRoot: owner.path, fromFile: file, form, count: 1 });
      };
      const reference = (kind: CensusReference["kind"], specifier: string) => {
        const named = names.find(
          (candidate) => specifier === candidate.name || specifier.startsWith(`${candidate.name}/`),
        );
        const lexical =
          specifier.startsWith("./") || specifier.startsWith("../")
            ? posix.normalize(posix.join(posix.dirname(file), specifier))
            : null;
        const target =
          named ??
          (lexical ? roots.find((candidate) => contained(lexical, candidate.path)) : undefined);
        if (!target) unmapped.set(specifier, (unmapped.get(specifier) ?? 0) + 1);
        else if (target.path !== owner.path)
          references.push({
            fromRoot: owner.path,
            fromFile: file,
            kind,
            specifier,
            targetRoot: target.path,
            mapping: named ? "manifest-name" : "relative-lexical",
          });
      };
      const visit = (syntax: SyntaxNode) => {
        if (syntax.type === "ImportDeclaration") {
          const specifier = node(syntax.source)?.value;
          if (typeof specifier === "string") reference("import", specifier);
          else other("nonliteral-import");
        } else if (
          (syntax.type === "ExportNamedDeclaration" || syntax.type === "ExportAllDeclaration") &&
          syntax.source
        ) {
          const specifier = node(syntax.source)?.value;
          if (typeof specifier === "string") reference("reexport", specifier);
          else other("nonliteral-reexport");
        } else if (syntax.type === "TSImportType") other("import-type");
        else if (syntax.type === "TSImportEqualsDeclaration")
          other(
            node(syntax.moduleReference)?.type === "TSExternalModuleReference"
              ? "require"
              : "import-equals",
          );
        else if (syntax.type === "ImportExpression") other("dynamic-import");
        else if (syntax.type === "CallExpression") {
          const callee = node(syntax.callee);
          if (callee?.type === "Identifier" && callee.name === "require") other("require");
        }
        // Oxc gives exact UTF-16 literal/token ranges, including template delimiters.
        // Protect these ranges before the scanner skips trivia, especially regex /* and JSX text.
        if (
          syntax.type === "Literal" ||
          syntax.type === "TemplateElement" ||
          syntax.type === "JSXText"
        )
          literals.push({ start: syntax.start, end: syntax.end });
        for (const child of children(syntax, parser)) visit(child);
      };
      visit(source);
      literals.sort((a, b) => a.start - b.start || a.end - b.end);
      for (const top of nodeList(source.body)) {
        const statement =
          top.type === "ExportNamedDeclaration" || top.type === "ExportDefaultDeclaration"
            ? node(top.declaration)
            : top;
        const name = statement ? node(statement.id)?.name : undefined;
        if (
          (statement?.type === "FunctionDeclaration" || statement?.type === "TSDeclareFunction") &&
          typeof name === "string"
        )
          functions.push({
            file,
            name,
            line: text.slice(0, statement.start).split(/\r\n|\r|\n/).length,
            hash: functionHash(statement, text, literals),
          });
      }
    }
  references.sort(
    (a, b) =>
      compare(a.fromFile, b.fromFile) ||
      compare(a.specifier, b.specifier) ||
      compare(a.kind, b.kind) ||
      compare(a.targetRoot, b.targetRoot),
  );
  functions.sort((a, b) => compare(a.file, b.file) || compare(a.name, b.name) || a.line - b.line);
  const byName = new Map<string, CensusFunction[]>();
  for (const fn of functions) {
    const group = byName.get(fn.name) ?? [];
    group.push(fn);
    byName.set(fn.name, group);
  }
  const identical: CensusResult["identical"] = [],
    differing: CensusResult["differing"] = [];
  for (const [name, group] of byName) {
    const hashes = new Map<string, CensusFunction[]>();
    for (const fn of group) {
      const same = hashes.get(fn.hash) ?? [];
      same.push(fn);
      hashes.set(fn.hash, same);
    }
    for (const [hash, same] of hashes)
      if (same.length > 1) identical.push({ name, hash, functions: same });
    if (hashes.size > 1) differing.push({ name, functions: group });
  }
  const duplicateOrder = (
    a: { name: string; functions: CensusFunction[] },
    b: { name: string; functions: CensusFunction[] },
  ) =>
    compare(a.functions[0]!.file, b.functions[0]!.file) ||
    compare(a.name, b.name) ||
    a.functions[0]!.line - b.functions[0]!.line;
  identical.sort(duplicateOrder);
  differing.sort(duplicateOrder);
  const cache = markdownLinkCache();
  const mentions: CensusResult["readmes"] = [];
  for (const owner of roots) {
    const sources = files.get(owner.path)!,
      markdown = readmes.get(owner.path)!;
    const mentioned = new Set<string>(),
      candidates = new Set(sources);
    for (const readme of markdown) {
      const absolute = join(root, readme);
      let destinations: string[];
      try {
        destinations = cache.document(absolute).destinations.map((destination) => destination.url);
      } catch (cause) {
        throw new CensusInputError(`Cannot read README ${readme}`, { path: readme, cause });
      }
      const directory = posix.dirname(readme);
      const mark = (value: string, repoRelative: boolean) => {
        const path = literalPath(value);
        if (!path) return;
        const resolved = posix.normalize(repoRelative ? path : posix.join(directory, path));
        if (candidates.has(resolved) && contained(resolved, directory)) mentioned.add(resolved);
      };
      for (const destination of destinations) mark(destination, false);
      for (const path of backtickPaths(input(root, readme))) {
        mark(path, false);
        mark(path, true);
      }
    }
    const absent = sources.filter((file) => !mentioned.has(file));
    mentions.push({
      root: owner.path,
      readme: markdown.includes(`${owner.path}/README.md`) ? "present" : "absent",
      applicable: markdown,
      files: sources.length,
      notMentioned: absent.length,
      examples: absent.slice(0, 20),
    });
  }
  const sourceFiles = [...files.values()].flat().sort(compare);
  return {
    roots,
    references,
    consumers: roots.map((owner) => ({
      root: owner.path,
      count: new Set(
        references
          .filter((reference) => reference.targetRoot === owner.path)
          .map((reference) => reference.fromRoot),
      ).size,
    })),
    unmapped: [...unmapped]
      .sort(([a], [b]) => compare(a, b))
      .map(([specifier, count]) => ({ specifier, count })),
    otherForms: [...otherForms.values()].sort(
      (a, b) => compare(a.fromFile, b.fromFile) || compare(a.form, b.form),
    ),
    identical,
    differing,
    readmes: mentions,
    churn: options.churn ? readCensusChurn(root, sourceFiles, options.git) : null,
  };
}

/** All facts print on every run, not a score, shortlist, gate or persistent report. */
export function formatCensus(result: CensusResult): string {
  const output: string[] = [];
  const rows = (label: string, values: readonly object[]) => {
    output.push(label);
    if (!values.length) output.push("(none)");
    for (const value of values) output.push(JSON.stringify(value));
  };
  output.push("1. Roots and literal architecture references");
  rows(
    "Source directories; architecture matches are literal Owner now cells only:",
    result.roots.map((root) => ({
      ...root,
      architecture: root.architectureKinds.length
        ? root.architectureKinds
        : "no literal owner-cell reference",
    })),
  );
  if (result.churn) {
    if (result.churn.status === "available")
      rows(
        "Churn: distinct non-merge commits over 180 days, no rename following:",
        result.churn.files,
      );
    else output.push(`churn=unavailable reason=${JSON.stringify(result.churn.reason)}`);
  }
  output.push("2. Direct cross-root references");
  output.push(
    "Lexical source references only; not defining-export, runtime-execution or mixed-owner evidence.",
  );
  rows("Static import/reexport references:", result.references);
  rows("Distinct other consumer roots per target root:", result.consumers);
  rows("Unmapped static literals (including aliases/external modules):", result.unmapped);
  rows("Other syntactic forms by importer (not resolved):", result.otherForms);
  output.push("3. Duplicate candidates");
  output.push("Named top-level functions only; token identity is not semantic equivalence.");
  rows("Identical parameter/body tokens:", result.identical);
  rows("Differing-token same-name groups:", result.differing);
  output.push("4. README mentions");
  output.push(
    "Exact applicable file paths only; neither an ownership score nor a documentation gate.",
  );
  rows(
    "Not-mentioned counts and first twenty examples per root:",
    result.readmes.map((row) => ({
      ...row,
      readme: row.readme === "absent" ? "README absent" : "README present",
    })),
  );
  return `${output.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseCensusArgs(process.argv.slice(2));
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    process.stdout.write(formatCensus(collectCensus(root, options)));
  } catch (cause) {
    const error =
      cause instanceof CensusInputError
        ? cause
        : new CensusInputError("Unexpected census input failure", { field: "input", cause });
    process.stderr.write(
      `${JSON.stringify({ code: error.code, message: error.message, ...(error.field === undefined ? {} : { field: error.field }), ...(error.path === undefined ? {} : { path: error.path }) })}\n`,
    );
    process.exitCode = 1;
  }
}
