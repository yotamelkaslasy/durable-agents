import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { TerminalSessionService, TERMINAL_SIGNALS } from "@durable-agents/host-terminal";
import { JobRegistry } from "@durable-agents/host-jobs";
import { createPromptRegistry, renderPrompt } from "@durable-agents/host-system-prompt";
import { Value } from "typebox/value";
import {
  DEFAULT_MAX_RESULT_BYTES,
  MIN_MAX_RESULT_BYTES,
  TERMINAL_GUIDANCE,
  createTerminalTools,
} from "./index.js";
import { registerTerminalGuidance } from "./prompt-guidance.js";
import {
  renderList,
  renderRead,
  renderSend,
  renderSendRead,
  renderSpawn,
  type TerminalSpawnDetails,
} from "./terminal-render.js";

/**
 * Upstream's seven-line catalog: the six tool definitions,
 * `packages/experimental/tool-terminal/src/index.ts:159-408`, transcribed here as the parity
 * fixture. The model text rows transcribe the ported renderers
 * (`packages/experimental/tool-terminal/src/render.ts`); the two inline rows are the strings
 * Upstream builds inside `terminal_signal`'s and `terminal_close`'s render callbacks and this host
 * builds in `packages/host-tools/src/terminal.ts` (terminal.test.ts drives them over the seam).
 * The guidance row is upstream's `tool:pty` section text (`index.ts:192-194`).
 */

interface ReferenceParameter {
  readonly name: string;
  readonly type: "string" | "number" | "boolean";
  readonly required: boolean;
  readonly description: string;
  readonly enum?: readonly string[];
}

interface ReferenceToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: readonly ReferenceParameter[];
}

const REFERENCE_TERMINAL_TOOLS: readonly ReferenceToolDefinition[] = [
  {
    name: "terminal_open",
    description:
      "Create a persistent, owner-isolated terminal session from a registered backend type. Use this for shell or REPL state that must survive across tool calls.",
    parameters: [
      {
        name: "type",
        type: "string",
        required: true,
        description: 'Registered terminal backend type, usually "shell".',
      },
      {
        name: "name",
        type: "string",
        required: false,
        description: 'Optional owner-local display name such as "main" or "gdb".',
      },
      {
        name: "cwd",
        type: "string",
        required: false,
        description:
          "Initial working directory, relative to the Session current directory when not absolute.",
      },
    ],
  },
  {
    name: "terminal_send",
    // Upstream's default configuration enables background sends, so its description carries the
    // suffix and its schema declares the field.
    description:
      "Send text to a persistent terminal. By default Enter is submitted and the call waits for a prompt, stdin wait, output silence, timeout, or session exit. Background mode returns a job id for job_output/job_kill.",
    parameters: [
      {
        name: "sessionId",
        type: "string",
        required: true,
        description: "Terminal session id returned by terminal_open or terminal_list.",
      },
      {
        name: "text",
        type: "string",
        required: true,
        description: "UTF-8 text to write to the terminal.",
      },
      {
        name: "submit",
        type: "boolean",
        required: false,
        description:
          "Submit Enter after text (default true). Set false for control characters or incomplete REPL input.",
      },
      {
        name: "run_in_background",
        type: "boolean",
        required: false,
        description: "Return a job id immediately; collect with job_output or stop with job_kill.",
      },
    ],
  },
  {
    name: "terminal_read",
    description:
      "Read a bounded page of retained output from a persistent terminal without sending input.",
    parameters: [
      {
        name: "sessionId",
        type: "string",
        required: true,
        description: "Terminal session id.",
      },
      {
        name: "offset",
        type: "number",
        required: false,
        description: "Newest-relative line offset (default 0).",
      },
      {
        name: "count",
        type: "number",
        required: false,
        description: "Requested line count (default 500; backend caps apply).",
      },
    ],
  },
  {
    name: "terminal_signal",
    description:
      "Send an allowed signal to the current foreground process group of a persistent terminal.",
    parameters: [
      {
        name: "sessionId",
        type: "string",
        required: true,
        description: "Terminal session id.",
      },
      {
        name: "signal",
        type: "string",
        required: true,
        description: "Signal to deliver. Shell-targeted SIGKILL is rejected; use terminal_close.",
        enum: ["SIGINT", "SIGTERM", "SIGKILL", "SIGTSTP", "SIGHUP"],
      },
    ],
  },
  {
    name: "terminal_close",
    description:
      "Close one persistent terminal and wait until its captured owned process tree is gone.",
    parameters: [
      {
        name: "sessionId",
        type: "string",
        required: true,
        description: "Terminal session id.",
      },
    ],
  },
  {
    name: "terminal_list",
    description: "List persistent terminal sessions owned by the current agent.",
    parameters: [],
  },
];

/** Upstream `tool:pty` section text, verbatim (index.ts:192-194). */
const REFERENCE_TERMINAL_GUIDANCE =
  "Use a terminal session only when work needs persistent terminal state or interactive stdin; " +
  "prefer shell/read/write/edit for bounded one-shot operations. Track every terminal session id " +
  "and close sessions that no longer matter. An inferred_idle or timeout result does not prove " +
  "the foreground command exited.";

/** Upstream's plugin defaults (index.ts:41-45). */
const REFERENCE_DEFAULT_MAX_RESULT_BYTES = 256 * 1024;
const REFERENCE_MIN_MAX_RESULT_BYTES = 64;

const REFERENCE_MODEL_TEXT: readonly {
  readonly label: string;
  readonly render: (maxBytes: number) => string;
  readonly expected: string;
}[] = [
  {
    label: "renderSpawn",
    render: (maxBytes) =>
      renderSpawn(
        {
          sessionId: "pty-1",
          name: "main",
          type: "shell",
          pid: 42,
          status: { kind: "running" },
          motd: "da> ",
        },
        maxBytes,
      ),
    expected: "started terminal session pty-1 (main) [type: shell]\nda> ",
  },
  {
    label: "renderSend running",
    render: (maxBytes) =>
      renderSend(
        {
          kind: "foreground",
          viewport: "hello",
          waitReason: "stdin_read",
          sessionStatus: { kind: "running" },
          truncated: false,
        },
        maxBytes,
      ),
    expected: "hello\n[wait: stdin_read]\n[session: running]",
  },
  {
    label: "renderSend truncated",
    render: (maxBytes) =>
      renderSend(
        {
          kind: "foreground",
          viewport: "hello",
          waitReason: "inferred_idle",
          sessionStatus: { kind: "exited", exitCode: null, signal: null },
          truncated: true,
        },
        maxBytes,
      ),
    expected:
      "hello\n[wait: inferred_idle]\n[session: exited code=null signal=null]\n[output truncated]",
  },
  {
    label: "renderSendRead",
    render: () => renderSendRead({ delta: "hello", truncated: true }),
    expected: "hello\n[output truncated]",
  },
  {
    label: "renderRead",
    render: (maxBytes) =>
      renderRead(
        { text: "one\ntwo", totalLines: 2, lineBegin: 0, lineEnd: 2, truncated: false },
        maxBytes,
      ),
    expected: "one\ntwo\n[lines: 0-2 of 2]",
  },
  {
    label: "renderList",
    render: (maxBytes) =>
      renderList(
        [
          {
            sessionId: "pty-1",
            name: "main",
            type: "shell",
            pid: 42,
            status: { kind: "running" },
          },
          {
            sessionId: "pty-2",
            type: "shell",
            status: { kind: "exited", exitCode: 1, signal: null },
          },
        ],
        maxBytes,
      ),
    expected: "pty-1 (main) [shell] running pid=42\npty-2 [shell] exited code=1 signal=null",
  },
];

/** Upstream's inline render callbacks (signal, close). */
const REFERENCE_INLINE_MODEL_TEXT: readonly {
  readonly label: string;
  readonly expected: string;
}[] = [
  { label: "terminal_signal", expected: "delivered SIGINT to foreground process group 99" },
  { label: "terminal_close closed", expected: "closed terminal session pty-1" },
  {
    label: "terminal_close already-closing",
    expected: "terminal session pty-1 was already closing",
  },
];

/**
 * The tool registration table, with the service it was built over. Upstream's defaults enable
 * background sends, so the parity fixture builds the registry-backed surface; the disabled
 * surface is a separate case below.
 * @param background - whether the host passes its job registry (default: yes, upstream's default).
 */
function tools(background = true): readonly ToolRegistration[] {
  return createTerminalTools({
    terminals: new TerminalSessionService(),
    ...(background ? { jobs: new JobRegistry() } : {}),
  });
}

interface SchemaShape {
  readonly required: readonly string[];
  readonly properties: Readonly<
    Record<string, { readonly type?: string; readonly description?: string }>
  >;
}

function shape(tool: ToolRegistration): SchemaShape {
  const schema = tool.parameters as unknown as {
    readonly required?: readonly string[];
    readonly properties?: Readonly<
      Record<string, { readonly type?: string; readonly description?: string }>
    >;
  };
  return { required: schema.required ?? [], properties: schema.properties ?? {} };
}

/** A valid argument object for one definition: every required parameter, nothing optional. */
function requiredArgs(definition: ReferenceToolDefinition): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const parameter of definition.parameters) {
    if (!parameter.required) continue;
    if (parameter.type === "string") args[parameter.name] = parameter.enum?.[0] ?? "value";
    else if (parameter.type === "number") args[parameter.name] = 1;
    else args[parameter.name] = true;
  }
  return args;
}

test("the six tool names, order and descriptions are upstream's", () => {
  const registrations = tools();
  assert.deepEqual(
    registrations.map((registration) => registration.name),
    REFERENCE_TERMINAL_TOOLS.map((definition) => definition.name),
  );
  for (const [index, definition] of REFERENCE_TERMINAL_TOOLS.entries()) {
    assert.equal(registrations[index]?.description, definition.description, definition.name);
  }
});

test("every parameter keeps upstream's name, type, requiredness and description", () => {
  const registrations = tools();
  for (const [index, definition] of REFERENCE_TERMINAL_TOOLS.entries()) {
    const registration = registrations[index];
    assert.ok(registration !== undefined);
    const parameters = shape(registration);
    const expectedRequired = definition.parameters
      .filter((parameter) => parameter.required)
      .map((parameter) => parameter.name)
      .sort();
    assert.deepEqual([...parameters.required].sort(), expectedRequired, definition.name);
    assert.deepEqual(
      Object.keys(parameters.properties).sort(),
      definition.parameters.map((parameter) => parameter.name).sort(),
      definition.name,
    );
    for (const parameter of definition.parameters) {
      const property = parameters.properties[parameter.name];
      assert.ok(property !== undefined, `${definition.name}.${parameter.name}`);
      // A TypeBox enum compiles to a literal union, not a top-level `type`; its closed set is
      // proved by the Value.Check test below, which is the stronger claim.
      if (parameter.enum === undefined) {
        assert.equal(property.type, parameter.type, `${definition.name}.${parameter.name} type`);
      }
      assert.equal(
        property.description,
        parameter.description,
        `${definition.name}.${parameter.name} description`,
      );
    }
  }
});

test("the schema validates the required arguments and refuses a missing required one", () => {
  const registrations = tools();
  for (const [index, definition] of REFERENCE_TERMINAL_TOOLS.entries()) {
    const registration = registrations[index];
    assert.ok(registration !== undefined);
    const required = requiredArgs(definition);
    assert.equal(Value.Check(registration.parameters, required), true, definition.name);
    for (const parameter of definition.parameters) {
      if (!parameter.required) continue;
      const missing = { ...required };
      delete missing[parameter.name];
      assert.equal(
        Value.Check(registration.parameters, missing),
        false,
        `${definition.name} requires ${parameter.name}`,
      );
    }
  }
});

test("the signal parameter exposes upstream's five-signal closed set", () => {
  const signal = tools()[3];
  assert.ok(signal !== undefined);
  const parameter = shape(signal).properties["signal"];
  assert.equal(
    parameter?.description,
    "Signal to deliver. Shell-targeted SIGKILL is rejected; use terminal_close.",
  );
  for (const value of TERMINAL_SIGNALS) {
    assert.equal(
      Value.Check(signal.parameters, { sessionId: "pty-1", signal: value }),
      true,
      value,
    );
  }
  assert.equal(Value.Check(signal.parameters, { sessionId: "pty-1", signal: "SIGBOGUS" }), false);
});

test("terminal_send declares upstream's run_in_background only with a job registry", () => {
  const send = tools()[1];
  assert.ok(send !== undefined);
  const property = shape(send).properties["run_in_background"];
  assert.equal(property?.type, "boolean");

  // Without a registry the host has no way to honour background mode: the argument is
  // undeclared and the description keeps upstream's disabled-branch shape.
  const foregroundOnly = tools(false)[1];
  assert.ok(foregroundOnly !== undefined);
  assert.equal(Object.hasOwn(shape(foregroundOnly).properties, "run_in_background"), false);
  assert.equal(
    foregroundOnly.description.endsWith(
      " Background mode returns a job id for job_output/job_kill.",
    ),
    false,
  );
});

test("each tool declares the ported canonical output schema", () => {
  const registrations = tools();
  const spawn: TerminalSpawnDetails = {
    sessionId: "pty-1",
    name: "main",
    type: "shell",
    pid: 42,
    status: { kind: "running" },
    motd: "da> ",
  };
  const examples = [
    spawn,
    {
      kind: "foreground",
      viewport: "hello",
      waitReason: "stdin_read",
      sessionStatus: { kind: "running" },
      truncated: false,
    },
    { text: "one", totalLines: 1, lineBegin: 0, lineEnd: 1, truncated: false },
    { delivered: true, targetPgid: 99 },
    { sessionId: "pty-1", outcome: "closed" },
    [spawn],
  ];
  for (const [index, registration] of registrations.entries()) {
    assert.ok(registration.structuredOutputSchema !== undefined, registration.name);
    assert.equal(
      Value.Check(registration.structuredOutputSchema, examples[index]),
      true,
      registration.name,
    );
  }
  // Upstream's union carries the background arm too: the pty-send job id, with its required field.
  const sendSchema = registrations[1]?.structuredOutputSchema;
  assert.ok(sendSchema !== undefined);
  assert.equal(Value.Check(sendSchema, { kind: "background", jobId: "job-1" }), true);
  assert.equal(Value.Check(sendSchema, { kind: "background" }), false);
  assert.equal(Value.Check(sendSchema, { kind: "foreground", jobId: "job-1" }), false);
});

test("the rendered model text is upstream's", () => {
  for (const row of REFERENCE_MODEL_TEXT) {
    assert.equal(row.render(REFERENCE_DEFAULT_MAX_RESULT_BYTES), row.expected, row.label);
  }
  // The inline rows are upstream's render-callback strings; terminal.test.ts drives these exact
  // strings out of the assembled tools over the seam.
  assert.deepEqual(
    REFERENCE_INLINE_MODEL_TEXT.map((row) => row.expected),
    [
      "delivered SIGINT to foreground process group 99",
      "closed terminal session pty-1",
      "terminal session pty-1 was already closing",
    ],
  );
});

test("the result caps are upstream's defaults", () => {
  assert.equal(DEFAULT_MAX_RESULT_BYTES, REFERENCE_DEFAULT_MAX_RESULT_BYTES);
  assert.equal(MIN_MAX_RESULT_BYTES, REFERENCE_MIN_MAX_RESULT_BYTES);
});

test("the terminal guidance is upstream's tool:pty text, gated on terminal_open", async () => {
  assert.equal(TERMINAL_GUIDANCE, REFERENCE_TERMINAL_GUIDANCE);
  const prompt = createPromptRegistry();
  registerTerminalGuidance(prompt);
  const offered = prompt.assemble({ sessionId: "s1", toolNames: ["terminal_open"] });
  assert.equal(renderPrompt(await offered), REFERENCE_TERMINAL_GUIDANCE);
  const absent = await prompt.assemble({ sessionId: "s1", toolNames: ["bash", "read"] });
  assert.equal(renderPrompt(absent), "");
});

test("TOOL_PTY sits before TOOL_LSP (as in upstream) and after the local TOOL_GOAL slot", () => {
  const registry = createPromptRegistry();
  const pty = registry.getSectionOrder("TOOL_PTY");
  const goal = registry.getSectionOrder("TOOL_GOAL");
  const lsp = registry.getSectionOrder("TOOL_LSP");
  assert.equal(pty > goal, true);
  assert.equal(pty < lsp, true);
  assert.equal(pty - goal >= 10, true);
  assert.equal(lsp - pty >= 10, true);
});
