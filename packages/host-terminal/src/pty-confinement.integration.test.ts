import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SandboxMode } from "@durable-agents/contracts";
import { createLocalSandboxProvider } from "@durable-agents/host-sandbox";
import { createLocalPtyBackend } from "./backend.js";
import { terminalSessionId, type TerminalBackendSession } from "./types.js";

/**
 * The sandbox seam as a real second consumer: a confined PTY starts under the host's
 * bwrap profile and its shell cannot write outside the resolved workspace root (and
 * cannot write anywhere under read-only mode). Skips where bubblewrap is unusable, the
 * same condition the host's shell tools fail closed on.
 */

const provider = createLocalSandboxProvider();
const probe = provider.probe();

/** Why the real-runner cases cannot run here, or false when they can. */
function skipReason(): string | false {
  if (process.platform !== "linux") {
    return `the confined PTY test needs a Linux bubblewrap runner; this host is ${process.platform}`;
  }
  if (!probe.usable) return `no usable bwrap runner on this host: ${probe.reason}`;
  return false;
}

function testEnvironment(extra: Readonly<Record<string, string>>): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env["HOME"] ?? "/tmp",
    LANG: process.env["LANG"] ?? "C.UTF-8",
    ...extra,
  };
}

function confinedBackend(mode: SandboxMode) {
  return createLocalPtyBackend({
    sandbox: { provider, defaultMode: () => mode, additionalWritableRoots: () => [] },
    environment: testEnvironment,
    config: {
      pollIntervalMs: 50,
      exactProbeAfterMs: 150,
      idleSilenceMs: 3_000,
      handoffGraceMs: 500,
      timeoutMs: 20_000,
      disposeGraceMs: 2_000,
    },
  });
}

async function send(session: TerminalBackendSession, text: string): Promise<string> {
  const result = await session.startSend({ text, submit: true }).done;
  return result.viewport;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function withWorkspace(
  mode: SandboxMode,
  run: (session: TerminalBackendSession, root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "da-pty-sandbox-"));
  const session = await confinedBackend(mode).spawn({
    sessionId: terminalSessionId("pty-confined"),
    owner: "integration",
    type: "shell",
    cwd: root,
  });
  try {
    await run(session, root);
  } finally {
    await session.close("test").catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
}

test(
  "workspace-write lets the confined shell write inside the workspace root only",
  { skip: skipReason() },
  async () => {
    await withWorkspace("workspace-write", async (session, root) => {
      const inside = await send(session, "touch inside.txt && echo write=$?");
      assert.match(inside, /write=0/);
      assert.equal(await exists(join(root, "inside.txt")), true);
      const outside = await send(
        session,
        "touch /etc/da-pty-confinement-probe 2>&1; echo outside=$?",
      );
      assert.doesNotMatch(outside, /outside=0/);
      assert.match(outside, /read-only file system|permission denied/i);
      assert.equal(await exists("/etc/da-pty-confinement-probe"), false);
    });
  },
);

test("read-only refuses even a workspace write", { skip: skipReason() }, async () => {
  await withWorkspace("read-only", async (session, root) => {
    const inside = await send(session, "touch inside.txt 2>&1; echo write=$?");
    assert.doesNotMatch(inside, /write=0/);
    assert.match(inside, /read-only file system|permission denied/i);
    assert.equal(await exists(join(root, "inside.txt")), false);
  });
});
