import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import {
  TerminalSessionService,
  type TerminalBackend,
  type TerminalBackendSession,
  type TerminalReadRequest,
  type TerminalReadResult,
  type TerminalSendOperation,
  type TerminalSendRead,
  type TerminalSendRequest,
  type TerminalSendResult,
  type TerminalSessionStatus,
  type TerminalSignal,
  type TerminalSignalResult,
} from "@durable-agents/host-terminal";
import {
  TOOL_RESULT_INLINE_MAX_BYTES,
  createArtifactStore,
  createTerminalTools,
  withBoundedResults,
} from "./index.js";
import type { TerminalReadDetails } from "./terminal-render.js";

/**
 * The two caps the terminal tools sit between:
 * - `maxResultBytes` (256 KiB by default) bounds one complete model-facing terminal result in the
 *   renderer (upstream's `finalizeContent`).
 * - The tool-result boundary (24 KB inline) then bounds what actually enters the transcript and
 *   spills the complete text to an artifact — the same boundary every other tool crosses.
 */

const encoder = new TextEncoder();

function bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

class SettledSend implements TerminalSendOperation {
  readonly done: Promise<TerminalSendResult>;

  constructor(result: TerminalSendResult) {
    this.done = Promise.resolve(result);
  }

  consumeOutput(): TerminalSendRead {
    return { delta: "", truncated: false };
  }

  cancel(): boolean {
    return false;
  }
}

class FakeSession implements TerminalBackendSession {
  motd = "welcome";
  pid = 1;
  statusValue: TerminalSessionStatus = { kind: "running" };
  readResult: TerminalReadResult = {
    text: "retained",
    totalLines: 1,
    lineBegin: 0,
    lineEnd: 1,
    truncated: false,
  };
  sendResult: TerminalSendResult = {
    viewport: "out",
    waitReason: "stdin_read",
    sessionStatus: { kind: "running" },
    truncated: false,
  };

  startSend(_request: TerminalSendRequest): TerminalSendOperation {
    return new SettledSend(this.sendResult);
  }

  read(request: TerminalReadRequest): TerminalReadResult {
    void request;
    return this.readResult;
  }

  async signal(_signal: TerminalSignal): Promise<TerminalSignalResult> {
    return { delivered: true, targetPgid: 1 };
  }

  status(): TerminalSessionStatus {
    return this.statusValue;
  }

  async close(): Promise<void> {}
}

/** The real service over a one-session fake backend; the test owns the session. */
function harness(maxResultBytes?: number): {
  readonly tools: readonly ToolRegistration[];
  readonly session: FakeSession;
} {
  const session = new FakeSession();
  const backend: TerminalBackend = {
    type: "shell",
    async spawn() {
      return session;
    },
  };
  const service = new TerminalSessionService();
  service.registerBackend(backend);
  return {
    tools: createTerminalTools({
      terminals: service,
      ...(maxResultBytes === undefined ? {} : { maxResultBytes }),
    }),
    session,
  };
}

function tool(tools: readonly ToolRegistration[], name: string): ToolRegistration {
  const found = tools.find((registration) => registration.name === name);
  assert.ok(found, `the ${name} tool is registered`);
  return found;
}

function api(callId = "call-1"): ToolExecutionApi {
  return { conversationId: 7, callId, env: { cwd: "/ws" } } as unknown as ToolExecutionApi;
}

function text(result: { output?: readonly { type: string; text?: string }[] }): string {
  return result.output?.[0]?.text ?? "";
}

test("maxResultBytes caps the model text but never the canonical details", async () => {
  const { tools, session } = harness(64);
  const open = await tool(tools, "terminal_open").execute({ type: "shell" }, api(), {} as never);
  assert.equal(open.isError, undefined);
  session.readResult = {
    text: "r".repeat(500),
    totalLines: 500,
    lineBegin: 0,
    lineEnd: 500,
    truncated: false,
  };
  const read = await tool(tools, "terminal_read").execute(
    { sessionId: "pty-1" },
    api(),
    {} as never,
  );
  assert.ok(bytes(text(read)) <= 64);
  assert.ok(text(read).endsWith("[output truncated]"));
  // The committed canonical value is uncapped: the page is the fact, the text is a rendering.
  assert.equal((read.details as TerminalReadDetails).text.length, 500);

  session.sendResult = {
    viewport: "v".repeat(500),
    waitReason: "inferred_idle",
    sessionStatus: { kind: "running" },
    truncated: true,
  };
  const send = await tool(tools, "terminal_send").execute(
    { sessionId: "pty-1", text: "sleep 1" },
    api(),
    {} as never,
  );
  assert.ok(bytes(text(send)) <= 64);
});

test("the 24 KB tool-result boundary bounds and spills a large terminal page", async () => {
  const artifactDir = await mkdtemp(join(tmpdir(), "da-terminal-boundary-"));
  const store = createArtifactStore({ root: artifactDir });
  try {
    const { tools, session } = harness();
    await tool(tools, "terminal_open").execute({ type: "shell" }, api(), {} as never);
    const page = "line\n".repeat(20_000);
    session.readResult = {
      text: page,
      totalLines: 20_000,
      lineBegin: 0,
      lineEnd: 20_000,
      truncated: true,
    };
    const toolResultBound = withBoundedResults(tool(tools, "terminal_read"), store);
    const callApi = api("call-boundary");
    const result = await toolResultBound.execute({ sessionId: "pty-1" }, callApi, {} as never);

    const modelText = text(result);
    assert.ok(
      bytes(modelText) <= TOOL_RESULT_INLINE_MAX_BYTES,
      `model text ${bytes(modelText)} bytes exceeds the ${TOOL_RESULT_INLINE_MAX_BYTES}-byte inline cap`,
    );
    assert.match(modelText, /read_tool_output/);

    // The complete page survives in the canonical channel and in the spilled artifact.
    assert.equal((result.structuredOutput as TerminalReadDetails).text, page);
    const details = result.details as TerminalReadDetails;
    assert.ok(bytes(details.text) <= TOOL_RESULT_INLINE_MAX_BYTES);
    const artifactId = /"artifactId":"([a-f0-9]{16})"/.exec(modelText)?.[1];
    assert.ok(artifactId !== undefined, "the bounded text names the spilled artifact");
    const artifact = await store.read({ sessionId: "7", artifactId });
    assert.ok(artifact !== null, "the spilling artifact store read the named artifact");
    assert.equal(artifact.totalBytes >= bytes(page), true);
    assert.ok(artifact.content.length > 0);
    // The spilled text is the complete rendered acknowledgement; its pagination line is the tail.
    const artifactTail = await store.read({
      sessionId: "7",
      artifactId,
      offsetBytes: Math.max(0, artifact.totalBytes - 200),
      limitBytes: 200,
    });
    assert.match(artifactTail?.content ?? "", /\[lines: 0-20000 of 20000\]/);
  } finally {
    await rm(artifactDir, { recursive: true, force: true });
  }
});
