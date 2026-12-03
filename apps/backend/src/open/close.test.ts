import assert from "node:assert/strict";
import { test } from "node:test";
import { closeHostGeneration, createHostClose, type HostCloseDeps } from "./close.js";

const GENERATION = "00000000-0000-4000-8000-000000000001";
function shutdown(fail: readonly string[] = [], failedEnd = false) {
  const calls: string[] = [];
  const action = (name: string) => async () => {
    calls.push(name);
    if (fail.includes(name)) throw new Error(`${name} close failed`);
  };
  const deps = {
    disposeGoalDriver: action("goal-driver"),
    disposeGoalWatch: action("goal-watch"),
    disposeJobNotices: action("job-notices"),
    disposeJobRosterRefresh: action("job-roster"),
    disposeTitleRequests: action("title-requests"),
    markClosing: () => {
      calls.push("mark-closing");
    },
    disposeSchedule: action("schedule"),
    subagents: { dispose: action("subagents") },
    terminals: action("terminals"),
    hostTools: { close: action("tools") },
    disposeJobJournal: action("job-journal"),
    lsp: { dispose: action("lsp") },
    disposePresentation: action("presentation"),
    view: { dispose: action("view") },
    runtime: {
      close: action("harness"),
      closed: Promise.resolve(
        failedEnd ? { kind: "failed", error: new Error("storage failed") } : { kind: "closed" },
      ),
    },
    context: {},
    tempPaths: new Set<string>(),
    telemetry: { close: action("telemetry") },
    lock: {
      release: async (outcome: string) => {
        calls.push(`lock:${outcome}`);
      },
    },
  } as unknown as HostCloseDeps;
  return { deps, calls };
}

test("generation teardown attempts all 18 slots and never releases a borrowed claim", async () => {
  const { deps, calls } = shutdown();
  const report = await closeHostGeneration(deps, GENERATION);
  assert.equal(report.kind, "complete");
  assert.equal(report.generation, GENERATION);
  assert.equal(report.resources.length, 18);
  assert.equal(new Set(report.resources.map((item) => item.resource)).size, 18);
  assert.deepEqual(
    report.resources.filter((item) => item.kind === "not-acquired").map((item) => item.resource),
    ["invocations", "gateway-feeds"],
  );
  assert.equal(
    calls.some((call) => call.startsWith("lock:")),
    false,
  );
  assert.equal(
    calls.indexOf("tools") < calls.indexOf("job-journal") &&
      calls.indexOf("job-journal") < calls.indexOf("harness"),
    true,
  );
});

test("failed teardown slot never prevents subsequent cleanup or releases borrowed claim", async () => {
  const { deps, calls } = shutdown(["terminals", "tools"]);
  const report = await closeHostGeneration(deps, GENERATION);
  assert.equal(report.kind, "incomplete");
  assert.deepEqual(
    report.resources.filter((item) => item.kind === "failed").map((item) => item.resource),
    ["terminals", "tools"],
  );
  assert.ok(calls.includes("harness"));
  assert.ok(calls.includes("telemetry"));
  assert.equal(
    calls.some((call) => call.startsWith("lock:")),
    false,
  );
});

test("healthy convenience host releases clean claim after full close", async () => {
  const { deps, calls } = shutdown();
  await createHostClose(deps)();
  assert.equal(calls.at(-1), "lock:clean");
});

test("double convenience close shares one teardown and releases the claim once", async () => {
  const { deps, calls } = shutdown();
  const close = createHostClose(deps);
  const first = close();
  const second = close();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(calls.filter((call) => call === "harness").length, 1);
  assert.equal(calls.filter((call) => call === "lock:clean").length, 1);
});

test("double convenience close shares one failed settlement", async () => {
  const { deps, calls } = shutdown(["terminals"]);
  const close = createHostClose(deps);
  const first = close();
  const second = close();
  assert.equal(first, second);
  await assert.rejects(first, /host close incomplete/);
  await assert.rejects(second, /host close incomplete/);
  assert.equal(calls.filter((call) => call === "lock:preserve-unclean").length, 1);
});

test("incomplete or failed convenience close preserves the unclean claim", async () => {
  for (const [fail, failedEnd] of [
    [true, false],
    [false, true],
  ] as const) {
    const { deps, calls } = shutdown(fail ? ["terminals"] : [], failedEnd);
    if (fail) await assert.rejects(createHostClose(deps), /host close incomplete/);
    else await createHostClose(deps)();
    assert.equal(calls.at(-1), "lock:preserve-unclean");
  }
});
