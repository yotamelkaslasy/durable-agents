import assert from "node:assert/strict";
import { test } from "node:test";
import { SELFDEV_ENV } from "../reload.js";
import { hostChildEnv } from "./host-child.js";
import {
  describeExit,
  runSupervisor,
  SELFDEV_HOST_ARGV,
  supervisorAction,
  type HostChild,
  type HostProcessExit,
} from "./supervisor.js";

/**
 * The supervisor's decision and its loop, over fake children: no backend, no compiler
 * and no data directory. The reload exit is the one code that starts a successor; an
 * operator abort is a stop; a failed spawn and every other end stop the supervisor.
 */

function completed(exit: HostProcessExit): HostChild {
  return { kill: () => false, exited: Promise.resolve(exit) };
}

test("only the reload exit is a restart, and a stop always wins", () => {
  assert.equal(supervisorAction({ code: 75, signal: null }, false), "respawn");
  assert.equal(supervisorAction({ code: 0, signal: null }, false), "exit");
  assert.equal(supervisorAction({ code: 1, signal: null }, false), "exit");
  assert.equal(supervisorAction({ code: null, signal: "SIGKILL" }, false), "exit");
  assert.equal(supervisorAction({ code: 75, signal: null }, true), "exit");
  assert.equal(supervisorAction({ code: null, signal: null, spawnFailed: true }, false), "exit");
});

test("reload exits respawn and a normal exit ends the supervisor", async () => {
  const exits: HostProcessExit[] = [
    { code: 75, signal: null },
    { code: 75, signal: null },
    { code: 0, signal: null },
  ];
  const reports: string[] = [];
  let spawned = 0;
  const code = await runSupervisor({
    spawnHost: () => {
      spawned += 1;
      const exit = exits.shift();
      assert.ok(exit);
      return completed(exit);
    },
    signal: new AbortController().signal,
    report: (line) => reports.push(line),
  });
  assert.equal(code, 0);
  assert.equal(spawned, 3);
  assert.equal(reports.filter((line) => line.includes("respawning")).length, 2);
});

test("a crashing host is not respawned forever", async () => {
  const reports: string[] = [];
  let spawned = 0;
  const code = await runSupervisor({
    spawnHost: () => {
      spawned += 1;
      return completed({ code: 1, signal: null });
    },
    signal: new AbortController().signal,
    report: (line) => reports.push(line),
  });
  assert.equal(code, 1);
  assert.equal(spawned, 1);
  assert.equal(reports.filter((line) => line.includes("supervisor stops")).length, 1);
});

test("a failed spawn is reported as such, never as an exit", async () => {
  const reports: string[] = [];
  const code = await runSupervisor({
    spawnHost: () => completed({ code: null, signal: null, spawnFailed: true }),
    signal: new AbortController().signal,
    report: (line) => reports.push(line),
  });
  assert.equal(code, 1);
  assert.deepEqual(reports, ["host did not start; the supervisor stops"]);
});

test("an operator stop kills the live host and ends the supervisor", async () => {
  const controller = new AbortController();
  const killed: NodeJS.Signals[] = [];
  let spawned = 0;
  const code = await runSupervisor({
    spawnHost: () => {
      spawned += 1;
      // The abort's grace kill is what ends the fake host, as a real SIGTERM would.
      if (spawned === 1) setTimeout(() => controller.abort(), 0);
      return {
        kill: (signal) => {
          killed.push(signal);
          return true;
        },
        exited: new Promise<HostProcessExit>((resolve) => {
          const stop = (): void => resolve({ code: null, signal: "SIGTERM" });
          setTimeout(stop, 10);
        }),
      };
    },
    signal: controller.signal,
    report: () => {},
  });
  assert.equal(code, 0);
  assert.equal(spawned, 1);
  assert.deepEqual(killed, ["SIGTERM"]);
});

test("a host that ignores the stop is killed after the grace", async () => {
  const controller = new AbortController();
  const killed: NodeJS.Signals[] = [];
  const reports: string[] = [];
  let spawned = 0;
  const code = await runSupervisor({
    spawnHost: () => {
      spawned += 1;
      if (spawned === 1) setTimeout(() => controller.abort(), 0);
      let finish: (exit: HostProcessExit) => void = () => {};
      const exited = new Promise<HostProcessExit>((resolve) => {
        finish = resolve;
      });
      return {
        // This host ignores SIGTERM: only the escalation's SIGKILL ends it.
        kill: (signal) => {
          killed.push(signal);
          if (signal === "SIGKILL") finish({ code: null, signal: "SIGKILL" });
          return true;
        },
        exited,
      };
    },
    signal: controller.signal,
    report: (line) => reports.push(line),
    stopGraceMs: 10,
  });
  assert.equal(code, 0);
  assert.equal(spawned, 1);
  assert.deepEqual(killed, ["SIGTERM", "SIGKILL"]);
  assert.equal(reports.filter((line) => line.includes("did not stop")).length, 1);
});

test("the child argv is the ordinary source start and the marker is forced on", () => {
  assert.deepEqual(SELFDEV_HOST_ARGV, [
    "--env-file-if-exists=.env",
    "--import",
    "vite-plus/register",
    "src/main.ts",
  ]);
  assert.equal(describeExit({ code: 75, signal: null }), "code 75");
  assert.equal(describeExit({ code: null, signal: "SIGTERM" }), "signal SIGTERM");
  // A `.env` or inherited value cannot turn the reload tool on in another mode, and
  // cannot turn it off here: the supervisor's marker always wins.
  assert.equal(hostChildEnv({})[SELFDEV_ENV], "1");
  assert.equal(hostChildEnv({ [SELFDEV_ENV]: "0" })[SELFDEV_ENV], "1");
  assert.equal(hostChildEnv({ PATH: "/bin" }).PATH, "/bin");
});
