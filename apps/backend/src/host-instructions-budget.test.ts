import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { captureRequestMessages, tempDir } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";

/** Over the pinned 65,536-byte budget, under a 1M-token window's 240,000. */
const RULE = "R".repeat(100_000) + "\nFINAL BUDGET RULE: this line is the newest rule.\n";

/** The instructions baseline one submit carried, captured from the scripted model's request. */
async function capturedBaseline(contextWindow: number): Promise<string> {
  const workspace = await tempDir();
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFile(join(workspace, "AGENTS.md"), RULE);
  const captured: string[] = [];
  const host = await openTestHost({
    dataDir: await tempDir(),
    workspace,
    contextWindow,
    reply: (_prompt, context) => {
      for (const message of captureRequestMessages(context)) {
        if (message.text.startsWith("<system-reminder>")) captured.push(message.text);
      }
      return "mock: still here";
    },
  });
  try {
    assert.equal((await host.submit("hello", `budget-${contextWindow}`)).status, "done");
  } finally {
    await host.close();
  }
  const baseline = captured[0];
  assert.ok(baseline !== undefined, "the request carried the instructions baseline");
  return baseline;
}

test("the selected model's window sets the instruction budget the request carries", async () => {
  // The catalog read, the consumer copy and the renderer, end to end: a 1M-token model
  // carries the whole 100 KB baseline; a 16K-token model truncates it at the 20,000 floor.
  const wide = await capturedBaseline(1_000_000);
  assert.ok(Buffer.byteLength(wide, "utf8") <= 240_000);
  assert.equal(wide.includes(RULE), true, "a 1M-token window carries the whole baseline");
  assert.equal(wide.includes("…[truncated "), false);

  const narrow = await capturedBaseline(16_000);
  assert.ok(Buffer.byteLength(narrow, "utf8") <= 20_000);
  assert.equal(narrow.includes(RULE), false, "a 16K-token window truncates the baseline");
  assert.equal(narrow.includes("…[truncated "), true);
  // The tail share still carries the newest rule.
  assert.equal(narrow.includes("FINAL BUDGET RULE: this line is the newest rule."), true);
});
