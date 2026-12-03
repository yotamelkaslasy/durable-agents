import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  cleanupTempDirs,
  detailsOf,
  openToolHarness,
  scripted,
  textOf,
  toolTurn,
} from "./test-harness.js";

/**
 * The workspace search tools. Shapes are the web rows' own: a list card of
 * `{path,name,kind}`, a paths card and a matches card, each with its totals.
 *
 * A capped `grep_files`/`glob_files` result is no longer the only copy: the complete
 * formatted result is saved to the artifact store and the model text names the
 * opaque artifact id plus the `read_tool_output` call that pages it back.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  await cleanupTempDirs();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-search-"));
  dirs.push(dir);
  return dir;
}

type ListedDetails = {
  entries: { path: string; name: string; kind: string }[];
  total: number;
  truncated: boolean;
};

type PathsDetails = { paths: string[]; total: number; truncated: boolean };
type MatchesDetails = {
  matches: { path: string; lineNumber: number; line: string }[];
  total: number;
  truncated: boolean;
};

/** Every file under an artifact root, session directories flattened. */
async function artifactFiles(root: string): Promise<string[]> {
  await mkdir(root, { recursive: true });
  const files: string[] = [];
  for (const dir of await readdir(root)) files.push(...(await readdir(join(root, dir))));
  return files;
}

/** The artifact id a full-result footer names, and `undefined` when the footer is absent. */
function savedArtifactId(text: string, prefix: string): string | undefined {
  const start = text.indexOf(prefix);
  if (start === -1) return undefined;
  const id = text.slice(start + prefix.length, start + prefix.length + 16);
  return /^[a-f0-9]{16}$/.test(id) ? id : undefined;
}

type RunResult = { details: unknown; text: string; result: ToolResultMessage };

test("list_files, glob_files and grep_files return the shapes the rows read", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "a.ts"), "needle here\nsecond line\n");
  await writeFile(join(workspace, "notes.md"), "needle in markdown\n");
  await mkdir(join(workspace, "src"));
  await writeFile(join(workspace, "src", "b.ts"), "another needle\n");
  await mkdir(join(workspace, "node_modules"));
  await writeFile(join(workspace, "node_modules", "skip.ts"), "needle\n");
  await writeFile(join(workspace, ".env"), "SECRET=needle\n");

  const host = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("list_files", {}, "call-list"),
      "done",
      toolTurn("glob_files", { pattern: "*.ts" }, "call-glob"),
      "done",
      toolTurn("glob_files", { pattern: "src/**/*.ts" }, "call-glob-src"),
      "done",
      toolTurn("grep_files", { pattern: "needle", include: "*.ts" }, "call-grep"),
      "done",
      toolTurn("grep_files", { pattern: "(" }, "call-grep-bad"),
      "done",
      toolTurn("list_files", { path: ".." }, "call-list-outside"),
    ]),
  });
  try {
    const runOne = async (label: string): Promise<RunResult> => {
      await host.run(label, `search-${label}`);
      const results = await host.toolResults();
      const last = results[results.length - 1] ?? ({} as never);
      return { details: detailsOf(last), text: textOf(last as never), result: last };
    };

    const listedRun = await runOne("list");
    const listed = listedRun.details as ListedDetails;
    // The model channel carries the retained entries, one path per line, with a
    // directory marked by a trailing slash.
    assert.equal(listedRun.text.includes("a.ts"), true);
    assert.equal(listedRun.text.includes("notes.md"), true);
    assert.equal(listedRun.text.includes("src/"), true);
    const paths = listed.entries.map((entry) => entry.path).sort();
    assert.deepEqual(paths, ["a.ts", "notes.md", "src", "src/b.ts"].sort());
    assert.equal(listed.truncated, false);
    assert.equal(listed.total, paths.length);
    // A directory entry uses the wire's `dir`, and a secret path is not listed.
    assert.equal(listed.entries.find((entry) => entry.path === "src")?.kind, "dir");
    assert.equal(
      listed.entries.some((entry) => entry.path.startsWith("node_modules")),
      false,
    );
    assert.equal(
      listed.entries.some((entry) => entry.path === ".env"),
      false,
    );

    const globRun = await runOne("glob");
    const globbed = globRun.details as PathsDetails;
    assert.deepEqual([...globbed.paths].sort(), ["a.ts", "src/b.ts"]);
    assert.equal(globbed.total, 2);
    assert.equal(globbed.truncated, false);
    // The retained paths are the model text: one per line, no count header, no footer.
    assert.deepEqual(globRun.text.split("\n").sort(), ["a.ts", "src/b.ts"]);

    const globbedDeep = (await runOne("glob-src")).details as PathsDetails;
    assert.deepEqual(globbedDeep.paths, ["src/b.ts"]);

    const grepRun = await runOne("grep");
    const grepped = grepRun.details as MatchesDetails;
    // The model channel carries the found-count header and the matches grouped by file.
    assert.equal(grepRun.text.startsWith("Found 2 matches\n\n"), true);
    assert.equal(grepRun.text.includes("a.ts\nLine 1: needle here"), true);
    assert.equal(grepRun.text.includes("src/b.ts\nLine 1: another needle"), true);
    assert.deepEqual(grepped.matches.map((match) => match.path).sort(), ["a.ts", "src/b.ts"]);
    assert.equal(grepped.total, 2);
    assert.equal(grepped.truncated, false);
    assert.deepEqual(
      grepped.matches.find((match) => match.path === "a.ts"),
      {
        path: "a.ts",
        lineNumber: 1,
        line: "needle here",
      },
    );

    const bad = (await runOne("grep-bad")).details as { error: string };
    assert.equal(typeof bad.error, "string");
    assert.equal(bad.error.includes("invalid regular expression"), true);

    const outside = (await runOne("outside")).details as { error: string };
    assert.equal(outside.error.includes("outside the workspace"), true);
  } finally {
    await host.close();
  }
});

test("a grep skips secret paths and binary files", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "plain.txt"), "needle\n");
  await writeFile(join(workspace, "image.bin"), "needle\u0000binary\n");
  await writeFile(join(workspace, "secrets.json"), '{"needle": true}');
  const host = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("grep_files", { pattern: "needle" }, "call-grep-safe")]),
  });
  try {
    await host.run("grep", "grep-safe");
    const results = await host.toolResults();
    const details = detailsOf(results[results.length - 1] ?? ({} as never)) as MatchesDetails;
    assert.deepEqual(
      details.matches.map((match) => match.path),
      ["plain.txt"],
    );
    assert.equal(details.total, 1);
  } finally {
    await host.close();
  }
});

test("a grep line is cut at the row's display bound", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "long.txt"), `needle ${"x".repeat(3_000)}\n`);
  const host = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("grep_files", { pattern: "needle" }, "call-grep-long")]),
  });
  try {
    await host.run("grep", "grep-long");
    const results = await host.toolResults();
    const details = detailsOf(results[results.length - 1] ?? ({} as never)) as MatchesDetails;
    assert.equal(details.matches[0]?.line.length, 2_000);
    const text = textOf(results[results.length - 1] ?? ({} as never));
    assert.equal(text.startsWith("Found 1 match\n\n"), true);
  } finally {
    await host.close();
  }
});

test("an in-cap grep saves nothing and keeps its model text", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "a.txt"), "needle\nneedle\n");
  const host = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("grep_files", { pattern: "needle" }, "in-cap-grep")]),
  });
  try {
    await host.run("grep", "search-in-cap");
    const results = await host.toolResults();
    const result = results[results.length - 1];
    assert.ok(result);
    assert.equal(result.isError, false);
    const text = textOf(result);
    assert.equal(text, "Found 2 matches\n\na.txt\nLine 1: needle\nLine 2: needle");
    assert.equal(text.includes("artifact"), false);
    assert.deepEqual(await artifactFiles(host.artifactDir), []);
  } finally {
    await host.close();
  }
});

test("a capped search saves one artifact per capped tool and points at it", async () => {
  const workspace = await tempDir();
  await mkdir(join(workspace, "many"));
  const names: string[] = [];
  for (let index = 0; index < 501; index += 1) {
    const name = "f" + String(index).padStart(3, "0") + ".ts";
    names.push(`many/${name}`);
    await writeFile(join(workspace, "many", name), "export {};\n");
  }
  // One file over the match cap, so the header can state shown and total.
  await writeFile(join(workspace, "lines.txt"), "needle\n".repeat(251));
  // The artifact ids are learned from the results, so the follow-up page turns are functions.
  const saved = { grep: "", glob: "" };
  let turn = 0;
  const host = await openToolHarness({
    workspace,
    reply: () => {
      turn += 1;
      if (turn === 1) return toolTurn("list_files", { path: "many" }, "cap-list");
      if (turn === 2) return "done";
      if (turn === 3) return toolTurn("glob_files", { pattern: "many/*.ts" }, "cap-glob");
      if (turn === 4) return "done";
      if (turn === 5)
        return toolTurn("grep_files", { pattern: "needle", include: "lines.txt" }, "cap-grep");
      if (turn === 6) return "done";
      if (turn === 7)
        return toolTurn("read_tool_output", { artifactId: saved.grep }, "cap-page-grep");
      if (turn === 8) return "done";
      if (turn === 9)
        return toolTurn("read_tool_output", { artifactId: saved.glob }, "cap-page-glob");
      return "done";
    },
  });
  try {
    const run = async (label: string): Promise<RunResult> => {
      await host.run(label, "search-cap-" + label);
      const results = await host.toolResults();
      const last = results[results.length - 1] ?? ({} as never);
      return { details: detailsOf(last), text: textOf(last as never), result: last };
    };

    const listed = await run("list");
    assert.equal((listed.details as ListedDetails).total, 501);
    assert.equal(
      listed.text.endsWith("(Showing 500 of 501 entries; narrow the path to see more.)"),
      true,
    );

    const globbed = await run("glob");
    const globDetails = globbed.details as PathsDetails;
    assert.equal(globDetails.total, 501);
    assert.equal(globDetails.paths.length, 100);
    assert.equal(globbed.text.startsWith(globDetails.paths.join("\n")), true);
    const globId = savedArtifactId(globbed.text, "Full sorted result stored as artifact ");
    assert.ok(globId, globbed.text.slice(-200));
    saved.glob = globId;
    assert.equal(
      globbed.text.endsWith(
        `(Showing 100 of 501 paths. Full sorted result stored as artifact ${globId}; use read_tool_output {"artifactId":"${globId}"} to page through it.)`,
      ),
      true,
    );

    const grepped = await run("grep");
    const grepDetails = grepped.details as MatchesDetails;
    assert.equal(grepDetails.total, 251);
    assert.equal(grepDetails.matches.length, 250);
    assert.equal(grepped.text.startsWith("Found 250 of 251 matches\n\n"), true);
    const grepId = savedArtifactId(grepped.text, "Full grep result stored as artifact ");
    assert.ok(grepId, grepped.text.slice(-200));
    saved.grep = grepId;
    assert.equal(
      grepped.text.endsWith(
        `(Full grep result stored as artifact ${grepId}; use read_tool_output {"artifactId":"${grepId}"} to page through it.)`,
      ),
      true,
    );

    // One content artifact per capped search, both named by the model text.
    const files = (await artifactFiles(host.artifactDir)).filter((name) => !name.endsWith(".json"));
    assert.deepEqual(files.sort(), [grepId, globId].sort());

    // read_tool_output returns the COMPLETE grep result, not the 250-row page.
    const grepPage = await run("page-grep");
    const grepEnvelope = JSON.parse(grepPage.text) as { content: string; truncated: boolean };
    assert.equal(grepEnvelope.truncated, false);
    assert.equal(
      grepEnvelope.content.startsWith("Found 251 matches\n\nlines.txt\nLine 1: needle"),
      true,
    );
    assert.equal((grepEnvelope.content.match(/^Line /gm) ?? []).length, 251);

    // ... and the full glob list, in the page's newest-first order.
    const globPage = await run("page-glob");
    const globEnvelope = JSON.parse(globPage.text) as { content: string; truncated: boolean };
    assert.equal(globEnvelope.truncated, false);
    const globLines = globEnvelope.content.split("\n");
    assert.equal(globLines.length, 501);
    assert.deepEqual(globLines.slice(0, 100), globDetails.paths);
    assert.deepEqual([...globLines].sort(), [...names].sort());
  } finally {
    await host.close();
  }
});

test("an over-cap glob page is the newest of every match and the artifact is the full list", async () => {
  const workspace = await tempDir();
  const names: string[] = [];
  const base = 1_700_000_000_000;
  for (let index = 0; index < 105; index += 1) {
    const name = "f" + String(index).padStart(3, "0") + ".ts";
    const file = join(workspace, name);
    await writeFile(file, "export {};\n");
    // Explicit, increasing modification times: newest is the highest index.
    const time = new Date(base + index * 1_000);
    await utimes(file, time, time);
    names.push(name);
  }
  const newestFirst = [...names].reverse();
  const saved = { glob: "" };
  let turn = 0;
  const host = await openToolHarness({
    workspace,
    reply: () => {
      turn += 1;
      if (turn === 1) return toolTurn("glob_files", { pattern: "*.ts" }, "newest-glob");
      if (turn === 2) return "done";
      if (turn === 3)
        return toolTurn("read_tool_output", { artifactId: saved.glob }, "newest-page");
      return "done";
    },
  });
  try {
    const run = async (label: string): Promise<RunResult> => {
      await host.run(label, "search-newest-" + label);
      const results = await host.toolResults();
      const last = results[results.length - 1] ?? ({} as never);
      return { details: detailsOf(last), text: textOf(last as never), result: last };
    };

    const globbed = await run("glob");
    const details = globbed.details as PathsDetails;
    assert.equal(details.total, 105);
    assert.deepEqual(details.paths, newestFirst.slice(0, 100));
    const page = globbed.text.split("\n\n(")[0];
    assert.equal(page, newestFirst.slice(0, 100).join("\n"));
    const globId = savedArtifactId(globbed.text, "Full sorted result stored as artifact ");
    assert.ok(globId, globbed.text.slice(-200));
    saved.glob = globId;

    const paged = await run("page");
    const envelope = JSON.parse(paged.text) as { content: string; truncated: boolean };
    assert.equal(envelope.truncated, false);
    assert.deepEqual(envelope.content.split("\n"), newestFirst);
  } finally {
    await host.close();
  }
});

test("a failed save keeps the remedy footer and never errors the search", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "many.txt"), "needle\n".repeat(251));
  for (let index = 0; index < 105; index += 1) {
    await writeFile(join(workspace, "f" + String(index).padStart(3, "0") + ".ts"), "export {};\n");
  }
  // A regular file where the artifact root should be: mkdir fails, so the save does.
  const blockedRoot = join(workspace, "not-a-directory");
  await writeFile(blockedRoot, "in the way\n");
  const host = await openToolHarness({
    workspace,
    artifactDir: blockedRoot,
    reply: scripted([
      toolTurn("grep_files", { pattern: "needle", include: "many.txt" }, "failed-grep"),
      "done",
      toolTurn("glob_files", { pattern: "*.ts" }, "failed-glob"),
    ]),
  });
  try {
    const run = async (label: string): Promise<RunResult> => {
      await host.run(label, "search-failed-" + label);
      const results = await host.toolResults();
      const last = results[results.length - 1] ?? ({} as never);
      return { details: detailsOf(last), text: textOf(last as never), result: last };
    };

    const grepped = await run("grep");
    assert.equal(grepped.result.isError, false);
    assert.equal((grepped.details as MatchesDetails).total, 251);
    assert.equal(
      grepped.text.endsWith(
        "(The complete result could not be saved; narrow the pattern, path, or include to see more.)",
      ),
      true,
    );
    assert.equal(grepped.text.includes("use read_tool_output"), false);

    const globbed = await run("glob");
    assert.equal(globbed.result.isError, false);
    assert.equal((globbed.details as PathsDetails).total, 105);
    assert.equal(
      globbed.text.endsWith(
        "(Showing 100 of 105 paths; the complete result could not be saved — narrow the pattern or path to see more.)",
      ),
      true,
    );
    assert.equal(globbed.text.includes("use read_tool_output"), false);
  } finally {
    await host.close();
  }
});

test("a spill over one artifact window pages back in 24 KB windows", async () => {
  const workspace = await tempDir();
  // 300 matching lines of about 120 characters: the complete body is far larger than
  // the 24 KB `read_tool_output` window, so recovery takes more than one call.
  await writeFile(join(workspace, "many.txt"), `needle ${"y".repeat(110)}\n`.repeat(300));
  const saved = { grep: "" };
  let turn = 0;
  const host = await openToolHarness({
    workspace,
    reply: () => {
      turn += 1;
      if (turn === 1)
        return toolTurn("grep_files", { pattern: "needle", include: "many.txt" }, "window-grep");
      if (turn === 2) return "done";
      if (turn === 3)
        return toolTurn("read_tool_output", { artifactId: saved.grep }, "window-page-1");
      if (turn === 4) return "done";
      if (turn === 5)
        return toolTurn(
          "read_tool_output",
          { artifactId: saved.grep, offset: 24_000 },
          "window-page-2",
        );
      return "done";
    },
  });
  try {
    const run = async (label: string): Promise<RunResult> => {
      await host.run(label, "search-window-" + label);
      const results = await host.toolResults();
      const last = results[results.length - 1] ?? ({} as never);
      return { details: detailsOf(last), text: textOf(last as never), result: last };
    };

    const grepped = await run("grep");
    assert.equal(grepped.text.startsWith("Found 250 of 300 matches\n\n"), true);
    const grepId = savedArtifactId(grepped.text, "Full grep result stored as artifact ");
    assert.ok(grepId, grepped.text.slice(-200));
    saved.grep = grepId;

    // One default call returns the window and says more remains; the artifact is whole.
    const first = await run("page-1");
    const firstEnvelope = JSON.parse(first.text) as {
      content: string;
      truncated: boolean;
      totalBytes: number;
    };
    assert.equal(firstEnvelope.truncated, true);
    assert.equal(firstEnvelope.content.length, 24_000);
    assert.equal(firstEnvelope.totalBytes > 24_000, true);
    assert.equal(firstEnvelope.content.startsWith("Found 300 matches\n\n"), true);

    // The next window reaches the complete body's last row.
    const second = await run("page-2");
    const secondEnvelope = JSON.parse(second.text) as { content: string; truncated: boolean };
    assert.equal(secondEnvelope.truncated, false);
    assert.equal(secondEnvelope.content.includes("Line 300: needle"), true);
  } finally {
    await host.close();
  }
});

test("a Code Mode program receives the search tool's canonical structured value", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "a.ts"), "export const a = 1;\n");
  const host = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "codemode",
        {
          code: 'const result = await tools.glob_files({ pattern: "*.ts" }); console.log(JSON.stringify(result)); return 0;',
          description: "Read the glob tool's structured value",
        },
        "code-structured",
      ),
      "done",
    ]),
  });
  try {
    await host.run("read the structured value", "structured-program");
    const results = await host.toolResults();
    const text = textOf(results[results.length - 1] ?? ({} as never));
    // The program got the object, not the model-facing path lines: the canonical
    // JSON has named fields the model text does not.
    assert.equal(text.includes('"paths"'), true, text);
    assert.equal(text.includes("a.ts"), true, text);
    assert.equal(text.includes('"truncated":false'), true, text);
  } finally {
    await host.close();
  }
});
