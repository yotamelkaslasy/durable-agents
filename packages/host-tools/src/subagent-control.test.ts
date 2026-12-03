import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SubagentError,
  type Subagents,
  type SubagentRow,
  type SubagentWaitResult,
} from "@durable-agents/host-subagent";
import type { ToolExecutionApi, ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";
import { type TObject } from "typebox";
import { Value } from "typebox/value";
import {
  createSubagentControlTools,
  type InterruptAgentValue,
  type SendMessageValue,
  type SubagentControlTools,
  type SubagentListEntry,
  type SubagentWaitValue,
} from "./subagent-control.js";
import type { ToolContext } from "./types.js";

/** The numeric conversation id every fake api reports; the manager receives it as a string. */
const CONVERSATION_ID = 4;

type SendCall = {
  readonly fromConversationId: string;
  readonly toAgentId: string;
  readonly message: string;
};

type InterruptCall = {
  readonly callerConversationId: string;
  readonly targetAgentId: string;
  readonly reason?: string;
};

type ListCall = {
  readonly callerConversationId: string;
};

type WaitCall = {
  readonly callerConversationId: string;
  readonly agentId: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
};

type FakeSubagentsOptions = {
  readonly root?: SubagentRow;
  readonly rows?: readonly SubagentRow[];
  readonly messageId?: string;
  readonly failure?: Error;
  readonly waitResult?: SubagentWaitResult;
};

/** The manager slice the control tools call, plus the calls each method received. */
function fakeSubagents(options: FakeSubagentsOptions = {}): {
  readonly subagents: Subagents;
  readonly sends: SendCall[];
  readonly interrupts: InterruptCall[];
  readonly lists: ListCall[];
  readonly waits: WaitCall[];
} {
  const sends: SendCall[] = [];
  const interrupts: InterruptCall[] = [];
  const lists: ListCall[] = [];
  const waits: WaitCall[] = [];
  const subagents: Subagents = {
    async startActivation() {
      throw new Error("the control tools never start an activation");
    },
    async sendMessage(input) {
      sends.push(input);
      if (options.failure !== undefined) throw options.failure;
      return { messageId: options.messageId ?? "msg-1", delivery: "admitted" };
    },
    async interrupt(input) {
      interrupts.push(input);
      if (options.failure !== undefined) throw options.failure;
      return "accepted";
    },
    async waitFor(input) {
      waits.push(input);
      if (options.failure !== undefined) throw options.failure;
      return options.waitResult ?? settledWait();
    },
    async listAgentTree(input) {
      lists.push(input);
      if (options.failure !== undefined) throw options.failure;
      return { root: options.root ?? rootRow(), rows: options.rows ?? [] };
    },
    async dispose() {},
  };
  return { subagents, sends, interrupts, lists, waits };
}

/** The settled wait result the fake manager returns unless a test overrides it. */
function settledWait(overrides: Partial<SubagentWaitResult> = {}): SubagentWaitResult {
  return {
    id: "child-1",
    label: "research",
    name: "agent-1",
    status: "settled",
    timedOut: false,
    stopReason: "completed",
    output: "Found the bug.",
    ...overrides,
  };
}

/** The slice of `ToolExecutionApi` the control tools read: the calling conversation id. */
function toolApi(): ToolExecutionApi {
  return {
    conversationId: CONVERSATION_ID,
    callId: "call-1",
    taskId: "task-1",
    env: undefined,
  } as unknown as ToolExecutionApi;
}

/** The invocation context: no control tool reads cancellation. */
const CONTEXT = {} as unknown as ToolContext;

/** The model-visible text of one result. */
function textOf(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** The tree's root row, `lead`, as the manager projects it. */
function rootRow(overrides: Partial<SubagentRow> = {}): SubagentRow {
  return {
    id: "root-1",
    name: "lead",
    path: "",
    label: "root agent",
    depth: 0,
    status: "running",
    mode: "unknown",
    ...overrides,
  };
}

/** One child row as the manager's listing projects it. */
function row(overrides: Partial<SubagentRow> & Pick<SubagentRow, "id">): SubagentRow {
  return {
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    path: overrides.path ?? overrides.name ?? overrides.id,
    label: overrides.label ?? "Child " + overrides.id,
    depth: overrides.depth ?? 1,
    status: overrides.status ?? "running",
    mode: overrides.mode ?? "spawn",
    ...(overrides.detail === undefined ? {} : { detail: overrides.detail }),
    ...(overrides.parentSessionId === undefined
      ? {}
      : { parentSessionId: overrides.parentSessionId }),
  };
}

test("the control tools carry upstream's names, descriptions and parameter copy", () => {
  const { subagents } = fakeSubagents();
  const tools: SubagentControlTools = createSubagentControlTools(subagents);

  assert.equal(tools.sendMessage.name, "send_message");
  assert.equal(tools.interruptAgent.name, "interrupt_agent");
  assert.equal(tools.listAgents.name, "list_agents");
  assert.equal(tools.waitAgent.name, "wait_agent");

  assert.equal(
    tools.sendMessage.description,
    "Send a message to an agent. A working agent receives it at its next step; an idle agent starts a new turn with it. Returns delivery confirmation, not the agent's answer.",
  );
  assert.equal(
    tools.interruptAgent.description,
    "Ask a subagent to stop its current work. This call returns without waiting for it to stop. You can continue a local direct child's conversation later with send_message. External executions stop permanently and cannot receive follow-ups. Subagents it started will keep running. An optional reason is recorded and shown in the child's settlement notice.",
  );
  assert.equal(
    tools.listAgents.description,
    "List your entire subagent tree: the root agent (lead) and every reachable continuable descendant, including yourself. Rows carry path names, descriptions, and status. A descendant's name is its path from the root, such as reviewer/checker. running means it is working; inactive means no turn is executing; neither indicates completion, success or failure. corrupt, unsupported or unavailable means this row's own descriptor could not be read; the row itself is still a member you can address by session id. You will be notified when a subagent finishes; use wait_agent to block until a child settles instead of polling, and send_message to continue the conversation.",
  );
  assert.match(tools.waitAgent.description, /^Wait for a subagent you started to settle/);
  assert.match(tools.waitAgent.description, /never cancels the child/);
  assert.match(tools.waitAgent.description, /unique label among your descendants/);

  const send = tools.sendMessage.parameters as TObject;
  assert.deepEqual(Object.keys(send.properties), ["agent_id", "message"]);
  assert.deepEqual(send.required, ["agent_id", "message"]);
  const sendCopy = send.properties as Record<string, { description?: string }>;
  assert.equal(
    sendCopy["agent_id"]?.description,
    "The session id, root-relative path, unique name, or unique label of your direct continuable child, or of your direct parent when you are a resident continuable child.",
  );
  assert.equal(sendCopy["message"]?.description, "The message to deliver to the agent.");

  const interrupt = tools.interruptAgent.parameters as TObject;
  assert.deepEqual(Object.keys(interrupt.properties), ["agent_id", "reason"]);
  assert.deepEqual(interrupt.required, ["agent_id"]);
  const interruptCopy = interrupt.properties as Record<
    string,
    { description?: string; maxLength?: number }
  >;
  assert.equal(
    interruptCopy["agent_id"]?.description,
    "The session id, root-relative path, unique name, or unique label of an agent created under you: your direct child or a deeper descendant.",
  );
  assert.equal(interruptCopy["reason"]?.maxLength, 200);
  assert.match(
    interruptCopy["reason"]?.description ?? "",
    /recorded and shown in its settlement notice/,
  );

  const list = tools.listAgents.parameters as TObject;
  assert.deepEqual(Object.keys(list.properties), []);
  assert.equal(list.required, undefined);

  const wait = tools.waitAgent.parameters as TObject;
  assert.deepEqual(Object.keys(wait.properties), ["agent_id", "timeout_ms"]);
  assert.deepEqual(wait.required, ["agent_id"]);
  const waitCopy = wait.properties as Record<
    string,
    { description?: string; minimum?: number; maximum?: number }
  >;
  assert.equal(
    waitCopy["agent_id"]?.description,
    "The session id, root-relative path, unique name, or unique label of an agent created under you: your direct child or a deeper descendant.",
  );
  assert.equal(waitCopy["timeout_ms"]?.minimum, 10_000);
  assert.equal(waitCopy["timeout_ms"]?.maximum, 3_600_000);
  assert.match(waitCopy["timeout_ms"]?.description ?? "", /Defaults to 30000/);

  assert.ok(tools.sendMessage.structuredOutputSchema !== undefined);
  assert.ok(tools.interruptAgent.structuredOutputSchema !== undefined);
  assert.ok(tools.listAgents.structuredOutputSchema !== undefined);
  assert.ok(tools.waitAgent.structuredOutputSchema !== undefined);
});

test("send_message delivers from the calling conversation and reports the message id", async () => {
  const { subagents, sends } = fakeSubagents({ messageId: "msg-7" });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.sendMessage.execute(
    { agent_id: "child-9", message: "Please continue with the tests." },
    toolApi(),
    CONTEXT,
  );

  assert.deepEqual(sends, [
    {
      fromConversationId: String(CONVERSATION_ID),
      toAgentId: "child-9",
      message: "Please continue with the tests.",
    },
  ]);
  const value: SendMessageValue = { messageId: "msg-7", delivery: "admitted" };
  assert.equal(result.isError, undefined);
  assert.equal(
    textOf(result),
    "message delivered to agent child-9 (admitted; the settlement reports whether it was read)",
  );
  assert.deepEqual(result.structuredOutput, value);
  assert.deepEqual(result.details, value);
  assert.ok(tools.sendMessage.structuredOutputSchema !== undefined);
  assert.equal(
    Value.Check(tools.sendMessage.structuredOutputSchema, result.structuredOutput),
    true,
  );
});

test("interrupt_agent asks for the stop and reports acceptance, not quiet", async () => {
  const { subagents, interrupts } = fakeSubagents();
  const tools = createSubagentControlTools(subagents);

  const result = await tools.interruptAgent.execute(
    { agent_id: "grandchild-3" },
    toolApi(),
    CONTEXT,
  );

  assert.deepEqual(interrupts, [
    {
      callerConversationId: String(CONVERSATION_ID),
      targetAgentId: "grandchild-3",
    },
  ]);
  const value: InterruptAgentValue = { accepted: true };
  assert.equal(textOf(result), "interrupt requested for agent grandchild-3");
  assert.deepEqual(result.structuredOutput, value);
  assert.deepEqual(result.details, value);
  assert.ok(tools.interruptAgent.structuredOutputSchema !== undefined);
  assert.equal(
    Value.Check(tools.interruptAgent.structuredOutputSchema, result.structuredOutput),
    true,
  );
});

test("interrupt_agent forwards its recorded reason to the manager", async () => {
  const { subagents, interrupts } = fakeSubagents();
  const tools = createSubagentControlTools(subagents);

  const result = await tools.interruptAgent.execute(
    { agent_id: "child-7", reason: "free the slot" },
    toolApi(),
    CONTEXT,
  );

  assert.deepEqual(interrupts, [
    {
      callerConversationId: String(CONVERSATION_ID),
      targetAgentId: "child-7",
      reason: "free the slot",
    },
  ]);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredOutput, { accepted: true });
});

test("wait_agent blocks on the manager and renders the settled child's closing message", async () => {
  const { subagents, waits } = fakeSubagents();
  const tools = createSubagentControlTools(subagents);
  const signal = new AbortController().signal;

  const result = await tools.waitAgent.execute(
    { agent_id: "research", timeout_ms: 45_000 },
    toolApi(),
    { abortSignal: signal } as unknown as ToolContext,
  );

  assert.deepEqual(waits, [
    {
      callerConversationId: String(CONVERSATION_ID),
      agentId: "research",
      timeoutMs: 45_000,
      signal,
    },
  ]);
  assert.equal(result.isError, undefined);
  const value: SubagentWaitValue = settledWait();
  assert.equal(
    textOf(result),
    "Background subagent agent-1 finished and will do no further work unless you send it more.\n" +
      "Its closing message:\nFound the bug.",
  );
  assert.deepEqual(result.structuredOutput, value);
  assert.deepEqual(result.details, value);
  assert.ok(tools.waitAgent.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tools.waitAgent.structuredOutputSchema, result.structuredOutput), true);
});

test("wait_agent applies the 30 s default and omits an absent abort signal", async () => {
  const { subagents, waits } = fakeSubagents({ waitResult: settledWait({ output: "" }) });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.waitAgent.execute({ agent_id: "child-1" }, toolApi(), CONTEXT);

  assert.deepEqual(waits, [
    { callerConversationId: String(CONVERSATION_ID), agentId: "child-1", timeoutMs: 30_000 },
  ]);
  assert.equal(Object.hasOwn(waits[0] ?? {}, "signal"), false);
  assert.match(textOf(result), /It left no closing message\./);
});

test("wait_agent renders a timeout as a non-cancelling state, not an error", async () => {
  const { subagents } = fakeSubagents({
    waitResult: {
      id: "child-1",
      label: "research",
      name: "agent-1",
      status: "timedOut",
      timedOut: true,
    },
  });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.waitAgent.execute(
    { agent_id: "child-1", timeout_ms: 12_000 },
    toolApi(),
    CONTEXT,
  );

  assert.equal(result.isError, undefined);
  assert.equal(
    textOf(result),
    "Background subagent agent-1 (research) is still running after 12000 ms; it was not cancelled.",
  );
  assert.deepEqual(result.structuredOutput, {
    id: "child-1",
    label: "research",
    name: "agent-1",
    status: "timedOut",
    timedOut: true,
  });
  assert.ok(tools.waitAgent.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tools.waitAgent.structuredOutputSchema, result.structuredOutput), true);
});

test("wait_agent renders an unavailable child and refuses an out-of-range timeout", async () => {
  const { subagents, waits } = fakeSubagents({
    waitResult: {
      id: "child-1",
      label: "research",
      name: "agent-1",
      status: "unavailable",
      timedOut: false,
    },
  });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.waitAgent.execute({ agent_id: "child-1" }, toolApi(), CONTEXT);
  assert.equal(
    textOf(result),
    "Background subagent agent-1 (research) already settled and its result is no longer retained.",
  );

  const refused = await tools.waitAgent.execute(
    { agent_id: "child-1", timeout_ms: 1 },
    toolApi(),
    CONTEXT,
  );
  assert.equal(refused.isError, true);
  assert.equal(
    textOf(refused),
    "WAIT_INVALID_TIMEOUT: timeout_ms must be an integer from 10000 through 3600000",
  );
  assert.deepEqual(refused.details, {
    code: "WAIT_INVALID_TIMEOUT",
    error: "timeout_ms must be an integer from 10000 through 3600000",
  });
  // The refused call never reached the manager.
  assert.equal(waits.length, 1);
});

test("an aborted wait propagates the cancellation reason", async () => {
  const reason = new Error("the tool call was cancelled");
  const { subagents } = fakeSubagents({ failure: reason });
  const tools = createSubagentControlTools(subagents);

  await assert.rejects(
    () => tools.waitAgent.execute({ agent_id: "child-1" }, toolApi(), CONTEXT),
    (error: unknown) => error === reason,
  );
});

test("list_agents renders the root and the whole tree with path names", async () => {
  const { subagents, lists } = fakeSubagents({
    rows: [
      row({
        id: "child-a",
        name: "reviewer",
        path: "reviewer",
        label: "Parser review",
        status: "running",
        parentSessionId: "root-1",
      }),
      row({
        id: "grandchild-1",
        name: "checker",
        path: "reviewer/checker",
        label: "Fix sweep",
        status: "inactive",
        parentSessionId: "child-a",
        depth: 2,
      }),
    ],
  });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.listAgents.execute({}, toolApi(), CONTEXT);

  assert.deepEqual(lists, [{ callerConversationId: String(CONVERSATION_ID) }]);
  assert.equal(
    textOf(result),
    "lead [running] — root agent\nreviewer [running] — Parser review\nreviewer/checker [inactive] — Fix sweep",
  );
  const entries: SubagentListEntry[] = [
    { kind: "root", name: "lead", status: "running", id: "root-1", label: "root agent" },
    { kind: "child", name: "reviewer", status: "running", id: "child-a", label: "Parser review" },
    {
      kind: "child",
      name: "reviewer/checker",
      status: "inactive",
      id: "grandchild-1",
      label: "Fix sweep",
    },
  ];
  assert.deepEqual(result.structuredOutput, entries);
  assert.deepEqual(result.details, result.structuredOutput);
  assert.ok(tools.listAgents.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tools.listAgents.structuredOutputSchema, result.structuredOutput), true);
});

test("a diagnostic row names its id fallback and its reason", async () => {
  const { subagents } = fakeSubagents({
    rows: [
      row({
        id: "child-b",
        name: "child-b",
        path: "child-b",
        label: "Broken child",
        status: "unavailable",
        detail: "the subagent descriptor is missing",
        parentSessionId: "root-1",
      }),
    ],
  });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.listAgents.execute({}, toolApi(), CONTEXT);

  assert.equal(
    textOf(result),
    "lead [running] — root agent\nchild-b [unavailable] — Broken child (the subagent descriptor is missing)",
  );
  assert.deepEqual(result.structuredOutput, [
    { kind: "root", name: "lead", status: "running", id: "root-1", label: "root agent" },
    {
      kind: "diagnostic",
      name: "child-b",
      status: "unavailable",
      id: "child-b",
      label: "Broken child",
      detail: "the subagent descriptor is missing",
    },
  ]);
  assert.ok(tools.listAgents.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tools.listAgents.structuredOutputSchema, result.structuredOutput), true);
});

test("an empty tree still lists the root", async () => {
  const { subagents } = fakeSubagents({ rows: [] });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.listAgents.execute({}, toolApi(), CONTEXT);

  assert.equal(textOf(result), "lead [running] — root agent");
  assert.deepEqual(result.structuredOutput, [
    { kind: "root", name: "lead", status: "running", id: "root-1", label: "root agent" },
  ]);
});

test("a manager rejection is a structured error result, not a thrown call", async () => {
  const failure = new SubagentError("siblings cannot message each other", "UNAUTHORIZED");
  const { subagents } = fakeSubagents({ failure });
  const tools = createSubagentControlTools(subagents);

  const result = await tools.sendMessage.execute(
    { agent_id: "sibling-2", message: "hello" },
    toolApi(),
    CONTEXT,
  );

  assert.equal(result.isError, true);
  assert.equal(result.structuredOutput, undefined);
  assert.equal(textOf(result), "UNAUTHORIZED: siblings cannot message each other");
  assert.deepEqual(result.details, {
    code: "UNAUTHORIZED",
    error: "siblings cannot message each other",
  });
});

test("an unexpected control failure propagates as a harness error", async () => {
  const { subagents } = fakeSubagents({ failure: new Error("session store exploded") });
  const tools = createSubagentControlTools(subagents);

  await assert.rejects(
    () => tools.interruptAgent.execute({ agent_id: "child-a" }, toolApi(), CONTEXT),
    /session store exploded/,
  );
});
