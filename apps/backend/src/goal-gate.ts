import { errorMessage } from "@durable-agents/shared";
import type { Context } from "@earendil-works/chord/context";
import type { GoalGateResult, GoalGateRunner } from "@durable-agents/host-goal";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import { boundRoot, type SessionRuntime as Runtime } from "@durable-agents/host-session";
import { readPermission, readWorkingDirectory } from "@durable-agents/host-tools";
import { confinedEnv, isSandboxAwareEnv } from "@durable-agents/host-workspace";
import type { HostSettingsStore } from "./host-settings.js";

/**
 * The host's one goal-gate runner.
 *
 * A gate is a quality command the goal driver runs before its judge: a deterministic
 * exit code outranks a prose verdict. The driver owns when it runs and what a failure
 * means; this module owns how it runs, and it runs the way a shell tool does:
 *
 * - the session's permission preset must be `auto`. A gate is host-initiated and
 *   unattended, so an `ask` preset has nobody to answer and `read-only` forbids the
 *   mutation; both are a typed `refused`, never a silent pass. The preset is the
 *   durable `da.permission` document, the same read the tool gate makes, with the
 *   settings default when the document is absent.
 * - the command runs in the session's workspace under the deployment's standing
 *   sandbox policy (`settings.sandbox.defaultMode` plus the extra writable roots),
 *   through the same `confinedEnv` the harness builds for a tool call. There is no
 *   escalation field: an unattended run cannot ask for a wider mode.
 * - the data directory stays refused, and any path the environment creates outside the
 *   workspace joins the host's cleanup set, exactly as a tool call's temp paths do.
 *
 * The result is total: a sandbox that cannot confine, a spawn failure, a denial and a
 * timeout are typed failures, so the driver never mistakes a non-run for a pass.
 */

export interface GoalGateHost {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly hostSettings: HostSettingsStore;
  readonly sandboxProvider: SandboxProvider;
  /** The real data directory; the gate's environment refuses it as a root. */
  readonly dataDir: string;
  /** Paths the gate's confinement creates outside the workspace; removed at close. */
  readonly tempPaths: Set<string>;
}

/** Build the one gate runner this host process carries. */
export function createGoalGateRunner(host: GoalGateHost): GoalGateRunner {
  return {
    async run(request): Promise<GoalGateResult> {
      const id = request.conversationId;
      const settings = host.hostSettings.current();
      let preset;
      try {
        const stored = await readPermission(host.runtime, id, host.context);
        preset = stored?.preset ?? settings.general.defaultPermission;
      } catch {
        // A failed document read never lets the gate run under a guessed permission.
        return failed("refused", null, "the session permission could not be read");
      }
      if (preset !== "auto") {
        return failed(
          "refused",
          null,
          `the session permission preset is "${preset}"; an unattended gate needs "auto"`,
        );
      }
      const cwd =
        (await readWorkingDirectory(host.runtime, id, host.context)) ??
        (await boundRoot(host.runtime, id, host.context));
      if (cwd === undefined) {
        return failed("refused", null, "the session has no workspace root");
      }
      const policy = {
        mode: settings.sandbox.defaultMode,
        workspaceRoot: cwd,
        additionalWritableRoots: settings.sandbox.additionalWritableRoots,
      };
      const env = confinedEnv(cwd, {
        deny: [host.dataDir],
        onTempPath: (path) => host.tempPaths.add(path),
        sandbox: { provider: host.sandboxProvider, policy },
      });
      if (!isSandboxAwareEnv(env)) {
        // A composed provider with an environment that cannot confine would fake the
        // boundary; the gate fails closed instead of running unconfined.
        return failed("runner-failed", null, "the execution environment is not sandbox-aware");
      }
      const scope = env.sandboxScope(policy);
      const output = tailBuffer(request.outputMaxBytes);
      let result;
      try {
        result = await scope.env.exec(
          ["bash", "-c", request.command],
          {
            cwd,
            timeout: request.timeoutMs,
            window: {
              maxBytes: request.outputMaxBytes,
              maxLines: 200,
              minIntervalMs: 50,
              bytesPerSecond: 0,
            },
            onOutput: (text) => output.push(text),
          },
          host.context,
        );
      } catch (error: unknown) {
        return failed(
          "runner-failed",
          null,
          errorMessage(error, error instanceof Error ? "" : undefined),
        );
      }
      if (!result.ok) {
        const code = result.error.code === "timeout" ? "timeout" : "runner-failed";
        return failed(code, null, `${result.error.code}: ${result.error.message}`);
      }
      const facts = scope.facts();
      if (facts?.runnerFailed === true) {
        return failed("runner-failed", null, facts.detail ?? "the sandbox runner failed");
      }
      if (facts?.denied === true) {
        return failed("refused", null, "the sandbox denied the gate's file access");
      }
      if (result.value.exitCode === 0) return { status: "passed" };
      return failed("exit", result.value.exitCode, output.text());
    },
  };
}

function failed(
  code: Extract<GoalGateResult, { status: "failed" }>["code"],
  exitCode: number | null,
  output: string,
): GoalGateResult {
  return { status: "failed", code, exitCode, output };
}

/** The last `maxBytes` of the combined output, kept UTF-8 safe. */
function tailBuffer(maxBytes: number): { push(text: string): void; text(): string } {
  let kept = Buffer.alloc(0);
  return {
    push(text: string): void {
      kept = Buffer.concat([kept, Buffer.from(text, "utf8")]);
      if (kept.length > maxBytes) kept = kept.subarray(kept.length - maxBytes);
    },
    text(): string {
      const text = kept.toString("utf8");
      // A cut multi-byte sequence leaves one replacement character at the head.
      return text.startsWith("\uFFFD") ? text.slice(1) : text;
    },
  };
}
