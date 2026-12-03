import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_TERMINAL_SETTINGS } from "@durable-agents/contracts";
import {
  LOCAL_PTY_PLATFORMS,
  supportsLocalPty,
  TerminalError,
} from "@durable-agents/host-terminal";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import { openTerminals, ptyConfigFor } from "./open/terminals.js";

/** A provider that is never consulted by construction. */
const unusedProvider: SandboxProvider = {
  confine: async () => {
    throw new Error("the composition test never spawns a command");
  },
  probe: () => ({ usable: false, reason: "unused" }),
};

function open(platform: NodeJS.Platform, terminalSettings = () => DEFAULT_TERMINAL_SETTINGS) {
  return openTerminals({
    sandboxProvider: unusedProvider,
    sandboxDefaultMode: () => "workspace-write",
    sandboxAdditionalWritableRoots: () => [],
    terminalSettings,
    platform,
  });
}

test("the backend config reads only the terminal policy's per-session fields", () => {
  assert.deepEqual(ptyConfigFor(DEFAULT_TERMINAL_SETTINGS), {
    scrollbackLines: DEFAULT_TERMINAL_SETTINGS.scrollbackLines,
    timeoutMs: DEFAULT_TERMINAL_SETTINGS.sendTimeoutMs,
  });
});

test("a supported platform registers the local shell backend", async () => {
  for (const platform of LOCAL_PTY_PLATFORMS) {
    const terminals = open(platform);
    assert.equal(supportsLocalPty(platform), true);
    assert.deepEqual(terminals.service.listBackends(), ["shell"]);
    await terminals.dispose();
    assert.deepEqual(terminals.service.listBackends(), []);
  }
});

test("an unsupported platform composes the service with no backend, failing closed at use", async () => {
  const terminals = open("win32");
  assert.deepEqual(terminals.service.listBackends(), []);
  await assert.rejects(
    terminals.service.spawn("session-a", { type: "shell", cwd: "/tmp" }),
    (error: unknown) => error instanceof TerminalError && error.code === "NO_BACKEND",
  );
  await terminals.dispose();
});

test("the terminal policy is a live reader, read and validated when the backend is built", () => {
  let calls = 0;
  const terminals = open("linux", () => {
    calls += 1;
    return DEFAULT_TERMINAL_SETTINGS;
  });
  // The backend resolves the reader once at construction so an invalid initial value
  // fails host open; a later spawn resolves it again (the getter, not a snapshot).
  assert.equal(calls, 1);
  // A live value the backend cannot honour fails the composition, not a later spawn.
  // (The settings document already refuses a value below TERMINAL_SCROLLBACK_LINES_MIN:
  // this is the backend's own positive-integer contract on the resolved value.)
  assert.throws(
    () =>
      open("linux", () => ({
        ...DEFAULT_TERMINAL_SETTINGS,
        scrollbackLines: 0,
      })),
    /scrollbackLines must be a positive safe integer/,
  );
  return terminals.dispose();
});
test("a live terminal policy change reaches the next spawn, not a snapshot taken at open", async () => {
  const settings = { ...DEFAULT_TERMINAL_SETTINGS };
  let reads = 0;
  // A supported platform override keeps the backend construction platform-independent;
  // every spawn below fails before PTY allocation, so no real process is created.
  const terminals = open("linux", () => {
    reads += 1;
    return settings;
  });
  try {
    assert.equal(reads, 1, "construction resolves the live reader once");
    // A value written after open reaches the spawn's own resolution and is refused
    // there: the backend re-read the live section instead of the construction snapshot.
    settings.scrollbackLines = 0;
    await assert.rejects(
      terminals.service.spawn("session-a", { type: "shell", cwd: "/tmp" }),
      /scrollbackLines must be a positive safe integer/,
    );
    assert.equal(reads, 2);
    // A changed valid send bound reaches the next spawn too: the new value passes the
    // config resolution and the spawn fails later, at its cwd contract.
    settings.scrollbackLines = DEFAULT_TERMINAL_SETTINGS.scrollbackLines;
    settings.sendTimeoutMs = 45_000;
    await assert.rejects(
      terminals.service.spawn("session-b", { type: "shell", cwd: "relative/path" }),
      /requires an absolute cwd/,
    );
    assert.equal(reads, 3);
  } finally {
    await terminals.dispose();
  }
});
