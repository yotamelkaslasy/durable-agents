import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AssistantMessage, FauxContentBlock } from "@earendil-works/pi-ai";
import { openTestHost } from "./testing/test-host.js";
import { toolTurn, waitUntil } from "./tools/test-harness.js";

/**
 * A5 end to end: a background command's settlement reaches the model. An idle owner is
 * woken with the notice input (a new Turn); a busy owner receives the same notice as a
 * sourced context write at its next step, without a new Turn.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

type Reply = string | readonly FauxContentBlock[] | AssistantMessage;

test("an idle owner is woken with the job completion notice", async () => {
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-a5-data-"),
    workspace: await tempDir("da-a5-"),
    reply: (): Reply => {
      step += 1;
      if (step === 1) {
        return toolTurn(
          "bash",
          {
            command: "sleep 0.2; echo background-finished",
            description: "quick background",
            run_in_background: true,
          },
          "a5-bg",
        );
      }
      return "done";
    },
  });
  try {
    await host.submit("start a background command", "a5-1");
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("background job")),
      10_000,
    );
    const notice = (await host.snapshot()).entries.find((entry) =>
      entry.text.includes("background job"),
    );
    assert.ok(notice !== undefined);
    assert.match(notice.text, /finished completed/);
    // A small settled output is inlined with its terminal detail; no pointer is needed.
    assert.match(notice.text, /Result: Command exited with code 0/);
    assert.match(notice.text, /Output:\nbackground-finished/);
    // The notice is a user-role Turn the host committed, not a runtime-only message.
    assert.equal(notice.kind, "pi.user");
    assert.equal(notice.context?.form, "notice");
    assert.equal(notice.context?.source, "job");
  } finally {
    await host.close();
  }
});

test("a busy owner receives the notice as a sourced context write, not a new Turn", async () => {
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-a5-busy-data-"),
    workspace: await tempDir("da-a5-busy-"),
    reply: (): Reply => {
      step += 1;
      if (step === 1) {
        return toolTurn(
          "bash",
          {
            command: "sleep 0.15; echo background-finished",
            description: "quick background",
            run_in_background: true,
          },
          "a5-bg-busy",
        );
      }
      if (step === 2) {
        // Keep the parent's Turn live while the background job settles, so its notice
        // is injected at the next step instead of opening a Turn of its own.
        return toolTurn(
          "bash",
          { command: "sleep 0.5; echo sync", description: "hold the turn" },
          "a5-sync",
        );
      }
      return "done";
    },
  });
  try {
    await host.submit("start and hold the turn", "a5-2");
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some(
          (entry) => entry.kind === "da.context" && entry.context?.source === "job",
        ),
      10_000,
    );
    const view = await host.snapshot();
    const notice = view.entries.find(
      (entry) => entry.kind === "da.context" && entry.context?.source === "job",
    );
    assert.ok(notice !== undefined);
    assert.match(notice.text, /background job/);
    assert.equal(notice.context?.form, "notice");
    // The notice did not open a second Turn: the context write rides the live one.
    assert.equal(view.turns?.length, 1);
  } finally {
    await host.close();
  }
});
