import { isAbsolute, relative, resolve } from "node:path";
import type { ExecutionEnv, FileListEntry } from "@earendil-works/pi-durable/env";
import { type Static, Type } from "typebox";
import {
  defineTool,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ArtifactRef, ArtifactStore } from "./artifact-store.js";
import { isSecretEnvPath } from "./secret-path.js";
import { textOutput } from "./text-output.js";
import type { ToolContext } from "./types.js";

/**
 * The workspace's read-only search tools: `list_files`, `glob_files`, `grep_files`.
 *
 * The reference implements these on ripgrep; this host has no ripgrep dependency, so
 * they walk the conversation's own confined environment instead. The shapes are the
 * reference's own (`file-tool-defs.ts:131-136`, `search-tool-defs.ts:7-28`) because
 * the web's existing rows already read exactly those shapes: a list card of
 * `{path,name,kind}`, a paths card and a matches card. Caps are this host's and are
 * stated in the descriptions; "total" is what was found before a cap, never a guess.
 *
 * A capped `grep_files`/`glob_files` result is not the only copy: the complete
 * formatted result is saved through the artifact store and the model text carries
 * the reference's recovery footer, with the opaque artifact id where upstream prints its
 * spill path (`trySaveFormattedResult`, `search-core.ts:383-413`). A missing store
 * or a failed save keeps the inline page and says the complete result could not be
 * saved; the search itself never turns into an error for it.
 *
 * The environment is the jail: every path goes through `env`, so a path outside the
 * bound root fails there rather than being special-cased here. Secret paths are still
 * filtered out of results, because a listing is not allowed to name what a read is
 * refused (`secret-path.ts`).
 */

const LIST_CAP = 500;
const GLOB_CAP = 100;
const GREP_CAP = 250;
/**
 * One search walk's file budget: the candidate files a tool would actually use (a grep's
 * `include`, a glob's pattern) it may collect before the walk only looks for one more.
 * Directories are always visited, so a directory of unrelated files cannot consume it.
 */
const WALK_FILE_CAP = 20_000;
/** One listing walk's entry budget: the files and directories it may collect, as before. */
const WALK_LIST_CAP = 20_000;
/**
 * Every listed entry counts toward this guard, so a pathological tree (millions of files
 * no tool wants) still ends instead of walking forever. A workspace of tens of thousands
 * of entries stays under it; the wall-clock budget below bounds the cost either way.
 */
const WALK_ENTRY_GUARD = 200_000;
/** Files are searched only when at most this many bytes; a larger file is skipped. */
const GREP_FILE_MAX_BYTES = 1_000_000;
/** One matched line is cut at this many characters, as the reference cuts at 2000 bytes. */
const GREP_LINE_MAX_CHARS = 2_000;
const SEARCH_TIMEOUT_MS = 10_000;
/**
 * The reference's raw-output budget (`RAW_OUTPUT_MAX_BYTES`, `search-core.ts:36`).
 * A completed grep keeps every match for the spill only while the retained
 * matched-line text fits here; past it retention stops (the count keeps going) and
 * the complete result is not claimed.
 */
const GREP_RETAINED_MAX_BYTES = 20_000_000;

/** The narrowing remedy a result no spill can complete keeps. */
const GREP_REMEDY = "narrow the pattern, path, or include to see more.";
const GLOB_REMEDY = "narrow the pattern or path to see more.";
/** The cause every walk bound shares: part of the scope was never examined. */
const WALK_STOPPED = "file walk stopped at its bound before it covered the whole workspace";

/**
 * Names skipped at any depth. Dependency output and build artifacts are noise no search
 * means; VCS metadata (the environment does list it — the earlier comment assumed the
 * opposite) is not workspace content and its object store is the largest thing a naive
 * walk would descend.
 */
const EXCLUDED_NAMES: readonly string[] = [
  "node_modules",
  "dist",
  ".output",
  "coverage",
  ".git",
  ".hg",
  ".svn",
];

const pathSchema = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 1024,
    description:
      "Directory to search. A relative path uses the session working directory. Omit to search that directory.",
  }),
);

const patternSchema = Type.String({
  minLength: 1,
  maxLength: 512,
  description:
    'A glob. A pattern with no "/" matches the basename at any depth; "**" spans directories.',
});

const listFilesSchema = Type.Object({ path: pathSchema });
const globFilesSchema = Type.Object({ pattern: patternSchema, path: pathSchema });
const grepFilesSchema = Type.Object({
  pattern: Type.String({
    minLength: 1,
    maxLength: 512,
    description: "A JavaScript regular expression, matched per line.",
  }),
  path: pathSchema,
  include: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 256,
      description: 'One positive glob restricting the files searched, e.g. "*.ts".',
    }),
  ),
});

type ListFilesInput = Static<typeof listFilesSchema>;
type GlobFilesInput = Static<typeof globFilesSchema>;
type GrepFilesInput = Static<typeof grepFilesSchema>;

/** One listed entry, workspace-relative and `/`-separated. */
type ListedEntry = { path: string; name: string; kind: "file" | "dir" | "symlink" };

/** One retained grep row, the shape the matches card and the model text share. */
type GrepMatch = { path: string; lineNumber: number; line: string };

/** The canonical value programs receive for a listing: exactly the `details` shape. */
const listedEntrySchema = Type.Object({
  path: Type.String(),
  name: Type.String(),
  kind: Type.Union([Type.Literal("file"), Type.Literal("dir"), Type.Literal("symlink")]),
});

const listFilesOutputSchema = Type.Object({
  entries: Type.Array(listedEntrySchema),
  total: Type.Integer(),
  truncated: Type.Boolean(),
});

const globFilesOutputSchema = Type.Object({
  paths: Type.Array(Type.String()),
  total: Type.Integer(),
  truncated: Type.Boolean(),
});

const grepMatchSchema = Type.Object({
  path: Type.String(),
  lineNumber: Type.Integer(),
  line: Type.String(),
});

const grepFilesOutputSchema = Type.Object({
  matches: Type.Array(grepMatchSchema),
  total: Type.Integer(),
  truncated: Type.Boolean(),
});

/** `match`/`matches` for a count, as the reference's grep prints it. */
function matchNoun(count: number): string {
  return count === 1 ? "match" : "matches";
}

/**
 * The reference's grep body (`grep.ts:191-203`): each file's workspace path, then
 * one `Line N: <text>` row per retained match, blank line between files.
 */
function grepBody(matches: readonly GrepMatch[]): string {
  const byFile = new Map<string, GrepMatch[]>();
  for (const match of matches) {
    const group = byFile.get(match.path);
    if (group === undefined) byFile.set(match.path, [match]);
    else group.push(match);
  }
  return [...byFile]
    .map(
      ([path, group]) =>
        `${path}\n${group.map((match) => `Line ${match.lineNumber}: ${match.line}`).join("\n")}`,
    )
    .join("\n\n");
}

/**
 * The model-facing grep text (`grep.ts:205-232`): a found-count header (or the
 * shown/total header when the match cap cut the result), the grouped body, and —
 * when the page is not the whole result — one footer: the saved complete-result
 * pointer, the could-not-save explanation, or the narrowing remedy.
 */
function grepOutput(
  matches: readonly GrepMatch[],
  total: number,
  footer: string | undefined,
): string {
  if (total === 0) return "No matches found";
  const header =
    matches.length < total
      ? `Found ${matches.length} of ${total} matches`
      : `Found ${total} ${matchNoun(total)}`;
  const body = grepBody(matches);
  return footer === undefined ? `${header}\n\n${body}` : `${header}\n\n${body}\n\n(${footer})`;
}

/**
 * The model-facing glob list (`glob.ts:221-237`): one path per line, plus the cap
 * footer when the page is not every match.
 */
function globOutput(paths: readonly string[], footer: string | undefined): string {
  if (paths.length === 0) return "No files found";
  const body = paths.join("\n");
  return footer === undefined ? body : `${body}\n\n(${footer})`;
}

/**
 * The model-facing listing: one path per line, a directory marked with a trailing slash.
 * The footer names its cause: the walk stopped short (a smaller path finds the rest) or
 * the page cap cut a complete walk.
 */
function listOutput(
  entries: readonly ListedEntry[],
  total: number,
  walkStopped: boolean,
  capped: boolean,
): string {
  if (entries.length === 0) return "No entries found";
  const body = entries
    .map((entry) => (entry.kind === "dir" ? `${entry.path}/` : entry.path))
    .join("\n");
  if (!walkStopped && !capped) return body;
  if (!walkStopped) {
    return `${body}\n\n(Showing ${entries.length} of ${total} entries; narrow the path to see more.)`;
  }
  const showing = entries.length < total ? `Showing ${entries.length} of ${total} entries. ` : "";
  return `${body}\n\n(${showing}The ${WALK_STOPPED}; narrow the path to see more.)`;
}

/** A result for a failed walk: the reference's `error` field, never a thrown tool. */
function failed(error: string): {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: { error: string };
} {
  return { output: textOutput(error), isError: true, details: { error } };
}

function kindOf(entry: FileListEntry): "file" | "dir" | "symlink" {
  return entry.kind === "directory" ? "dir" : entry.kind;
}

/** A workspace path from a path the environment resolved, or undefined when it escapes. */
function workspacePath(cwd: string, absolute: string): string | undefined {
  const rel = relative(cwd, absolute).split("\\").join("/");
  if (rel.length === 0) return "";
  if (rel === ".." || rel.startsWith("../")) return undefined;
  return rel;
}

/** The directory to walk, resolved by the jail; undefined when it is outside the workspace. */
async function resolveDir(
  env: ExecutionEnv,
  path: string | undefined,
  context: ToolContext,
  base: string | undefined,
): Promise<{ absolute: string; root: string } | undefined> {
  const requested = path === undefined || path.trim().length === 0 ? "." : path.trim();
  // A relative path follows the effective directory. The jail root stays env.cwd,
  // so a path that leaves the subdirectory but stays in the workspace still resolves.
  const located =
    base === undefined || isAbsolute(requested) ? requested : resolve(base, requested);
  const absolute = await env.absolutePath(located, context);
  if (!absolute.ok) return undefined;
  const root = workspacePath(env.cwd, absolute.value);
  if (root === undefined) return undefined;
  return { absolute: absolute.value, root };
}

/** What one walk collects and how much of it: the three tools differ only here. */
interface WalkOptions {
  /** Whether one workspace-relative file path is a file this tool would use. */
  readonly wantsFile?: (path: string) => boolean;
  /** Collect every entry (a listing) instead of only the files the tool would use. */
  readonly collectAll?: boolean;
  /** Collected entries the walk may keep before it only looks for one more (the overflow). */
  readonly budget: number;
}

/** One walk's outcome: what it collected and whether a bound stopped it short. */
interface WalkOutcome {
  /** Collected entries, workspace-relative and `/`-separated. */
  readonly entries: FileListEntry[];
  /** True when a bound stopped the walk before it covered the whole scope. */
  readonly stopped: boolean;
}

/**
 * One bounded walk of one directory. Directories are always visited; only the files a
 * tool would actually use count toward its file budget, so an unrelated directory full of
 * files cannot starve a search. `EXCLUDED_NAMES` are never listed or descended. Three
 * bounds stop the walk: the file budget (proven short by one more wanted entry past it),
 * the visited-entry guard, and the wall-clock budget; a walk that reaches none of them
 * covered the whole scope.
 *
 * The environment's own `listFiles` is preferred (it knows ignores and symlinks); a
 * directory reader is the fallback for an environment that cannot list.
 */
async function walk(
  env: ExecutionEnv,
  absolute: string,
  root: string,
  context: ToolContext,
  options: WalkOptions,
): Promise<WalkOutcome> {
  if (env.listFiles !== undefined) {
    const listed = await env.listFiles(
      absolute,
      {
        gitignore: true,
        exclude: EXCLUDED_NAMES,
        maxEntries: options.budget,
        timeoutMs: SEARCH_TIMEOUT_MS,
      },
      context,
    );
    if (!listed.ok) throw new Error(listed.error.message);
    // The environment bounds total entries, not this tool's candidates: its own truncation
    // is the only short flag it can state, so it is taken as the walk's.
    const entries: FileListEntry[] = [];
    for (const entry of listed.value.entries) {
      // The exclusion is this walk's guarantee, not only the environment's option: an
      // environment that ignores it must still not list VCS metadata or dependency output.
      if (EXCLUDED_NAMES.includes(entry.path.split("/").at(-1) ?? entry.path)) continue;
      const path = joinPath(root, entry.path);
      if (path === undefined || !wantsEntry(entry, path, options)) continue;
      entries.push({ path, kind: entry.kind });
    }
    return { entries, stopped: listed.value.truncated };
  }
  // Fallback: a bounded breadth-first listing for an environment without `listFiles`.
  const entries: FileListEntry[] = [];
  const directories = [absolute];
  const started = Date.now();
  let visited = 0;
  let stopped = false;
  while (directories.length > 0 && !stopped) {
    if (Date.now() - started > SEARCH_TIMEOUT_MS) {
      stopped = true;
      break;
    }
    const current = directories.shift() as string;
    const listed = await env.listDir(current, context);
    if (!listed.ok) continue;
    for (const info of listed.value) {
      if (visited >= WALK_ENTRY_GUARD) {
        stopped = true;
        break;
      }
      const relative = workspacePath(absolute, info.path);
      if (relative === undefined || relative.length === 0) continue;
      if (EXCLUDED_NAMES.includes(info.name)) continue;
      visited += 1;
      const path = joinPath(root, relative);
      if (path === undefined) continue;
      if (info.kind === "directory") directories.push(info.path);
      if (!wantsEntry(info, path, options)) continue;
      if (entries.length >= options.budget) {
        // One more wanted entry past the budget proves the collected set is short.
        stopped = true;
        break;
      }
      entries.push({ path, kind: info.kind === "directory" ? "directory" : info.kind });
    }
  }
  return { entries, stopped };
}

/**
 * Whether one listed entry is one the walk collects: every entry when collecting a listing,
 * otherwise only a regular file the tool wants (a symlink is listed but never searched, as
 * it was never read before this walk counted candidates).
 */
function wantsEntry(
  entry: Pick<FileListEntry, "kind">,
  path: string,
  options: WalkOptions,
): boolean {
  if (options.collectAll === true) return true;
  if (entry.kind !== "file") return false;
  return options.wantsFile?.(path) ?? false;
}

/** A workspace-relative path of one path under `root`, or undefined when it joins to nothing. */
function joinPath(root: string, path: string): string | undefined {
  const joined = root.length === 0 ? path : `${root}/${path}`;
  return joined.length === 0 ? undefined : joined;
}

/** The reference's glob rule: a slash anchors the pattern; no slash matches the basename anywhere. */
function globMatcher(pattern: string): (path: string) => boolean {
  const normalized = pattern.replaceAll("\\", "/");
  const anchored = normalized.includes("/");
  const source = globSource(normalized);
  const regex = new RegExp(anchored ? `^${source}$` : `(^|/)${source}$`);
  return (path) => regex.test(path);
}

function globSource(glob: string): string {
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const character = glob[index] as string;
    if (character === "*") {
      if (glob[index + 1] === "*") {
        if (glob[index + 2] === "/") {
          // `**/` spans zero or more directories, so `src/**/*.ts` matches `src/b.ts`.
          source += "(?:.*/)?";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (character === "?") {
      source += "[^/]";
      continue;
    }
    source += /[\\^$+.()|{}[\]]/.test(character) ? `\\${character}` : character;
  }
  return source;
}

function secret(path: string): boolean {
  return isSecretEnvPath(path);
}

/**
 * Best-effort save of one complete formatted result, the reference's
 * `trySaveFormattedResult`: a host with no store and a rejecting save are the same
 * "not saved" outcome, never a failed search.
 */
async function saveCompleteResult(
  store: ArtifactStore | null,
  api: ToolExecutionApi,
  toolName: string,
  content: string,
): Promise<ArtifactRef | null> {
  if (store === null) return null;
  try {
    return await store.save({
      sessionId: String(api.conversationId),
      toolName,
      callId: api.callId,
      content,
    });
  } catch {
    // A storage failure changes only the footer; the inline page still answers.
    return null;
  }
}

/**
 * grep's footer for a result the render left short, or undefined when the page is the
 * whole result. The cause is named first — the walk stopped before covering the scope, or
 * the file scan hit its own time budget — then the retention budget (which kept counting
 * but stopped retaining, so no save was attempted), a storage failure, or the saved
 * complete result's locator. Pure, so every copy is unit-tested without a host.
 */
export function grepFooter(input: {
  /** A walk bound stopped the search before it examined every file in scope. */
  readonly walkStopped: boolean;
  /** The scan of the walked files stopped at its own time budget. */
  readonly timedOut: boolean;
  readonly total: number;
  readonly retained: number;
  readonly saved: ArtifactRef | null;
}): string | undefined {
  if (input.walkStopped) {
    return `The ${WALK_STOPPED}, so this search is incomplete; ${GREP_REMEDY}`;
  }
  if (input.timedOut) {
    return `The search stopped at its ${SEARCH_TIMEOUT_MS / 1_000}s budget before it read every file; ${GREP_REMEDY}`;
  }
  if (input.total <= GREP_CAP) return undefined;
  if (input.retained !== input.total) {
    return `The complete result exceeded the ${GREP_RETAINED_MAX_BYTES / 1_000_000} MB retention budget; ${GREP_REMEDY}`;
  }
  if (input.saved === null) {
    return `The complete result could not be saved; ${GREP_REMEDY}`;
  }
  return `Full grep result stored as artifact ${input.saved.artifactId}; use read_tool_output {"artifactId":"${input.saved.artifactId}"} to page through it.`;
}

/**
 * glob's footer for a result the render left short, or undefined when the page is the
 * whole result: the walk-stop cause (with the shown/total page when the result cap cut it
 * too), the could-not-save sentence, or the saved complete sorted list's locator.
 */
export function globFooter(input: {
  /** A walk bound stopped the walk before it covered the whole scope. */
  readonly walkStopped: boolean;
  readonly total: number;
  readonly shown: number;
  readonly saved: ArtifactRef | null;
}): string | undefined {
  if (input.walkStopped) {
    return input.shown < input.total
      ? `Showing ${input.shown} of ${input.total} paths; the ${WALK_STOPPED} — ${GLOB_REMEDY}`
      : `The ${WALK_STOPPED}; ${GLOB_REMEDY}`;
  }
  if (input.total <= GLOB_CAP) return undefined;
  if (input.saved === null) {
    return `Showing ${input.shown} of ${input.total} paths; the complete result could not be saved — ${GLOB_REMEDY}`;
  }
  return `Showing ${input.shown} of ${input.total} paths. Full sorted result stored as artifact ${input.saved.artifactId}; use read_tool_output {"artifactId":"${input.saved.artifactId}"} to page through it.`;
}

/** The three workspace search registrations, built over one artifact store. */
interface SearchTools {
  readonly listFiles: ToolRegistration<typeof listFilesSchema>;
  readonly globFiles: ToolRegistration<typeof globFilesSchema>;
  readonly grepFiles: ToolRegistration<typeof grepFilesSchema>;
}

interface SearchToolsOptions {
  /** The host's artifact store; null keeps every result inline and saves nothing. */
  readonly store: ArtifactStore | null;
  /** The session's effective directory, when one is committed and still exists. */
  readonly effectiveDirectory?: (
    api: ToolExecutionApi,
    context: ToolContext,
  ) => Promise<string | undefined>;
}

/**
 * Build the workspace's read-only search tools over the host's artifact store.
 *
 * `list_files` never spills: the reference's recovery path names grep and glob only,
 * so a 500-entry listing keeps its narrowing footer.
 */
export function createSearchTools(options: SearchToolsOptions): SearchTools {
  const store = options.store;
  const baseOf = (api: ToolExecutionApi, context: ToolContext): Promise<string | undefined> =>
    options.effectiveDirectory === undefined
      ? Promise.resolve(undefined)
      : options.effectiveDirectory(api, context);

  const listFilesTool = defineTool({
    name: "list_files",
    description:
      "List files and directories inside the workspace (jailed). Returns at most " +
      `${LIST_CAP} entries; total is what the walk found and truncated says the walk or the page stopped short.`,
    parameters: listFilesSchema,
    structuredOutputSchema: listFilesOutputSchema,
    async execute(args: ListFilesInput, api, context) {
      const env = api.env;
      if (env === undefined)
        return failed("Cannot list files: this host has no execution environment");
      const dir = await resolveDir(env, args.path, context, await baseOf(api, context));
      if (dir === undefined) return failed("Cannot list files: the path is outside the workspace");
      let walked: WalkOutcome;
      try {
        walked = await walk(env, dir.absolute, dir.root, context, {
          collectAll: true,
          budget: WALK_LIST_CAP,
        });
      } catch (error) {
        return failed(
          `Cannot list files: ${error instanceof Error ? error.message : "walk failed"}`,
        );
      }
      const all: ListedEntry[] = [];
      for (const entry of walked.entries) {
        if (secret(entry.path)) continue;
        all.push({
          path: entry.path,
          name: entry.path.split("/").at(-1) ?? entry.path,
          kind: kindOf(entry),
        });
      }
      const entries = all.slice(0, LIST_CAP);
      const capped = all.length > entries.length;
      const details = {
        entries,
        total: all.length,
        truncated: walked.stopped || capped,
      };
      return {
        output: textOutput(listOutput(entries, details.total, walked.stopped, capped)),
        structuredOutput: details,
        details,
      };
    },
  });

  const globFilesTool = defineTool({
    name: "glob_files",
    description:
      'Find files inside the workspace whose paths match a glob. A pattern with no "/" matches the ' +
      `basename at any depth; returns at most ${GLOB_CAP} paths, newest of every match, and a capped ` +
      "result names the artifact holding the complete sorted list when one was saved.",
    parameters: globFilesSchema,
    structuredOutputSchema: globFilesOutputSchema,
    async execute(args: GlobFilesInput, api, context) {
      const env = api.env;
      if (env === undefined)
        return failed("Cannot find files: this host has no execution environment");
      const dir = await resolveDir(env, args.path, context, await baseOf(api, context));
      if (dir === undefined) return failed("Cannot find files: the path is outside the workspace");
      const matches = globMatcher(args.pattern);
      let walked: WalkOutcome;
      try {
        walked = await walk(env, dir.absolute, dir.root, context, {
          wantsFile: matches,
          budget: WALK_FILE_CAP,
        });
      } catch (error) {
        return failed(
          `Cannot find files: ${error instanceof Error ? error.message : "walk failed"}`,
        );
      }
      let total = 0;
      const found: string[] = [];
      for (const entry of walked.entries) {
        if (secret(entry.path)) continue;
        total += 1;
        found.push(entry.path);
      }
      // Newest first over the COMPLETE matched set: the page is the newest GLOB_CAP
      // and the spill artifact is every matched path in that order (`glob.ts:221-227`).
      // One stat per matched path is the price of ordering the complete result; the
      // walk's file budget already bounds how many that is.
      const dated = await Promise.all(
        found.map(async (path) => {
          const absolute = await env.absolutePath(path, context);
          if (!absolute.ok) return { path, mtimeMs: 0 };
          const info = await env.fileInfo(absolute.value, context);
          return { path, mtimeMs: info.ok ? info.value.mtimeMs : 0 };
        }),
      );
      dated.sort(
        (left, right) => right.mtimeMs - left.mtimeMs || left.path.localeCompare(right.path),
      );
      const allPaths = dated.map((entry) => entry.path);
      const paths = allPaths.slice(0, GLOB_CAP);
      const saved =
        !walked.stopped && total > GLOB_CAP
          ? await saveCompleteResult(store, api, "glob_files", allPaths.join("\n"))
          : null;
      const footer = globFooter({
        walkStopped: walked.stopped,
        total,
        shown: paths.length,
        saved,
      });
      const details = { paths, total, truncated: walked.stopped || total > paths.length };
      return {
        output: textOutput(globOutput(paths, footer)),
        structuredOutput: details,
        details,
      };
    },
  });

  const grepFilesTool = defineTool({
    name: "grep_files",
    description:
      "Search file contents inside the workspace with a JavaScript regular expression. Returns at most " +
      `${GREP_CAP} matches (one per line, cut at ${GREP_LINE_MAX_CHARS} characters) and reports total/truncated; ` +
      "a capped result names the artifact holding the complete match list when one was saved. " +
      "include restricts the search with one glob. Files over 1 MB are skipped.",
    parameters: grepFilesSchema,
    structuredOutputSchema: grepFilesOutputSchema,
    async execute(args: GrepFilesInput, api, context) {
      const env = api.env;
      if (env === undefined)
        return failed("Cannot search files: this host has no execution environment");
      const dir = await resolveDir(env, args.path, context, await baseOf(api, context));
      if (dir === undefined)
        return failed("Cannot search files: the path is outside the workspace");
      let pattern: RegExp;
      try {
        pattern = new RegExp(args.pattern);
      } catch (error) {
        return failed(
          `Cannot search files: invalid regular expression (${error instanceof Error ? error.message : "parse error"})`,
        );
      }
      const include = args.include === undefined ? undefined : globMatcher(args.include);
      let walked: WalkOutcome;
      try {
        walked = await walk(env, dir.absolute, dir.root, context, {
          wantsFile: (path) => include === undefined || include(path),
          budget: WALK_FILE_CAP,
        });
      } catch (error) {
        return failed(
          `Cannot search files: ${error instanceof Error ? error.message : "walk failed"}`,
        );
      }
      const started = Date.now();
      const retained: GrepMatch[] = [];
      let retainedBytes = 0;
      let retaining = true;
      let total = 0;
      let timedOut = false;
      for (const entry of walked.entries) {
        if (Date.now() - started > SEARCH_TIMEOUT_MS) {
          timedOut = true;
          break;
        }
        const path = entry.path;
        if (secret(path)) continue;
        const absolute = await env.absolutePath(path, context);
        if (!absolute.ok) continue;
        const info = await env.fileInfo(absolute.value, context);
        if (!info.ok || info.value.size > GREP_FILE_MAX_BYTES) continue;
        const read = await env.readTextFile(absolute.value, context);
        if (!read.ok) continue;
        const content = read.value;
        if (content.includes("\u0000")) continue;
        const lines = content.split("\n");
        for (const [index, line] of lines.entries()) {
          if (!pattern.test(line)) continue;
          total += 1;
          if (!retaining) continue;
          const cut = line.length > GREP_LINE_MAX_CHARS ? line.slice(0, GREP_LINE_MAX_CHARS) : line;
          retained.push({ path, lineNumber: index + 1, line: cut });
          retainedBytes += Buffer.byteLength(cut, "utf8");
          // Past the reference's raw-output budget every later match is counted but
          // not kept, so the complete result can no longer be claimed.
          if (retainedBytes > GREP_RETAINED_MAX_BYTES) retaining = false;
        }
      }
      const matches = retained.slice(0, GREP_CAP);
      // Only a search that walked the whole scope and retained every match has a complete
      // result to save.
      const saved =
        !walked.stopped && !timedOut && total > GREP_CAP && retained.length === total
          ? await saveCompleteResult(
              store,
              api,
              "grep_files",
              `Found ${total} ${matchNoun(total)}\n\n${grepBody(retained)}`,
            )
          : null;
      const footer = grepFooter({
        walkStopped: walked.stopped,
        timedOut,
        total,
        retained: retained.length,
        saved,
      });
      const details = {
        matches,
        total,
        truncated: walked.stopped || timedOut || total > matches.length,
      };
      return {
        output: textOutput(grepOutput(matches, details.total, footer)),
        structuredOutput: details,
        details,
      };
    },
  });

  return { listFiles: listFilesTool, globFiles: globFilesTool, grepFiles: grepFilesTool };
}
