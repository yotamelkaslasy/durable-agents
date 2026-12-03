import { describe, expect, it } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import {
  commandFromTool,
  descriptionFromArguments,
  descriptionFromTool,
  failedExitLabel,
  firstCommandLine,
} from "./tool-call-part.js";
import type { ShellOutput } from "./tool-call-part.js";

/**
 * The shell row's three readings, retyped onto this host's one source field: `ToolCallView.input`
 * is the arguments JSON, so every case here is a JSON string, never a TanStack-AI part.
 *
 * The pair matters together: `commandFromTool` keeps the **full** command (the row's title and
 * the terminal card's head show it verbatim), while `firstCommandLine` is only the collapsed
 * summary's one-line fallback, and `descriptionFromTool` is the model's short label the host's
 * command tools put on the job roster (`packages/host-jobs/src/tracking.ts:258-339`) and the
 * Run Code row reads from `codemode` (`packages/host-tools/src/codemode-description.ts`).
 */

const call = (input: string): Pick<ToolCallView, "input"> => ({ input });

describe("commandFromTool", () => {
  it("reads the command out of the arguments JSON", () => {
    expect(commandFromTool(call(JSON.stringify({ command: "pnpm build" })))).toBe("pnpm build");
  });

  it("keeps a multi-line command whole: the full text stays available", () => {
    const command = "cd packages/client-chat\npnpm test";
    expect(commandFromTool(call(JSON.stringify({ command })))).toBe(command);
    // The collapsed summary takes only the first line; the command itself is not shortened.
    expect(firstCommandLine(command)).toBe("cd packages/client-chat");
  });

  it("is absent when the arguments carry no command", () => {
    expect(commandFromTool(call(JSON.stringify({ run_in_background: true })))).toBeNull();
    expect(commandFromTool(call(JSON.stringify({ command: "   " })))).toBeNull();
    expect(commandFromTool(call(JSON.stringify({ command: 42 })))).toBeNull();
  });

  it("never reads leaked tool markup as a command", () => {
    expect(commandFromTool(call("<tool_call>"))).toBeNull();
  });
});

describe("descriptionFromTool", () => {
  it("reads the model's short label beside the command", () => {
    expect(
      descriptionFromTool(
        call(JSON.stringify({ command: "pnpm build", description: "Build the workspace" })),
      ),
    ).toBe("Build the workspace");
  });

  it("is absent when the call carries no description", () => {
    expect(descriptionFromTool(call(JSON.stringify({ command: "pnpm build" })))).toBeNull();
  });

  it("treats empty and whitespace-only labels as absent, never a blank summary", () => {
    expect(descriptionFromTool(call(JSON.stringify({ description: "" })))).toBeNull();
    expect(descriptionFromTool(call(JSON.stringify({ description: "  \n " })))).toBeNull();
  });

  it("ignores a non-string description", () => {
    expect(descriptionFromTool(call(JSON.stringify({ description: 7 })))).toBeNull();
    expect(descriptionFromTool(call(JSON.stringify({ description: null })))).toBeNull();
  });

  it("is absent from malformed arguments rather than echoed as a label", () => {
    expect(descriptionFromTool(call("not json"))).toBeNull();
    expect(descriptionFromTool(call(""))).toBeNull();
  });
});

describe("descriptionFromArguments", () => {
  it("reads an already-parsed arguments object", () => {
    expect(descriptionFromArguments({ code: "return 1", description: "Compute one" })).toBe(
      "Compute one",
    );
  });

  it("returns the whole label; the row takes its first line", () => {
    expect(descriptionFromArguments({ description: "Read the header\nThen the body" })).toBe(
      "Read the header\nThen the body",
    );
  });

  it("is absent for a blank label or a value that is not an object", () => {
    expect(descriptionFromArguments({ description: "  " })).toBeNull();
    expect(descriptionFromArguments({ description: 7 })).toBeNull();
    expect(descriptionFromArguments(null)).toBeNull();
    expect(descriptionFromArguments(["description"])).toBeNull();
  });
});

describe("firstCommandLine", () => {
  it("is absent for a missing or blank command", () => {
    expect(firstCommandLine(null)).toBeNull();
    expect(firstCommandLine(undefined)).toBeNull();
    expect(firstCommandLine("")).toBeNull();
    expect(firstCommandLine("  \n\t\n ")).toBeNull();
  });

  it("skips leading blank lines and trims the first non-empty one", () => {
    expect(firstCommandLine("\n \n  pnpm build\npnpm test")).toBe("pnpm build");
    expect(firstCommandLine("  ls -la  ")).toBe("ls -la");
  });
});

describe("failedExitLabel", () => {
  const shell = (overrides: Partial<ShellOutput>): ShellOutput => ({
    exitCode: 1,
    stdout: "",
    stderr: "",
    timedOut: false,
    truncated: false,
    ...overrides,
  });

  it("states any settled non-zero code, including the host's -1", () => {
    expect(failedExitLabel(shell({ exitCode: 2 }))).toBe("Exit 2");
    expect(failedExitLabel(shell({ exitCode: -1 }))).toBe("Exit -1");
  });

  it("is silent for absent, clean, timed-out, denied/cancelled/stopped, or unrecorded results", () => {
    expect(failedExitLabel(null)).toBeNull();
    expect(failedExitLabel(shell({ exitCode: 0 }))).toBeNull();
    expect(failedExitLabel(shell({ exitCode: 1, timedOut: true }))).toBeNull();
    expect(failedExitLabel(shell({ exitCode: 1, outcome: "denied" }))).toBeNull();
    expect(failedExitLabel(shell({ exitCode: 1, outcome: "cancelled" }))).toBeNull();
    expect(failedExitLabel(shell({ exitCode: 1, stopped: true }))).toBeNull();
    // A null code with neither a signal nor a blank one is never an invented label.
    expect(failedExitLabel(shell({ exitCode: null }))).toBeNull();
    expect(failedExitLabel(shell({ exitCode: null, signal: "" }))).toBeNull();
  });

  it("states a terminating signal when the process recorded no exit code", () => {
    expect(failedExitLabel(shell({ exitCode: null, signal: "SIGTERM" }))).toBe("Signal SIGTERM");
  });

  it("keeps a recorded code ahead of a signal, and every silence rule ahead of both", () => {
    // The reference's order: a recorded code is the exit, even when the shell also
    // reported the signal that produced it.
    expect(failedExitLabel(shell({ exitCode: 137, signal: "SIGKILL" }))).toBe("Exit 137");
    expect(
      failedExitLabel(shell({ exitCode: null, signal: "SIGTERM", timedOut: true })),
    ).toBeNull();
    expect(
      failedExitLabel(shell({ exitCode: null, signal: "SIGTERM", outcome: "denied" })),
    ).toBeNull();
    expect(
      failedExitLabel(shell({ exitCode: null, signal: "SIGTERM", outcome: "cancelled" })),
    ).toBeNull();
    expect(failedExitLabel(shell({ exitCode: null, signal: "SIGTERM", stopped: true }))).toBeNull();
  });
});
