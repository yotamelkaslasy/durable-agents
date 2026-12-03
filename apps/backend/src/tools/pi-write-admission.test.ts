import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  fauxAssistantMessage,
  fauxToolCall,
  type AssistantMessage,
  type FauxContentBlock,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  createRegistry,
  defineExtension,
  Harness,
  MemoryStorage,
  type Conversation,
  type Extension,
  type JsonObject,
  type Submission,
  type SubmissionDraft,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import { confinedEnv } from "@durable-agents/host-workspace";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "../testing/mock-models.js";

/**
 * PHASE 0 GATE — Pi 1.4.0 write-admission semantics, measured on a real Harness
 * (MemoryStorage, the scripted local provider, the real coding `read` tool), not read
 * from the source alone.
 *
 * The stale claim this repro exists to refute came from a now-removed runtime-context
 * Agent Note: it said an idle, non-display-only write submission "starts a model run".
 * At @earendil-works/pi-durable 1.4.0 it does not: only `type:"input"` starts a run.
 *
 * What this file proves, and therefore what the host may rely on:
 * 1. Idle: `conversation.submit({type:"write", requestId, entry:{kind,model,data}})`
 *    appends its entry and settles `done` without starting a run (no live task, no
 *    model request). The entry is model-visible to the next request, in placement order.
 *    The same requestId is idempotent: a retry returns the existing submission and
 *    appends nothing.
 * 2. Busy, inside a successful tool wrapper: the same write is admitted without
 *    deadlocking, sits `queued` with no entry (it does NOT append mid-run), and is
 *    placed at the tool round's postTools boundary before the next generation's request:
 *    after the previous assistant answer and its tool results.
 * 3. Ordering: at that boundary every queued write is placed before queued user items
 *    (here a `whenBusy:"steer"` input), so a queued context write precedes the queued
 *    user message in the next request.
 */

interface CapturedMessage {
  readonly role: string;
  readonly text: string;
}

interface CapturedRequest {
  readonly messages: readonly CapturedMessage[];
}

/** The text blocks of one model message, joined; tool calls are named. */
function capturedMessage(message: TranscriptContext["messages"][number]): CapturedMessage {
  const content = message.content;
  if (typeof content === "string") return { role: message.role, text: content };
  const text = content
    .flatMap((block) => {
      if (block.type === "text") return [block.text];
      if (block.type === "toolCall") return [`[toolCall ${block.name}]`];
      return [];
    })
    .join("");
  return { role: message.role, text };
}

function captureRequest(context: TranscriptContext | undefined): CapturedRequest {
  const messages = context?.messages ?? [];
  return { messages: messages.map((message) => capturedMessage(message)) };
}

function textIndexOf(request: CapturedRequest, needle: string): number {
  return request.messages.findIndex((message) => message.text.includes(needle));
}

function textOfResult(result: ToolExecutionResult): string {
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

interface AdmissionProbe {
  /** Invoked after the wrapped `read` tool returns; the reproduction's touch seam. */
  afterToolExecute?: (
    toolName: string,
    result: ToolExecutionResult,
    api: ToolExecutionApi,
  ) => Promise<void>;
}

interface AdmissionHarness {
  readonly harness: Awaited<ReturnType<typeof Harness.open>>;
  readonly conversation: Conversation;
  readonly requests: CapturedRequest[];
  readonly probe: AdmissionProbe;
  readonly workspace: string;
  /** The next model request's scripted answer; the default is a plain final text. */
  script(steps: readonly ScriptStep[]): void;
  close(): Promise<void>;
}

type ScriptStep =
  | string
  | readonly FauxContentBlock[]
  | AssistantMessage
  | (() => string | readonly FauxContentBlock[] | AssistantMessage);

interface ScriptState {
  steps: ScriptStep[];
}

async function temporaryWorkspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-pi-admission-"));
}

function probeExtension(probe: AdmissionProbe): Extension {
  return defineExtension({
    name: "pi-admission-probe",
    wraps: [
      {
        kind: "tool",
        tool: "read",
        wrap: (target: ToolRegistration): ToolRegistration => ({
          ...target,
          async execute(args, api, context) {
            const result = await target.execute(args, api, context);
            if (result.kind !== undefined) return result;
            if (probe.afterToolExecute !== undefined) {
              await probe.afterToolExecute(target.name, result, api);
            }
            return result;
          },
        }),
      },
    ],
  });
}

async function openAdmissionHarness(): Promise<AdmissionHarness> {
  const workspace = await temporaryWorkspace();
  const registry = createRegistry();
  registry.install(createCodingTools());
  const probe: AdmissionProbe = {};
  registry.install(probeExtension(probe));
  const requests: CapturedRequest[] = [];
  const script: ScriptState = { steps: [] };
  const models = createMockModels({
    reply: (_prompt, context) => {
      requests.push(captureRequest(context));
      const next = script.steps.shift() ?? "ok";
      return typeof next === "function" ? next() : next;
    },
  });
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models: models.models,
      registry,
      env: (target) => confinedEnv(target.cwd ?? process.cwd()),
    },
    BACKGROUND_CONTEXT,
  );
  harness.resume();
  const conversation = await harness.root(BACKGROUND_CONTEXT, {
    agent: {
      model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID },
      cwd: workspace,
    },
  });
  return {
    harness,
    conversation,
    requests,
    probe,
    workspace,
    script(steps) {
      script.steps = [...steps];
    },
    async close() {
      await harness.close(BACKGROUND_CONTEXT);
      await rm(workspace, { recursive: true, force: true });
    },
  };
}

/** The write draft the tests submit. Named, not derived: `Parameters<Conversation["submit"]>`
 * resolves the 1.5.0 transaction overload `submit(tx, draft)` and yields `Tx`, not the draft. */
function contextWrite(text: string, requestId: string): SubmissionDraft {
  return {
    type: "write",
    requestId,
    entry: {
      kind: "da.context",
      model: [{ role: "user", content: text, timestamp: 1 }],
      data: { source: "test", producer: "pi-admission", timestamp: 1 },
    },
  };
}

test(
  "idle model-visible write appends its entry and settles done without starting a run",
  { timeout: 20_000 },
  async () => {
    const opened = await openAdmissionHarness();
    try {
      const { harness, conversation, requests } = opened;
      const before = await conversation.context(BACKGROUND_CONTEXT);
      const submission = await conversation.submit(
        contextWrite("IDLE WRITE", "idle-write-1"),
        BACKGROUND_CONTEXT,
      );
      // Settles without a run: the settlement is available immediately.
      const settled = await submission.wait(BACKGROUND_CONTEXT);
      assert.equal(settled.status, "done");
      assert.equal(settled.type, "write");
      assert.notEqual(settled.entry, undefined);
      // The write is durably model-visible in the active transcript.
      const view = await conversation.context(BACKGROUND_CONTEXT);
      const entry = view.entries.find((candidate) => candidate.id === settled.entry);
      assert.notEqual(entry, undefined);
      assert.equal(entry?.kind, "da.context");
      assert.equal(view.entries.length, before.entries.length + 1);
      // No run: no model request, no live task.
      assert.equal(requests.length, 0);
      const inspection = await harness.inspect(BACKGROUND_CONTEXT);
      assert.deepEqual(inspection.tasks, []);
      assert.deepEqual(inspection.submissions, []);
      // Idempotent requestId: a retry returns the same submission and appends nothing.
      const retried = await conversation.submit(
        contextWrite("IDLE WRITE", "idle-write-1"),
        BACKGROUND_CONTEXT,
      );
      assert.equal(retried.id, submission.id);
      const afterRetry = await conversation.context(BACKGROUND_CONTEXT);
      assert.equal(afterRetry.entries.length, view.entries.length);
      assert.equal(requests.length, 0);
      // The next request reads the idle write before the user prompt: placement order.
      const input = await conversation.submit(
        { type: "input", content: "FIRST PROMPT", requestId: "first-input" },
        BACKGROUND_CONTEXT,
      );
      const answered = await input.wait(BACKGROUND_CONTEXT);
      assert.equal(answered.status, "done");
      assert.equal(requests.length, 1);
      const first = requests[0];
      assert.ok(first !== undefined, "the input started one model request");
      const writeAt = textIndexOf(first, "IDLE WRITE");
      const promptAt = textIndexOf(first, "FIRST PROMPT");
      assert.ok(writeAt >= 0, "the idle write reaches the next request");
      assert.ok(promptAt > writeAt, "the idle write is placed before the user prompt");
    } finally {
      await opened.close();
    }
  },
);

test(
  "busy write admitted inside a successful tool wrapper queues, lands at the tool boundary before the next request, after the assistant answer",
  { timeout: 30_000 },
  async () => {
    const opened = await openAdmissionHarness();
    try {
      const { conversation, probe, workspace } = opened;
      await writeFile(join(workspace, "note.txt"), "note body\n", "utf8");
      opened.script([
        fauxAssistantMessage(
          [fauxToolCall("read", { path: "note.txt" } as JsonObject, { id: "read-1" })],
          { stopReason: "toolUse" },
        ),
        "FINAL ANSWER",
      ]);
      let writeSubmission: Submission | undefined;
      let steerSubmission: Submission | undefined;
      let writeStatusWhenAdmitted: string | undefined;
      let steerStatusWhenAdmitted: string | undefined;
      let writeEntryWhenAdmitted: unknown;
      let entriesWhenAdmitted: number | undefined;
      probe.afterToolExecute = async (toolName, result) => {
        if (toolName !== "read" || result.isError === true) return;
        assert.match(textOfResult(result), /note body/);
        const view = await conversation.context(BACKGROUND_CONTEXT);
        writeSubmission = await conversation.submit(
          contextWrite("TOUCH WRITE", "touch-write-1"),
          BACKGROUND_CONTEXT,
        );
        const writeRecord = await writeSubmission.status(BACKGROUND_CONTEXT);
        writeStatusWhenAdmitted = writeRecord.status;
        writeEntryWhenAdmitted = writeRecord.entry;
        const afterWrite = await conversation.context(BACKGROUND_CONTEXT);
        entriesWhenAdmitted = afterWrite.entries.length - view.entries.length;
        steerSubmission = await conversation.submit(
          {
            type: "input",
            content: "QUEUED STEER",
            requestId: "queued-steer-1",
            whenBusy: "steer",
          },
          BACKGROUND_CONTEXT,
        );
        steerStatusWhenAdmitted = (await steerSubmission.status(BACKGROUND_CONTEXT)).status;
      };
      const run = await conversation.submit(
        { type: "input", content: "GO PROMPT", requestId: "go-input" },
        BACKGROUND_CONTEXT,
      );
      const settled = await run.wait(BACKGROUND_CONTEXT);
      assert.equal(settled.status, "done");
      // The write was queued while the run was live, appended nothing mid-run, and
      // settled done when the tool round's postTools boundary placed it.
      assert.equal(writeStatusWhenAdmitted, "queued");
      assert.equal(writeEntryWhenAdmitted, undefined);
      assert.equal(entriesWhenAdmitted, 0, "a queued write does not append while busy");
      const queuedWrite = writeSubmission;
      assert.ok(queuedWrite !== undefined, "the wrapper admitted the write");
      const placedWrite = await queuedWrite.wait(BACKGROUND_CONTEXT);
      assert.equal(placedWrite.status, "done");
      assert.notEqual(placedWrite.entry, undefined);
      assert.equal(steerStatusWhenAdmitted, "queued");
      const queuedSteer = steerSubmission;
      assert.ok(queuedSteer !== undefined, "the wrapper admitted the steer");
      assert.equal((await queuedSteer.status(BACKGROUND_CONTEXT)).status, "done");
      // Two requests: the tool-calling request, then the request after the boundary.
      assert.equal(opened.requests.length, 2);
      const [toolRequest, nextRequest] = opened.requests;
      assert.ok(toolRequest !== undefined && nextRequest !== undefined);
      assert.equal(textIndexOf(toolRequest, "TOUCH WRITE"), -1);
      assert.equal(textIndexOf(toolRequest, "GO PROMPT") >= 0, true);
      const assistantAt = nextRequest.messages.findIndex(
        (message) => message.role === "assistant" && message.text.includes("[toolCall read]"),
      );
      const toolResultAt = nextRequest.messages.findIndex(
        (message) => message.role === "toolResult",
      );
      const writeAt = textIndexOf(nextRequest, "TOUCH WRITE");
      const steerAt = textIndexOf(nextRequest, "QUEUED STEER");
      assert.ok(assistantAt >= 0, "the previous assistant answer is still in the request");
      assert.ok(toolResultAt > assistantAt, "the tool result follows the assistant answer");
      assert.ok(
        writeAt > toolResultAt,
        "the queued write lands after the assistant answer and result",
      );
      assert.ok(steerAt > writeAt, "queued writes are placed before queued user items");
      // Durable order agrees with the request order. Entry ids are appended in order for
      // one conversation, so the write's id is greater than the tool result's.
      const view = await conversation.context(BACKGROUND_CONTEXT);
      const resultEntry = view.entries.find((entry) => entry.kind === "pi.tool-result");
      const writeEntry = view.entries.find((entry) => entry.id === placedWrite.entry);
      assert.ok(resultEntry !== undefined, "the tool result is committed");
      assert.ok(writeEntry !== undefined, "the placed write is committed");
      assert.ok(
        writeEntry.id > resultEntry.id,
        "the queued write entry is committed after the tool result",
      );
    } finally {
      await opened.close();
    }
  },
);
