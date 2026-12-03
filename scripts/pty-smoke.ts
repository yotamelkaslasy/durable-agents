/**
 * The CI install/build smoke for the beta native PTY dependency (plan risk R-D1).
 *
 * node-pty is a native addon pinned at 1.2.0-beta.18 with prebuilds, and the declared
 * Node floor is 26.13.0. A suite that never allocates a PTY can pass while the built
 * artifact is missing or ABI-incompatible, so this smoke allocates one real PTY through
 * the local backend on the Node the test job runs, drives the controlled-prompt readiness,
 * sends one command and closes the process tree. It prints one line and exits; a
 * failure names the platform or the missing module.
 *
 * Run with `pnpm pty-smoke` (the CI test job runs it after install).
 */

import {
  createLocalPtyBackend,
  supportsLocalPty,
  terminalSessionId,
} from "../packages/host-terminal/src/index.js";

/** A plain environment with the ordinary variables an interactive bash needs. */
function environment(extra: Readonly<Record<string, string>>): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env["HOME"] ?? "/tmp",
    LANG: process.env["LANG"] ?? "C.UTF-8",
    ...extra,
  };
}

async function main(): Promise<void> {
  const platform = process.platform;
  if (!supportsLocalPty(platform)) {
    console.log(`pty-smoke: skipped on unsupported platform "${platform}"`);
    return;
  }
  const backend = createLocalPtyBackend({
    sandbox: {
      // The smoke must not depend on a usable OS sandbox runner: allocation is what it
      // proves, and danger-full-access is an explicit unconfined mode, not a bypass.
      provider: {
        confine: async () => {
          throw new Error("pty-smoke: the smoke never asks for confinement");
        },
        probe: () => ({ usable: false, reason: "unused by the smoke" }),
      },
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    environment,
    config: { timeoutMs: 10_000, idleSilenceMs: 3_000, disposeGraceMs: 1_000 },
  });
  const session = await backend.spawn({
    sessionId: terminalSessionId("pty-smoke"),
    owner: "pty-smoke",
    type: "shell",
    cwd: process.cwd(),
  });
  try {
    if (!session.motd.includes("da> ")) {
      throw new Error("pty-smoke: the shell never reached its controlled prompt");
    }
    const result = await session.startSend({ text: "echo pty-smoke-ok", submit: true }).done;
    if (result.waitReason !== "stdin_read" || !result.viewport.includes("pty-smoke-ok")) {
      throw new Error(
        `pty-smoke: send did not settle on the prompt (waitReason=${result.waitReason})`,
      );
    }
  } finally {
    await session.close("pty-smoke");
  }
  console.log(
    `pty-smoke: ok (node ${process.version}, ${platform}, pid ${session.pid ?? "unknown"})`,
  );
}

main().then(
  () => {
    process.exit(0);
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
