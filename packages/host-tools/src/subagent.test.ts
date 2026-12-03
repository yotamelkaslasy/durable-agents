import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AgentDefinitionError,
  type AgentDefinition,
  type AgentDefinitions,
} from "@durable-agents/host-agent-definitions";
import {
  SubagentError,
  type SubagentActivation,
  type Subagents,
  type SubagentStartSpec,
} from "@durable-agents/host-subagent";
import type { ToolExecutionApi, ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";
import { type TObject } from "typebox";
import { Value } from "typebox/value";
import { createSubagentTool, type SubagentActivationValue } from "./subagent.js";
import type { ToolContext } from "./types.js";

/** The numeric conversation id every fake api reports; the spec carries it as a string. */
const CONVERSATION_ID = 7;

type FakeSubagentsOptions = {
  readonly childId?: string;
  readonly name?: string;
  readonly failure?: Error;
};

/** The manager slice the delegation tools call, plus the specs they passed. */
function fakeSubagents(options: FakeSubagentsOptions = {}): {
  readonly subagents: Subagents;
  readonly calls: SubagentStartSpec[];
} {
  const calls: SubagentStartSpec[] = [];
  const subagents: Subagents = {
    async startActivation(spec) {
      calls.push(spec);
      if (options.failure !== undefined) throw options.failure;
      const activation: SubagentActivation = {
        childId: options.childId ?? "child-1",
        name: options.name ?? "agent-1",
        result: Promise.resolve({ output: "done", stopReason: "completed" }),
        dispose: async () => {},
      };
      return activation;
    },
    async sendMessage() {
      return { messageId: "unused", delivery: "admitted" };
    },
    async interrupt() {
      return "accepted";
    },
    async waitFor() {
      throw new Error("the delegation tools never wait");
    },
    async listAgentTree() {
      return {
        root: {
          id: "root-1",
          name: "lead",
          path: "",
          label: "root agent",
          depth: 0,
          status: "running",
          mode: "unknown",
        },
        rows: [],
      };
    },
    async dispose() {},
  };
  return { subagents, calls };
}

/** The slice of `ToolExecutionApi` the delegation tools read: the call identity and env cwd. */
function toolApi(options: { readonly cwd?: string } = {}): ToolExecutionApi {
  return {
    conversationId: CONVERSATION_ID,
    callId: "call-1",
    taskId: "task-1",
    env:
      options.cwd === undefined
        ? undefined
        : ({ cwd: options.cwd } as unknown as ToolExecutionApi["env"]),
  } as unknown as ToolExecutionApi;
}

/** The invocation context: the call's cancellation is its only relevant member here. */
function context(signal?: AbortSignal): ToolContext {
  return { abortSignal: signal } as unknown as ToolContext;
}

/**
 * The agent-definition registry the spawn tool reads. Every lookup is recorded; a given
 * definition is returned, otherwise the lookup answers the typed unknown failure.
 */
function fakeDefinitions(definition?: AgentDefinition): {
  readonly definitions: AgentDefinitions;
  readonly requests: { readonly id: string; readonly cwd: string | undefined }[];
} {
  const requests: { readonly id: string; readonly cwd: string | undefined }[] = [];
  const definitions: AgentDefinitions = {
    async snapshot() {
      return { agents: [], complete: true };
    },
    async get(id, options = {}) {
      requests.push({ id, cwd: options.cwd });
      if (definition === undefined) {
        throw new AgentDefinitionError(
          'agent definition "' +
            id +
            '" is unknown: no loadable definition with that id was discovered in ' +
            "/ws/.agents/agents or /home/user/.agents/agents",
          "AGENT_UNKNOWN",
        );
      }
      return definition;
    },
  };
  return { definitions, requests };
}

/** The model-visible text of one result. */
function textOf(result: ToolExecutionResult | ToolPark): string {
  assert.ok(result.kind === undefined, "expected a terminal result");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

test("an explicit cwd resolves against the call's effective directory", async () => {
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn");
  await spawn.execute(
    { description: "probe", prompt: "task", cwd: "sub/dir" },
    toolApi({ cwd: "/ws/root" }),
    context(),
  );
  assert.equal(calls[0]?.cwd, "/ws/root/sub/dir");
  await spawn.execute(
    { description: "probe", prompt: "task", cwd: "/abs/dir" },
    toolApi({ cwd: "/ws/root" }),
    context(),
  );
  assert.equal(calls[1]?.cwd, "/abs/dir");
  await spawn.execute(
    { description: "probe", prompt: "task" },
    toolApi({ cwd: "/ws/root" }),
    context(),
  );
  assert.equal(calls[2]?.cwd, "/ws/root");
  await spawn.execute({ description: "probe", prompt: "task" }, toolApi(), context());
  assert.equal(calls[3]?.cwd, undefined);
});

test("the delegation tools carry upstream's names, descriptions and parameter copy", () => {
  const { subagents } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn");
  const fork = createSubagentTool(subagents, "fork");

  assert.equal(spawn.name, "subagent");
  assert.equal(fork.name, "subagent_fork");

  // Upstream composes the description from the provider's history wording, the activation
  // sentence, and the continuable-child sentence.
  assert.match(
    spawn.description,
    /^Delegate a self-contained task to a subagent \(a separate agent that works in its own context\)/,
  );
  assert.match(spawn.description, /The subagent returns its result, not its intermediate steps\./);
  assert.match(
    spawn.description,
    /This tool starts an independently managed subagent and immediately returns its id\. The runtime notifies you when it finishes/,
  );
  assert.match(
    spawn.description,
    /call `wait_agent` to block until it settles instead of polling or sleeping/,
  );
  assert.match(
    spawn.description,
    /The child reports results with `send_message`; use `send_message` to steer it while running or continue its conversation after it finishes\./,
  );
  assert.match(
    fork.description,
    /^Delegate a task to a subagent that inherits this conversation: /,
  );
  assert.match(fork.description, /it does not see the current in-flight turn/);
  assert.equal(spawn.description.includes("inherits this conversation"), false);
  assert.equal(fork.description.includes("self-contained task"), false);

  const spawnParameters = spawn.parameters as TObject;
  assert.deepEqual(Object.keys(spawnParameters.properties), [
    "cwd",
    "description",
    "name",
    "prompt",
  ]);
  assert.deepEqual(spawnParameters.required, ["description", "prompt"]);
  const spawnCopy = spawnParameters.properties as Record<string, { description?: string }>;
  assert.equal(
    spawnCopy["cwd"]?.description,
    "Initial child working directory. Relative paths use your current directory; omitted inherits it. Later directory changes in either agent are independent.",
  );
  assert.equal(
    spawnCopy["description"]?.description,
    "A short (3-5 word) description of the delegated task, for display.",
  );
  assert.match(spawnCopy["name"]?.description ?? "", /unique among the subagents you create/);
  assert.match(spawnCopy["name"]?.description ?? "", /Omitted names default to agent-1/);
  assert.match(spawnCopy["prompt"]?.description ?? "", /complete, self-contained task/);
  assert.match(
    spawnCopy["prompt"]?.description ?? "",
    /does not share this conversation's context/,
  );

  const forkParameters = fork.parameters as TObject;
  assert.deepEqual(Object.keys(forkParameters.properties), [
    "cwd",
    "description",
    "name",
    "prompt",
  ]);
  assert.deepEqual(forkParameters.required, ["description", "prompt"]);
  const forkPrompt = (forkParameters.properties as Record<string, { description?: string }>)[
    "prompt"
  ];
  assert.match(forkPrompt?.description ?? "", /already sees this conversation's completed turns/);

  assert.ok(spawn.structuredOutputSchema !== undefined);
  assert.ok(fork.structuredOutputSchema !== undefined);
});

test("a spawn call starts one activation from the call facts and returns its child id", async () => {
  const { subagents, calls } = fakeSubagents({ childId: "child-42", name: "reviewer" });
  const signal = new AbortController().signal;
  const tool = createSubagentTool(subagents, "spawn");

  const result = await tool.execute(
    {
      description: "Review the parser",
      name: "reviewer",
      prompt: "Read src/parse.ts and list the bugs.",
    },
    toolApi({ cwd: "/ws/pkg" }),
    context(signal),
  );

  assert.equal(calls.length, 1);
  const spec = calls[0];
  assert.ok(spec);
  assert.equal(spec.provider, "spawn");
  assert.equal(spec.label, "Review the parser");
  assert.equal(spec.name, "reviewer");
  assert.equal(spec.prompt, "Read src/parse.ts and list the bugs.");
  assert.equal(spec.cwd, "/ws/pkg");
  assert.equal(spec.parentConversationId, String(CONVERSATION_ID));
  assert.equal(spec.ownerTaskId, "task-1");
  assert.equal(spec.delivery, "parent");
  assert.equal(spec.signal, signal);
  assert.equal(Object.hasOwn(spec, "toolPolicy"), false);
  assert.equal(Object.hasOwn(spec, "instructions"), false);
  assert.equal(Object.hasOwn(spec, "omitInstructions"), false);

  assert.equal(result.isError, undefined);
  assert.equal(textOf(result), "started subagent reviewer (child-42)");
  const value: SubagentActivationValue = {
    kind: "activation",
    subagentId: "child-42",
    name: "reviewer",
  };
  assert.deepEqual(result.structuredOutput, value);
  assert.deepEqual(result.details, value);
  assert.ok(tool.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tool.structuredOutputSchema, result.structuredOutput), true);
});

test("a fork call omits cwd and signal when the call carries neither", async () => {
  const { subagents, calls } = fakeSubagents({ childId: "child-9" });
  const tool = createSubagentTool(subagents, "fork");

  const result = await tool.execute(
    { description: "Continue the review", prompt: "Check the fix from the last turn." },
    toolApi(),
    context(),
  );

  const spec = calls[0];
  assert.ok(spec);
  assert.equal(spec.provider, "fork");
  assert.equal(spec.parentConversationId, String(CONVERSATION_ID));
  assert.equal(Object.hasOwn(spec, "cwd"), false);
  assert.equal(Object.hasOwn(spec, "signal"), false);
  assert.equal(Object.hasOwn(spec, "instructions"), false);
  assert.equal(Object.hasOwn(spec, "omitInstructions"), false);
  assert.equal(textOf(result), "started subagent agent-1 (child-9)");
  assert.deepEqual(result.structuredOutput, {
    kind: "activation",
    subagentId: "child-9",
    name: "agent-1",
  });
});

test("a manager rejection is a structured error result, not a thrown call", async () => {
  const failure = new SubagentError(
    "delegation depth 1 reached the maximum of 1",
    "SUBAGENT_DEPTH_EXCEEDED",
  );
  const tool = createSubagentTool(fakeSubagents({ failure }).subagents, "spawn");

  const result = await tool.execute(
    { description: "Too deep", prompt: "Do the work." },
    toolApi(),
    context(),
  );

  assert.equal(result.isError, true);
  assert.equal(result.structuredOutput, undefined);
  assert.equal(
    textOf(result),
    "SUBAGENT_DEPTH_EXCEEDED: delegation depth 1 reached the maximum of 1",
  );
  assert.deepEqual(result.details, {
    code: "SUBAGENT_DEPTH_EXCEEDED",
    error: "delegation depth 1 reached the maximum of 1",
  });
});

test("an unexpected start failure propagates as a harness error", async () => {
  const tool = createSubagentTool(
    fakeSubagents({ failure: new Error("store exploded") }).subagents,
    "spawn",
  );

  await assert.rejects(
    () => tool.execute({ description: "Crash", prompt: "Do the work." }, toolApi(), context()),
    /store exploded/,
  );
});

test("the result schema is exactly upstream's activation value", () => {
  const tool = createSubagentTool(fakeSubagents().subagents, "spawn");
  assert.ok(tool.structuredOutputSchema !== undefined);
  // Anything besides upstream's activation value is not a canonical result.
  assert.equal(Value.Check(tool.structuredOutputSchema, { kind: "activation" }), false);
  assert.equal(
    Value.Check(tool.structuredOutputSchema, { kind: "started", subagentId: "a" }),
    false,
  );
  assert.equal(
    Value.Check(tool.structuredOutputSchema, { kind: "activation", subagentId: "a" }),
    false,
  );
  assert.equal(
    Value.Check(tool.structuredOutputSchema, { kind: "activation", subagentId: "a", name: "a" }),
    true,
  );
  // The parameter schema is the ordinary object schema the harness validates.
  assert.equal((tool.parameters as TObject).type, "object");
});

/** The property names of one tool's parameter schema, in declaration order. */
function parameterNames(tool: ReturnType<typeof createSubagentTool>): string[] {
  return Object.keys((tool.parameters as TObject).properties);
}

const REVIEWER: AgentDefinition = {
  path: "/ws/.agents/agents/reviewer/agent.md",
  id: "reviewer",
  description: "Review a design document.",
  source: "project",
  content: "You are the reviewer persona. You are read-only.",
};

/** The same definition with a declared model, as EGM's generated frontmatter carries it. */
const REVIEWER_WITH_MODEL: AgentDefinition = {
  ...REVIEWER,
  model: "vendor/cheap-reviewer",
};

/** A project-root definition that declares the orchestrator child tool policy. */
const ORCHESTRATOR: AgentDefinition = {
  ...REVIEWER,
  id: "synth",
  path: "/ws/.agents/agents/synth/agent.md",
  toolPolicy: "orchestrator",
};

/** The same declaration under the user root, which the dispatch must refuse. */
const USER_ROOT_ORCHESTRATOR: AgentDefinition = {
  ...ORCHESTRATOR,
  path: "/home/user/.agents/agents/synth/agent.md",
  source: "user",
};

test("a spawn with an agent id prepends the definition body and starts read-only", async () => {
  const { definitions, requests } = fakeDefinitions(REVIEWER);
  const { subagents, calls } = fakeSubagents({ childId: "child-7", name: "agent-1" });
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  const result = await spawn.execute(
    {
      description: "Review the design",
      prompt: "Read docs/design.md and report.",
      agent: "reviewer",
    },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  // Resolution uses the call's effective cwd, never the overridden child directory.
  assert.deepEqual(requests, [{ id: "reviewer", cwd: "/ws" }]);
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]?.prompt,
    "You are the reviewer persona. You are read-only.\n\nRead docs/design.md and report.",
  );
  assert.equal(calls[0]?.toolPolicy, "read-only");
  assert.equal(calls[0]?.label, "Review the design");
  assert.equal(result.isError, undefined);
  assert.equal(textOf(result), "started subagent agent-1 (child-7)");
  // The definition selection names the definition, never the started child's address.
  assert.deepEqual(calls[0]?.definition, { id: "reviewer" });
  assert.equal(Object.hasOwn(calls[0]?.definition ?? {}, "model"), false);
});

test("the persona channel and instruction-file omission opt-ins are independent", async () => {
  for (const agentInstructions of [false, true]) {
    for (const omitInstructions of [false, true]) {
      const { definitions } = fakeDefinitions({
        ...REVIEWER,
        ...(agentInstructions ? { agentInstructions: true } : {}),
        ...(omitInstructions ? { omitInstructions: true } : {}),
      });
      const { subagents, calls } = fakeSubagents();
      await createSubagentTool(subagents, "spawn", { agentDefinitions: definitions }).execute(
        { description: "Review", prompt: "Read docs/design.md.", agent: "reviewer" },
        toolApi({ cwd: "/ws" }),
        context(),
      );
      assert.equal(
        calls[0]?.prompt,
        agentInstructions ? "Read docs/design.md." : REVIEWER.content + "\n\nRead docs/design.md.",
      );
      assert.equal(calls[0]?.instructions, agentInstructions ? REVIEWER.content : undefined);
      assert.equal(Object.hasOwn(calls[0] ?? {}, "instructions"), agentInstructions);
      assert.equal(calls[0]?.omitInstructions, omitInstructions ? true : undefined);
      assert.equal(Object.hasOwn(calls[0] ?? {}, "omitInstructions"), omitInstructions);
      assert.deepEqual(calls[0]?.definition, { id: "reviewer" });
      assert.equal(calls[0]?.toolPolicy, "read-only");
    }
  }
});

test("a spawn without an agent id keeps the plain task and inherits the tool policy", async () => {
  const { definitions, requests } = fakeDefinitions(REVIEWER);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  await spawn.execute(
    { description: "Plain probe", prompt: "Do the task." },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  assert.deepEqual(requests, []);
  assert.equal(calls[0]?.prompt, "Do the task.");
  assert.equal(Object.hasOwn(calls[0] ?? {}, "toolPolicy"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "definition"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "instructions"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "omitInstructions"), false);
});

test("a definition's declared model is forwarded as the definition selection", async () => {
  const { definitions } = fakeDefinitions(REVIEWER_WITH_MODEL);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  await spawn.execute(
    { description: "Review the design", prompt: "Read docs/design.md.", agent: "reviewer" },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  // The selection names the definition the tool resolved and carries its declared model;
  // the tool never inspects the catalog, so the host resolves it at admission.
  assert.deepEqual(calls[0]?.definition, { id: "reviewer", model: "vendor/cheap-reviewer" });
  assert.equal(calls[0]?.toolPolicy, "read-only");
  assert.equal(
    calls[0]?.prompt,
    "You are the reviewer persona. You are read-only.\n\nRead docs/design.md.",
  );
});

test("a definition without a model forwards a selection without a model", async () => {
  const { definitions } = fakeDefinitions(REVIEWER);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  await spawn.execute(
    { description: "Review the design", prompt: "Read docs/design.md.", agent: "reviewer" },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  // An absent model stays absent: the host inherits the parent's model rather than reading
  // a default from the tool.
  assert.deepEqual(calls[0]?.definition, { id: "reviewer" });
  assert.equal(Object.hasOwn(calls[0]?.definition ?? {}, "model"), false);
});

test("a definition's declared tool policy is stamped on the start spec", async () => {
  const { definitions } = fakeDefinitions(ORCHESTRATOR);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  await spawn.execute(
    { description: "Synthesize", prompt: "Mode: BRAINSTORM", agent: "synth" },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  assert.equal(calls[0]?.toolPolicy, "orchestrator");
  assert.deepEqual(calls[0]?.definition, { id: "synth" });
});

test("a user-root definition that declares a tool policy is refused before any child", async () => {
  const { definitions } = fakeDefinitions(USER_ROOT_ORCHESTRATOR);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  const result = await spawn.execute(
    { description: "Synthesize", prompt: "Mode: BRAINSTORM", agent: "synth" },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  assert.equal(calls.length, 0);
  assert.equal(result.isError, true);
  assert.match(textOf(result), /^AGENT_INVALID_DEFINITION: /);
  assert.match(textOf(result), /\/home\/user\/\.agents\/agents\/synth\/agent\.md/);
  assert.match(textOf(result), /tool-policy/);
  assert.match(textOf(result), /source is "user"/);
  const details = result.details;
  assert.ok(details !== undefined && "code" in details);
  assert.equal(details.code, "AGENT_INVALID_DEFINITION");
});

test("a fork start never carries a definition selection", async () => {
  const { definitions, requests } = fakeDefinitions(REVIEWER_WITH_MODEL);
  const { subagents, calls } = fakeSubagents();
  const fork = createSubagentTool(subagents, "fork", { agentDefinitions: definitions });

  await fork.execute(
    { description: "Fork the work", prompt: "Continue the task." },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  // The fork surface offers no `agent` parameter, so it never resolves a definition.
  assert.deepEqual(requests, []);
  assert.equal(calls.length, 1);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "definition"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "toolPolicy"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "instructions"), false);
  assert.equal(Object.hasOwn(calls[0] ?? {}, "omitInstructions"), false);
});

test("a generic spawn and a fork carry no definition selection", async () => {
  const { definitions } = fakeDefinitions(REVIEWER_WITH_MODEL);
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });
  const fork = createSubagentTool(subagents, "fork", { agentDefinitions: definitions });

  await spawn.execute(
    { description: "Plain probe", prompt: "Do the task." },
    toolApi({ cwd: "/ws" }),
    context(),
  );
  await fork.execute(
    { description: "Plain fork", prompt: "Do the task." },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  // Only an `agent`-addressed spawn can carry a definition; the plain spawn and the fork
  // never offer the parameter, so their starts keep the inherited-model path.
  assert.equal(Object.hasOwn(calls[0] ?? {}, "definition"), false);
  assert.equal(Object.hasOwn(calls[1] ?? {}, "definition"), false);
  assert.equal(
    calls.every((call) => !Object.hasOwn(call, "instructions")),
    true,
  );
  assert.equal(
    calls.every((call) => !Object.hasOwn(call, "omitInstructions")),
    true,
  );
});

test("an unknown agent id is a typed AGENT_UNKNOWN failure and starts no child", async () => {
  const { definitions } = fakeDefinitions();
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });

  const result = await spawn.execute(
    { description: "Review", prompt: "Read it.", agent: "missing" },
    toolApi({ cwd: "/ws" }),
    context(),
  );

  assert.equal(calls.length, 0);
  assert.equal(result.isError, true);
  assert.equal(result.structuredOutput, undefined);
  assert.match(textOf(result), /^AGENT_UNKNOWN: agent definition "missing" is unknown/);
  const details = result.details;
  assert.ok(details !== undefined && "code" in details);
  assert.equal(details.code, "AGENT_UNKNOWN");
  assert.match(details.error, /no loadable definition with that id was discovered in /);
});

test("subagent offers agent only when the host composed the registry; fork never does", () => {
  const { definitions } = fakeDefinitions();
  const plainSpawn = createSubagentTool(fakeSubagents().subagents, "spawn");
  const declaredSpawn = createSubagentTool(fakeSubagents().subagents, "spawn", {
    agentDefinitions: definitions,
  });
  const fork = createSubagentTool(fakeSubagents().subagents, "fork");
  const declaredFork = createSubagentTool(fakeSubagents().subagents, "fork", {
    agentDefinitions: definitions,
  });

  assert.deepEqual(parameterNames(plainSpawn), ["cwd", "description", "name", "prompt"]);
  assert.deepEqual(parameterNames(declaredSpawn), [
    "cwd",
    "description",
    "name",
    "prompt",
    "agent",
  ]);
  assert.deepEqual(parameterNames(fork), ["cwd", "description", "name", "prompt"]);
  assert.deepEqual(parameterNames(declaredFork), ["cwd", "description", "name", "prompt"]);

  const agentCopy = (declaredSpawn.parameters as TObject).properties?.["agent"] as
    | { description?: string }
    | undefined;
  assert.equal(
    agentCopy?.description,
    "Optional declarative agent definition id. Given, the child starts read-only unless the " +
      "definition declares `tool-policy: orchestrator`, in which case a project-root definition's " +
      "child may write and delegate. Instruction-file omission is a separate opt-in.",
  );
});
