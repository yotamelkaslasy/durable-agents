import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { acquireDataDirLock, prepareDataDirectory } from "@durable-agents/host-storage";
import { openHostGeneration } from "./host.js";
import { createRuntimeController } from "./runtime-controller.js";
import { createMockModels } from "./testing/mock-models.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Host } from "./host.js";
import { scripted, toolTurn } from "./tools/test-harness.js";
import { openTestHost } from "./testing/test-host.js";

/**
 * The durable half of the selfdev loop, through the real host: a reload request closes
 * the host after the round's tool result committed, and reopening the same store resumes
 * the interrupted run on the new process. The tool and supervisor suites cover their own
 * halves; this one proves the close/reopen boundary the restart relies on.
 */

const temporaryDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-reload-restart-"));
  temporaryDirs.push(dir);
  return dir;
}

after(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

test(
  "a reload close after the tool round reopens the store and the run continues",
  { timeout: 30_000 },
  async () => {
    const dataDir = await tempDir();
    let host: Host | undefined;
    let applied = 0;
    let closeFailure: unknown;
    host = await openTestHost({
      dataDir,
      // The request after the tool round must still be in flight when the reload closes
      // the host, so the close interrupts the run instead of completing it first.
      replyDelayMs: 1_000,
      reply: scripted([toolTurn("reload_host", {}, "reload-1"), "not committed"]),
      reload: {
        validate: async () => ({ ok: true }),
        // The app's real apply resolves `main.ts`'s promise and the host closes; here the
        // test host closes directly, which is the same ordinary close path.
        apply: () => {
          applied += 1;
          void host?.close().catch((error: unknown) => {
            closeFailure = error;
          });
        },
      },
    });
    try {
      const submission = host.submit("apply your own edit", "reload-restart");
      // The close cancels the caller's wait, not the durable run; either settlement is
      // fine, the store is what the reopen reads.
      await submission.catch(() => {});
      await host.closed;
    } finally {
      if (host !== undefined) {
        await host.close().catch(() => {});
      }
    }
    assert.equal(closeFailure, undefined);
    assert.equal(applied, 1);

    const reopened = await openTestHost({ dataDir, reply: () => "continued after reload" });
    try {
      await reopened.settled();
      const view = await reopened.snapshot();
      // The reload result survived the process boundary as a committed, settled call...
      const reloadCall = view.entries
        .flatMap((entry) => entry.tools ?? [])
        .find((call) => call.name === "reload_host");
      assert.ok(reloadCall);
      assert.equal(reloadCall.rowState, "ok");
      assert.match(reloadCall.output ?? "", /Typecheck passed/);
      // ...and the resumed run answered after the reopen.
      assert.equal(
        view.entries.some((entry) => entry.text.includes("continued after reload")),
        true,
      );
    } finally {
      await reopened.close();
    }
  },
);

test(
  "clean controller shutdown releases the claim for a normal selfdev reopen",
  { timeout: 30_000 },
  async () => {
    const dataDir = await tempDir();
    await prepareDataDirectory(dataDir);
    const options = {
      dataDir,
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
      runtime: createMockModels(),
    };
    const firstClaim = await acquireDataDirLock(dataDir);
    const first = await openHostGeneration(options, firstClaim, randomUUID());
    assert.equal(first.kind, "opened");
    if (first.kind !== "opened") throw new Error("first generation did not open");
    const controller = createRuntimeController({
      claim: firstClaim,
      initial: { kind: "ready", handle: first.handle },
      openRecovery: async (generation, failure) =>
        openHostGeneration(
          options,
          firstClaim,
          generation,
          failure,
          first.handle.trustedSnapshot(),
        ),
    });
    try {
      assert.equal(controller.health().kind, "ready");
    } finally {
      await controller.shutdown();
    }
    const secondClaim = await acquireDataDirLock(dataDir);
    try {
      assert.equal(secondClaim.reclaimedDeadOwner, false);
      const second = await openHostGeneration(options, secondClaim, randomUUID());
      assert.equal(second.kind, "opened");
      if (second.kind !== "opened") throw new Error("normal restart entered recovery");
      try {
        assert.equal(second.handle.host.rootSessionId, first.handle.host.rootSessionId);
      } finally {
        await second.handle.close();
      }
    } finally {
      await secondClaim.release("clean");
    }
  },
);
