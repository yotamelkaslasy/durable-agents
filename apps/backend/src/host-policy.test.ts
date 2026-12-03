// Policy and job-lifecycle cases. The permission, plan-mode, goal, subagent and job-notice
// policy suites live in their own test files; these cover a background command's host-close
// lifecycle, which is the policy-adjacent surface host.test.ts carried.

import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";

import { tempDir } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";

test(
  "host.close kills a background command instead of orphaning it",
  { timeout: 20_000 },
  async () => {
    const dir = await tempDir();
    const marker = join(await tempDir(), "leaked.txt");
    let turn = 0;
    const host = await openTestHost({
      dataDir: dir,
      reply: () => {
        turn += 1;
        if (turn === 1) {
          return fauxAssistantMessage(
            [
              fauxToolCall("bash", {
                command: `sleep 2; echo leaked > ${marker}`,
                run_in_background: true,
                description: "sleep then write the marker",
              }),
            ],
            { stopReason: "toolUse" },
          );
        }
        return "started";
      },
    });
    let closed = false;
    try {
      await host.submit("start a background command", "bg-job-1");
      // Proves the turn really started a background job rather than silently failing.
      const view = await host.snapshot();
      const call = view.entries
        .flatMap((entry) => entry.tools ?? [])
        .find((tool) => tool.name === "bash");
      assert.equal(
        call?.output?.includes("Started background job"),
        true,
        "the command ran as a background job",
      );
      const started = Date.now();
      await host.close();
      closed = true;
      // The job is killed with the host; a close that waited for it would take ~2 s.
      assert.ok(Date.now() - started < 1_500, "host.close waited for the background command");
      // Past the command's sleep, a killed job leaves no marker; an orphan writes one.
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      await assert.rejects(() => readFile(marker, "utf8"), /ENOENT/);
    } finally {
      if (!closed) await host.close().catch(() => {});
    }
  },
);

test("host.close removes a command's spilled output directory", { timeout: 20_000 }, async () => {
  const dir = await tempDir();
  let turn = 0;
  const host = await openTestHost({
    dataDir: dir,
    reply: () => {
      turn += 1;
      if (turn === 1) {
        const script = "process.stdout.write('x'.repeat(200000))";
        return fauxAssistantMessage(
          [
            fauxToolCall("bash", {
              command: `"${process.execPath}" -e "${script}"`,
              description: "print a large spilled output",
            }),
          ],
          { stopReason: "toolUse" },
        );
      }
      return "spilled";
    },
  });
  let closed = false;
  try {
    await host.submit("spill a lot of output", "spill-1");
    const view = await host.snapshot();
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "bash");
    const details = call?.details as { readonly fullOutputPath?: string } | undefined;
    const spillPath = details?.fullOutputPath;
    assert.ok(spillPath, "the shell result named its spilled output");
    const spillDir = dirname(spillPath);
    // The spill lives outside the workspace, so only shutdown can remove it.
    assert.equal((await stat(spillPath)).isFile(), true);
    await host.close();
    closed = true;
    await assert.rejects(() => stat(spillPath), /ENOENT/);
    await assert.rejects(() => stat(spillDir), /ENOENT/);
  } finally {
    if (!closed) await host.close().catch(() => {});
  }
});
