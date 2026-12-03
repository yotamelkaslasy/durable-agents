import { describe, expect, it } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import {
  resolvedOf,
  toolCallFailureMessage,
  useToolCallPresentation,
} from "./use-tool-call-presentation.ts";

/**
 * The presentation hook and its two helpers, ported from the reference's
 * `hooks/use-tool-call-presentation.test.ts`. The retype is the named adaptation: the
 * reference derives from a TanStack-AI part and a classified failure *kind*; here the host
 * answers those questions, so `resolved`/`status`/`isFailed` read `ToolCallView` fields and the
 * message helper takes the parsed shell instead of a part.
 */

function tool(partial: Partial<ToolCallView> & Pick<ToolCallView, "name">): ToolCallView {
  return { id: `${partial.name}-1`, rowState: "running", input: "{}", ...partial };
}

describe("resolvedOf", () => {
  it("prefers the host's structured details over the result text", () => {
    expect(resolvedOf(tool({ name: "bash", details: { exitCode: 0 }, output: "text" }))).toEqual({
      exitCode: 0,
    });
  });

  it("parses the result text when the host recorded no details", () => {
    expect(resolvedOf(tool({ name: "read", output: '{"a":1}' }))).toEqual({ a: 1 });
  });

  it("keeps non-JSON text as text, and an empty result as nothing", () => {
    expect(resolvedOf(tool({ name: "bash", output: "plain text" }))).toBe("plain text");
    expect(resolvedOf(tool({ name: "bash", output: "   " }))).toBeUndefined();
    expect(resolvedOf(tool({ name: "bash" }))).toBeUndefined();
  });

  it("keeps a JSON value that parses to something outside the contract's shape as text", () => {
    // `JsonValue` has no `undefined` member, so a parse that lands outside it is not asserted.
    expect(resolvedOf(tool({ name: "bash", output: "not json at all" }))).toBe("not json at all");
  });
});

describe("toolCallFailureMessage", () => {
  it("reconstructs the reference's own failure text: the shell's error field", () => {
    // The reference's `toolCallError` is `shell.error ?? stderr.trim() ?? "Exited with code N"`,
    // and its dedupe test is an equality against the raw `stderr` (or its trim). A distinct
    // error field survives; trailing whitespace on the stderr is what the raw comparison sees.
    expect(
      toolCallFailureMessage({
        exitCode: 1,
        stdout: "",
        stderr: "boom",
        error: "boom!",
        timedOut: false,
        truncated: false,
      }),
    ).toBe("boom!");
  });

  it("suppresses the message when it equals the shell stderr, which Out already shows", () => {
    expect(
      toolCallFailureMessage({
        exitCode: 1,
        stdout: "",
        stderr: "boom",
        timedOut: false,
        truncated: false,
      }),
    ).toBeNull();
    // The same text with surrounding whitespace is the reference's `stderr.trim()` equality too.
    expect(
      toolCallFailureMessage({
        exitCode: 1,
        stdout: "",
        stderr: "  boom  ",
        timedOut: false,
        truncated: false,
      }),
    ).toBeNull();
  });

  it("keeps a distinct error even when stderr exists", () => {
    expect(
      toolCallFailureMessage({
        exitCode: 1,
        stdout: "",
        stderr: "other",
        error: "boom",
        timedOut: false,
        truncated: false,
      }),
    ).toBe("boom");
  });

  it("leaves the exit code to the collapsed capsule when no distinct sentence exists", () => {
    // The code is a capsule on the row (`failedExitLabel`); restating it below the card
    // is the duplicate the reference's synthesized fallback used to create.
    expect(
      toolCallFailureMessage({
        exitCode: 2,
        stdout: "",
        stderr: "",
        timedOut: false,
        truncated: false,
      }),
    ).toBeNull();
  });

  it("returns nothing for a clean exit and for an absent shell", () => {
    expect(
      toolCallFailureMessage({
        exitCode: 0,
        stdout: "ok",
        stderr: "",
        timedOut: false,
        truncated: false,
      }),
    ).toBeNull();
    expect(toolCallFailureMessage(null)).toBeNull();
  });

  it("states a timed-out run's own message", () => {
    expect(
      toolCallFailureMessage({
        exitCode: null,
        stdout: "",
        stderr: "",
        error: "Command timed out",
        timedOut: true,
        truncated: false,
      }),
    ).toBe("Command timed out");
  });
});

describe("useToolCallPresentation", () => {
  it("reads the host's four fields and maps the status through the tone table", () => {
    const value = useToolCallPresentation(tool({ name: "read", rowState: "ok", output: "text" }));

    expect(value.resolved).toBe("text");
    expect(value.status).toEqual({ label: "Done", tone: "success" });
    expect(value.isFailed).toBe(false);
    expect(value.errorText).toBeNull();
  });

  it("states a diagnostic as the failure sentence, and the result text when there is none", () => {
    const withDiagnostic = useToolCallPresentation(
      tool({
        name: "bash",
        rowState: "error",
        output: "raw",
        diagnostics: [{ severity: "error", message: "exit_code: 2" }],
      }),
    );
    expect(withDiagnostic.errorText).toBe("exit_code: 2");
    expect(withDiagnostic.isFailed).toBe(true);

    const plain = useToolCallPresentation(tool({ name: "bash", rowState: "error", output: "raw" }));
    expect(plain.errorText).toBe("raw");
  });

  it("is neutral for a Stop and a denial, which are not engine failures", () => {
    const stopped = useToolCallPresentation(
      tool({ name: "bash", rowState: "stopped", outcome: "cancelled", output: "x" }),
    );
    expect(stopped.isFailed).toBe(false);
    expect(stopped.status).toEqual({ label: "Stopped", tone: "neutral" });

    const denied = useToolCallPresentation(
      tool({ name: "bash", rowState: "stopped", outcome: "denied" }),
    );
    expect(denied.isFailed).toBe(false);
    expect(denied.status).toEqual({ label: "Denied", tone: "neutral" });
  });

  it("keeps the result text available apart from the failure sentence", () => {
    const value = useToolCallPresentation(
      tool({ name: "bash", rowState: "error", output: "the whole result" }),
    );
    expect(value.outputText).toBe("the whole result");
    expect(value.errorText).toBe("the whole result");
  });
});
