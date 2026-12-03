import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { TOOL_RESULT_INLINE_MAX_BYTES } from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

test("a shell tool's canonical value becomes its committed details", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("bash", { command: "echo hello", description: "say hello" }, "bash-1"),
      "done",
    ]),
  });
  try {
    await harness.run("say hello", "details-ok");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result).includes("hello"), true);
    // The committed row carries upstream's canonical foreground arm: the discriminant, the
    // working directory the command ran in, and the timeout fact beside Pi's own fields.
    // No timeout argument was given and no default is configured, so `timeoutMs` is absent.
    assert.deepEqual(details(result), {
      kind: "foreground",
      cwd: workspace,
      exitCode: 0,
      output: "hello\n",
      truncated: false,
      timedOut: false,
    });
  } finally {
    await harness.close();
  }
});

test("a failing shell call keeps isError and commits its exit code", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("bash", { command: "exit 4", description: "fail with code four" }, "bash-1"),
      "done",
    ]),
  });
  try {
    await harness.run("fail", "details-fail");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.equal(details(result)["exitCode"], 4);
    assert.equal(details(result)["truncated"], false);
  } finally {
    await harness.close();
  }
});

test("a tool with no structuredOutput is untouched: read commits no promoted value", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "small.txt"), "just a line\n", "utf8");
  await writeFile(join(workspace, "long.txt"), "a line of some length here\n".repeat(2500), "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: "small.txt" }, "read-small"),
      "done",
      toolTurn("read", { path: "long.txt" }, "read-long"),
      "done",
    ]),
  });
  try {
    await harness.run("small", "details-read-small");
    await harness.run("long", "details-read-long");
    const results = await harness.toolResults();

    // No structuredOutput, no promotion: a full read carries only the read envelope's own
    // window and total, never a value this wrap invented.
    assert.equal(results[0]?.isError, false);
    assert.deepEqual(results[0]?.details, {
      lines: [{ number: 1, text: "just a line" }],
      totalLines: 1,
    });
    assert.equal(
      textOf(results[0] ?? ({} as ToolResultMessage)),
      "<path>small.txt</path>\n<type>file</type>\n<content>\n1: just a line\n\n(End of file - total 1 lines)\n</content>",
    );

    // A truncated read's Pi `details.truncation` survives beside the host's window and total.
    const longDetails = details(results[1] ?? ({} as ToolResultMessage));
    const truncation = longDetails["truncation"];
    assert.equal(typeof truncation, "object");
    assert.equal((truncation as Record<string, unknown>)["truncated"], true);
    assert.equal(longDetails["totalLines"], 2500);
    // This fixture's 26-byte lines hit Pi's 50 KB byte cap first: 1896 rows, all kept.
    const lines = longDetails["lines"] as readonly { number: number }[];
    assert.equal(lines.length, 1896);
    assert.equal(lines.at(-1)?.number, 1896);
  } finally {
    await harness.close();
  }
});

test("a shell result over the boundary is capped on both channels, details included", async () => {
  const workspace = await tempDir();
  // Under the harness's own 50 KB bound, over the boundary's 24 KB one: the
  // structured output the wrap promotes would ride the entry whole without it.
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "bash",
        { command: "head -c 45000 /dev/zero | tr '\\0' y", description: "print 45 KB of y" },
        "bash-1",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("big", "details-big");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    const text = textOf(result);
    assert.equal(text.includes("bytes omitted"), true);
    assert.equal(Buffer.byteLength(text, "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES, true);

    const committed = details(result);
    // The exit code survives the promotion; the oversized output string is bounded
    // in place with the marker that points at the spilled artifact.
    assert.equal(committed["exitCode"], 0);
    assert.equal(committed["truncated"], false);
    assert.equal(String(committed["output"]).includes("bytes omitted"), true);
    assert.equal(
      Buffer.byteLength(JSON.stringify(committed), "utf8") <= TOOL_RESULT_INLINE_MAX_BYTES,
      true,
    );
  } finally {
    await harness.close();
  }
});
