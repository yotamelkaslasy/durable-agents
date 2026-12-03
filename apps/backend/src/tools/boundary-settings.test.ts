import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  hostSettingsDefaults,
  type HostSettings,
  type ToolResultSettings,
} from "@durable-agents/contracts";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

/** A command result comfortably over the smallest accepted inline cap and under Pi's own window. */
const BIG = "line of text that is not short\n".repeat(400);

function settingsWith(toolResults: ToolResultSettings): HostSettings {
  return { ...hostSettingsDefaults("openrouter/auto"), toolResults: { ...toolResults } };
}

/** Every artifact body under the harness's store, session directories flattened. */
async function artifactContents(root: string): Promise<string[]> {
  await mkdir(root, { recursive: true });
  const contents: string[] = [];
  for (const dir of await readdir(root)) {
    for (const file of await readdir(join(root, dir))) {
      contents.push(await readFile(join(root, dir, file), "utf8"));
    }
  }
  return contents;
}

test("the installed boundary resolves the live toolResults section on every call", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "big.txt"), BIG, "utf8");
  // The reader is live, like the host's: changing the object between calls is a
  // settings save without a surface rebuild.
  let limits: ToolResultSettings = {
    inlineMaxBytes: 4_096,
    inlineMaxTokens: 12_500,
    headBytes: 2_048,
    tailBytes: 1_024,
  };
  const harness = await openToolHarness({
    workspace,
    hostSettings: () => settingsWith(limits),
    reply: scripted([
      toolTurn(
        "bash",
        { command: "cat big.txt", description: "print the big file" },
        "bash-capped",
      ),
      "done",
      toolTurn(
        "bash",
        { command: "cat big.txt", description: "print the big file" },
        "bash-raised",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("read it with the tight boundary", "settings-boundary-1");
    const first = (await harness.toolResults())[0];
    assert.ok(first);
    const capped = textOf(first);
    // The configured byte cap owns the result, not the reference default.
    assert.equal(Buffer.byteLength(capped, "utf8") <= 4_096, true);
    assert.equal(capped.includes("bytes omitted"), true);
    assert.equal(capped.startsWith(BIG.slice(0, 200)), true);
    assert.equal(capped.endsWith(BIG.slice(-200)), true);
    // The spill keeps the complete text: the boundary still spills whole.
    assert.equal((await artifactContents(harness.artifactDir)).includes(BIG), true);

    // Raise the live section: the next call keeps the whole result inline.
    limits = {
      inlineMaxBytes: 24_000,
      inlineMaxTokens: 12_500,
      headBytes: 16_000,
      tailBytes: 6_000,
    };
    await harness.run("read it with the reference boundary", "settings-boundary-2");
    const raised = (await harness.toolResults())[1];
    assert.ok(raised);
    assert.equal(textOf(raised), BIG);
  } finally {
    await harness.close();
  }
});
