import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { ToolExecutionApi, ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";
import type { ArtifactRef, ArtifactStore } from "./artifact-store.js";
import { createSearchTools, globFooter, grepFooter } from "./search.js";

/**
 * The search-cap spill's decisions and its two non-completed branches, driven over a
 * stub environment: which footer a result carries, and that a search with no complete
 * result to save (walk cap, retention budget, no store) writes no artifact.
 *
 * The real save/read path is exercised by `apps/backend/src/tools/search.test.ts`
 * against the real artifact store and `read_tool_output`; these tests keep the four
 * footer outcomes and the no-save branches testable without a host or 20 MB of disk.
 */

const REF: ArtifactRef = { artifactId: "0123456789abcdef", bytes: 10, sha256: "0".repeat(64) };
const GREP_REMEDY = "narrow the pattern, path, or include to see more.";
const GLOB_REMEDY = "narrow the pattern or path to see more.";
const WALK_STOPPED = "file walk stopped at its bound before it covered the whole workspace";
const GREP_WALK_STOPPED = `The ${WALK_STOPPED}, so this search is incomplete; ${GREP_REMEDY}`;
const GLOB_WALK_STOPPED = `The ${WALK_STOPPED}; ${GLOB_REMEDY}`;

function outputText(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  const blocks = result.output ?? [];
  return blocks.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** One result's structured value as the shape a test asserts on (it is a JSON value at the boundary). */
function structuredOf<T>(result: ToolExecutionResult | ToolPark): T {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return result.structuredOutput as unknown as T;
}

/** A store that records every save's content, so a test can assert that none happened. */
function recordingStore(): { store: ArtifactStore; saves: string[] } {
  const saves: string[] = [];
  return {
    saves,
    store: {
      root: "/artifacts",
      async save(input) {
        saves.push(input.content);
        return REF;
      },
      async read() {
        return null;
      },
      async search() {
        return null;
      },
      async describe() {
        return null;
      },
    },
  };
}

interface StubEntries {
  readonly entries: readonly { readonly path: string; readonly kind: "file" | "directory" }[];
  readonly truncated: boolean;
  /** What every listed file returns, and its byte size. */
  readonly content: string;
}

/**
 * The slice of `ExecutionEnv` the search tools read: the jail root, the walk, a file's
 * size, and its text. Every path resolves under the one root.
 */
function stubEnv(options: StubEntries): ExecutionEnv {
  const root = "/workspace";
  return {
    cwd: root,
    async absolutePath(path: string) {
      return {
        ok: true as const,
        value: path === "." || path === root ? root : `${root}/${path}`,
      };
    },
    async listFiles() {
      return {
        ok: true as const,
        value: { entries: [...options.entries], truncated: options.truncated },
      };
    },
    async fileInfo() {
      return {
        ok: true as const,
        value: {
          name: "a.txt",
          path: `${root}/a.txt`,
          kind: "file" as const,
          size: Buffer.byteLength(options.content, "utf8"),
          mtimeMs: 0,
        },
      };
    },
    async readTextFile() {
      return { ok: true as const, value: options.content };
    },
  } as unknown as ExecutionEnv;
}

function stubApi(env: ExecutionEnv): ToolExecutionApi {
  return { env, conversationId: "session-d1r", callId: "call-d1r" } as unknown as ToolExecutionApi;
}

/**
 * A nested tree: a string is a file whose content it is, an object a directory. The
 * environment built from it has only a directory reader, so the search tools take their
 * fallback walk — the path the real jailed environment takes, since it forwards only
 * `listDir` and never implements the optional `listFiles`.
 */
type Tree = { readonly [name: string]: Tree | string };

function treeEnv(tree: Tree): {
  readonly env: ExecutionEnv;
  readonly reads: string[];
  readonly listed: string[];
} {
  const root = "/workspace";
  const reads: string[] = [];
  const listed: string[] = [];
  const contents = new Map<string, string>();
  const childPaths = new Map<string, readonly string[]>();
  const walkTree = (node: Tree, path: string): void => {
    const children: string[] = [];
    for (const [name, child] of Object.entries(node)) {
      const childPath = `${path}/${name}`;
      children.push(childPath);
      if (typeof child === "string") contents.set(childPath, child);
      else walkTree(child, childPath);
    }
    childPaths.set(path, children);
  };
  walkTree(tree, root);
  const missing = { code: "not_found", message: "missing" };
  const env = {
    cwd: root,
    async absolutePath(path: string) {
      return {
        ok: true as const,
        value:
          path === "." || path === root ? root : path.startsWith("/") ? path : `${root}/${path}`,
      };
    },
    async listDir(path: string) {
      listed.push(path);
      const children = childPaths.get(path);
      if (children === undefined) return { ok: false as const, error: missing };
      return {
        ok: true as const,
        value: children.map((child) => ({
          name: child.split("/").at(-1) ?? child,
          path: child,
          kind: contents.has(child) ? ("file" as const) : ("directory" as const),
          size: Buffer.byteLength(contents.get(child) ?? "", "utf8"),
          mtimeMs: 0,
        })),
      };
    },
    async fileInfo(path: string) {
      const content = contents.get(path);
      if (content === undefined) return { ok: false as const, error: missing };
      return {
        ok: true as const,
        value: {
          name: path.split("/").at(-1) ?? path,
          path,
          kind: "file" as const,
          size: Buffer.byteLength(content, "utf8"),
          mtimeMs: 0,
        },
      };
    },
    async readTextFile(path: string) {
      reads.push(path);
      const content = contents.get(path);
      if (content === undefined) return { ok: false as const, error: missing };
      return { ok: true as const, value: content };
    },
  } as unknown as ExecutionEnv;
  return { env, reads, listed };
}

const CONTEXT = {} as never;

test("the grep footer names the walk stop, the time stop, the artifact or the budget", () => {
  // A walk that stopped early names that cause: the page may be complete but the search is not.
  assert.equal(
    grepFooter({ walkStopped: true, timedOut: false, total: 300, retained: 300, saved: null }),
    GREP_WALK_STOPPED,
  );
  // So does the scan's own time budget, a different cause the model can act on differently.
  assert.equal(
    grepFooter({ walkStopped: false, timedOut: true, total: 300, retained: 300, saved: null }),
    `The search stopped at its 10s budget before it read every file; ${GREP_REMEDY}`,
  );
  assert.equal(
    grepFooter({ walkStopped: false, timedOut: false, total: 2, retained: 2, saved: null }),
    undefined,
  );
  assert.equal(
    grepFooter({ walkStopped: false, timedOut: false, total: 300, retained: 300, saved: REF }),
    `Full grep result stored as artifact ${REF.artifactId}; use read_tool_output {"artifactId":"${REF.artifactId}"} to page through it.`,
  );
  assert.equal(
    grepFooter({ walkStopped: false, timedOut: false, total: 300, retained: 300, saved: null }),
    `The complete result could not be saved; ${GREP_REMEDY}`,
  );
  assert.equal(
    grepFooter({ walkStopped: false, timedOut: false, total: 300, retained: 299, saved: null }),
    `The complete result exceeded the 20 MB retention budget; ${GREP_REMEDY}`,
  );
});

test("the glob footer names the walk stop, the artifact, or the failure", () => {
  // Both causes when the walk stopped and its page cap also cut the collected matches.
  assert.equal(
    globFooter({ walkStopped: true, total: 300, shown: 100, saved: null }),
    `Showing 100 of 300 paths; the ${WALK_STOPPED} — ${GLOB_REMEDY}`,
  );
  assert.equal(
    globFooter({ walkStopped: true, total: 100, shown: 100, saved: null }),
    GLOB_WALK_STOPPED,
  );
  assert.equal(globFooter({ walkStopped: false, total: 2, shown: 2, saved: null }), undefined);
  assert.equal(
    globFooter({ walkStopped: false, total: 300, shown: 100, saved: REF }),
    `Showing 100 of 300 paths. Full sorted result stored as artifact ${REF.artifactId}; use read_tool_output {"artifactId":"${REF.artifactId}"} to page through it.`,
  );
  assert.equal(
    globFooter({ walkStopped: false, total: 300, shown: 100, saved: null }),
    `Showing 100 of 300 paths; the complete result could not be saved — ${GLOB_REMEDY}`,
  );
});

test("a walk-truncated search saves nothing and names the walk stop", async () => {
  const { store, saves } = recordingStore();
  const tools = createSearchTools({ store });
  const api = stubApi(
    stubEnv({
      entries: [{ path: "a.txt", kind: "file" }],
      truncated: true,
      content: "needle\nneedle\n",
    }),
  );

  const grepped = await tools.grepFiles.execute({ pattern: "needle" }, api, CONTEXT);
  assert.equal(grepped.isError, undefined);
  assert.equal(saves.length, 0);
  assert.equal(outputText(grepped).endsWith(`(${GREP_WALK_STOPPED})`), true);

  const globbed = await tools.globFiles.execute({ pattern: "*.txt" }, api, CONTEXT);
  assert.equal(globbed.isError, undefined);
  assert.equal(saves.length, 0);
  assert.equal(outputText(globbed).endsWith(`(${GLOB_WALK_STOPPED})`), true);
});

test("a capped search without a store keeps the page and the could-not-save footer", async () => {
  const tools = createSearchTools({ store: null });
  const api = stubApi(
    stubEnv({
      entries: [{ path: "a.txt", kind: "file" }],
      truncated: false,
      content: "needle\n".repeat(251),
    }),
  );

  const grepped = await tools.grepFiles.execute(
    { pattern: "needle", include: "a.txt" },
    api,
    CONTEXT,
  );
  const text = outputText(grepped);
  assert.equal(text.startsWith("Found 250 of 251 matches\n\n"), true);
  assert.equal(text.endsWith(`(The complete result could not be saved; ${GREP_REMEDY})`), true);
  assert.equal(text.includes("use read_tool_output"), false);
});

test("a search past the retention budget counts every match but saves nothing", async () => {
  // Twenty-one ~981 KB files of 2,000-byte matching lines: about 10,290 matches and
  // more than the reference's 20 MB matched-text budget, so retention stops mid-search.
  const line = "x".repeat(2_000);
  const content = `${line}\n`.repeat(490);
  const entries = Array.from({ length: 21 }, (_, index) => ({
    path: `f${index}.txt`,
    kind: "file" as const,
  }));
  const { store, saves } = recordingStore();
  const tools = createSearchTools({ store });

  const grepped = await tools.grepFiles.execute(
    { pattern: "x" },
    stubApi(stubEnv({ entries, truncated: false, content })),
    CONTEXT,
  );
  const text = outputText(grepped);
  assert.equal(saves.length, 0);
  assert.equal(text.includes("Found 250 of 10290 matches"), true);
  assert.equal(
    text.endsWith(`(The complete result exceeded the 20 MB retention budget; ${GREP_REMEDY})`),
    true,
  );
});
test("an unrelated directory of files and VCS metadata cannot starve the fallback walk", async () => {
  // More entries than the old walk cap, none of them a file a "*.ts" search wants; the VCS
  // subtree is first in traversal order and holds a decoy match the walk must never read.
  const noise = Object.fromEntries(
    Array.from({ length: 25_000 }, (_, index) => [`entry-${index}.log`, "noise\n"]),
  );
  const { env, reads, listed } = treeEnv({
    ".git": { objects: { pack: "const needle = 0;\n" }, HEAD: "ref: refs/heads/main\n" },
    logs: noise,
    src: { deep: { "needle.ts": "const needle = 1;\n" } },
  });
  const tools = createSearchTools({ store: null });
  const api = stubApi(env);

  const grepped = await tools.grepFiles.execute(
    { pattern: "needle", include: "*.ts" },
    api,
    CONTEXT,
  );
  const details = grepped.structuredOutput as { total: number; truncated: boolean };
  assert.equal(details.total, 1);
  // The whole scope was covered: the noise directory is not a truncation of this search.
  assert.equal(details.truncated, false);
  assert.equal(
    outputText(grepped),
    "Found 1 match\n\nsrc/deep/needle.ts\nLine 1: const needle = 1;",
  );

  const globbed = await tools.globFiles.execute({ pattern: "*.ts" }, api, CONTEXT);
  const globDetails = structuredOf<{ paths: readonly string[]; truncated: boolean }>(globbed);
  assert.deepEqual(globDetails.paths, ["src/deep/needle.ts"]);
  assert.equal(globDetails.truncated, false);

  // VCS metadata is never listed, descended or read; the noise files are listed but never read.
  assert.equal(
    [...reads, ...listed].some((path) => path.includes("/.git")),
    false,
  );
  assert.equal(
    reads.some((path) => path.includes("/logs/")),
    false,
  );
});

test("VCS metadata is never listed", async () => {
  const { env, listed } = treeEnv({
    ".git": { HEAD: "ref: refs/heads/main\n", objects: {} },
    ".hg": { store: "x" },
    ".svn": { entries: "x" },
    "a.txt": "hello\n",
  });
  const tools = createSearchTools({ store: null });
  const result = await tools.listFiles.execute({}, stubApi(env), CONTEXT);
  const details = structuredOf<{
    entries: readonly { path: string }[];
    total: number;
    truncated: boolean;
  }>(result);
  assert.deepEqual(
    details.entries.map((entry) => entry.path),
    ["a.txt"],
  );
  assert.equal(details.total, 1);
  assert.equal(details.truncated, false);
  assert.equal(
    listed.some((path) => /\/\.(git|hg|svn)(\/|$)/.test(path)),
    false,
  );

  // The preferred `listFiles` path enforces the same exclusion even when the environment
  // itself ignores its `exclude` option and reports the metadata anyway.
  const preferred = await tools.listFiles.execute(
    {},
    stubApi(
      stubEnv({
        entries: [
          { path: ".git", kind: "directory" },
          { path: "node_modules", kind: "directory" },
          { path: "a.txt", kind: "file" },
        ],
        truncated: false,
        content: "hello\n",
      }),
    ),
    CONTEXT,
  );
  assert.deepEqual(
    structuredOf<{ entries: readonly { path: string }[] }>(preferred).entries.map(
      (entry) => entry.path,
    ),
    ["a.txt"],
  );
});
