import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LspTimeoutError,
  MAX_TIMER_DELAY_MS,
  abortError,
  abortable,
  deadline,
  throwIfAborted,
} from "./abort.js";

describe("abortError", () => {
  it("surfaces an Error reason verbatim", () => {
    const controller = new AbortController();
    const reason = new Error("caller cancelled");
    controller.abort(reason);
    assert.equal(abortError(controller.signal), reason);
  });

  it("surfaces a timeout-style reason (a DOMException is an Error)", () => {
    const signal = AbortSignal.timeout(1);
    return new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => {
        const error = abortError(signal);
        assert.ok(error instanceof Error);
        assert.equal(error.name, "TimeoutError");
        resolve();
      });
    });
  });

  it("falls back to a generic aborted Error for a non-Error reason", () => {
    const controller = new AbortController();
    controller.abort("a string reason");
    assert.equal(abortError(controller.signal).message, "LSP query aborted");
  });
});

describe("throwIfAborted", () => {
  it("is a no-op for an un-aborted or absent signal", () => {
    throwIfAborted(undefined);
    throwIfAborted(new AbortController().signal);
  });

  it("throws the signal reason once aborted", () => {
    const controller = new AbortController();
    controller.abort(new Error("pre-abort"));
    assert.throws(() => throwIfAborted(controller.signal), /pre-abort/);
  });
});

describe("abortable", () => {
  it("resolves the work when no signal is given", async () => {
    assert.equal(await abortable(Promise.resolve(42)), 42);
  });

  it("rejects immediately for a pre-aborted signal", async () => {
    const controller = new AbortController();
    controller.abort(new Error("pre-aborted"));
    await assert.rejects(abortable(Promise.resolve(1), controller.signal), /pre-aborted/);
  });

  it("rejects when the signal fires before the work settles", async () => {
    const controller = new AbortController();
    const pending = abortable(new Promise<never>(() => {}), controller.signal);
    controller.abort(new Error("mid-flight"));
    await assert.rejects(pending, /mid-flight/);
  });

  it("keeps the work's own result when it wins the race", async () => {
    const controller = new AbortController();
    assert.equal(await abortable(Promise.resolve("done"), controller.signal), "done");
  });

  it("coerces a non-Error work rejection into an Error while a signal is armed", async () => {
    await assert.rejects(
      abortable(Promise.reject("raw failure"), new AbortController().signal),
      (error: unknown) => error instanceof Error && error.message === "raw failure",
    );
  });
});

describe("deadline", () => {
  it("aborts with an LspTimeoutError after the budget", async () => {
    const deadlineHandle = deadline(undefined, 20, "TEST_TIMEOUT");
    try {
      const reason = await new Promise<unknown>((resolve) => {
        deadlineHandle.signal.addEventListener("abort", () =>
          resolve(deadlineHandle.signal.reason),
        );
      });
      assert.ok(reason instanceof LspTimeoutError);
      assert.equal(reason.code, "TEST_TIMEOUT");
    } finally {
      deadlineHandle.dispose();
    }
  });

  it("adopts the upstream abort reason when the caller cancels first", async () => {
    const controller = new AbortController();
    const deadlineHandle = deadline(controller.signal, 60_000, "TEST_TIMEOUT");
    try {
      controller.abort(new Error("caller wins"));
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      assert.equal((deadlineHandle.signal.reason as Error).message, "caller wins");
    } finally {
      deadlineHandle.dispose();
    }
  });

  it("validates the timer bound", () => {
    assert.throws(() => deadline(undefined, MAX_TIMER_DELAY_MS + 1, "X"), /no greater than/);
    const noTimer = deadline(undefined, 0, "X");
    assert.equal(noTimer.signal.aborted, false);
    noTimer.dispose();
  });
});
