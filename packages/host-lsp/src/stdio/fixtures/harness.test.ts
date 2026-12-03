import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createFixtureInstance,
  createTempWorkspace,
  disposeFixtureInstance,
  FixtureTimeoutError,
  waitFor,
  within,
} from "./harness.js";

/** Whether a process with this pid is still visible to the OS. */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("fixture wait bounds", () => {
  it("within rejects with the step name instead of waiting forever", async () => {
    const started = Date.now();
    await assert.rejects(within(new Promise<never>(() => {}), 50, "stuck work"), (error) => {
      assert.ok(error instanceof FixtureTimeoutError);
      assert.match(error.message, /stuck work did not settle within 50ms/);
      return true;
    });
    assert.ok(Date.now() - started < 2_000, "the bound should fire promptly");
  });

  it("waitFor bounds a predicate that never settles", async () => {
    const started = Date.now();
    await assert.rejects(
      waitFor(() => new Promise<boolean>(() => {}), 50, "stuck predicate"),
      /waitFor\(stuck predicate\) predicate did not settle within 50ms/,
    );
    assert.ok(Date.now() - started < 2_000, "the bound should fire promptly");
  });

  it("waitFor still resolves once the predicate holds", async () => {
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 10);
    await waitFor(() => ready, 1_000, "ready flag");
    assert.equal(ready, true);
  });
});

describe("fixture teardown", () => {
  it("force-kills a server whose teardown outruns the bound", async () => {
    const temp = await createTempWorkspace("lsp-harness-");
    try {
      const instance = await createFixtureInstance(
        temp.workspace,
        { LSP_FAKE_NO_SHUTDOWN: "1", LSP_FAKE_TRAP_SIGTERM: "1" },
        { shutdownTimeoutMs: 2_000, killGraceMs: 2_000 },
      );
      const pid = instance.pid;
      if (pid === undefined) throw new Error("the fixture did not spawn a server");
      assert.equal(pidAlive(pid), true);
      await assert.rejects(disposeFixtureInstance(instance, 50), FixtureTimeoutError);
      await waitFor(() => !pidAlive(pid), 2_000, `fixture pid ${String(pid)} exit`);
      assert.equal(pidAlive(pid), false);
      // The abandoned provider teardown still observes the forced close.
      await disposeFixtureInstance(instance);
    } finally {
      await temp.cleanup();
    }
  });
});
