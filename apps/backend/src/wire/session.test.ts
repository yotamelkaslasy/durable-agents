import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionQueueAction } from "@durable-agents/contracts";
import { JobRegistry, type SettledJobEvent } from "@durable-agents/host-jobs";
import { conversationId, type HostSession, type SubmitResult } from "@durable-agents/host-session";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { SessionCheckoutError } from "@durable-agents/host-workspace";
import type { SessionCheckout, SessionCheckoutRequest } from "../open/session-checkout.js";
import { bindSessionWire } from "./session.js";

/**
 * J1's local "user-authored current-step input" seam, driven with a real JobRegistry so
 * the wire->registry fact is proved at composition level. Only an explicit queue
 * `steer` releases a live `job_output` wait: a submit that comes back `queued` is a
 * followUp placed at the live run's final boundary for the next turn, and a queue
 * remove or edit does not enter the run. Host-authored notices and subagent prompts
 * never pass through this surface at all.
 */

/** The wire binder's services, with the sessions lifecycle faked and the registry real. */
function wire(
  status: SubmitResult["status"] = "done",
  checkout: SessionCheckout = async () => {},
  submitFailure?: Error,
) {
  const jobs = new JobRegistry(() => 1_000, "t");
  const calls: string[] = [];
  const resolved: string[] = [];
  const checkoutRequests: SessionCheckoutRequest[] = [];
  const submissions: Parameters<HostSession["submit"]>[] = [];
  const recoveredPages: Parameters<HostSession["recoveredInputsPage"]>[] = [];
  const recoveredResubmits: Parameters<HostSession["resubmitRecoveredInput"]>[] = [];
  const sessionCheckout: SessionCheckout = async (request) => {
    calls.push(`${request.checkout === false ? "guard" : "checkout"}:${request.conversationId}`);
    checkoutRequests.push(request);
    await checkout(request);
  };
  const services = {
    root: { id: conversationId("1") },
    resolveSession: (id: string) => {
      resolved.push(id);
      assert.equal(id, "session-a");
      return conversationId("2");
    },
    sessionCheckout,
    presentation: {
      refreshSession: (id: SessionCheckoutRequest["conversationId"]) => {
        calls.push(`refresh:${id}`);
      },
    },
    sessions: {
      submit: async (...args: Parameters<HostSession["submit"]>) => {
        calls.push(`submit:${args[0]}`);
        submissions.push(args);
        if (submitFailure !== undefined) throw submitFailure;
        return { submissionId: "submission-1", status } satisfies SubmitResult;
      },
      updateQueue: async (sessionId: string, itemId: string, action: SessionQueueAction) => {
        calls.push(`queue:${sessionId}:${itemId}:${action.kind}`);
      },
      continueRun: async (sessionId: string) => {
        calls.push(`continue:${sessionId}`);
      },
      recoveredInputsPage: async (...args: Parameters<HostSession["recoveredInputsPage"]>) => {
        recoveredPages.push(args);
        return {
          items: [{ id: "9", text: "original", attachmentCount: 1, source: "queue" }],
          total: 1,
        };
      },
      resubmitRecoveredInput: async (
        ...args: Parameters<HostSession["resubmitRecoveredInput"]>
      ) => {
        recoveredResubmits.push(args);
        return { submissionId: "resubmission-1", status: "queued" as const };
      },
    },
    jobs,
  } as unknown as Parameters<typeof bindSessionWire>[0];
  return {
    surface: bindSessionWire(services),
    jobs,
    calls,
    resolved,
    checkoutRequests,
    submissions,
    recoveredPages,
    recoveredResubmits,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function liveJob(jobs: JobRegistry, sessionId: string): string {
  return jobs.register({ sessionId, kind: "bash", label: "build", origin: "background" }).id;
}

test("a queued submit is a followUp for the next turn and leaves a live wait pending", async () => {
  const { surface, jobs } = wire("queued");
  const events: SettledJobEvent[] = [];
  jobs.watchSettled((event) => events.push(event));
  const id = liveJob(jobs, "1");
  const waiting = jobs.wait(id, "1", 60_000);

  const submission = await surface.submit("hello", "request-1");
  assert.equal(submission.status, "queued");
  // The submit released nothing: the settlement still finds the wait registered. A
  // release here would leave the wait already resolved and `awaited` false.
  jobs.settle(id, "completed", "Command exited with code 0", 0);
  const waited = await waiting;
  assert.equal(waited.releasedBy, undefined);
  assert.equal(waited.job.status, "completed");
  assert.equal(events.length, 1);
  assert.equal(events[0]?.awaited, true);
});

test("an explicit queue steer releases the session's live wait as user steered", async () => {
  const { surface, jobs } = wire("queued");
  const id = liveJob(jobs, "2");
  const waiting = jobs.wait(id, "2", 60_000);

  await surface.updateQueue("session-a", "item-3", { kind: "steer" });
  const waited = await waiting;
  assert.equal(waited.releasedBy, "user steered");
  assert.equal(waited.job.status, "running");
});

test("a queue remove or edit does not release the wait", async () => {
  for (const action of [
    { kind: "remove" },
    { kind: "edit", text: "new text" },
  ] as readonly SessionQueueAction[]) {
    const { surface, jobs } = wire("queued");
    const events: SettledJobEvent[] = [];
    jobs.watchSettled((event) => events.push(event));
    const id = liveJob(jobs, "2");
    const waiting = jobs.wait(id, "2", 60_000);

    await surface.updateQueue("session-a", "item-3", action);
    jobs.settle(id, "completed", undefined, 0);
    const waited = await waiting;
    assert.equal(waited.releasedBy, undefined, action.kind);
    assert.equal(events[0]?.awaited, true, action.kind);
  }
});

test("submit and submitSession guard the root and resolved session without requesting checkout", async () => {
  const { surface, calls, checkoutRequests } = wire("done");
  await surface.submit("hello", "request-1");
  await surface.submitSession("session-a", "hello", "request-2");
  assert.deepEqual(calls, ["guard:1", "submit:1", "guard:2", "submit:2"]);
  assert.deepEqual(
    checkoutRequests.map((request) => request.checkout),
    [false, false],
  );
});

test("requested checkouts precede submit at the root or one resolved conversation", async () => {
  const { surface, calls, resolved, checkoutRequests } = wire();
  await surface.submit("root prompt", "request-1", [], undefined, undefined, true);
  await surface.submitSession("session-a", "prompt", "request-2", [], undefined, undefined, true);
  assert.deepEqual(calls, [
    "checkout:1",
    "refresh:1",
    "submit:1",
    "checkout:2",
    "refresh:2",
    "submit:2",
  ]);
  assert.deepEqual(resolved, ["session-a"]);
  for (const request of checkoutRequests) assert.equal(request.context, BACKGROUND_CONTEXT);
});

test("an explicit false checkout intent checks the guard without creation or refresh", async () => {
  const { surface, calls, checkoutRequests } = wire();
  await surface.submit("root prompt", "request-1", [], undefined, undefined, false);
  await surface.submitSession("session-a", "prompt", "request-2", [], undefined, undefined, false);
  assert.deepEqual(calls, ["guard:1", "submit:1", "guard:2", "submit:2"]);
  assert.deepEqual(
    checkoutRequests.map((request) => request.checkout),
    [false, false],
  );
});

test("an in-flight checkout refuses ordinary sends before refresh or submission", async () => {
  const refusal = new SessionCheckoutError("CHECKOUT_IN_PROGRESS", "checkout still running");
  const { surface, calls, submissions, checkoutRequests } = wire("done", async () => {
    throw refusal;
  });
  for (const checkout of [undefined, false]) {
    await assert.rejects(
      surface.submit("ordinary", "request-1", [], undefined, undefined, checkout),
      (error: unknown) => error === refusal,
    );
    await assert.rejects(
      surface.submitSession(
        "session-a",
        "ordinary",
        "request-2",
        [],
        undefined,
        undefined,
        checkout,
      ),
      (error: unknown) => error === refusal,
    );
  }
  assert.deepEqual(calls, ["guard:1", "guard:2", "guard:1", "guard:2"]);
  assert.deepEqual(submissions, []);
  assert.equal(
    checkoutRequests.every((request) => request.checkout === false),
    true,
  );
});

test("a successful checkout requests a view refresh even when the following submit refuses", async () => {
  const refusal = new Error("attachment limit exceeded");
  const { surface, calls } = wire("done", undefined, refusal);
  await assert.rejects(
    surface.submit("prompt", "request-1", [], undefined, undefined, true),
    (error: unknown) => error === refusal,
  );
  await assert.rejects(
    surface.submitSession("session-a", "prompt", "request-2", [], undefined, undefined, true),
    (error: unknown) => error === refusal,
  );
  assert.deepEqual(calls, [
    "checkout:1",
    "refresh:1",
    "submit:1",
    "checkout:2",
    "refresh:2",
    "submit:2",
  ]);
});

test("the binder awaits checkout admission before passing the unchanged submit arguments", async () => {
  const entered = deferred<void>();
  const release = deferred<void>();
  const { surface, calls, submissions, checkoutRequests } = wire("done", async () => {
    entered.resolve();
    await release.promise;
  });
  const caller = withCancel(BACKGROUND_CONTEXT);
  const attachments: Parameters<HostSession["submit"]>[3] = [];
  try {
    const pending = surface.submitSession(
      "session-a",
      "prompt",
      "request-1",
      attachments,
      caller.context,
      "Asia/Jerusalem",
      true,
    );
    await entered.promise;
    assert.deepEqual(calls, ["checkout:2"]);
    assert.equal(submissions.length, 0);
    assert.equal(checkoutRequests[0]?.context, caller.context);
    release.resolve();
    assert.deepEqual(await pending, { submissionId: "submission-1", status: "done" });
    assert.deepEqual(calls, ["checkout:2", "refresh:2", "submit:2"]);
    assert.deepEqual(submissions[0]?.slice(0, 3), ["2", "prompt", "request-1"]);
    assert.equal(submissions[0]?.[3], attachments);
    assert.equal(submissions[0]?.[4], caller.context);
    assert.equal(submissions[0]?.[5], "Asia/Jerusalem");
  } finally {
    release.resolve();
    caller.cancel();
  }
});

test("a checkout refusal reaches the caller without invoking either submit path", async () => {
  const refusal = new Error("checkout refused");
  const { surface, calls, submissions } = wire("done", async () => {
    throw refusal;
  });
  await assert.rejects(
    surface.submit("prompt", "request-1", [], undefined, undefined, true),
    (error: unknown) => error === refusal,
  );
  await assert.rejects(
    surface.submitSession("session-a", "prompt", "request-2", [], undefined, undefined, true),
    (error: unknown) => error === refusal,
  );
  assert.deepEqual(calls, ["checkout:1", "checkout:2"]);
  assert.deepEqual(submissions, []);
});

test("a real cancelled caller reaches checkout with the identical context and abort signal", async () => {
  for (const root of [true, false]) {
    const caller = withCancel(BACKGROUND_CONTEXT);
    const entered = deferred<SessionCheckoutRequest>();
    const { surface, calls, submissions } = wire("done", async (request) => {
      const signal = request.context.abortSignal;
      assert.ok(signal);
      entered.resolve(request);
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            reject(signal.reason);
          },
          { once: true },
        );
      });
    });
    try {
      const pending = root
        ? surface.submit("prompt", "request-1", [], caller.context, undefined, true)
        : surface.submitSession(
            "session-a",
            "prompt",
            "request-1",
            [],
            caller.context,
            undefined,
            true,
          );
      const request = await entered.promise;
      assert.equal(request.context, caller.context);
      const signal = request.context.abortSignal;
      assert.ok(signal);
      assert.equal(signal, caller.context.abortSignal);
      const reason = new Error("caller closed before admission");
      caller.cancel(reason);
      await assert.rejects(pending, (error: unknown) => error === reason);
      assert.equal(signal.aborted, true);
      assert.deepEqual(calls, [root ? "checkout:1" : "checkout:2"]);
      assert.deepEqual(submissions, []);
    } finally {
      caller.cancel();
    }
  }
});

test("recovery page and resubmit pass public identity and request unchanged to the provider", async () => {
  const { surface, resolved, recoveredPages, recoveredResubmits, submissions } = wire();
  const pageRequest = { cursor: "opaque-cursor" };
  const resubmitRequest = { id: "9" };
  assert.deepEqual(await surface.recoveredInputsPage("session-a", pageRequest), {
    items: [{ id: "9", text: "original", attachmentCount: 1, source: "queue" }],
    total: 1,
  });
  assert.deepEqual(await surface.resubmitRecoveredInput("session-a", resubmitRequest), {
    submissionId: "resubmission-1",
    status: "queued",
  });
  assert.deepEqual(resolved, ["session-a", "session-a"]);
  assert.equal(recoveredPages[0]?.[0], "session-a");
  assert.equal(recoveredPages[0]?.[1], pageRequest);
  assert.equal(recoveredResubmits[0]?.[0], "session-a");
  assert.equal(recoveredResubmits[0]?.[1], resubmitRequest);
  assert.deepEqual(submissions, []);
});

test("recovery reader refusals pass through without falling back to normal submission", async () => {
  const refusal = new Error("RECOVERED_INPUT_NOT_ELIGIBLE");
  const services = {
    resolveSession: () => conversationId("2"),
    sessions: {
      recoveredInputsPage: async () => {
        throw refusal;
      },
      resubmitRecoveredInput: async () => {
        throw refusal;
      },
      submit: async () => {
        assert.fail("recovery refusal must never submit at the binder");
      },
    },
  } as unknown as Parameters<typeof bindSessionWire>[0];
  const surface = bindSessionWire(services);
  await assert.rejects(
    surface.recoveredInputsPage("session-a", {}),
    (error: unknown) => error === refusal,
  );
  await assert.rejects(
    surface.resubmitRecoveredInput("session-a", { id: "9" }),
    (error: unknown) => error === refusal,
  );
});

test("continueRun addresses the resolved session id and releases no job wait", async () => {
  const { surface, jobs, calls } = wire("queued");
  const id = liveJob(jobs, "2");
  const waiting = jobs.wait(id, "2", 60_000);

  await surface.continueRun("session-a");
  // A continue places no input, so it is not current-step input: the wait stays pending.
  jobs.settle(id, "completed", undefined, 0);
  const waited = await waiting;
  assert.equal(waited.releasedBy, undefined);
  assert.deepEqual(calls, ["continue:2"]);
});
