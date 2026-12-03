import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fstatSync, statSync } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { serveGateway } from "@durable-agents/host-gateway";
import {
  acquireDataDirLock,
  DATA_DIR_LOCK_FILE_NAME,
  prepareDataDirectory,
  journalPath,
  type StorageTrustSnapshot,
} from "@durable-agents/host-storage";
import { openHostGeneration } from "./host.js";
import { runMain } from "./main.js";
import { HOST_RELOAD_EXIT_CODE } from "./reload.js";
import { createRuntimeController, type RuntimeController } from "./runtime-controller.js";
import { createMockModels } from "./testing/mock-models.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const dirs: string[] = [];
async function directory() {
  const path = await mkdtemp(join(tmpdir(), "da-host-recovery-"));
  dirs.push(path);
  return path;
}
after(async () => {
  await Promise.all(dirs.splice(0).map((path) => rm(path, { force: true, recursive: true })));
});

/** Real storage, generation and Chord socket, with a scripted provider that is never called. */
test(
  "a reclaimed owner serves quarantine until explicit recovery, retaining its claim",
  { timeout: 30_000 },
  async () => {
    const dataDir = await directory();
    await prepareDataDirectory(dataDir);
    await writeFile(join(dataDir, DATA_DIR_LOCK_FILE_NAME), `999999999\n1\n${randomUUID()}\n`);
    const claim = await acquireDataDirLock(dataDir);
    assert.equal(claim.reclaimedDeadOwner, true);
    let requests = 0;
    const options = {
      dataDir,
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
      runtime: createMockModels({
        onRequest: () => {
          requests += 1;
        },
      }),
    };
    const generation = randomUUID();
    const initial = await openHostGeneration(options, claim, generation);
    assert.equal(initial.kind, "failed");
    if (initial.kind !== "failed") throw new Error("expected quarantined startup");
    assert.equal(initial.failure.code, "HOST_UNCLEAN_SHUTDOWN");
    let snapshot: StorageTrustSnapshot | undefined = initial.trustedSnapshot;
    const controller = createRuntimeController({
      claim,
      initial: {
        kind: "unavailable",
        generation,
        failure: initial.failure,
        teardown: initial.teardown,
      },
      openRecovery: async (next, failure) => {
        const result = await openHostGeneration(
          options,
          claim,
          next,
          failure,
          snapshot,
          generation,
        );
        if (result.kind === "failed") snapshot = result.trustedSnapshot ?? snapshot;
        else snapshot = result.handle.trustedSnapshot();
        return result;
      },
    });
    const gateway = await serveGateway(controller, 0);
    let closed: PromiseSettledResult<void>[] = [];
    try {
      assert.ok(gateway.port > 0);
      assert.equal(controller.health().kind, "unavailable");
      await assert.rejects(acquireDataDirLock(dataDir), /already open/);
      const health = controller.health();
      assert.equal(health.kind, "unavailable");
      if (health.kind !== "unavailable" || !health.recoveryAllowed)
        throw new Error("expected recoverable quarantine");
      const ticket = { expectedGeneration: health.generation, recoveryToken: health.recoveryToken };
      assert.equal(controller.recover(ticket).kind, "accepted");
      const ready = await new Promise<ReturnType<typeof controller.health>>((resolve) => {
        const dispose = controller.watchHealth((value) => {
          if (value.kind === "recovering") return;
          if (value.generation === generation && value.kind === "unavailable") return;
          dispose();
          resolve(value);
        });
      });
      assert.equal(ready.kind, "ready", JSON.stringify(ready));
      assert.equal(controller.recover(ticket).kind, "settled");
      assert.equal(requests, 0);
    } finally {
      closed = await Promise.allSettled([gateway.close(), controller.shutdown()]);
    }
    assert.deepEqual(
      closed.map((result) => result.status),
      ["fulfilled", "fulfilled"],
    );
    const nextClaim = await acquireDataDirLock(dataDir);
    try {
      assert.equal(nextClaim.reclaimedDeadOwner, false);
    } finally {
      await nextClaim.release("clean");
    }
  },
);

/** A pending gateway attachment must settle before the old Host closes or a new one opens. */
test(
  "a held gateway feed drain fences replacement generation opening",
  { timeout: 30_000 },
  async () => {
    const dataDir = await directory();
    await prepareDataDirectory(dataDir);
    const claim = await acquireDataDirLock(dataDir);
    let requests = 0;
    const options = {
      dataDir,
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
      runtime: createMockModels({
        onRequest: () => {
          requests += 1;
        },
      }),
    };
    const first = await openHostGeneration(options, claim, randomUUID());
    assert.equal(first.kind, "opened");
    if (first.kind !== "opened") throw new Error("expected initial generation");
    let releaseDrain!: () => void;
    const heldDrain = new Promise<void>((resolve) => {
      releaseDrain = resolve;
    });
    let drainStarted!: () => void;
    const draining = new Promise<void>((resolve) => {
      drainStarted = resolve;
    });
    let hostCloses = 0;
    let replacements = 0;
    const controller = createRuntimeController({
      claim,
      initial: {
        kind: "ready",
        handle: {
          ...first.handle,
          close: async () => {
            drainStarted();
            await heldDrain;
            hostCloses += 1;
            return first.handle.close();
          },
        },
      },
      openRecovery: async (generation, failure) => {
        replacements += 1;
        return openHostGeneration(
          options,
          claim,
          generation,
          failure,
          first.handle.trustedSnapshot(),
          first.handle.generation,
        );
      },
    });
    const gateway = await serveGateway(controller, 0);
    let closed: PromiseSettledResult<void>[] = [];
    try {
      controller.fail({
        code: "SESSION_JOURNAL_APPEND_FAILED",
        file: join(dataDir, "sessions", "journal"),
        attempts: 1,
        diagnostic: "Session journal append failed after 1 attempt(s).",
      });
      await draining;
      assert.equal(hostCloses, 0);
      assert.equal(replacements, 0);
      const unavailable = controller.health();
      assert.equal(unavailable.kind, "unavailable");
      if (unavailable.kind !== "unavailable") throw new Error("expected sealed runtime");
      assert.equal(unavailable.recoveryAllowed, false);
      assert.equal(
        controller.recover({
          expectedGeneration: unavailable.generation,
          recoveryToken: randomUUID(),
        }).kind,
        "refused",
      );
      releaseDrain();
      const recoverable = await new Promise<ReturnType<typeof controller.health>>((resolve) => {
        const dispose = controller.watchHealth((value) => {
          if (value.kind !== "unavailable" || !value.recoveryAllowed) return;
          dispose();
          resolve(value);
        });
      });
      assert.equal(hostCloses, 1);
      assert.equal(replacements, 0);
      if (recoverable.kind !== "unavailable" || !recoverable.recoveryAllowed)
        throw new Error("expected recoverable runtime");
      assert.equal(
        controller.recover({
          expectedGeneration: recoverable.generation,
          recoveryToken: recoverable.recoveryToken,
        }).kind,
        "accepted",
      );
      const settled = await new Promise<ReturnType<typeof controller.health>>((resolve) => {
        const dispose = controller.watchHealth((value) => {
          if (value.kind === "recovering") return;
          if (value.kind === "unavailable" && value.generation === recoverable.generation) return;
          dispose();
          resolve(value);
        });
      });
      assert.equal(settled.kind, "ready", JSON.stringify(settled));
      assert.equal(replacements, 1);
      assert.equal(requests, 0);
    } finally {
      releaseDrain();
      closed = await Promise.allSettled([gateway.close(), controller.shutdown()]);
    }
    assert.deepEqual(
      closed.map((result) => result.status),
      ["fulfilled", "fulfilled"],
    );
  },
);

test(
  "a failed feed detach still closes the Host and forbids replacement",
  { timeout: 30_000 },
  async () => {
    const dataDir = await directory();
    await prepareDataDirectory(dataDir);
    const claim = await acquireDataDirLock(dataDir);
    const options = {
      dataDir,
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
      runtime: createMockModels(),
    };
    const opened = await openHostGeneration(options, claim, randomUUID());
    assert.equal(opened.kind, "opened");
    if (opened.kind !== "opened") throw new Error("expected initial generation");
    let hostCloses = 0;
    let replacementOpens = 0;
    let gateway: Awaited<ReturnType<typeof serveGateway>> | undefined;
    const controller = createRuntimeController({
      claim,
      initial: {
        kind: "ready",
        handle: {
          ...opened.handle,
          close: async () => {
            // The failed gateway detach cannot skip closing any other resource.
            let drainFailed = false;
            try {
              await gateway?.drainGeneration(opened.handle.generation);
            } catch {
              drainFailed = true;
            }
            assert.equal(drainFailed, true);
            hostCloses += 1;
            const report = await opened.handle.close();
            const failure = {
              code: "HOST_RECOVERY_CLEANUP_INCOMPLETE" as const,
              field: "gateway-feeds",
              phase: "cleanup" as const,
              diagnostic: "Gateway feed teardown did not complete.",
            };
            return {
              ...report,
              kind: "incomplete" as const,
              resources: report.resources.map((entry) =>
                entry.resource === "gateway-feeds"
                  ? { resource: entry.resource, kind: "failed" as const, failure }
                  : entry,
              ),
            };
          },
        },
      },
      openRecovery: async (generation, failure) => {
        replacementOpens += 1;
        return openHostGeneration(options, claim, generation, failure);
      },
    });
    gateway = await serveGateway(controller, 0);
    const realDrain = gateway.drainGeneration.bind(gateway);
    gateway.drainGeneration = async (generation) => {
      await realDrain(generation);
      throw new Error("injected gateway feed release failure");
    };
    let closed: PromiseSettledResult<void>[] = [];
    try {
      const stopped = new Promise<void>((resolve) => {
        const dispose = controller.watchHealth((health) => {
          if (
            health.kind !== "unavailable" ||
            health.failure.code !== "HOST_RECOVERY_CLEANUP_INCOMPLETE"
          )
            return;
          dispose();
          resolve();
        });
      });
      controller.fail({
        code: "SESSION_JOURNAL_APPEND_FAILED",
        file: join(dataDir, "sessions", "journal"),
        attempts: 1,
        diagnostic: "Session journal append failed after 1 attempt(s).",
      });
      await stopped;
      assert.equal(hostCloses, 1);
      assert.equal(replacementOpens, 0);
      const health = controller.health();
      assert.equal(health.kind, "unavailable");
      if (health.kind !== "unavailable") throw new Error("expected unavailable runtime");
      assert.equal(health.recoveryAllowed, false);
      assert.equal(
        controller.recover({ expectedGeneration: health.generation, recoveryToken: randomUUID() })
          .kind,
        "refused",
      );
    } finally {
      closed = await Promise.allSettled([gateway.close(), controller.shutdown()]);
    }
    assert.deepEqual(
      closed.map((result) => result.status),
      ["fulfilled", "fulfilled"],
    );
  },
);

test(
  "the actual CLI refuses one quarantined prompt and retains exit 1 after recovery/stop",
  { timeout: 30_000 },
  async () => {
    const dataDir = await directory();
    await prepareDataDirectory(dataDir);
    await writeFile(join(dataDir, DATA_DIR_LOCK_FILE_NAME), `999999999\n1\n${randomUUID()}\n`);
    const stop = deferred<void>();
    const started = deferred<RuntimeController>();
    const refused = deferred<void>();
    let requests = 0;
    const errors: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      const line = args.map(String).join(" ");
      errors.push(line);
      if (line.includes("HOST_RUNTIME_UNAVAILABLE cli.prompt")) refused.resolve();
    };
    const run = runMain({
      dataDir,
      runtime: createMockModels({
        onRequest: () => {
          requests += 1;
        },
      }),
      port: 0,
      stop: stop.promise,
      args: { prompt: "do not replay me", requestId: randomUUID() },
      documentsDirectory: join(dataDir, "documents"),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      onStarted: (controller) => started.resolve(controller),
    });
    try {
      const controller = await started.promise;
      await refused.promise;
      const unavailable = controller.health();
      assert.equal(unavailable.kind, "unavailable");
      if (unavailable.kind !== "unavailable" || !unavailable.recoveryAllowed)
        throw new Error("expected recoverable quarantine");
      const ticket = {
        expectedGeneration: unavailable.generation,
        recoveryToken: unavailable.recoveryToken,
      };
      assert.equal(controller.recover(ticket).kind, "accepted");
      await new Promise<void>((resolve) => {
        const dispose = controller.watchHealth((health) => {
          if (health.kind !== "ready") return;
          dispose();
          resolve();
        });
      });
      stop.resolve();
      assert.equal(await run, 1);
      assert.equal(
        errors.filter((line) => line.includes("HOST_RUNTIME_UNAVAILABLE cli.prompt")).length,
        1,
      );
      assert.equal(requests, 0);
    } finally {
      stop.resolve();
      console.error = originalError;
      await run.catch(() => {});
    }
  },
);

test(
  "a real journal append failure mid-CLI prompt stays failed after explicit recovery",
  { timeout: 30_000 },
  async () => {
    const dataDir = await directory();
    const documentsDirectory = join(dataDir, "documents");
    const stop = deferred<void>();
    const reload = deferred<"reload">();
    const started = deferred<RuntimeController>();
    const refused = deferred<void>();
    const originalError = console.error;
    const errors: string[] = [];
    console.error = (...args: unknown[]) => {
      const line = args.map(String).join(" ");
      errors.push(line);
      if (line.includes("SESSION_JOURNAL_APPEND_FAILED")) refused.resolve();
    };
    const probe = await open(process.execPath, "r");
    const prototype = Object.getPrototypeOf(probe) as {
      readonly fd: number;
      write(
        this: { readonly fd: number },
        data: Uint8Array,
        offset: number,
        length: number,
        position: number | null,
      ): Promise<{ bytesWritten: number; buffer: Uint8Array }>;
    };
    await probe.close();
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "write");
    if (descriptor === undefined) throw new Error("FileHandle.write not found");
    const originalWrite = Reflect.get(prototype, "write") as typeof prototype.write;
    let armed = false;
    let faulted = false;
    let faultCount = 0;
    let requests = 0;
    const run = runMain({
      dataDir,
      documentsDirectory,
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      sessionStorage: { compression: "none" },
      runtime: createMockModels({
        onRequest: () => {
          requests += 1;
          armed = !faulted;
        },
      }),
      port: 0,
      stop: stop.promise,
      reloadRequested: reload.promise,
      args: { prompt: "one submission only", requestId: randomUUID() },
      onStarted: (controller, _gateway, rootSessionId) => {
        if (rootSessionId === undefined) throw new Error("missing root session");
        const file = journalPath(
          join(dataDir, "sessions"),
          join(documentsDirectory, "durable-agents", "default-workspace"),
          rootSessionId,
          "none",
        );
        const inode = statSync(file, { bigint: true }).ino;
        prototype.write = async function (data, offset, length, position) {
          if (armed && !faulted && fstatSync(this.fd, { bigint: true }).ino === inode) {
            faulted = true;
            faultCount += 1;
            throw Object.assign(new Error("injected journal append failure"), { code: "ENOSPC" });
          }
          return originalWrite.call(this, data, offset, length, position);
        };
        started.resolve(controller);
      },
    });
    try {
      const controller = await started.promise;
      await refused.promise;
      assert.equal(faultCount, 1);
      assert.equal(
        errors.filter((line) => line.includes("SESSION_JOURNAL_APPEND_FAILED")).length,
        1,
      );
      const unavailable = await new Promise<ReturnType<typeof controller.health>>((resolve) => {
        const current = controller.health();
        if (current.kind === "unavailable" && current.recoveryAllowed) {
          resolve(current);
          return;
        }
        const dispose = controller.watchHealth((health) => {
          if (health.kind !== "unavailable" || !health.recoveryAllowed) return;
          dispose();
          resolve(health);
        });
      });
      assert.equal(unavailable.kind, "unavailable");
      if (unavailable.kind !== "unavailable" || !unavailable.recoveryAllowed)
        throw new Error("expected recoverable storage fault");
      assert.equal(unavailable.failure.code, "SESSION_JOURNAL_APPEND_FAILED");
      assert.equal(
        controller.recover({
          expectedGeneration: unavailable.generation,
          recoveryToken: unavailable.recoveryToken,
        }).kind,
        "accepted",
      );
      await new Promise<void>((resolve) => {
        const dispose = controller.watchHealth((health) => {
          if (health.kind !== "ready") return;
          dispose();
          resolve();
        });
      });
      reload.resolve("reload");
      assert.equal(await run, 1);
      assert.notEqual(HOST_RELOAD_EXIT_CODE, 1);
      assert.equal(requests, 1);
    } finally {
      stop.resolve();
      Object.defineProperty(prototype, "write", descriptor);
      console.error = originalError;
      await run.catch(() => {});
    }
  },
);
