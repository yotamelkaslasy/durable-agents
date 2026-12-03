import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRegistry } from "@earendil-works/pi-durable";
import type {
  PromptInput,
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import {
  hostSettingsDefaults,
  type HostSettings,
  type QuestionView,
} from "@durable-agents/contracts";
import {
  AgentDefinitionError,
  type AgentDefinitions,
} from "@durable-agents/host-agent-definitions";
import type { LspService } from "@durable-agents/host-lsp";
import { Decisions, type InteractionBroker } from "@durable-agents/host-interaction";
import {
  createPromptRegistry,
  renderPrompt,
  type PromptRegistry,
} from "@durable-agents/host-system-prompt";
import type { Goal } from "@durable-agents/host-goal";
import type { ScheduleService } from "@durable-agents/host-schedule";
import { JobRegistry, type CopyJson } from "@durable-agents/host-jobs";
import type { PlanMode } from "@durable-agents/host-plan";
import type { MemoryWriter } from "@durable-agents/host-memory";
import type { Skills } from "@durable-agents/host-skills";
import type { Subagents } from "@durable-agents/host-subagent";
import { Type, type TObject } from "typebox";
import { Value } from "typebox/value";
import { confinedEnv } from "@durable-agents/host-workspace";
import { TerminalError, TerminalSessionService } from "@durable-agents/host-terminal";
import {
  EXECUTION_MODE_EXTENSION_NAME,
  LOOP_HYGIENE_EXTENSION_NAME,
  LoopHygiene,
  READ_ONLY_TOOL_NAMES,
  TERMINAL_TOOL_NAMES,
  createHostTools,
  type HostTools,
  type HostToolsOptions,
  type RepeatCall,
} from "./index.js";
import {
  COMMAND_FLOOR_CODE,
  COMMAND_FLOOR_EXTENSION_NAME,
  COMMAND_TOOL_NAMES,
} from "./command-floor.js";
import {
  PLATFORM_ONLY_TOOLS,
  TOOL_CLASSIFICATIONS,
  TOOL_FAMILIES,
  classifiedAs,
  unclassified,
} from "./classification.js";
import { SANDBOX_POLICY_CONTEXT_NAME } from "./sandbox-policy-context.js";
import {
  BASH_GUIDANCE,
  CODEMODE_GUIDANCE,
  LSP_GUIDANCE,
  TERMINAL_GUIDANCE,
} from "./prompt-guidance.js";
import { SCHEDULE_GUIDANCE } from "./schedule-tools.js";
import { isToolPark } from "./tool-park.js";

/** The carrier's frozen section list, in model-visible order. */
const SECTION_KEYS = [
  "tool-codemode",
  "file-reference-guidance",
  "tool-bash",
  "tool-read",
  "tool-write",
  "tool-edit",
  "tool-glob",
  "tool-grep",
  "tool-jobs",
  "tool-subagent",
  "tool-lsp",
  "tool-web-fetch",
  "deliverable-file-references",
];

interface OpenedSurface {
  readonly surface: HostTools;
  readonly registry: PromptRegistry;
  readonly jobs: JobRegistry;
  readonly artifactDir: string;
}

interface OpenSurfaceOptions {
  readonly hostSettings?: () => HostSettings;
  readonly decisions?: InteractionBroker;
  readonly goal?: HostToolsOptions["goal"];
  readonly lsp?: LspService;
  readonly sandbox?: HostToolsOptions["sandbox"];
  readonly subagents?: HostToolsOptions["subagents"];
  readonly isSubagent?: HostToolsOptions["isSubagent"];
  readonly terminals?: HostToolsOptions["terminals"];
  readonly skills?: HostToolsOptions["skills"];
  readonly reload?: HostToolsOptions["reload"];
  readonly onReport?: HostToolsOptions["onReport"];
  readonly plan?: PlanMode;
  readonly memory?: HostToolsOptions["memory"];
  readonly schedule?: HostToolsOptions["schedule"];
  readonly agentDefinitions?: HostToolsOptions["agentDefinitions"];
  readonly onRepeatCall?: HostToolsOptions["onRepeatCall"];
  readonly onRepeatCallError?: HostToolsOptions["onRepeatCallError"];
}

/** The scheduler seam the surface tests hand the factory; these tests execute no tool. */
function fakeSchedule(): ScheduleService {
  return {} as ScheduleService;
}

/** The plan-mode seam these wiring and tool tests hand the factory. */
function fakePlan(enabled = true, staysOn = false): PlanMode {
  let on = enabled;
  return {
    bind() {},
    async view() {
      return { enabled: on };
    },
    async setMode() {
      on = true;
      return { enabled: true };
    },
    async reconcile() {
      return "aligned";
    },
    async end() {
      if (!staysOn) on = false;
    },
  } as unknown as PlanMode;
}

async function openSurface(
  registry: PromptRegistry = createPromptRegistry(),
  options: OpenSurfaceOptions = {},
): Promise<OpenedSurface> {
  const artifactDir = await mkdtemp(join(tmpdir(), "da-host-tools-"));
  const jobs = new JobRegistry();
  const surface = createHostTools({
    artifactDir,
    jobs,
    plan: options.plan ?? fakePlan(),
    prompt: registry,
    copyJson: ((value: unknown) => value) as unknown as CopyJson,
    hold: () => {
      throw new Error("hold is unused by these tests");
    },
    waitForDecision: ((pending: Promise<unknown>) => pending) as never,
    ...(options.hostSettings === undefined ? {} : { hostSettings: options.hostSettings }),
    ...(options.decisions === undefined ? {} : { decisions: options.decisions }),
    ...(options.goal === undefined ? {} : { goal: options.goal }),
    ...(options.lsp === undefined ? {} : { lsp: options.lsp }),
    ...(options.sandbox === undefined ? {} : { sandbox: options.sandbox }),
    ...(options.subagents === undefined ? {} : { subagents: options.subagents }),
    ...(options.isSubagent === undefined ? {} : { isSubagent: options.isSubagent }),
    ...(options.terminals === undefined ? {} : { terminals: options.terminals }),
    ...(options.skills === undefined ? {} : { skills: options.skills }),
    ...(options.reload === undefined ? {} : { reload: options.reload }),
    ...(options.memory === undefined ? {} : { memory: options.memory }),
    ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
    ...(options.agentDefinitions === undefined
      ? {}
      : { agentDefinitions: options.agentDefinitions }),
    ...(options.onRepeatCall === undefined ? {} : { onRepeatCall: options.onRepeatCall }),
    ...(options.onRepeatCallError === undefined
      ? {}
      : { onRepeatCallError: options.onRepeatCallError }),
    ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
  });
  return { surface, registry, jobs, artifactDir };
}

async function closeSurface(opened: OpenedSurface): Promise<void> {
  await opened.surface.close();
  await rm(opened.artifactDir, { recursive: true, force: true });
}

/** The seam a wiring test hands the factory; the tool tests exercise query behavior itself. */
function fakeLsp(): LspService {
  return {
    setBackend: () => undefined,
    query: async () => ({ kind: "hover", hover: null }),
  };
}

/** The writer a wiring test hands the factory; the tool tests exercise applying itself. */
const fakeSkillWriter = {
  apply: async () => ({ outcomes: [] }),
};

/** The memory seam a wiring test hands the factory; the tool tests exercise applying itself. */
function fakeMemoryWriter(): MemoryWriter {
  return {
    caps: { agentNotesCap: 2_200, userProfileCap: 1_375 },
    read: async () => [],
    apply: async (operations, store) => ({
      store,
      usedChars: 0,
      capChars: 2_200,
      usagePct: 0,
      operationsApplied: operations.length,
      rendered: `${store} store`,
    }),
  };
}
/** The skills seam a wiring test hands the factory; the tool tests exercise loading itself. */
function fakeSkills(): Skills {
  return {
    snapshot: async () => ({ skills: [], complete: true }),
    get: async () => undefined,
    write: fakeSkillWriter,
  };
}

/** The read-only variant: a host whose library composed no write seam. */
function readOnlySkills(): Skills {
  return {
    snapshot: async () => ({ skills: [], complete: true }),
    get: async () => undefined,
  };
}

/** The agent-definition seam a wiring test hands the factory; no lookup succeeds. */
function fakeAgentDefinitions(): AgentDefinitions {
  return {
    async snapshot() {
      return { agents: [], complete: true };
    },
    async get(id) {
      throw new AgentDefinitionError('agent definition "' + id + '" is unknown', "AGENT_UNKNOWN");
    },
  };
}

/** The manager seam a wiring test hands the factory; the tool tests exercise calls itself. */
function fakeSubagents(): Subagents {
  return {
    async startActivation() {
      return {
        childId: "child-1",
        name: "agent-1",
        result: Promise.resolve({ output: "", stopReason: "completed" }),
        dispose: async () => {},
      };
    },
    async sendMessage() {
      return { messageId: "msg-1", delivery: "admitted" };
    },
    async interrupt() {
      return "accepted";
    },
    async waitFor() {
      return {
        id: "child-1",
        label: "probe",
        name: "child-1",
        status: "unavailable",
        timedOut: false,
      };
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
}

/**
 * The broker a canonical-value or error-path test hands the surface: every wait is
 * already answered, so the tools' success paths are reached without a live round trip.
 * The host's provider is `Decisions`; the tools only see this interface. `answer`
 * changes what the next question returns, including the empty selection that skips it.
 */
function answeredBroker(): {
  readonly broker: InteractionBroker;
  answer(optionIds: string[], custom?: string): void;
  decidePlan(decision: "approve" | "deny" | "discuss", feedback?: string): void;
  askedQuestions(): readonly QuestionView[];
} {
  let optionIds: string[] = ["opt-1"];
  let custom: string | undefined;
  let planDecision: { decision: "approve" | "deny" | "discuss"; feedback?: string } = {
    decision: "approve",
  };
  const asked: QuestionView[] = [];
  const broker: InteractionBroker = {
    bind: () => {},
    publish: async () => {},
    addApproval: () => {
      throw new Error("the waiting-decision tools never ask for an approval");
    },
    pendingApproval: () => undefined,
    resolveApproval: () => false,
    addQuestion: (input) => {
      const question: QuestionView = {
        id: "qst-answered",
        prompt: input.prompt,
        options: input.options,
        multiple: input.multiple,
        ...(input.header === undefined ? {} : { header: input.header }),
        ...(input.detail === undefined ? {} : { detail: input.detail }),
        ...(input.ownAnswer === undefined ? {} : { ownAnswer: input.ownAnswer }),
        ...(input.index === undefined ? {} : { index: input.index }),
        ...(input.total === undefined ? {} : { total: input.total }),
      };
      asked.push(question);
      return {
        question,
        wait: Promise.resolve({
          optionIds,
          ...(custom === undefined ? {} : { answer: custom }),
        }),
      };
    },
    pendingQuestion: () => undefined,
    answerQuestion: () => false,
    addPlan: () => Promise.resolve(planDecision),
    pendingPlan: () => undefined,
    resolvePlan: () => false,
    forget: () => {},
  };
  return {
    broker,
    answer(next: string[], nextCustom?: string) {
      optionIds = next;
      custom = nextCustom;
    },
    decidePlan(decision, feedback) {
      planDecision = { decision, ...(feedback === undefined ? {} : { feedback }) };
    },
    askedQuestions() {
      return asked;
    },
  };
}

function promptInput(toolNames: readonly string[]): PromptInput {
  return {
    conversationId: 1 as unknown as PromptInput["conversationId"],
    agent: { cwd: "/ws", tools: toolNames.map((name) => ({ name })) },
  } as unknown as PromptInput;
}

test("the factory registers the ordered tool-guidance sections on the carrier", async () => {
  const opened = await openSurface();
  try {
    const { surface, registry } = opened;
    const carrier = surface.extensions.find(
      (extension) => extension.name === "prompt-contributions",
    );
    assert.ok(carrier, "the prompt carrier extension is installed");
    assert.deepEqual(
      carrier.sections?.map((section) => section.key),
      SECTION_KEYS,
    );
    assert.deepEqual(
      carrier.sections?.map((section) => section.tag),
      SECTION_KEYS.map(() => false),
    );
    // The two substitute system sections are gone, and the boundary extension is still last.
    assert.equal(
      surface.extensions.some((extension) => extension.name === "workspace-context"),
      false,
    );
    assert.equal(surface.extensions.at(-1)?.name, "tool-result-boundary");

    const withReadWrite = await registry.assemble({
      sessionId: "s1",
      toolNames: ["read", "write"],
    });
    const rendered = renderPrompt(withReadWrite);
    assert.match(rendered, /^Tokens prefixed with @ are paths the user explicitly referenced/);
    assert.match(rendered, /Relative paths resolve from the working directory;/);
    assert.match(rendered, /Use the read tool — not shell commands like cat —/);
    assert.match(rendered, /Read a file before writing it/);
    assert.match(rendered, /records the absent version/);
    assert.doesNotMatch(rendered, /codemode/);
    assert.doesNotMatch(rendered, /glob_files/);
    assert.equal(
      withReadWrite.sections.find((section) => section.name === "file-reference-guidance")
        ?.interpolate,
      undefined,
    );
    assert.deepEqual(
      withReadWrite.contexts.map((context) => context.name),
      ["permission:preset"],
    );

    const bashOnly = await registry.assemble({ sessionId: "s1", toolNames: ["bash"] });
    assert.equal(renderPrompt(bashOnly), BASH_GUIDANCE);
  } finally {
    await closeSurface(opened);
  }
});

test("each carried section renders only when the request offers its tool", async () => {
  const opened = await openSurface();
  try {
    const carrier = opened.surface.extensions.find(
      (extension) => extension.name === "prompt-contributions",
    );
    const sectionFor = (key: string) => carrier?.sections?.find((section) => section.key === key);

    const codemode = sectionFor("tool-codemode");
    assert.ok(codemode);
    assert.equal(await codemode.render(promptInput(["codemode"]), {} as never), CODEMODE_GUIDANCE);
    assert.equal(await codemode.render(promptInput(["read"]), {} as never), undefined);

    const fileReference = sectionFor("file-reference-guidance");
    assert.ok(fileReference);
    assert.match(
      String(await fileReference.render(promptInput(["read"]), {} as never)),
      /^Tokens prefixed with @ are paths/,
    );
    assert.equal(await fileReference.render(promptInput(["bash"]), {} as never), undefined);
  } finally {
    await closeSurface(opened);
  }
});

test("one registry belongs to one host surface: a second factory call on it fails loudly", async () => {
  const registry = createPromptRegistry();
  const opened = await openSurface(registry);
  try {
    assert.throws(
      () =>
        createHostTools({
          artifactDir: opened.artifactDir,
          jobs: new JobRegistry(),
          plan: fakePlan(),
          prompt: registry,
          copyJson: ((value: unknown) => value) as unknown as CopyJson,
          hold: () => {
            throw new Error("hold is unused by these tests");
          },
          waitForDecision: ((pending: Promise<unknown>) => pending) as never,
        }),
      /prompt section "tool-codemode" is already registered/,
    );
  } finally {
    await closeSurface(opened);
  }
});

test("host settings install the shell-limits wrap after job-controls and before the boundary", async () => {
  const settings = hostSettingsDefaults("openrouter/test-model");
  const opened = await openSurface(createPromptRegistry(), {
    hostSettings: () => settings,
    decisions: new Decisions(),
  });
  try {
    const names = opened.surface.extensions.map((extension) => extension.name);
    const shellLimits = opened.surface.extensions.find(
      (extension) => extension.name === "shell-limits",
    );
    assert.ok(shellLimits, "the shell-limits extension is installed");
    // Which shell tools exist is platform-dependent (powershell is not installed on
    // Linux); every wrap it carries is a shell tool, and bash is the always-installed one.
    const wrappedNames =
      shellLimits.wraps?.map((wrap) => ("tool" in wrap ? wrap.tool : undefined)) ?? [];
    assert.equal(wrappedNames.includes("bash"), true);
    assert.equal(
      wrappedNames.every((name) => name === "bash" || name === "powershell"),
      true,
    );
    // The plan's order: after the job-control wrap, and the boundary still last.
    assert.equal(names.indexOf("shell-limits"), names.indexOf("job-controls") + 1);
    assert.equal(names.at(-1), "tool-result-boundary");
    assert.equal(names.indexOf("shell-limits") < names.indexOf("tool-result-boundary"), true);
    // The gate is installed too (a decision broker is given), so a default preset has a reader.
    assert.equal(names.includes("permission-gate"), true);

    // The wrap reads the live host settings: the description and window at resolution,
    // the timeout the getter returns when the call executes.
    const wrap = shellLimits.wraps?.find(
      (candidate) => "tool" in candidate && candidate.tool === "bash",
    );
    assert.ok(wrap !== undefined && "tool" in wrap);
    const fakeBash = {
      name: "bash",
      description: "Run a command.",
      parameters: {},
      async execute() {
        return { output: [{ type: "text", text: "ok" }] };
      },
    } as unknown as ToolRegistration;
    const wrapped = wrap.wrap(fakeBash);
    assert.deepEqual(wrapped.outputLimits, {
      retain: "tail",
      maxBytes: settings.shell.maxOutputBytes,
    });
    assert.match(
      wrapped.description,
      /120 seconds by default, clamps a requested timeout at 600 seconds, and caps output at 50 KB; on expiry the command moves to the background as a job instead of being killed\.$/,
    );
  } finally {
    await closeSurface(opened);
  }
});

test("the codemode-description wrap gives the Run Code row its title field", async () => {
  const opened = await openSurface(createPromptRegistry());
  try {
    const names = opened.surface.extensions.map((extension) => extension.name);
    // Installed beside Code Mode itself; the result boundary still ends the list.
    assert.equal(names.indexOf("codemode-description"), names.indexOf("codemode") + 1);
    assert.equal(names.at(-1), "tool-result-boundary");

    const codemode = opened.surface.extensions
      .find((extension) => extension.name === "codemode")
      ?.tools?.find((tool) => tool.name === CODEMODE_TOOL_NAME);
    assert.ok(codemode, "Pi's codemode tool is installed");
    const described = wrapOf(opened.surface, "codemode-description", CODEMODE_TOOL_NAME)(codemode);

    // One flat object: an intersection would hide both fields from the model.
    const parameters = described.parameters as Record<string, unknown>;
    assert.deepEqual(Object.keys(parameters), ["type", "properties", "required"]);
    const properties = parameters["properties"] as Record<string, Record<string, unknown>>;
    assert.deepEqual(Object.keys(properties), ["code", "description"]);
    assert.deepEqual(parameters["required"], ["code", "description"]);
    assert.equal(properties["description"]?.["type"], "string");
    assert.match(String(properties["description"]?.["description"]), /5-10 words/);

    // A grammar tool requires exactly one required string property; the field is the
    // second, so the pinned declaration is dropped. Every other field is the tool's own.
    assert.equal(described.constrainedSampling, undefined);
    assert.equal(described.description, codemode.description);
    assert.equal(described.callers, codemode.callers);
    assert.equal(described.replay, codemode.replay);
    assert.equal(described.outputLimits, codemode.outputLimits);
    // `Reflect.get` keeps the lint's unbound-method rule from reading a method reference.
    assert.equal(Reflect.get(described, "execute"), Reflect.get(codemode, "execute"));
  } finally {
    await closeSurface(opened);
  }
});

test("the installed visibility wrap gates Pi's actual SDK section on the resolved offer", async () => {
  const opened = await openSurface();
  const registry = createRegistry();
  const disposers: Array<() => void> = [];
  try {
    for (const extension of opened.surface.extensions) {
      registry.install(extension);
      disposers.push(() => registry.uninstall(extension));
    }
    const snapshot = registry.snapshot();
    const visibility = snapshot.extension("codemode-visibility");
    assert.ok(visibility, "the presentation extension is installed");
    assert.equal(visibility.tools, undefined, "visibility installs no additional tools");
    assert.equal(visibility.wraps?.length, 1);
    const wrap = visibility.wraps[0];
    assert.ok(wrap !== undefined && "section" in wrap);
    assert.equal(wrap.section, "codemode");
    const original = snapshot
      .extension("codemode")
      ?.sections?.find((section) => section.key === wrap.section);
    assert.ok(original, "the wrapper targets the actual pinned Pi section");
    const wrapped = wrap.wrap(original);
    assert.deepEqual(
      Object.entries(wrapped).filter(([key]) => key !== "render"),
      Object.entries(original).filter(([key]) => key !== "render"),
    );
    const read = opened.surface.childToolPolicies.composed.find((tool) => tool.name === "read");
    assert.ok(read);
    const offered = promptInput([CODEMODE_TOOL_NAME]);
    const input: PromptInput = {
      ...offered,
      agent: { ...offered.agent, callable: [read], extensions: opened.surface.extensions },
    };
    const context = {} as Parameters<typeof original.render>[1];
    const providerOutput = await original.render(input, context);
    assert.equal(typeof providerOutput, "string");
    assert.match(String(providerOutput), /read/);
    assert.equal(await wrapped.render(input, context), providerOutput);

    // A callable SDK entry remains, but removing the direct scripting route hides all of it.
    const hidden = { ...input, agent: { ...input.agent, tools: [] } };
    assert.equal(await original.render(hidden, context), providerOutput);
    assert.equal(wrapped.render(hidden, context), undefined);
    assert.equal(await wrapped.render(input, context), providerOutput);
    const names = opened.surface.extensions.map((extension) => extension.name);
    assert.equal(names.indexOf("codemode-visibility"), names.indexOf("codemode-description") + 1);
    assert.equal(names.at(-3), COMMAND_FLOOR_EXTENSION_NAME);
    assert.equal(names.at(-2), LOOP_HYGIENE_EXTENSION_NAME);
    assert.equal(names.at(-1), "tool-result-boundary");
  } finally {
    for (const dispose of disposers.reverse()) dispose();
    try {
      assert.deepEqual(registry.snapshot().installed(), [], "fixture registrations were removed");
    } finally {
      // Owns and closes the Code Mode worker-backed sandbox as well as the tool surface.
      await closeSurface(opened);
    }
  }
});

test("the sandbox extension sits outside file observation and inside the permission gate", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    sandbox: { defaultMode: () => "workspace-write", additionalWritableRoots: () => [] },
  });
  try {
    const names = opened.surface.extensions.map((extension) => extension.name);
    const sandboxIndex = names.indexOf("sandbox-policy");
    assert.ok(sandboxIndex >= 0, "the sandbox extension is installed");
    // The plan's order: applied after the secret-path policy, which itself is applied after file
    // observation (both fences sit outside the observed-file bookkeeping), and before the
    // permission gate (a read-only preset refuses first).
    assert.equal(sandboxIndex, names.indexOf("secret-path-policy") + 1);
    assert.equal(sandboxIndex > names.indexOf("file-observation-policy"), true);
    // The read envelope is the innermost file wrap: array order is inner to outer, so its
    // index is below the observation wrap that must see its typed refusals.
    assert.equal(names.indexOf("read-details") < names.indexOf("file-observation-policy"), true);
    assert.equal(sandboxIndex < names.indexOf("permission-gate"), true);
    assert.equal(names.at(-1), "tool-result-boundary");

    const sandboxExtension = opened.surface.extensions[sandboxIndex];
    assert.ok(sandboxExtension);
    const wrapped = (sandboxExtension.wraps ?? []).flatMap((wrap) =>
      "tool" in wrap ? [wrap.tool] : [],
    );
    assert.equal(wrapped.includes("bash"), true);
    assert.equal(wrapped.includes("write"), true);
    assert.equal(wrapped.includes("edit"), true);
    assert.equal(
      wrapped.every((name) => ["bash", "powershell", "write", "edit"].includes(name)),
      true,
    );

    // The live policy reaches the runtime context, root included.
    const assembly = await opened.registry.assemble({ sessionId: "s1", cwd: "/ws" });
    const policy = assembly.contexts.find(
      (context) => context.name === SANDBOX_POLICY_CONTEXT_NAME,
    );
    assert.ok(policy, "the sandbox policy context is registered");
    assert.match(policy.text, /file policy: workspace-write/);
    assert.match(policy.text, /"\/ws"/);
  } finally {
    await closeSurface(opened);
  }
});

test("without the sandbox option neither the wraps nor the context are installed", async () => {
  const opened = await openSurface();
  try {
    assert.equal(
      opened.surface.extensions.some((extension) => extension.name === "sandbox-policy"),
      false,
    );
    assert.deepEqual(
      (await opened.registry.assemble({ sessionId: "s1", cwd: "/ws" })).contexts.map(
        (context) => context.name,
      ),
      ["permission:preset"],
    );
  } finally {
    await closeSurface(opened);
  }
});

test("without a settings reader no shell-limits wrap is installed", async () => {
  const opened = await openSurface();
  try {
    assert.equal(
      opened.surface.extensions.some((extension) => extension.name === "shell-limits"),
      false,
    );
    assert.equal(opened.surface.extensions.at(-1)?.name, "tool-result-boundary");
  } finally {
    await closeSurface(opened);
  }
});

test("the lsp tool is read-only, installed only with a seam, and bounded by the boundary", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    lsp: fakeLsp(),
  });
  try {
    const installed = opened.surface.extensions.find((extension) => extension.name === "lsp-tool");
    assert.ok(installed, "the lsp-tool extension is installed");
    assert.deepEqual(
      installed.tools?.map((tool) => tool.name),
      ["lsp"],
    );
    // The boundary wraps it: its rendered text is what can exceed the inline cap.
    const boundary = opened.surface.extensions.find(
      (extension) => extension.name === "tool-result-boundary",
    );
    assert.ok(boundary);
    const boundedNames = (boundary.wraps ?? []).map((wrap) =>
      "tool" in wrap ? wrap.tool : undefined,
    );
    assert.equal(boundedNames.includes("lsp"), true);
    // Read-only: the permission gate does not wrap it.
    for (const name of ["permission-gate"]) {
      const gate = opened.surface.extensions.find((extension) => extension.name === name);
      assert.ok(gate, `${name} is installed with a decision broker`);
      const gatedNames = (gate.wraps ?? []).map((wrap) => ("tool" in wrap ? wrap.tool : undefined));
      assert.equal(gatedNames.includes("lsp"), false, `${name} does not wrap lsp`);
    }
    // The guidance section is carried but renders only while the tool is offered.
    const carrier = opened.surface.extensions.find(
      (extension) => extension.name === "prompt-contributions",
    );
    const section = carrier?.sections?.find((candidate) => candidate.key === "tool-lsp");
    assert.ok(section);
    assert.equal(await section.render(promptInput(["lsp"]), {} as never), LSP_GUIDANCE);
    assert.equal(await section.render(promptInput(["read"]), {} as never), undefined);
  } finally {
    await closeSurface(opened);
  }
  // No seam, no tool: a host with no language-server backend advertises none.
  const without = await openSurface();
  try {
    assert.equal(
      without.surface.extensions.some((extension) => extension.name === "lsp-tool"),
      false,
    );
  } finally {
    await closeSurface(without);
  }
});

/** The wrap one extension applies to one tool name, for a direct resolution. */
function wrapOf(
  surface: HostTools,
  extensionName: string,
  toolName: string,
): (tool: ToolRegistration) => ToolRegistration {
  const extension = surface.extensions.find((candidate) => candidate.name === extensionName);
  const wrap = extension?.wraps?.find(
    (candidate) => "tool" in candidate && candidate.tool === toolName,
  );
  assert.ok(wrap !== undefined && "tool" in wrap, extensionName + " wraps " + toolName);
  return (tool) => wrap.wrap(tool);
}

/** A stand-in registration carrying one parameter schema the wrappers can rebuild. */
function fakeTool(name: string, parameters: ToolRegistration["parameters"]): ToolRegistration {
  return {
    name,
    description: name,
    parameters,
    async execute() {
      return { output: [{ type: "text", text: "ok" }] };
    },
  };
}

test("mutating tools are sequential and read-only tools keep the parallel default", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    sandbox: { defaultMode: () => "workspace-write", additionalWritableRoots: () => [] },
  });
  try {
    const toolsOf = (name: string): readonly ToolRegistration[] =>
      opened.surface.extensions.find((extension) => extension.name === name)?.tools ?? [];
    assert.deepEqual(
      toolsOf("host-session-tools").map((tool) => [tool.name, tool.executionMode]),
      [
        ["todo_write", "sequential"],
        ["present", "sequential"],
      ],
    );
    assert.deepEqual(
      toolsOf("job-controls").map((tool) => [tool.name, tool.executionMode]),
      [
        ["job_list", undefined],
        ["job_output", undefined],
        ["job_kill", "sequential"],
      ],
    );
    // Searches and reads stay on the parallel default: no executionMode declared.
    assert.equal(
      toolsOf("workspace-read-tools").every((tool) => tool.executionMode === undefined),
      true,
    );
    // The waiting-decision tools are sequential too: a batch containing one waits for
    // it, and two parked calls cannot interleave their interrupted→running writes.
    assert.deepEqual(
      toolsOf("waiting-decision-tools").map((tool) => [tool.name, tool.executionMode]),
      [
        ["ask_user_question", "sequential"],
        ["exit_plan_mode", "sequential"],
      ],
    );

    // The shell's final schema is the job-tracking one with the sandbox escalation
    // fields appended after it: description is first and required, and the wrapper is
    // sequential through every later spread.
    const shell = fakeTool(
      "bash",
      Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
    );
    const tracked = wrapOf(opened.surface, "job-controls", "bash")(shell);
    const sandboxed = wrapOf(opened.surface, "sandbox-policy", "bash")(tracked);
    const schema = sandboxed.parameters as TObject;
    assert.deepEqual(Object.keys(schema.properties), [
      "description",
      "command",
      "timeout",
      "run_in_background",
      "sandbox_permissions",
      "justification",
    ]);
    assert.deepEqual(schema.required, ["description", "command"]);
    assert.equal(sandboxed.executionMode, "sequential");

    for (const name of ["write", "edit"]) {
      const wrapped = wrapOf(
        opened.surface,
        "file-observation-policy",
        name,
      )(fakeTool(name, Type.Object({ path: Type.String() })));
      assert.equal(wrapped.executionMode, "sequential");
    }
    const read = wrapOf(
      opened.surface,
      "file-observation-policy",
      "read",
    )(fakeTool("read", Type.Object({ path: Type.String() })));
    assert.equal(read.executionMode, undefined);
  } finally {
    await closeSurface(opened);
  }
});

/** The coding tools the composition root installs outside this factory's extensions. */
const APP_INSTALLED_TOOL_NAMES = ["read", "write", "edit", "bash"] as const;

test("every installed tool is exclusive unless the read-only allowlist names it", async () => {
  // The fullest surface: every optional capability installed, so the enumeration covers
  // each tool the host can offer.
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    lsp: fakeLsp(),
    subagents: fakeSubagents(),
    terminals: terminalService(),
    skills: fakeSkills(),
    goal: {} as Goal,
    schedule: fakeSchedule(),
    reload: { validate: async () => ({ ok: true }), apply: () => {} },
  });
  try {
    const extensions = opened.surface.extensions;
    // The boundary is last, the loop check is next-to-last, the command floor is the
    // outermost policy wrap, and the execution-mode policy sits just inside them.
    assert.equal(extensions.at(-1)?.name, "tool-result-boundary");
    assert.equal(extensions.at(-2)?.name, LOOP_HYGIENE_EXTENSION_NAME);
    assert.equal(extensions.at(-3)?.name, COMMAND_FLOOR_EXTENSION_NAME);
    const policy = extensions.at(-4);
    assert.equal(policy?.name, EXECUTION_MODE_EXTENSION_NAME);
    const wraps = policy?.wraps ?? [];
    const wrapFor = (name: string): ((tool: ToolRegistration) => ToolRegistration) => {
      const wrap = wraps.find((candidate) => "tool" in candidate && candidate.tool === name);
      assert.ok(wrap !== undefined && "tool" in wrap, name + " is covered by the policy");
      return (tool) => wrap.wrap(tool);
    };

    const installed = [...installedToolNames(opened.surface), ...APP_INSTALLED_TOOL_NAMES];
    for (const name of new Set(installed)) {
      const marked = wrapFor(name)(fakeTool(name, Type.Object({})));
      if (READ_ONLY_TOOL_NAMES.has(name)) {
        // The policy itself leaves a listed tool on the parallel default (a tool that
        // declares its own mode keeps it; get_goal does).
        assert.equal(marked.executionMode, undefined, name + " may overlap");
      } else {
        assert.equal(marked.executionMode, "sequential", name + " is exclusive");
      }
    }
    // The allowlist is the review point in both directions: no stale entry, no tool that
    // is absent from it and only accidentally exclusive.
    for (const name of READ_ONLY_TOOL_NAMES) {
      assert.equal(new Set(installed).has(name), true, name + " is installed");
    }
    // A mode an earlier wrapper or the tool itself declares is never overwritten.
    const declaredParallel = {
      ...fakeTool("todo_write", Type.Object({})),
      executionMode: "parallel" as const,
    };
    assert.equal(wrapFor("todo_write")(declaredParallel).executionMode, "parallel");
    assert.equal(
      wrapFor("codemode")(fakeTool("codemode", Type.Object({}))).executionMode,
      "sequential",
    );
    assert.equal(
      wrapFor("job_output")(fakeTool("job_output", Type.Object({}))).executionMode,
      undefined,
    );
  } finally {
    await closeSurface(opened);
  }
});

test("the loop check wraps the composed surface and observes a gate refusal", async () => {
  const calls: RepeatCall[] = [];
  const errors: unknown[] = [];
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    onRepeatCall: (repeat) => {
      calls.push(repeat);
    },
    onRepeatCallError: (error) => {
      errors.push(error);
    },
  });
  try {
    assert.equal(opened.surface.loopHygiene instanceof LoopHygiene, true);
    const loop = wrapOf(opened.surface, LOOP_HYGIENE_EXTENSION_NAME, "write");
    const gate = wrapOf(opened.surface, "permission-gate", "write");
    const write = loop(
      gate(fakeTool("write", Type.Object({ path: Type.String(), content: Type.String() }))),
    );
    const api = {
      conversationId: 7,
      callId: "call-1",
      snapshot: async () => ({ preset: "read-only" }),
    } as unknown as ToolExecutionApi;
    const args = { path: "existing.txt", content: "body" };
    for (let index = 0; index < 3; index += 1) {
      const result = await write.execute(args as never, api, {} as never);
      assert.equal(result.isError, true);
      assert.equal((result.details as { code?: unknown }).code, "permission_denied");
      assert.match(textOutputOf(result), /read-only/);
    }
    assert.deepEqual(
      calls.map((call) => call.count),
      [3],
      "the refused third call is counted",
    );
    assert.match(calls[0]?.text ?? "", /^You are repeating the exact same tool call/);
    assert.deepEqual(errors, []);

    // The loop extension covers every composed name, not only the gated ones.
    const wraps =
      opened.surface.extensions.find((entry) => entry.name === LOOP_HYGIENE_EXTENSION_NAME)
        ?.wraps ?? [];
    const wrapped = new Set(wraps.flatMap((wrap) => ("tool" in wrap ? [wrap.tool] : [])));
    for (const name of new Set([
      ...installedToolNames(opened.surface),
      ...APP_INSTALLED_TOOL_NAMES,
    ])) {
      assert.equal(wrapped.has(name), true, name + " is covered by the loop check");
    }

    // A nested Code Mode call never updates the chain; the agent's own call does.
    calls.length = 0;
    const nested = { ...api, callId: "call-2/c0" };
    for (let index = 0; index < 3; index += 1) {
      await loop(fakeTool("read", Type.Object({ path: Type.String() }))).execute(
        { path: "a" } as never,
        nested,
        {} as never,
      );
    }
    assert.deepEqual(calls, []);
  } finally {
    await closeSurface(opened);
  }
});

test("a throwing repeat hook is reported without changing the tool result", async () => {
  const errors: unknown[] = [];
  const opened = await openSurface(createPromptRegistry(), {
    onRepeatCall: () => {
      throw new Error("hook boom");
    },
    onRepeatCallError: (error) => {
      errors.push(error);
    },
  });
  try {
    const loop = wrapOf(opened.surface, LOOP_HYGIENE_EXTENSION_NAME, "read");
    const tool = loop(fakeTool("read", Type.Object({ path: Type.String() })));
    const api = { conversationId: 7, callId: "call-1" } as unknown as ToolExecutionApi;
    let result: ToolExecutionResult | ToolPark | undefined;
    for (let index = 0; index < 3; index += 1) {
      result = await tool.execute({ path: "a" } as never, api, {} as never);
    }
    assert.ok(result !== undefined);
    assert.equal(result.isError, undefined);
    assert.equal(textOutputOf(result), "ok");
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /hook boom/);
  } finally {
    await closeSurface(opened);
  }
});

/** The model-visible text of one result, for the error sentences these tests assert. */
function textOutputOf(result: ToolExecutionResult | ToolPark): string {
  assert.ok(!isToolPark(result), "tool fixture completes without parking");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** The canonical structured value of one successful call must satisfy its declared schema. */
function assertStructured(tool: ToolRegistration, result: ToolExecutionResult | ToolPark): void {
  assert.ok(!isToolPark(result), "structured fixture completes without parking");
  assert.ok(tool.structuredOutputSchema !== undefined, tool.name + " declares a schema");
  assert.notEqual(result.isError, true, tool.name + " succeeds");
  assert.equal(
    Value.Check(tool.structuredOutputSchema, result.structuredOutput),
    true,
    tool.name + " returns a value that validates",
  );
}

test("every host-owned tool declares a schema its canonical value satisfies", async () => {
  const answered = answeredBroker();
  const opened = await openSurface(createPromptRegistry(), {
    decisions: answered.broker,
    lsp: fakeLsp(),
  });
  const workspace = await mkdtemp(join(tmpdir(), "da-structured-"));
  try {
    await writeFile(join(workspace, "a.ts"), "export const a = 1;\n");
    const env = confinedEnv(workspace);
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (extra: Record<string, unknown> = {}): ToolExecutionApi =>
      ({
        conversationId: "c1",
        callId: "call-1",
        env,
        snapshot: async () => undefined,
        ...extra,
      }) as unknown as ToolExecutionApi;
    const toolNamed = (name: string): ToolRegistration => {
      const found = opened.surface.extensions
        .flatMap((extension) => extension.tools ?? [])
        .find((tool) => tool.name === name);
      assert.ok(found !== undefined, name + " is installed");
      return found;
    };

    // The workspace search tools.
    assertStructured(
      toolNamed("list_files"),
      await toolNamed("list_files").execute({} as never, toolApi(), {} as never),
    );
    assertStructured(
      toolNamed("glob_files"),
      await toolNamed("glob_files").execute({ pattern: "*.ts" } as never, toolApi(), {} as never),
    );
    assertStructured(
      toolNamed("grep_files"),
      await toolNamed("grep_files").execute({ pattern: "export" } as never, toolApi(), {} as never),
    );

    // The document writers.
    assertStructured(
      toolNamed("todo_write"),
      await toolNamed("todo_write").execute(
        { todos: [{ content: "ship it", status: "in_progress" }] } as never,
        toolApi({ commit }),
        {} as never,
      ),
    );
    assertStructured(
      toolNamed("present"),
      await toolNamed("present").execute(
        { files: [{ path: "a.ts" }] } as never,
        toolApi({ commit }),
        {} as never,
      ),
    );

    // The job roster's list (an empty roster is still a canonical value).
    assertStructured(
      toolNamed("job_list"),
      await toolNamed("job_list").execute({} as never, toolApi(), {} as never),
    );

    // The read-only LSP consumer.
    assertStructured(
      toolNamed("lsp"),
      await toolNamed("lsp").execute(
        { operation: "hover", file_path: "a.ts", line: 1, character: 1 } as never,
        toolApi(),
        {} as never,
      ),
    );

    // The two waiting-decision tools: their canonical value is what a program that
    // calls them through `executeTool()` receives.
    assertStructured(
      toolNamed("ask_user_question"),
      await toolNamed("ask_user_question").execute(
        {
          questions: [
            {
              id: "mode",
              question: "Which mode?",
              options: [{ label: "Fast" }, { label: "Careful" }],
            },
          ],
        } as never,
        toolApi({ commit }),
        {} as never,
      ),
    );
    assertStructured(
      toolNamed("exit_plan_mode"),
      await toolNamed("exit_plan_mode").execute(
        { plan: "# Plan\n\nScope: change nothing." } as never,
        toolApi({ commit }),
        {} as never,
      ),
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
    await closeSurface(opened);
  }
});

test("the waiting tools keep their canonical value on the skipped path and omit it on invalid input", async () => {
  const answered = answeredBroker();
  const opened = await openSurface(createPromptRegistry(), { decisions: answered.broker });
  try {
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const toolNamed = (name: string): ToolRegistration => {
      const found = opened.surface.extensions
        .flatMap((extension) => extension.tools ?? [])
        .find((tool) => tool.name === name);
      assert.ok(found !== undefined, name + " is installed");
      return found;
    };
    const ask = toolNamed("ask_user_question");
    assert.ok(ask.structuredOutputSchema !== undefined);
    const oneQuestion = {
      questions: [{ id: "mode", question: "Which?", options: [{ label: "A" }, { label: "B" }] }],
    };

    // The skipped path keeps the canonical value beside its error detail.
    answered.answer([]);
    const skipped = await ask.execute(oneQuestion as never, toolApi(), {} as never);
    assert.equal(skipped.isError, true);
    assert.deepEqual(skipped.structuredOutput, { answers: [{ id: "mode", selected: [] }] });
    assert.equal(Value.Check(ask.structuredOutputSchema, skipped.structuredOutput), true);

    // Invalid input is an error result with no canonical value: the schema requires
    // `answers`, and nothing was asked, so there is none to report.
    const invalid = await ask.execute(
      {
        questions: [
          { id: "mode", question: "Which?", options: [{ label: "A" }, { label: "B" }] },
          { id: "mode", question: "Again?", options: [{ label: "C" }, { label: "D" }] },
        ],
      } as never,
      toolApi(),
      {} as never,
    );
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredOutput, undefined);

    // `exit_plan_mode` has no canonical value when its input is refused either.
    const refused = await toolNamed("exit_plan_mode").execute(
      { plan: "   " } as never,
      toolApi(),
      {} as never,
    );
    assert.equal(refused.isError, true);
    assert.equal(refused.structuredOutput, undefined);
  } finally {
    await closeSurface(opened);
  }
});

test("a question's header reaches the broker, and the answer echoes the selected labels", async () => {
  const answered = answeredBroker();
  const opened = await openSurface(createPromptRegistry(), { decisions: answered.broker });
  try {
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const ask = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((tool) => tool.name === "ask_user_question");
    assert.ok(ask !== undefined, "ask_user_question is installed");

    answered.answer(["opt-2"]);
    const headed = await ask.execute(
      {
        questions: [
          {
            id: "mode",
            question: "Which mode?",
            header: "Confirm",
            options: [{ label: "Fast" }, { label: "Careful" }],
          },
        ],
      } as never,
      toolApi(),
      {} as never,
    );
    assert.equal(headed.isError, false);
    assert.deepEqual(headed.structuredOutput, {
      answers: [{ id: "mode", selected: ["Careful"] }],
    });
    // The heading is the broker's own field: the card reads it from there, not from
    // the tool's text output.
    const [headedQuestion] = answered.askedQuestions();
    assert.equal(headedQuestion?.header, "Confirm");

    // A question the model gave no heading for keeps the field absent, never empty.
    answered.answer(["opt-1"]);
    await ask.execute(
      {
        questions: [{ id: "plain", question: "Which?", options: [{ label: "A" }] }],
      } as never,
      toolApi(),
      {} as never,
    );
    const questions = answered.askedQuestions();
    assert.equal(questions.length, 2);
    const plainQuestion = questions[1];
    assert.equal("header" in (plainQuestion ?? {}), false);
  } finally {
    await closeSurface(opened);
  }
});

test("a question with no options asks for free text and returns the reader's words", async () => {
  const answered = answeredBroker();
  const opened = await openSurface(createPromptRegistry(), { decisions: answered.broker });
  try {
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const ask = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((tool) => tool.name === "ask_user_question");
    assert.ok(ask !== undefined, "ask_user_question is installed");

    // `options` is optional: omitting it is a free-text question, not invalid input.
    answered.answer([], "Use the staging key.");
    const freeText = await ask.execute(
      { questions: [{ id: "free", question: "Which key should I use?" }] } as never,
      toolApi(),
      {} as never,
    );
    assert.equal(freeText.isError, false);
    assert.deepEqual(freeText.structuredOutput, {
      answers: [{ id: "free", selected: [], custom: "Use the staging key." }],
    });
    assert.ok(ask.structuredOutputSchema !== undefined);
    assert.equal(Value.Check(ask.structuredOutputSchema, freeText.structuredOutput), true);

    // The broker received a zero-option question that offers the reader's own answer.
    const [question] = answered.askedQuestions();
    assert.deepEqual(question?.options, []);
    assert.equal(question?.ownAnswer, true);
  } finally {
    await closeSurface(opened);
  }
});

test("a plan review's denial is a failed call carrying the reader's words", async () => {
  const answered = answeredBroker();
  // The approval path asserts the ordinary result first; a stay-on fake keeps the mode
  // on for the denial and discussion cases that follow in this one surface.
  const opened = await openSurface(createPromptRegistry(), {
    decisions: answered.broker,
    plan: fakePlan(true, true),
  });
  try {
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const propose = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(propose !== undefined, "exit_plan_mode is installed");
    const plan = "# Plan\n\nScope: change nothing.";

    // An approval stays an ordinary result carrying the canonical value.
    assertStructured(propose, await propose.execute({ plan } as never, toolApi(), {} as never));

    // A denial is a failed call: the failure is what makes the model revise.
    answered.decidePlan("deny", "too broad");
    const denied = await propose.execute({ plan } as never, toolApi(), {} as never);
    assert.equal(denied.isError, true);
    const deniedDetails = denied.details as { status?: string; feedback?: string };
    assert.equal(deniedDetails.status, "rejected");
    assert.equal(deniedDetails.feedback, "too broad");
    assert.equal(textOutputOf(denied).includes("The reader rejected the plan. too broad"), true);
    // The canonical value stays on the failed path: a program can read the decision.
    assert.ok(propose.structuredOutputSchema !== undefined);
    assert.equal(Value.Check(propose.structuredOutputSchema, denied.structuredOutput), true);

    // Blank words are "none recorded": the host's own sentence stands, and a discussion
    // is the same failed shape.
    answered.decidePlan("discuss", "   ");
    const discussed = await propose.execute({ plan } as never, toolApi(), {} as never);
    assert.equal(discussed.isError, true);
    assert.equal(
      (discussed.details as { feedback?: string }).feedback,
      "The reader wants to discuss the plan before approving it.",
    );
    // The default sentence is stated once, not repeated beside the denial clause.
    assert.equal(
      textOutputOf(discussed),
      "The reader wants to discuss the plan before approving it.",
    );
  } finally {
    await closeSurface(opened);
  }
});

test("exit_plan_mode is installed in a fresh catalog and fails while plan mode is off", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    plan: fakePlan(false),
  });
  try {
    const tool = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((candidate) => candidate.name === "exit_plan_mode");
    assert.ok(tool !== undefined, "exit_plan_mode is installed");
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const refused = await tool.execute(
      { plan: "# Plan\n\nScope: nothing." } as never,
      toolApi(),
      {} as never,
    );
    assert.equal(refused.isError, true);
    assert.equal((refused.details as { code?: string }).code, "PLAN_MODE_OFF");
    assert.equal(textOutputOf(refused).includes("requires plan mode to be on"), true);
    assert.equal(refused.structuredOutput, undefined);
  } finally {
    await closeSurface(opened);
  }
});

test("exit_plan_mode refuses a plan without a # heading before any review", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: answeredBroker().broker,
  });
  try {
    const commit = async (change: (tx: unknown) => unknown): Promise<unknown> =>
      change({ doc: async () => ({}) });
    const toolApi = (): ToolExecutionApi =>
      ({ conversationId: "c1", callId: "call-1", commit }) as unknown as ToolExecutionApi;
    const propose = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(propose !== undefined, "exit_plan_mode is installed");

    for (const plan of ["Do the thing.", "   ", "#Plan", "# "]) {
      const refused = await propose.execute({ plan } as never, toolApi(), {} as never);
      assert.equal(refused.isError, true, JSON.stringify(plan));
      assert.equal(refused.structuredOutput, undefined, JSON.stringify(plan));
      assert.match(
        textOutputOf(refused),
        /requires a non-empty markdown plan starting with a # heading/u,
        JSON.stringify(plan),
      );
    }
  } finally {
    await closeSurface(opened);
  }
});

test("the subagent tools install only when the host passes its subagent service", async () => {
  const without = await openSurface();
  try {
    assert.equal(
      without.surface.extensions.some((extension) => extension.name === "subagent-tools"),
      false,
    );
    const installed = without.surface.extensions.flatMap((extension) => extension.tools ?? []);
    for (const name of [
      "subagent",
      "subagent_fork",
      "send_message",
      "interrupt_agent",
      "list_agents",
      "wait_agent",
    ]) {
      assert.equal(
        installed.some((tool) => tool.name === name),
        false,
        name + " is absent",
      );
    }
    // Worktree creation stays excluded even without optional capabilities.
    assert.deepEqual(
      without.surface.childExcludedTools.map((tool) => tool.name),
      ["create_worktree"],
    );
  } finally {
    await closeSurface(without);
  }

  const opened = await openSurface(createPromptRegistry(), { subagents: fakeSubagents() });
  try {
    const extension = opened.surface.extensions.find(
      (candidate) => candidate.name === "subagent-tools",
    );
    assert.ok(extension, "the subagent-tools extension is installed");
    assert.deepEqual(
      extension.tools?.map((tool) => tool.name),
      ["subagent", "subagent_fork", "send_message", "interrupt_agent", "list_agents", "wait_agent"],
    );
    // The boundary is still last; list_agents' rows and wait_agent's closing message can both
    // exceed the inline cap, so both are bounded. An activation result is a few words.
    assert.equal(opened.surface.extensions.at(-1)?.name, "tool-result-boundary");
    const boundary = opened.surface.extensions.find(
      (candidate) => candidate.name === "tool-result-boundary",
    );
    const boundedNames = (boundary?.wraps ?? []).map((wrap) =>
      "tool" in wrap ? wrap.tool : undefined,
    );
    assert.equal(boundedNames.includes("list_agents"), true);
    assert.equal(boundedNames.includes("wait_agent"), true);
    assert.equal(boundedNames.includes("subagent"), false);
  } finally {
    await closeSurface(opened);
  }
});

test("the delegation tools follow the call's working directory", async () => {
  const opened = await openSurface(createPromptRegistry(), { subagents: fakeSubagents() });
  try {
    const follow = opened.surface.extensions.find(
      (extension) => extension.name === "working-directory-follow",
    );
    assert.ok(follow, "the working-directory follow is installed");
    const followed = (follow.wraps ?? []).map((wrap) => ("tool" in wrap ? wrap.tool : undefined));
    assert.equal(followed.includes("subagent"), true);
    assert.equal(followed.includes("subagent_fork"), true);
    // The control tools name an agent, not a path.
    assert.equal(followed.includes("send_message"), false);
    assert.equal(followed.includes("interrupt_agent"), false);
    assert.equal(followed.includes("list_agents"), false);
    assert.equal(followed.includes("wait_agent"), false);
  } finally {
    await closeSurface(opened);
  }
});

test("the selfdev reload seam installs the tool, its hook and the child exclusion", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    reload: { validate: async () => ({ ok: true }), apply: () => {} },
  });
  try {
    const extension = opened.surface.extensions.find(
      (candidate) => candidate.name === "host-reload",
    );
    assert.ok(extension, "the reload extension is installed");
    assert.deepEqual(
      extension.tools?.map((tool) => tool.name),
      ["reload_host"],
    );
    assert.equal(extension.hooks?.length, 1);
    assert.equal(
      opened.surface.childExcludedTools.some((tool) => tool.name === "reload_host"),
      true,
    );
    // Its failure result can carry compiler output, so the boundary bounds it.
    const boundary = opened.surface.extensions.find(
      (candidate) => candidate.name === "tool-result-boundary",
    );
    assert.equal(
      boundary?.wraps?.some((wrap) => "tool" in wrap && wrap.tool === "reload_host"),
      true,
    );
  } finally {
    await closeSurface(opened);
  }
});

test("the child exclusions list the interactive, goal and schedule tools the app removes", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    goal: {} as Goal,
    schedule: fakeSchedule(),
  });
  try {
    assert.deepEqual(
      opened.surface.childExcludedTools.map((tool) => tool.name),
      [
        "create_worktree",
        "ask_user_question",
        "exit_plan_mode",
        "get_goal",
        "create_goal",
        "update_goal",
        "schedule_create",
        "schedule_list",
        "schedule_view",
        "schedule_edit",
      ],
    );
  } finally {
    await closeSurface(opened);
  }

  // A host without a decision broker or a goal installs neither, so it excludes nothing
  // beyond what it actually carries.
  const withoutGoal = await openSurface(createPromptRegistry(), { decisions: new Decisions() });
  try {
    assert.deepEqual(
      withoutGoal.surface.childExcludedTools.map((tool) => tool.name),
      ["create_worktree", "ask_user_question", "exit_plan_mode"],
    );
  } finally {
    await closeSurface(withoutGoal);
  }
});

test("the schedule tools and their guidance install only with the scheduler", async () => {
  const sectionsOf = (surface: OpenedSurface["surface"]): readonly string[] =>
    (surface.extensions.find((entry) => entry.name === "prompt-contributions")?.sections ?? []).map(
      (section) => section.key,
    );
  const opened = await openSurface(createPromptRegistry(), { schedule: fakeSchedule() });
  try {
    const names = installedToolNames(opened.surface);
    for (const name of ["schedule_create", "schedule_list", "schedule_view", "schedule_edit"]) {
      assert.equal(names.includes(name), true, name);
    }
    assert.equal(
      opened.surface.extensions.some((extension) => extension.name === "schedule-tools"),
      true,
    );
    assert.equal(sectionsOf(opened.surface).includes("tool-schedule"), true);
    const section = opened.surface.extensions
      .find((entry) => entry.name === "prompt-contributions")
      ?.sections?.find((candidate) => candidate.key === "tool-schedule");
    assert.ok(section !== undefined);
    assert.equal(
      await section.render(promptInput(["schedule_create"]), {} as never),
      SCHEDULE_GUIDANCE,
    );
    assert.equal(await section.render(promptInput(["bash"]), {} as never), undefined);
  } finally {
    await closeSurface(opened);
  }

  // A host with no scheduler advertises none of the four and installs no section.
  const without = await openSurface(createPromptRegistry());
  try {
    assert.equal(
      installedToolNames(without.surface).some((name) => name.startsWith("schedule_")),
      false,
    );
    assert.equal(sectionsOf(without.surface).includes("tool-schedule"), false);
    assert.equal(
      without.surface.extensions.some((extension) => extension.name === "schedule-tools"),
      false,
    );
  } finally {
    await closeSurface(without);
  }
});

test("the host's subagent predicate reaches the permission gate", async () => {
  const seen: string[] = [];
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    isSubagent: (conversationId) => {
      seen.push(conversationId);
      return conversationId === "7";
    },
  });
  try {
    const wrapped = wrapOf(
      opened.surface,
      "permission-gate",
      "write",
    )(fakeTool("write", Type.Object({ path: Type.String(), content: Type.String() })));
    const api = {
      conversationId: 7,
      callId: "call-1",
      snapshot: async () => ({ preset: "ask" }),
    } as unknown as ToolExecutionApi;
    const result = await wrapped.execute(
      { path: "child.txt", content: "hi" } as never,
      api,
      {} as never,
    );
    assert.deepEqual(seen, ["7"]);
    assert.equal(result.isError, true);
    assert.match(textOutputOf(result), /approval prompts are disabled in this subagent session/);
  } finally {
    await closeSurface(opened);
  }
});

test("exit_plan_mode's plan parameter copy names the heading and the optional labels", async () => {
  // The model has no referent for "the reference": the parameter copy names the three
  // optional labels directly, which was the only model-visible occurrence the sweep found.
  const opened = await openSurface(createPromptRegistry(), { decisions: new Decisions() });
  try {
    const propose = opened.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((tool) => tool.name === "exit_plan_mode");
    assert.ok(propose !== undefined, "exit_plan_mode is installed");
    const properties = (propose.parameters as TObject).properties as Record<
      string,
      { readonly description?: string }
    >;
    const description = properties["plan"]?.description ?? "";
    assert.equal(description.includes("reference"), false);
    assert.equal(description.includes("Three optional labels"), true);
    assert.equal(description.includes("starting with a # heading that names it"), true);
  } finally {
    await closeSurface(opened);
  }
});

/** A terminal service over stub backends: wiring tests never spawn a PTY. */
function terminalService(types: readonly string[] = ["shell"]): TerminalSessionService {
  const service = new TerminalSessionService();
  for (const type of types) {
    service.registerBackend({
      type,
      async spawn() {
        throw new Error("the wiring test never spawns");
      },
    });
  }
  return service;
}

/** The tool names every installed extension contributes. */
function installedToolNames(surface: HostTools): string[] {
  return surface.extensions.flatMap((extension) =>
    (extension.tools ?? []).map((tool) => tool.name),
  );
}

test("terminal tools and their guidance install only with a registered backend", async () => {
  const carrierSections = (surface: HostTools): readonly string[] =>
    surface.extensions
      .find((extension) => extension.name === "prompt-contributions")
      ?.sections?.map((section) => section.key) ?? [];

  const withBackend = await openSurface(createPromptRegistry(), {
    terminals: terminalService(["shell"]),
  });
  try {
    const names = installedToolNames(withBackend.surface);
    for (const name of TERMINAL_TOOL_NAMES) assert.equal(names.includes(name), true, name);
    const extension = withBackend.surface.extensions.find(
      (entry) => entry.name === "terminal-tools",
    );
    assert.ok(extension, "the terminal-tools extension is installed");
    // Upstream's order: the guidance section follows the job section and precedes LSP.
    const lspIndex = SECTION_KEYS.indexOf("tool-lsp");
    assert.ok(lspIndex > 0);
    assert.deepEqual(carrierSections(withBackend.surface), [
      ...SECTION_KEYS.slice(0, lspIndex),
      "tool-pty",
      ...SECTION_KEYS.slice(lspIndex),
    ]);
    const pty = withBackend.surface.extensions
      .find((entry) => entry.name === "prompt-contributions")
      ?.sections?.find((section) => section.key === "tool-pty");
    assert.ok(pty !== undefined);
    assert.equal(await pty.render(promptInput(["terminal_open"]), {} as never), TERMINAL_GUIDANCE);
    assert.equal(await pty.render(promptInput(["bash"]), {} as never), undefined);
  } finally {
    await closeSurface(withBackend);
  }

  // A composed service with no backend (Windows) advertises nothing: every call would fail.
  const noBackend = await openSurface(createPromptRegistry(), {
    terminals: terminalService([]),
  });
  try {
    assert.equal(
      noBackend.surface.extensions.some((entry) => entry.name === "terminal-tools"),
      false,
    );
    const names = installedToolNames(noBackend.surface);
    for (const name of TERMINAL_TOOL_NAMES) assert.equal(names.includes(name), false, name);
    assert.deepEqual(carrierSections(noBackend.surface), SECTION_KEYS);
  } finally {
    await closeSurface(noBackend);
  }
});

test("the terminal tools join the gate, the directory follow and the boundary", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    terminals: terminalService(["shell"]),
    decisions: new Decisions(),
  });
  try {
    const wrapNames = (extensionName: string): (string | undefined)[] =>
      (opened.surface.extensions.find((entry) => entry.name === extensionName)?.wraps ?? []).map(
        (wrap) => ("tool" in wrap ? wrap.tool : undefined),
      );
    const gated = wrapNames("permission-gate");
    const followed = wrapNames("working-directory-follow");
    const bounded = wrapNames("tool-result-boundary");
    const mutating = ["terminal_open", "terminal_send", "terminal_signal", "terminal_close"];
    for (const name of mutating) {
      assert.equal(gated.includes(name), true, `the permission gate wraps ${name}`);
    }
    // Read-only: the two inspection tools are not gated.
    for (const name of ["terminal_read", "terminal_list"]) {
      assert.equal(gated.includes(name), false, `the permission gate ignores ${name}`);
    }
    // A new terminal starts in the call's effective directory.
    assert.equal(followed.includes("terminal_open"), true);
    assert.equal(followed.includes("terminal_send"), false);
    // The boundary bounds every terminal result, and still runs last.
    for (const name of TERMINAL_TOOL_NAMES) {
      assert.equal(bounded.includes(name), true, `the boundary bounds ${name}`);
    }
    assert.equal(opened.surface.extensions.at(-1)?.name, "tool-result-boundary");
  } finally {
    await closeSurface(opened);
  }
});

/** The job registration a closed registry refuses, for the teardown tests below. */
function registerAfterClose(jobs: JobRegistry): void {
  jobs.register({ sessionId: "7", kind: "bash", label: "after close", origin: "background" });
}

test("host close awaits the terminal service's disposal", async () => {
  const service = terminalService(["shell"]);
  const opened = await openSurface(createPromptRegistry(), { terminals: service });
  // A real service close is what proves the join: after it the service refuses to spawn.
  await opened.surface.close();
  await assert.rejects(
    service.spawn("7", { type: "shell", cwd: "/ws" }),
    (error: unknown) => error instanceof TerminalError && error.code === "SERVICE_DISPOSING",
  );
});

test("host close joins a gated terminal disposal before it resolves", async () => {
  const service = terminalService(["shell"]);
  let release!: () => void;
  const gate = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  let closeCalls = 0;
  service.close = () => {
    closeCalls += 1;
    return gate;
  };
  const opened = await openSurface(createPromptRegistry(), { terminals: service });
  let finished = false;
  const closing = opened.surface.close().then(() => {
    finished = true;
  });
  // The close is awaited, not fired and forgotten.
  await new Promise((resolveWait) => setTimeout(resolveWait, 0));
  assert.equal(closeCalls, 1);
  assert.equal(finished, false);
  release();
  await closing;
  assert.equal(finished, true);
});

test("a throwing terminal close never fails host close or skips the other teardown", async () => {
  const service = terminalService(["shell"]);
  service.close = async () => {
    throw new Error("the PTY backend close failed");
  };
  const reported: unknown[] = [];
  const opened = await openSurface(createPromptRegistry(), {
    terminals: service,
    onReport: (error) => reported.push(error),
  });
  // close() is total: the failure is reported, and the job surface still closed.
  await opened.surface.close();
  assert.equal(reported.length, 1);
  assert.match(String((reported[0] as Error).message), /the PTY backend close failed/);
  assert.throws(() => registerAfterClose(opened.jobs), /job registry is closed/);
  // A second close is safe: the service disposal is idempotent and the join contained.
  await opened.surface.close();
});

test("with the host registry installed the terminal_send schema declares background mode", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    terminals: terminalService(["shell"]),
  });
  const send = opened.surface.extensions
    .flatMap((extension) => extension.tools ?? [])
    .find((tool) => tool.name === "terminal_send");
  assert.ok(send !== undefined, "terminal_send is installed");
  const properties = (send.parameters as TObject).properties as Record<string, unknown>;
  assert.equal(Object.hasOwn(properties, "run_in_background"), true);
  assert.match(send.description, /Background mode returns a job id for job_output\/job_kill\.$/);
  await opened.surface.close();
  assert.throws(() => registerAfterClose(opened.jobs), /job registry is closed/);
});

/** The registration the floor and gate tests drive: it records what reached the tool. */
function recordingBash(calls: string[]): ToolRegistration {
  return {
    name: "bash",
    description: "Run a command.",
    parameters: Type.Object({ command: Type.String() }),
    async execute(args: { readonly command: string }) {
      calls.push(args.command);
      return { output: [{ type: "text", text: "ran" }] };
    },
  } as unknown as ToolRegistration;
}

test("the command floor refuses a hardline command under auto, read-only and ask", async () => {
  // The broker throws on an approval request: if the floor were inner to the gate, an
  // `ask` call would either park forever or trip this, instead of refusing.
  const opened = await openSurface(createPromptRegistry(), { decisions: answeredBroker().broker });
  try {
    // The floor is the outermost policy wrap, inside the loop check and the boundary.
    const names = opened.surface.extensions.map((extension) => extension.name);
    assert.equal(names.at(-3), COMMAND_FLOOR_EXTENSION_NAME);
    assert.equal(names.at(-2), LOOP_HYGIENE_EXTENSION_NAME);
    assert.equal(names.at(-1), "tool-result-boundary");
    assert.equal(
      names.indexOf("permission-gate") < names.indexOf(COMMAND_FLOOR_EXTENSION_NAME),
      true,
    );
    assert.equal(
      names.indexOf("permission-gate") < names.indexOf(LOOP_HYGIENE_EXTENSION_NAME),
      true,
    );

    const calls: string[] = [];
    const composed = wrapOf(
      opened.surface,
      "command-floor",
      "bash",
    )(wrapOf(opened.surface, "permission-gate", "bash")(recordingBash(calls)));
    // One representative command per class; every class is refused under every preset.
    const classes: Record<string, string> = {
      "recursive-delete-root": "rm -rf /",
      "format-filesystem": "mkfs.ext4 /dev/sdb1",
      "raw-device-write": "dd if=/dev/zero of=/dev/sda",
      "fork-bomb": ":(){ :|:& };:",
      "system-power": "reboot",
    };
    for (const preset of ["auto", "read-only", "ask"] as const) {
      const api = {
        conversationId: 7,
        callId: "call-1",
        snapshot: async () => ({ preset }),
      } as unknown as ToolExecutionApi;
      for (const [expected, command] of Object.entries(classes)) {
        const result = await composed.execute({ command } as never, api, {} as never);
        assert.equal(result.isError, true, `${preset} ${expected}`);
        const details = result.details as { code?: string; class?: string };
        assert.equal(details.code, COMMAND_FLOOR_CODE, `${preset} ${expected}`);
        assert.equal(details.class, expected, `${preset} ${expected}`);
        assert.match(textOutputOf(result), new RegExp(expected), `${preset} ${expected}`);
        // `read-only` is the floor's refusal, not the permission gate's.
        if (preset === "read-only") assert.notEqual(details.code, "permission_denied", expected);
      }
    }
    // No command reached the tool and no wait was parked.
    assert.deepEqual(calls, []);

    // An ordinary recursive delete still runs under `auto`.
    const auto = {
      conversationId: 7,
      callId: "call-2",
      snapshot: async () => ({ preset: "auto" }),
    } as unknown as ToolExecutionApi;
    const allowed = await composed.execute(
      { command: "rm -rf ./dist" } as never,
      auto,
      {} as never,
    );
    assert.equal(allowed.isError, undefined);
    assert.deepEqual(calls, ["rm -rf ./dist"]);
  } finally {
    await closeSurface(opened);
  }
});

test("skill_manage installs only over a writable seam, joins the gate and is excluded from a child", async () => {
  const readOnly = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    skills: readOnlySkills(),
  });
  try {
    const installed = installedToolNames(readOnly.surface);
    assert.equal(installed.includes("skill_manage"), false, "a read-only seam installs no writer");
    assert.ok(installed.includes("skill"), "the loader still installs");
  } finally {
    await closeSurface(readOnly);
  }

  const writable = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    skills: fakeSkills(),
    // The memory tool joins the gate like any other mutating tool; the record
    // admission is the app's, so this surface carries only the writer.
    memory: { writer: fakeMemoryWriter() },
  });
  try {
    const installed = installedToolNames(writable.surface);
    assert.equal(installed.includes("skill_manage"), true);
    const gate = writable.surface.extensions.find(
      (extension) => extension.name === "permission-gate",
    );
    assert.ok(gate, "the gate is installed with a broker");
    const gated = (gate.wraps ?? []).flatMap((wrap) => ("tool" in wrap ? [wrap.tool] : []));
    assert.equal(gated.includes("skill_manage"), true, "the writer is parked under ask");
    assert.equal(
      writable.surface.childExcludedTools.some((tool) => tool.name === "skill_manage"),
      true,
      "a child never authors skills",
    );
  } finally {
    await closeSurface(writable);
  }
});

/** The fullest surface: every optional capability installed, so the enumeration is total. */
async function openFullestSurface(): Promise<OpenedSurface> {
  return openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    sandbox: { defaultMode: () => "workspace-write", additionalWritableRoots: () => [] },
    lsp: fakeLsp(),
    subagents: fakeSubagents(),
    terminals: terminalService(),
    skills: fakeSkills(),
    memory: { writer: fakeMemoryWriter() },
    goal: {} as Goal,
    schedule: fakeSchedule(),
    reload: { validate: async () => ({ ok: true }), apply: () => {} },
  });
}

test("every installed tool has a verdict for every policy family", async () => {
  const opened = await openFullestSurface();
  try {
    const installed = [...installedToolNames(opened.surface), ...APP_INSTALLED_TOOL_NAMES];
    // The completeness check the factory's policy rests on.
    assert.deepEqual(unclassified(installed), []);
    for (const name of new Set(installed)) {
      for (const family of TOOL_FAMILIES) {
        assert.ok(TOOL_CLASSIFICATIONS[name]?.[family] !== undefined, `${name} / ${family}`);
      }
    }
    // The other direction: every row names a tool this host installs, or a tool its
    // platform does not (powershell is installed only on Windows).
    for (const name of Object.keys(TOOL_CLASSIFICATIONS)) {
      assert.equal(installed.includes(name) || PLATFORM_ONLY_TOOLS.has(name), true, name);
    }
    // The failing test is the product: a tool added to the installed set without a row fails.
    assert.deepEqual(unclassified([...installed, "brand_new_tool"]), ["brand_new_tool"]);
  } finally {
    await closeSurface(opened);
  }
});

test("worktree creation is registered, permission-gated and excluded from children, unlike working_directory", async () => {
  const opened = await openSurface(createPromptRegistry(), { decisions: new Decisions() });
  try {
    const extension = opened.surface.extensions.find((entry) => entry.name === "create-worktree");
    const tool = extension?.tools?.[0];
    assert.equal(tool?.name, "create_worktree");
    assert.ok(tool);
    assert.equal(READ_ONLY_TOOL_NAMES.has(tool.name), false);
    for (const [extensionName, expected] of [
      ["codemode-results", true],
      ["tool-result-boundary", false],
    ] as const) {
      const wraps =
        opened.surface.extensions.find((entry) => entry.name === extensionName)?.wraps ?? [];
      assert.equal(
        wraps.some((wrap) => "tool" in wrap && wrap.tool === tool.name),
        expected,
        extensionName,
      );
    }
    assert.equal(
      opened.surface.childExcludedTools.some((entry) => entry.name === tool.name),
      true,
    );
    assert.equal(
      opened.surface.childExcludedTools.some((entry) => entry.name === "working_directory"),
      false,
    );
    const gate = wrapOf(opened.surface, "permission-gate", tool.name)(tool);
    const api = {
      conversationId: 7,
      snapshot: async () => ({ preset: "read-only" }),
    } as unknown as ToolExecutionApi;
    const result = await gate.execute({ name: "auth-spike" } as never, api, {} as never);
    assert.equal(result.isError, true);
    assert.equal((result.details as { code: string }).code, "permission_denied");
    assert.match(textOutputOf(result), /read-only/);
  } finally {
    await closeSurface(opened);
  }
});

test("the factory's wraps are exactly the classification table", async () => {
  const opened = await openFullestSurface();
  try {
    const installed = new Set([...installedToolNames(opened.surface), ...APP_INSTALLED_TOOL_NAMES]);
    const wrappedNames = (extensionName: string): Set<string> =>
      new Set(
        (
          opened.surface.extensions.find((extension) => extension.name === extensionName)?.wraps ??
          []
        ).flatMap((wrap) => ("tool" in wrap ? [wrap.tool] : [])),
      );
    const boundary = wrappedNames("tool-result-boundary");
    const gate = wrappedNames("permission-gate");
    const secret = wrappedNames("secret-path-policy");
    const follow = wrappedNames("working-directory-follow");
    const sandbox = wrappedNames("sandbox-policy");
    const floor = wrappedNames("command-floor");

    const expectedFor = (family: (typeof TOOL_FAMILIES)[number]): string[] =>
      [...classifiedAs(family)].filter((name) => installed.has(name)).sort();
    // The boundary wraps the sanitized family; bounded is a subset of it.
    assert.deepEqual([...boundary].sort(), expectedFor("sanitized"));
    for (const name of classifiedAs("bounded")) {
      assert.equal(
        classifiedAs("sanitized").has(name),
        true,
        name + " is both bounded and cleaned",
      );
    }
    assert.deepEqual([...gate].sort(), expectedFor("mutating"));
    assert.deepEqual([...secret].sort(), expectedFor("secretGated"));
    assert.deepEqual([...follow].sort(), expectedFor("directoryFollowed"));
    // The sandbox extension wraps the shell tools for confinement plus the fenced files
    // for the read-only refusal; the file half is the `fenced` family.
    const fencedWraps = [...sandbox].filter((name) => !COMMAND_TOOL_NAMES.includes(name)).sort();
    assert.deepEqual(fencedWraps, expectedFor("fenced"));
    // The floor owns both shell tools and nothing else.
    assert.deepEqual(
      [...floor].sort(),
      COMMAND_TOOL_NAMES.filter((name) => installed.has(name)).sort(),
    );
    // The terminal tools that join the gate are the terminal mutating family.
    assert.deepEqual(
      [...gate].filter((name) => name.startsWith("terminal_")).sort(),
      expectedFor("terminalMutating"),
    );
  } finally {
    await closeSurface(opened);
  }
});

test("the read-only child policy keeps exactly the four read-only file tools", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    subagents: fakeSubagents(),
    skills: fakeSkills(),
  });
  try {
    // Pi's coding tools are installed by the host outside this factory; together with the
    // extension tools they are the surface the policy's complement is computed over.
    const composed = new Set([
      ...installedToolNames(opened.surface),
      ...(createCodingTools().tools ?? []).map((tool) => tool.name),
    ]);
    const removed = opened.surface.childToolPolicies.readOnly.map((tool) => tool.name);
    // The allowlist is exact: every other composed tool is removed.
    assert.deepEqual([...composed].filter((name) => !removed.includes(name)).sort(), [
      "glob_files",
      "grep_files",
      "list_files",
      "read",
    ]);
    // The dangerous families are pinned by name so the allowance cannot drift silently.
    for (const name of [
      "bash",
      "write",
      "edit",
      "codemode",
      "present",
      "todo_write",
      "subagent",
      "subagent_fork",
      "send_message",
      "interrupt_agent",
      "list_agents",
      "wait_agent",
      "skill",
      "skill_manage",
      "web_fetch",
      "ask_user_question",
      "exit_plan_mode",
      "read_tool_output",
    ]) {
      assert.equal(removed.includes(name), true, name);
    }
    // Every removal names a real composed registration, never a fabricated one.
    for (const tool of opened.surface.childToolPolicies.readOnly) {
      assert.equal(composed.has(tool.name), true, tool.name);
    }
  } finally {
    await closeSurface(opened);
  }
});

test("the orchestrator child policy is the read-only surface plus the eight named tools", async () => {
  const opened = await openSurface(createPromptRegistry(), {
    decisions: new Decisions(),
    subagents: fakeSubagents(),
    skills: fakeSkills(),
  });
  try {
    const composed = new Set([
      ...installedToolNames(opened.surface),
      ...(createCodingTools().tools ?? []).map((tool) => tool.name),
    ]);
    const added = [
      "read_tool_output",
      "write",
      "edit",
      "subagent",
      "wait_agent",
      "list_agents",
      "send_message",
      "interrupt_agent",
    ];
    const readOnlyNames = opened.surface.childToolPolicies.readOnly.map((tool) => tool.name);
    const orchestratorNames = opened.surface.childToolPolicies.orchestrator.map(
      (tool) => tool.name,
    );
    // The arm is the read-only removal set minus the eight names, not a second allowlist.
    assert.deepEqual(
      orchestratorNames.slice().sort(),
      readOnlyNames.filter((name) => !added.includes(name)).sort(),
    );
    // The offered surface is exactly the four read tools plus the eight, asserted as names.
    const offered = [...composed].filter((name) => !orchestratorNames.includes(name)).sort();
    assert.deepEqual(offered, [
      "edit",
      "glob_files",
      "grep_files",
      "interrupt_agent",
      "list_agents",
      "list_files",
      "read",
      "read_tool_output",
      "send_message",
      "subagent",
      "wait_agent",
      "write",
    ]);
    // Every other family stays removed by the existing complement. A tool this surface does
    // not compose (a terminal backend, an LSP service, a goal) is absent from both sets.
    for (const name of [
      "bash",
      "codemode",
      "web_fetch",
      "terminal_open",
      "job_list",
      "get_goal",
      "skill",
      "skill_manage",
      "present",
      "todo_write",
      "subagent_fork",
      "lsp",
    ]) {
      if (!composed.has(name)) continue;
      assert.equal(orchestratorNames.includes(name), true, name);
    }
    // Every removal names a real composed registration, never a fabricated one.
    for (const tool of opened.surface.childToolPolicies.orchestrator) {
      assert.equal(composed.has(tool.name), true, tool.name);
    }
  } finally {
    await closeSurface(opened);
  }
});

test("the spawn tool offers agent only when the host passes its definition registry", async () => {
  const without = await openSurface(createPromptRegistry(), { subagents: fakeSubagents() });
  try {
    const spawn = installedToolNames(without.surface).includes("subagent");
    assert.equal(spawn, true);
    const tool = without.surface.extensions
      .flatMap((extension) => extension.tools ?? [])
      .find((candidate) => candidate.name === "subagent");
    assert.ok(tool !== undefined, "subagent is installed");
    assert.deepEqual(Object.keys((tool.parameters as TObject).properties ?? {}), [
      "cwd",
      "description",
      "name",
      "prompt",
    ]);
  } finally {
    await closeSurface(without);
  }

  const opened = await openSurface(createPromptRegistry(), {
    subagents: fakeSubagents(),
    agentDefinitions: fakeAgentDefinitions(),
  });
  try {
    const tools = opened.surface.extensions.flatMap((extension) => extension.tools ?? []);
    const spawn = tools.find((candidate) => candidate.name === "subagent");
    const fork = tools.find((candidate) => candidate.name === "subagent_fork");
    assert.ok(spawn !== undefined && fork !== undefined);
    assert.deepEqual(Object.keys((spawn.parameters as TObject).properties ?? {}), [
      "cwd",
      "description",
      "name",
      "prompt",
      "agent",
    ]);
    // A fork inherits the conversation; a persona prefix there would be a second,
    // conflicting instruction source, so the factory never hands it the registry.
    assert.deepEqual(Object.keys((fork.parameters as TObject).properties ?? {}), [
      "cwd",
      "description",
      "name",
      "prompt",
    ]);
  } finally {
    await closeSurface(opened);
  }
});
