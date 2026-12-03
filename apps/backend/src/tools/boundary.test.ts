import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import type { ToolResultSettings } from "@durable-agents/contracts";
import {
  createArtifactStore,
  TOOL_RESULT_INLINE_MAX_BYTES,
  withBoundedResults,
} from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

const ARTIFACT_MARKER = /artifact ([a-f0-9]{16})/;

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

async function artifactFile(root: string, sessionId: string, artifactId: string): Promise<string> {
  const dir = createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 12);
  return readFile(join(root, dir, artifactId), "utf8");
}

/** The api a tool only reads through when a test drives the boundary directly. */
function boundaryApi(callId: string): ToolExecutionApi {
  return {
    conversationId: "conv",
    callId,
    output() {},
    retainedOutput: () => ({ text: "", truncated: false }),
  } as unknown as ToolExecutionApi;
}

function textOfResult(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** Every file under an artifact root, session directories flattened. */
async function artifactFiles(root: string): Promise<string[]> {
  await mkdir(root, { recursive: true });
  const files: string[] = [];
  for (const dir of await readdir(root)) files.push(...(await readdir(join(root, dir))));
  return files;
}

test("an oversized command result spills whole and comes back as head + marker + tail", async () => {
  const workspace = await tempDir();
  // Over both result budgets: the boundary bounds and spills the whole text. The three
  // evidence lines sit in the omitted middle, not in the retained head or tail.
  const big =
    "line of text that is not short\n".repeat(600) +
    "# SKIP one\nnot ok two\nℹ fail three\n" +
    "line of text that is not short\n".repeat(700);
  await writeFile(join(workspace, "big.txt"), big, "utf8");

  const step = { artifactId: "" };
  let turn = 0;
  const harness = await openToolHarness({
    workspace,
    reply: () => {
      turn += 1;
      if (turn === 1)
        return toolTurn(
          "bash",
          { command: "cat big.txt", description: "print the big file" },
          "bash-1",
        );
      if (turn === 2) return "done";
      if (turn === 3) {
        return toolTurn("read_tool_output", { artifactId: step.artifactId }, "page-1");
      }
      if (turn === 4) {
        return toolTurn(
          "read_tool_output",
          { artifactId: step.artifactId, offset: 24_000 },
          "page-2",
        );
      }
      if (turn === 5) {
        return toolTurn(
          "read_tool_output",
          { artifactId: step.artifactId, offset: 100_000 },
          "page-3",
        );
      }
      if (turn === 6) {
        return toolTurn(
          "read_tool_output",
          { artifactId: step.artifactId, query: "# SKIP" },
          "query-1",
        );
      }
      if (turn === 7) {
        return toolTurn(
          "read_tool_output",
          { artifactId: step.artifactId, query: "not ok", offset: 0 },
          "query-refused",
        );
      }
      return "done";
    },
  });
  try {
    await harness.run("read the file", "boundary-read");
    const read = (await harness.toolResults())[0];
    assert.ok(read);
    assert.equal(read.isError, false);
    const text = textOf(read);
    assert.equal(Buffer.byteLength(text, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);
    const match = ARTIFACT_MARKER.exec(text);
    assert.ok(match?.[1], `marker names an artifact: ${text.slice(0, 200)}`);
    assert.equal(text.includes("use read_tool_output"), true);
    assert.equal(text.startsWith("line of text"), true);
    assert.equal(text.trimEnd().endsWith("line of text that is not short"), true);

    const artifactId = match[1];
    step.artifactId = artifactId;
    // The full text is on disk, whole, under the session's hashed directory.
    const stored = await artifactFile(
      harness.artifactDir,
      String(harness.conversationId),
      artifactId,
    );
    assert.equal(stored, big);
    const sessionDirs = await readdir(harness.artifactDir);
    assert.equal(sessionDirs.length, 1);

    await harness.run("page it back", "boundary-pages");
    const results = await harness.toolResults();
    const totalBytes = Buffer.byteLength(big, "utf8");

    // The model-facing text of a page is the JSON envelope itself: a page must never
    // be re-bounded into head + marker + tail, or the model can never page anything.
    const page1Text = textOf(results[1] ?? ({} as ToolResultMessage));
    assert.equal(page1Text.includes("bytes omitted"), false);
    const page1 = JSON.parse(page1Text) as Record<string, unknown>;
    assert.equal(page1["startBytes"], 0);
    assert.equal(page1["endBytes"], 24_000);
    assert.equal(page1["totalBytes"], totalBytes);
    assert.equal(page1["truncated"], true);
    assert.deepEqual(page1["provenance"], {
      toolName: "bash",
      callId: "bash-1",
      // The writer's session owns the artifact directory; `a0fe2ec` records it so a
      // child's inherited marker resolves across session directories.
      sessionId: String(harness.conversationId),
      bytes: totalBytes,
      sha256: createHash("sha256").update(big, "utf8").digest("hex"),
    });
    assert.equal(typeof page1["content"], "string");
    assert.equal(Buffer.byteLength(String(page1["content"]), "utf8"), 24_000);
    // The committed details carry the same envelope the model read.
    assert.deepEqual(details(results[1] ?? ({} as ToolResultMessage)), page1);

    const page2 = JSON.parse(textOf(results[2] ?? ({} as ToolResultMessage))) as Record<
      string,
      unknown
    >;
    assert.equal(page2["startBytes"], page1["endBytes"]);
    assert.equal(page2["endBytes"], totalBytes);
    assert.equal(page2["truncated"], false);
    assert.equal(Buffer.byteLength(String(page2["content"]), "utf8"), totalBytes - 24_000);
    // The two pages concatenate to the artifact's own prefix: paging resumes exactly.
    assert.equal(big.startsWith(`${String(page1["content"])}${String(page2["content"])}`), true);

    // Past the end: an empty window with a truthful frame, not a failure.
    const page3Text = textOf(results[3] ?? ({} as ToolResultMessage));
    const page3 = JSON.parse(page3Text) as Record<string, unknown>;
    assert.equal(Buffer.byteLength(String(page3["content"]), "utf8"), 0);
    assert.equal(page3["startBytes"], page3["totalBytes"]);
    assert.equal(page3["endBytes"], page3["totalBytes"]);
    assert.equal(page3["truncated"], false);

    // Query mode searches the omitted middle by literal and names the matching line.
    // The omitted evidence count in the bounded bash result points the same way.
    const marker = ARTIFACT_MARKER.exec(textOf(results[0] ?? ({} as ToolResultMessage)));
    assert.ok(marker?.[1]);
    const boundedBash = textOf(results[0] ?? ({} as ToolResultMessage));
    assert.equal(
      boundedBash.includes('3 matched lines omitted for "# SKIP", "not ok", "ℹ fail"'),
      true,
    );
    const queriedText = textOf(results[4] ?? ({} as ToolResultMessage));
    const queried = JSON.parse(queriedText) as Record<string, unknown>;
    assert.equal(queried["query"], "# SKIP");
    assert.equal(queried["matchCount"], 1);
    assert.equal(queried["truncated"], false);
    assert.deepEqual(queried["matches"], [{ line: 601, startBytes: 18_600, text: "# SKIP one" }]);
    assert.equal(queried["totalBytes"], totalBytes);
    assert.equal(queriedText.includes(harness.artifactDir), false);
    assert.deepEqual(details(results[4] ?? ({} as ToolResultMessage)), queried);

    // A query owns the whole artifact: a page offset is refused rather than half-applied.
    const refused = results[5];
    assert.ok(refused);
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), /omit offset and limit/);
  } finally {
    await harness.close();
  }
});

test("the installed boundary spills on tokens before the byte cap", async () => {
  const workspace = await tempDir();
  const big = "x".repeat(20_000);
  await writeFile(join(workspace, "big.txt"), big, "utf8");
  const harness = await openToolHarness({
    workspace,
    estimateTokens: (text) => text.length,
    reply: scripted([
      toolTurn("bash", { command: "cat big.txt", description: "print the big file" }, "token-bash"),
      "done",
    ]),
  });
  try {
    await harness.run("print the file", "boundary-token-only");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    const text = textOf(result);
    assert.ok(Buffer.byteLength(text, "utf8") < TOOL_RESULT_INLINE_MAX_BYTES);
    const match = ARTIFACT_MARKER.exec(text);
    assert.ok(match?.[1], `token-bound result names an artifact: ${text.slice(0, 200)}`);
    assert.equal(
      await artifactFile(harness.artifactDir, String(harness.conversationId), match[1]),
      big,
    );
  } finally {
    await harness.close();
  }
});

test("read keeps its native result instead of using the token boundary", async () => {
  const workspace = await tempDir();
  const big = "x".repeat(20_000);
  await writeFile(join(workspace, "big.txt"), big, "utf8");
  const harness = await openToolHarness({
    workspace,
    estimateTokens: (text) => text.length,
    reply: scripted([toolTurn("read", { path: "big.txt" }, "read-token-limit"), "done"]),
  });
  try {
    await harness.run("read the file", "boundary-read-excluded");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result).includes("use read_tool_output"), false);
    assert.deepEqual(await artifactFiles(harness.artifactDir), []);
  } finally {
    await harness.close();
  }
});

test("a result at or under 24 KB passes through untouched and spills nothing", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "small.txt"), "small contents\n", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("read", { path: "small.txt" }, "read-1"), "done"]),
  });
  try {
    await harness.run("read it", "boundary-small");
    const read = (await harness.toolResults())[0];
    assert.ok(read);
    // A read is outside the boundary; since QW2 its model text is upstream's read envelope.
    assert.equal(
      textOf(read),
      "<path>small.txt</path>\n<type>file</type>\n<content>\n1: small contents\n\n(End of file - total 1 lines)\n</content>",
    );
    assert.equal(textOf(read).includes("bytes omitted"), false);
    assert.deepEqual(await readdir(harness.artifactDir), []);
  } finally {
    await harness.close();
  }
});

test("a failed artifact write keeps the bounded inline text and never errors the tool", async () => {
  const workspace = await tempDir();
  const big = "x".repeat(60_000);
  await writeFile(join(workspace, "big.txt"), big, "utf8");
  // A regular file where the artifact root should be: mkdir fails, so the save does.
  const blockedRoot = join(workspace, "not-a-directory");
  await writeFile(blockedRoot, "in the way\n", "utf8");

  const harness = await openToolHarness({
    workspace,
    artifactDir: blockedRoot,
    reply: scripted([
      toolTurn("bash", { command: "cat big.txt", description: "print the big file" }, "bash-1"),
      "done",
    ]),
  });
  try {
    await harness.run("read it", "boundary-blocked");
    const read = (await harness.toolResults())[0];
    assert.ok(read);
    assert.equal(read.isError, false);
    const text = textOf(read);
    assert.equal(Buffer.byteLength(text, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);
    assert.equal(text.includes("artifact store unavailable; middle dropped"), true);
    assert.equal(text.includes("bytes omitted"), true);
    assert.equal(text.includes("x".repeat(1000)), true);
  } finally {
    await harness.close();
  }
});

test("details over the cap only by aggregation spills nothing and writes no artifact", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // A realistic roster: every string is small, only the aggregate is over the cap.
  const rows = Array.from({ length: 300 }, (_value, index) => ({
    id: `job-1183dd8d-${index}`,
    kind: "shell",
    label: `command number ${index}`,
    status: "completed",
    detail: "Command exited with code 0",
    startedAt: 1_700_000_000_000 + index,
    durationMs: 1,
  }));
  const tool: ToolRegistration = {
    name: "roster",
    description: "A fake roster whose details grow by aggregation only.",
    parameters: Type.Object({}),
    async execute() {
      return { output: [{ type: "text", text: "ok" }], details: { jobs: rows } };
    },
  };

  const result = await withBoundedResults(tool, store).execute(
    {},
    boundaryApi("aggregate"),
    BACKGROUND_CONTEXT,
  );
  const detailsText = JSON.stringify(result.details);
  // The residual is real: no single field can be bounded, so the aggregate stays
  // over the cap (the producer owns that; job_list caps its roster). What must not
  // happen is an artifact no marker can reach.
  assert.equal(Buffer.byteLength(detailsText, "utf8") > TOOL_RESULT_INLINE_MAX_BYTES, true);
  assert.equal(detailsText.includes("bytes omitted"), false);
  assert.deepEqual(await artifactFiles(root), []);
});

test("an oversized details string spills one artifact that the marker names", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const big = "line of details text\n".repeat(1500);
  const tool: ToolRegistration = {
    name: "note",
    description: "A fake tool with one oversized details field.",
    parameters: Type.Object({}),
    async execute() {
      return { output: [{ type: "text", text: "ok" }], details: { note: big } };
    },
  };

  const result = await withBoundedResults(tool, store).execute(
    {},
    boundaryApi("string"),
    BACKGROUND_CONTEXT,
  );
  // The model channel was under the cap; only details needed bounding.
  assert.equal(textOfResult(result), "ok");
  const detailsText = JSON.stringify(result.details);
  const match = ARTIFACT_MARKER.exec(detailsText);
  assert.ok(match?.[1], `details carries the artifact marker: ${detailsText.slice(0, 200)}`);
  const artifactId = match[1];
  assert.equal(Buffer.byteLength(detailsText, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);

  // Exactly one content file (plus its provenance sidecar), named by the marker.
  const files = await artifactFiles(root);
  assert.deepEqual(
    files.filter((name) => !name.endsWith(".json")),
    [artifactId],
  );
  assert.equal(files.length, 2);
  assert.equal(await artifactFile(root, "conv", artifactId), JSON.stringify({ note: big }));
});

test("a secret in a details-only spill is cleaned before it becomes an artifact", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // The model channel stays under the cap, so the artifact exists only because of
  // details — the case a `terminal_read` transcript creates with a token in its text.
  const secret = "GITHUB_TOKEN=ghp_" + "A1b2C3d4E5f6G7h8I9j0";
  const big = "line of details text\n".repeat(1500) + secret + "\n";
  const tool: ToolRegistration = {
    name: "note",
    description: "A fake tool with one oversized details field holding a secret.",
    parameters: Type.Object({}),
    async execute() {
      return { output: [{ type: "text", text: "ok" }], details: { note: big } };
    },
  };

  const result = await withBoundedResults(tool, store).execute(
    {},
    boundaryApi("secret-details"),
    BACKGROUND_CONTEXT,
  );
  assert.equal(textOfResult(result), "ok");
  const match = ARTIFACT_MARKER.exec(JSON.stringify(result.details));
  assert.ok(match?.[1], "details carries the artifact marker");
  const spilled = await artifactFile(root, "conv", match[1]);
  // The artifact is still the same JSON shape; only the secret value is gone.
  const artifact = JSON.parse(spilled) as { note: string };
  assert.equal(typeof artifact.note, "string");
  assert.equal(spilled.includes(secret), false);
  assert.equal(spilled.includes("GITHUB_TOKEN=ghp_A1b2"), false);
  assert.equal(spilled.includes("GITHUB_TOKEN="), true);
});

/** The live limits provider a bare unit test supplies to the boundary. */
const CONFIGURED_LIMITS: ToolResultSettings = {
  inlineMaxBytes: 8_000,
  inlineMaxTokens: 12_500,
  headBytes: 5_000,
  tailBytes: 2_000,
};

function textTool(
  text: string,
  details?: { readonly note: string },
  name = "produce",
): ToolRegistration {
  return {
    name,
    description: "A fake tool with one fixed text result.",
    parameters: Type.Object({}),
    async execute() {
      return { output: [{ type: "text", text }], ...(details === undefined ? {} : { details }) };
    },
  };
}

test("only a shell or job result counts omitted evidence lines", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const text = "a".repeat(500) + "\n# SKIP one\nnot ok two\nℹ fail three\n" + "b".repeat(500);
  const limits: ToolResultSettings = {
    inlineMaxBytes: 300,
    inlineMaxTokens: 12_500,
    headBytes: 200,
    tailBytes: 100,
  };
  const run = (name: string) =>
    withBoundedResults(textTool(text, undefined, name), store, undefined, () => limits).execute(
      {},
      boundaryApi(`evidence-${name}`),
      BACKGROUND_CONTEXT,
    );

  const shell = await run("bash");
  assert.equal(
    textOfResult(shell).includes('3 matched lines omitted for "# SKIP", "not ok", "ℹ fail"'),
    true,
  );
  const job = await run("job_output");
  assert.equal(
    textOfResult(job).includes('3 matched lines omitted for "# SKIP", "not ok", "ℹ fail"'),
    true,
  );
  // A read or any other result has no evidence vocabulary: the same bytes keep the plain marker.
  const read = await run("read");
  assert.equal(textOfResult(read).includes("matched lines omitted"), false);
  assert.equal(textOfResult(read).includes("bytes omitted"), true);
});

test("a configured byte cap bounds the model text with the configured head and tail", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const text = "x".repeat(20_000);
  const result = await withBoundedResults(
    textTool(text),
    store,
    undefined,
    () => CONFIGURED_LIMITS,
  ).execute({}, boundaryApi("configured-bytes"), BACKGROUND_CONTEXT);

  const body = textOfResult(result);
  assert.equal(Buffer.byteLength(body, "utf8") <= CONFIGURED_LIMITS.inlineMaxBytes, true);
  assert.equal(body.startsWith("x".repeat(CONFIGURED_LIMITS.headBytes)), true);
  assert.equal(body.endsWith("x".repeat(CONFIGURED_LIMITS.tailBytes)), true);
  const match = ARTIFACT_MARKER.exec(body);
  assert.ok(match?.[1], `the configured boundary names an artifact: ${body.slice(0, 200)}`);
  assert.equal(await artifactFile(root, "conv", match[1]), text);
});

test("a text under the configured byte cap passes untouched and writes no artifact", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // Under the configured cap (and under the default one): nothing to bound.
  const text = "y".repeat(7_000);
  const result = await withBoundedResults(
    textTool(text),
    store,
    undefined,
    () => CONFIGURED_LIMITS,
  ).execute({}, boundaryApi("configured-under"), BACKGROUND_CONTEXT);

  assert.equal(textOfResult(result), text);
  assert.equal(result.details, undefined);
  assert.deepEqual(await artifactFiles(root), []);
});

test("a configured token cap bounds beside the byte cap", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // The text is far under the configured byte cap; only the configured token cap can
  // bound it, so this pins the second ceiling independently of the first.
  const limits: ToolResultSettings = {
    inlineMaxBytes: 100_000,
    inlineMaxTokens: 200,
    headBytes: 16_000,
    tailBytes: 6_000,
  };
  const estimateTokens = (value: string) => value.length;
  const text = "z".repeat(2_000);
  const result = await withBoundedResults(
    textTool(text),
    store,
    estimateTokens,
    () => limits,
  ).execute({}, boundaryApi("configured-tokens"), BACKGROUND_CONTEXT);

  const body = textOfResult(result);
  assert.equal(Buffer.byteLength(body, "utf8") <= limits.inlineMaxBytes, true);
  assert.equal(estimateTokens(body) <= limits.inlineMaxTokens, true);
  assert.equal(body.includes("bytes omitted"), true);
  const match = ARTIFACT_MARKER.exec(body);
  assert.ok(match?.[1], `the token cap names an artifact: ${body.slice(0, 200)}`);
  assert.equal(await artifactFile(root, "conv", match[1]), text);
});

test("details strings are bounded with the configured byte cap", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const big = "line of details text\n".repeat(1_500);
  const result = await withBoundedResults(
    textTool("ok", { note: big }),
    store,
    undefined,
    () => CONFIGURED_LIMITS,
  ).execute({}, boundaryApi("configured-details"), BACKGROUND_CONTEXT);

  assert.equal(textOfResult(result), "ok");
  const detailsText = JSON.stringify(result.details);
  assert.equal(Buffer.byteLength(detailsText, "utf8") <= CONFIGURED_LIMITS.inlineMaxBytes, true);
  const match = ARTIFACT_MARKER.exec(detailsText);
  assert.ok(match?.[1], `details carry the marker: ${detailsText.slice(0, 200)}`);
  assert.equal(await artifactFile(root, "conv", match[1]), JSON.stringify({ note: big }));
});

test("with no limits provider the defaults still apply", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // Twenty thousand bytes: over the configured tests' cap, under the default one.
  const underDefault = "w".repeat(20_000);
  const passed = await withBoundedResults(textTool(underDefault), store).execute(
    {},
    boundaryApi("default-ready"),
    BACKGROUND_CONTEXT,
  );
  assert.equal(textOfResult(passed), underDefault);
  assert.deepEqual(await artifactFiles(root), []);

  const overDefault = "w".repeat(TOOL_RESULT_INLINE_MAX_BYTES * 2);
  const bounded = await withBoundedResults(textTool(overDefault), store).execute(
    {},
    boundaryApi("default-over"),
    BACKGROUND_CONTEXT,
  );
  const body = textOfResult(bounded);
  assert.equal(Buffer.byteLength(body, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);
  assert.equal(ARTIFACT_MARKER.test(body), true);
});

test("read_tool_output refuses an unknown id without throwing", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read_tool_output", { artifactId: "0".repeat(16) }, "page-1"),
      "done",
    ]),
  });
  try {
    await harness.run("page nothing", "boundary-missing");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.equal(textOf(result), "Artifact not found or unavailable.");
  } finally {
    await harness.close();
  }
});

/** The Unicode TAG letters that spell `ignore` — invisible to a reader. */
const TAG_SENTENCE = "\u{E0049}\u{E0047}\u{E004E}\u{E004F}\u{E0052}\u{E0045}";

test("a small result is stripped and redacted even though nothing is bounded", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const text = `first line ${TAG_SENTENCE}\n\tindented OPENAI_API_KEY=sk-proj-AbCdEf0123456789\n`;
  const result = await withBoundedResults(textTool(text), store).execute(
    {},
    boundaryApi("clean-small"),
    BACKGROUND_CONTEXT,
  );
  const body = textOfResult(result);
  // The tags are gone, the key is masked, and neither the newline nor the tab was touched.
  assert.equal(body.includes(TAG_SENTENCE), false);
  assert.equal(/[\u{E0000}-\u{E007F}]/u.test(body), false);
  assert.equal(body.includes("sk-proj-AbCdEf0123456789"), false);
  assert.equal(body.includes("OPENAI_API_KEY=sk-pro…6789"), true);
  assert.equal(body, "first line \n\tindented OPENAI_API_KEY=sk-pro…6789\n");
  // A cleaned-only result names no artifact and writes none.
  assert.equal(ARTIFACT_MARKER.test(body), false);
  assert.deepEqual(await artifactFiles(root), []);
});

test("the bound counts the stripped text, not the bytes that carried it", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  // Over the cap as delivered, exactly at it once the control characters are stripped.
  const text = "x".repeat(TOOL_RESULT_INLINE_MAX_BYTES) + "\u0007".repeat(1_000);
  const result = await withBoundedResults(textTool(text), store).execute(
    {},
    boundaryApi("clean-bound"),
    BACKGROUND_CONTEXT,
  );
  const body = textOfResult(result);
  assert.equal(body, "x".repeat(TOOL_RESULT_INLINE_MAX_BYTES));
  assert.equal(body.includes("bytes omitted"), false);
  assert.deepEqual(await artifactFiles(root), []);
});

test("a command's result reaches the journal stripped, redacted and with its newline", async () => {
  const workspace = await tempDir();
  await writeFile(
    join(workspace, "probe.txt"),
    `visible ${TAG_SENTENCE}text\nOPENAI_API_KEY=sk-proj-AbCdEf0123456789\n`,
    "utf8",
  );
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("bash", { command: "cat probe.txt", description: "print the probe" }, "clean-bash"),
      "done",
    ]),
  });
  try {
    await harness.run("print the probe", "boundary-clean");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    const text = textOf(result);
    // What is committed is what the model read: tags gone, key masked, newline intact.
    assert.equal(/[\u{E0000}-\u{E007F}]/u.test(text), false);
    assert.equal(text.includes("sk-proj-AbCdEf0123456789"), false);
    assert.equal(text.includes("OPENAI_API_KEY=sk-pro…6789"), true);
    assert.equal(text.includes("\nOPENAI_API_KEY="), true);
  } finally {
    await harness.close();
  }
});
