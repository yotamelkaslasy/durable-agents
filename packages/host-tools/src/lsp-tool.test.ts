import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { DEFAULT_TOOL_RESULT_SETTINGS } from "@durable-agents/contracts";
import { createPromptRegistry, renderPrompt } from "@durable-agents/host-system-prompt";
import { Value } from "typebox/value";
import {
  LspError,
  READINESS_BUDGET_MS,
  type LspDiagnostic,
  type LspQueryResult,
  type LspRequest,
  type LspService,
  type LspSymbol,
} from "@durable-agents/host-lsp";
import { withBoundedResults } from "./bound-results.js";
import {
  createLspTool,
  DEFAULT_LSP_TOOL_TIMEOUT_MS,
  TOOL_TIMEOUT,
  type LspToolDiagnosticDetails,
  type LspToolFailureDetails,
} from "./lsp-tool.js";
import { LSP_GUIDANCE, registerToolGuidance } from "./prompt-guidance.js";

interface Recorder {
  readonly lsp: LspService;
  readonly requests: LspRequest[];
  readonly signals: (AbortSignal | undefined)[];
}

/** A seam that records what the tool asked for and answers through the given function. */
function recorder(
  query: (request: LspRequest, signal: AbortSignal | undefined) => Promise<LspQueryResult>,
): Recorder {
  const requests: LspRequest[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  return {
    requests,
    signals,
    lsp: {
      setBackend: () => undefined,
      async query(request, signal) {
        requests.push(request);
        signals.push(signal);
        return query(request, signal);
      },
    },
  };
}

/** A tool execution environment with (or without) the session workspace cwd. */
function api(cwd?: string): ToolExecutionApi {
  return (cwd === undefined ? {} : { env: { cwd } }) as unknown as ToolExecutionApi;
}

/** A query that rejects only when its cancellation signal aborts. */
function aborting(
  error: unknown = new DOMException("This operation was aborted", "AbortError"),
): (request: LspRequest, signal: AbortSignal | undefined) => Promise<LspQueryResult> {
  return (_request, signal) =>
    new Promise((_resolve, reject) => {
      assert.ok(signal !== undefined, "the tool always passes a cancellation signal");
      signal.addEventListener("abort", () => reject(error), { once: true });
    });
}

const HOVER: LspQueryResult = {
  kind: "hover",
  hover: {
    contents: "(method) Foo.bar(): void",
    range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } },
  },
};

test("routes the query with a zero-based position and workspace root, commits canonical details", async () => {
  const locations: LspQueryResult = {
    kind: "locations",
    locations: [
      {
        uri: "file:///ws/src/a.ts",
        range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } },
      },
    ],
    resolvedWorkspaceUri: "file:///ws",
  };
  const recorded = recorder(async () => locations);
  const tool = createLspTool(recorded.lsp);
  const controller = new AbortController();
  const result = await tool.execute(
    { operation: "goToDefinition", file_path: "src/a.ts", line: 2, character: 3 },
    api("/ws"),
    { abortSignal: controller.signal } as never,
  );
  // The model counts from one; the seam receives the zero-based position, and the workspace
  // root comes from the call environment with no default.
  assert.deepEqual(recorded.requests, [
    {
      operation: "goToDefinition",
      filePath: "src/a.ts",
      position: { line: 1, character: 2 },
      workspaceRoot: "/ws",
    },
  ]);
  assert.deepEqual(result.output, [{ type: "text", text: "src/a.ts:2:3" }]);
  assert.deepEqual(result.details, locations);
  assert.equal(result.isError, undefined);
  // The query signal is the invocation's cancellation fused with the tool's own timeout
  // budget: not the caller's own signal, but cancelling the caller cancels the query.
  const signal = recorded.signals[0];
  assert.ok(signal !== undefined);
  assert.notEqual(signal, controller.signal);
  const aborted = new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  controller.abort();
  await aborted;
  assert.equal(signal.aborted, true);
});

test("formats hover text and commits the canonical hover, including a null no-hover", async () => {
  const withHover = await createLspTool(recorder(async () => HOVER).lsp).execute(
    { operation: "hover", file_path: "a.ts", line: 1, character: 5 },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(withHover.output, [{ type: "text", text: "(method) Foo.bar(): void" }]);
  assert.deepEqual(withHover.details, HOVER);

  const noHover = await createLspTool(
    recorder(async () => ({ kind: "hover", hover: null })).lsp,
  ).execute(
    { operation: "hover", file_path: "a.ts", line: 1, character: 1 },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(noHover.output, [{ type: "text", text: "No hover information." }]);
  assert.deepEqual(noHover.details, { kind: "hover", hover: null });
});

test("maxLocations caps the rendered text but never the canonical details", async () => {
  const locations: LspQueryResult = {
    kind: "locations",
    locations: [
      {
        uri: "file:///ws/a.ts",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      },
      {
        uri: "file:///ws/b.ts",
        range: { start: { line: 2, character: 3 }, end: { line: 2, character: 4 } },
      },
    ],
    resolvedWorkspaceUri: "file:///ws",
  };
  const result = await createLspTool(recorder(async () => locations).lsp, {
    maxLocations: 1,
  }).execute(
    { operation: "findReferences", file_path: "a.ts", line: 1, character: 1 },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(result.output, [
    { type: "text", text: "a.ts:1:1\n… 1 more location omitted (limit 1)." },
  ]);
  assert.deepEqual(result.details, locations);
});

test("fails LSP_WORKSPACE_REQUIRED without querying when the call has no session workspace", async () => {
  const recorded = recorder(async () => ({ kind: "hover", hover: null }));
  const result = await createLspTool(recorded.lsp).execute(
    { operation: "hover", file_path: "a.ts", line: 1, character: 1 },
    api(),
    {} as never,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text: "LSP_WORKSPACE_REQUIRED: the lsp tool requires a session workspace cwd",
    },
  ]);
  const details = result.details as LspToolFailureDetails;
  assert.equal(details.code, "LSP_WORKSPACE_REQUIRED");
  assert.equal(details.error, "the lsp tool requires a session workspace cwd");
  assert.deepEqual(recorded.requests, []);
});

test("maps its own elapsed budget to a clear timeout error", async () => {
  // The tool's budget is an `AbortSignal.timeout` timer, which Node arms unref'd: with no other
  // live handle the event loop drains before 10ms and the pending query is cancelled instead of
  // timing out (observed on the supported-floor lane). Hold the loop until the budget fires.
  const keepAlive = setTimeout(() => {}, 1_000);
  try {
    const recorded = recorder(aborting());
    const result = await createLspTool(recorded.lsp, { timeoutMs: 10 }).execute(
      { operation: "hover", file_path: "a.ts", line: 1, character: 1 },
      api("/ws"),
      {} as never,
    );
    assert.equal(result.isError, true);
    assert.deepEqual(result.output, [
      { type: "text", text: "Error: tool call timed out after 10ms" },
    ]);
    assert.deepEqual(result.details, {
      code: TOOL_TIMEOUT,
      error: "tool call timed out after 10ms",
    });
  } finally {
    clearTimeout(keepAlive);
  }
});

test("reports caller cancellation by its own message, not as a timeout", async () => {
  const controller = new AbortController();
  const recorded = recorder(aborting());
  const pending = createLspTool(recorded.lsp, { timeoutMs: 60_000 }).execute(
    { operation: "hover", file_path: "a.ts", line: 1, character: 1 },
    api("/ws"),
    { abortSignal: controller.signal } as never,
  );
  controller.abort();
  const result = await pending;
  assert.equal(result.isError, true);
  assert.deepEqual(result.output, [{ type: "text", text: "This operation was aborted" }]);
  assert.deepEqual(result.details, { error: "This operation was aborted" });
});

test("keeps an LspError's code in the model text and in details", async () => {
  const recorded = recorder(async () => {
    throw new LspError('no LSP provider handles "a.py"', "LSP_UNAVAILABLE");
  });
  const result = await createLspTool(recorded.lsp).execute(
    { operation: "goToDefinition", file_path: "a.py", line: 1, character: 1 },
    api("/ws"),
    {} as never,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.output, [
    { type: "text", text: 'LSP_UNAVAILABLE: no LSP provider handles "a.py"' },
  ]);
  const details = result.details as LspToolFailureDetails;
  assert.equal(details.code, "LSP_UNAVAILABLE");
  assert.equal(details.error, 'no LSP provider handles "a.py"');
});

test("reports an unexpected provider failure as a readable structured error", async () => {
  const recorded = recorder(async () => {
    throw new Error("the language server crashed");
  });
  const result = await createLspTool(recorded.lsp).execute(
    { operation: "hover", file_path: "a.ts", line: 1, character: 1 },
    api("/ws"),
    {} as never,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.output, [{ type: "text", text: "the language server crashed" }]);
  assert.deepEqual(result.details, { error: "the language server crashed" });
});

test("family-rule refusals are structured results and query nothing", async () => {
  const recorded = recorder(async () => ({ kind: "hover", hover: null }));
  const tool = createLspTool(recorded.lsp);
  const cases: Array<{ readonly args: Record<string, unknown>; readonly message: RegExp }> = [
    {
      args: { operation: "hover", file_path: "   ", line: 1, character: 1 },
      message: /file_path must be a non-empty string/,
    },
    {
      args: { operation: "bogus", file_path: "a.ts", line: 1, character: 1 },
      message: /operation must be one of/,
    },
    {
      args: { operation: "hover", file_path: "a.ts" },
      message: /operation hover requires both line and character/,
    },
    {
      args: { operation: "hover", file_path: "a.ts", line: 1 },
      message: /character is required for operation hover/,
    },
    {
      args: { operation: "diagnostics", file_path: "a.ts", line: 1, character: 1 },
      message: /operation diagnostics does not take line or character/,
    },
    {
      args: { operation: "documentSymbol", file_path: "a.ts", line: 1, character: 1 },
      message: /operation documentSymbol does not take line or character/,
    },
  ];
  for (const { args, message } of cases) {
    const result = await tool.execute(args as never, api("/ws"), {} as never);
    assert.equal(result.isError, true, JSON.stringify(args));
    const block = result.output?.[0] as { readonly text?: string } | undefined;
    assert.match(block?.text ?? "", message);
    assert.deepEqual(result.details, { error: block?.text });
  }
  assert.deepEqual(recorded.requests, []);
});

test("the tool budget exceeds one readiness budget plus two bounded sends", () => {
  assert.equal(DEFAULT_LSP_TOOL_TIMEOUT_MS, 60_000);
  assert.equal(READINESS_BUDGET_MS, 30_000);
  assert.ok(DEFAULT_LSP_TOOL_TIMEOUT_MS > READINESS_BUDGET_MS);
});

test("rejects invalid caps and an unschedulable timeout at construction", () => {
  const lsp = recorder(async () => ({ kind: "hover", hover: null })).lsp;
  assert.throws(
    () => createLspTool(lsp, { maxLocations: 0 }),
    /lsp tool: maxLocations must be a positive integer/,
  );
  assert.throws(
    () => createLspTool(lsp, { maxResultChars: 1.5 }),
    /lsp tool: maxResultChars must be a positive integer/,
  );
  assert.throws(
    () => createLspTool(lsp, { timeoutMs: 2_147_483_648 }),
    /lsp tool: timeoutMs must be a positive integer no greater than 2147483647/,
  );
});

test("registers the model-facing description and validates the two argument families", () => {
  const tool = createLspTool(recorder(async () => ({ kind: "hover", hover: null })).lsp);
  assert.equal(
    tool.description,
    "Query a language server for precise code navigation, per-file diagnostics and a document " +
      "outline. operation is one of goToDefinition, findReferences, goToImplementation, hover, " +
      "goToTypeDefinition, diagnostics, documentSymbol. line and character are one-based UTF-16 " +
      "cursor coordinates and are required for the navigation operations; diagnostics and " +
      "documentSymbol take only file_path. findReferences includes the declaration. Diagnostics " +
      "applies only to file types the configured server handles: Markdown, prose and other unhandled " +
      "files fail LSP_UNAVAILABLE and need no check. A diagnostics call that fails LSP_NOT_SETTLED " +
      "or TOOL_TIMEOUT means the project was still indexing or did not answer inside the tool " +
      "budget: retry after another step, and if it persists ask the user to restart the language " +
      "server.",
  );
  const valid = { operation: "hover", file_path: "src/a.ts", line: 1, character: 1 };
  assert.equal(Value.Check(tool.parameters, valid), true);
  // A positionless call carries no coordinates at all.
  assert.equal(Value.Check(tool.parameters, { operation: "diagnostics", file_path: "a.ts" }), true);
  assert.equal(
    Value.Check(tool.parameters, { operation: "documentSymbol", file_path: "a.ts" }),
    true,
  );
  // The model cannot even supply an unknown operation or an off-by-one zero coordinate.
  assert.equal(Value.Check(tool.parameters, { ...valid, operation: "references" }), false);
  assert.equal(Value.Check(tool.parameters, { ...valid, line: 0 }), false);
  assert.equal(Value.Check(tool.parameters, { ...valid, character: 1.5 }), false);
  const properties = (
    tool.parameters as unknown as {
      properties: Record<string, { description?: string }>;
    }
  ).properties;
  assert.equal(
    properties.operation?.description,
    "goToDefinition, findReferences, goToImplementation, hover, goToTypeDefinition, diagnostics, or documentSymbol.",
  );
  assert.equal(
    properties.file_path?.description,
    "The source file to query, relative to the workspace or absolute.",
  );
  assert.equal(properties.line?.description, "One-based line of the cursor; navigation only.");
  assert.equal(
    properties.character?.description,
    "One-based UTF-16 column of the cursor; navigation only.",
  );
});

test("the tool-lsp prompt section renders only while the lsp tool is offered", async () => {
  const prompt = createPromptRegistry();
  registerToolGuidance(prompt);
  const withLsp = await prompt.assemble({ sessionId: "s1", toolNames: ["lsp"] });
  assert.equal(renderPrompt(withLsp), LSP_GUIDANCE);
  const withoutLsp = await prompt.assemble({
    sessionId: "s1",
    toolNames: ["read", "glob_files", "grep_files"],
  });
  assert.equal(
    renderPrompt(withoutLsp).includes("Use lsp when textual matches are ambiguous"),
    false,
  );
});

/** Two canonical diagnostics, zero-based ranges. */
const DIAGNOSTICS: LspDiagnostic[] = [
  {
    range: { start: { line: 1, character: 6 }, end: { line: 1, character: 12 } },
    severity: "error",
    message: "Type 'string' is not assignable to type 'number'.",
    code: "2322",
  },
  {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    severity: "hint",
    message: "declare a return type",
  },
];

test("diagnostics maps the positionless request and commits the complete canonical array", async () => {
  const recorded = recorder(async () => ({ kind: "diagnostics", diagnostics: DIAGNOSTICS }));
  const result = await createLspTool(recorded.lsp).execute(
    { operation: "diagnostics", file_path: "src/a.ts" },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(recorded.requests, [
    { operation: "diagnostics", filePath: "src/a.ts", workspaceRoot: "/ws" },
  ]);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text:
        "src/a.ts:2:7 error: Type 'string' is not assignable to type 'number'. [2322]\n" +
        "src/a.ts:1:1 hint: declare a return type",
    },
  ]);
  assert.deepEqual(result.details, { kind: "diagnostics", diagnostics: DIAGNOSTICS });
});

test("maxDiagnostics bounds the rendered text only", async () => {
  const three: LspDiagnostic[] = [
    ...DIAGNOSTICS,
    {
      range: { start: { line: 2, character: 0 }, end: { line: 2, character: 1 } },
      severity: "warning",
      message: "unused value",
      code: "6133",
    },
  ];
  const result = await createLspTool(
    recorder(async () => ({ kind: "diagnostics", diagnostics: three })).lsp,
    {
      maxDiagnostics: 2,
    },
  ).execute({ operation: "diagnostics", file_path: "a.ts" }, api("/ws"), {} as never);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text:
        "a.ts:2:7 error: Type 'string' is not assignable to type 'number'. [2322]\n" +
        "a.ts:1:1 hint: declare a return type\n" +
        "… 1 more diagnostic omitted (limit 2).",
    },
  ]);
  const details = result.details as { readonly diagnostics: readonly unknown[] };
  assert.equal(details.diagnostics.length, 3);
});

test("keeps a diagnostics LSP_NOT_SETTLED refusal as a structured code", async () => {
  const message =
    'file "a.ts" is not settled: the language server\'s readiness budget expired while it was still indexing; retry after another step, and if it persists ask the user to restart the language server';
  const result = await createLspTool(
    recorder(async () => {
      throw new LspError(message, "LSP_NOT_SETTLED");
    }).lsp,
  ).execute({ operation: "diagnostics", file_path: "a.ts" }, api("/ws"), {} as never);
  assert.equal(result.isError, true);
  assert.deepEqual(result.output, [{ type: "text", text: `LSP_NOT_SETTLED: ${message}` }]);
  const details = result.details as LspToolFailureDetails;
  assert.equal(details.code, "LSP_NOT_SETTLED");
});

test("a 200-diagnostic details array stays complete while an over-long message is bounded", async () => {
  const entries: LspDiagnostic[] = Array.from({ length: 200 }, (_, index) => ({
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
    severity: "error",
    message: index === 0 ? "z".repeat(5_000) : `error ${index}`,
  }));
  const bounded = withBoundedResults(
    createLspTool(recorder(async () => ({ kind: "diagnostics", diagnostics: entries })).lsp),
    null,
    undefined,
    () => ({
      ...DEFAULT_TOOL_RESULT_SETTINGS,
      inlineMaxBytes: 4_096,
      headBytes: 1_024,
      tailBytes: 512,
    }),
  );
  const result = await bounded.execute(
    { operation: "diagnostics", file_path: "a.ts" },
    api("/ws"),
    {} as never,
  );
  const details = result.details as {
    readonly kind: "diagnostics";
    readonly diagnostics: readonly LspToolDiagnosticDetails[];
  };
  assert.equal(details.kind, "diagnostics");
  assert.equal(details.diagnostics.length, 200);
  assert.ok(details.diagnostics[0]!.message.length < 5_000);
  assert.match(details.diagnostics[0]!.message, /bytes omitted/);
  assert.equal(details.diagnostics[1]!.message, "error 1");
  // Only the rendered text names the 50-entry omission; the array stays complete.
  const text = (result.output?.[0] as { readonly text?: string } | undefined)?.text ?? "";
  assert.match(text, /… 150 more diagnostics omitted \(limit 50\)\./);
});

/** One zero-based seam symbol at (line, character). */
function seamSymbol(name: string, kind: string, depth: number, line = 0, character = 0): LspSymbol {
  return {
    name,
    kind,
    depth,
    range: { start: { line, character }, end: { line, character: character + 1 } },
  };
}

test("goToTypeDefinition maps a cursor query through the locations arm", async () => {
  const locations: LspQueryResult = {
    kind: "locations",
    locations: [
      {
        uri: "file:///ws/src/a.ts",
        range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } },
      },
    ],
    resolvedWorkspaceUri: "file:///ws",
  };
  const recorded = recorder(async () => locations);
  const result = await createLspTool(recorded.lsp).execute(
    { operation: "goToTypeDefinition", file_path: "src/a.ts", line: 2, character: 3 },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(recorded.requests, [
    {
      operation: "goToTypeDefinition",
      filePath: "src/a.ts",
      position: { line: 1, character: 2 },
      workspaceRoot: "/ws",
    },
  ]);
  assert.deepEqual(result.details, locations);
});

test("documentSymbol maps the positionless request and commits the flat outline", async () => {
  const symbols: LspSymbol[] = [
    seamSymbol("Answer", "class", 0, 0, 0),
    seamSymbol("answer", "property", 1, 1, 2),
    seamSymbol("run", "method", 1, 2, 2),
  ];
  const recorded = recorder(async () => ({ kind: "symbols", symbols }));
  const tool = createLspTool(recorded.lsp);
  const result = await tool.execute(
    { operation: "documentSymbol", file_path: "src/a.ts" },
    api("/ws"),
    {} as never,
  );
  assert.deepEqual(recorded.requests, [
    { operation: "documentSymbol", filePath: "src/a.ts", workspaceRoot: "/ws" },
  ]);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text:
        "class Answer — src/a.ts:1:1\n" +
        "  property answer — src/a.ts:2:3\n" +
        "  method run — src/a.ts:3:3",
    },
  ]);
  assert.deepEqual(result.details, { kind: "symbols", symbols });
  const schema = tool.structuredOutputSchema;
  assert.ok(schema !== undefined);
  assert.equal(Value.Check(schema, result.details), true);
});

test("documentSymbol keeps the depth-clamp fact and maxSymbols bounds only the text", async () => {
  const symbols: LspSymbol[] = [
    seamSymbol("a", "class", 0),
    seamSymbol("b", "method", 1),
    seamSymbol("c", "variable", 2),
  ];
  const result = await createLspTool(
    recorder(async () => ({
      kind: "symbols",
      symbols,
      truncated: { depth: true, count: 2 },
    })).lsp,
    { maxSymbols: 2 },
  ).execute({ operation: "documentSymbol", file_path: "a.ts" }, api("/ws"), {} as never);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text: "class a — a.ts:1:1\n  method b — a.ts:1:1\n… 1 more symbol omitted (limit 2).",
    },
  ]);
  assert.deepEqual(result.details, {
    kind: "symbols",
    symbols,
    truncated: { depth: true, count: 2 },
  });
});

test("a 200-symbol answer keeps the complete details array at the 200 cap", async () => {
  const symbols: LspSymbol[] = Array.from({ length: 200 }, (_, index) =>
    seamSymbol(`symbol${String(index)}`, "variable", 0),
  );
  const result = await createLspTool(
    recorder(async () => ({ kind: "symbols", symbols })).lsp,
  ).execute({ operation: "documentSymbol", file_path: "a.ts" }, api("/ws"), {} as never);
  const details = result.details as { readonly symbols: readonly unknown[] };
  assert.equal(details.symbols.length, 200);
  const text = (result.output?.[0] as { readonly text?: string } | undefined)?.text ?? "";
  assert.equal(text.split("\n").length, 200);
  assert.doesNotMatch(text, /more symbol/);
});
