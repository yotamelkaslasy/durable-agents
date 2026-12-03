/**
 * `lsp`: the one read-only model-facing tool over the LSP seam's closed query union: the
 * navigation operations (goToDefinition, findReferences, goToImplementation, hover) and the
 * positionless per-file diagnostics query.
 *
 * Ported from upstream packages/lsp/tool-lsp/src/index.ts.
 * Local adaptations:
 * - The consumer lives in this package (upstream owns a third package, tool-lsp); this repo's tool
 *   ownership rule puts every model-facing tool in @durable-agents/host-tools.
 * - The 60 s call budget is armed here with AbortSignal.any instead of upstream's separate
 *   Upstream call-timeout-policy extension; the seam has no timeout of its own. Expiry
 *   uses that policy's `TOOL_TIMEOUT` identity (`Error: tool call timed out after <ms>ms`,
 *   `details.code`).
 * - Failures come back as structured error results rather than throws: the Pi error surface
 *   carries only the message, so the text names the LspError code and details.code lets a view
 *   route on it. The model reads enough either way.
 * - Result caps are rendering-only: the rendered text is capped, while the canonical details
 *   carry the complete channel-canonical value and are bounded only by the generic result
 *   boundary, which caps each string inside them and never spills a details-only overage.
 */

import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import {
  LSP_DIAGNOSTIC_SEVERITIES,
  LspError,
  type LspDiagnostic,
  type LspErrorCode,
  type LspHover,
  type LspLocation,
  type LspOperation,
  type LspRange,
  type LspService,
  type LspSymbol,
} from "@durable-agents/host-lsp";
import { Type } from "typebox";
import {
  DEFAULT_MAX_DIAGNOSTICS,
  DEFAULT_MAX_LOCATIONS,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_SYMBOLS,
  formatDiagnostics,
  formatHover,
  formatLocations,
  formatSymbols,
  LSP_OPERATIONS,
  parseLspArgs,
} from "./lsp-render.js";
import { textOutput } from "./text-output.js";

/** The tool description; the diagnostics caveat also rides the model's static prompt guidance. */
const LSP_TOOL_DESCRIPTION =
  "Query a language server for precise code navigation, per-file diagnostics and a document " +
  "outline. operation is one of goToDefinition, findReferences, goToImplementation, hover, " +
  "goToTypeDefinition, diagnostics, documentSymbol. line and character are one-based UTF-16 " +
  "cursor coordinates and are required for the navigation operations; diagnostics and " +
  "documentSymbol take only file_path. findReferences includes the declaration. Diagnostics " +
  "applies only to file types the configured server handles: Markdown, prose and other unhandled " +
  "files fail LSP_UNAVAILABLE and need no check. A diagnostics call that fails LSP_NOT_SETTLED " +
  "or TOOL_TIMEOUT means the project was still indexing or did not answer inside the tool " +
  "budget: retry after another step, and if it persists ask the user to restart the language " +
  "server.";

/**
 * The argument schema. The operation enum is built with Type.Enum over the seam's tuple — real
 * TypeBox constructors, not raw JSON-schema objects, which the harness's compiler would
 * mis-handle. Pi 1.5.0 types tool arguments with pi-schema's `Static`, which has no TypeBox
 * `Enum` kind and would type the operation as `unknown`; `Type.Unsafe<LspOperation>` carries
 * the union so the schema and the compile-time type cannot drift. `line` and `character` are
 * optional integers with a minimum of 1: the parser requires both for a cursor operation and
 * refuses both for the positionless operations, a local family rule upstream does not have.
 */
const lspParameters = Type.Object({
  // `Type.Enum` over the seam's tuple emits upstream's `enum` keyword; `Type.Unsafe` is the one
  // wrapper pi-schema's `Static` types exactly, so the schema and compile-time union cannot drift.
  operation: Type.Unsafe<LspOperation>(
    Type.Enum([...LSP_OPERATIONS], {
      description:
        "goToDefinition, findReferences, goToImplementation, hover, goToTypeDefinition, diagnostics, or documentSymbol.",
    }),
  ),
  file_path: Type.String({
    description: "The source file to query, relative to the workspace or absolute.",
  }),
  line: Type.Optional(
    Type.Integer({ minimum: 1, description: "One-based line of the cursor; navigation only." }),
  ),
  character: Type.Optional(
    Type.Integer({
      minimum: 1,
      description: "One-based UTF-16 column of the cursor; navigation only.",
    }),
  ),
});

/** The canonical value programs receive: exactly the union of success `details` shapes. */
const lspPositionSchema = Type.Object({ line: Type.Integer(), character: Type.Integer() });
const lspRangeSchema = Type.Object({ start: lspPositionSchema, end: lspPositionSchema });
const lspLocationSchema = Type.Object({ uri: Type.String(), range: lspRangeSchema });
const lspHoverSchema = Type.Object({
  contents: Type.String(),
  range: Type.Optional(lspRangeSchema),
});
const lspDiagnosticSchema = Type.Object({
  range: lspRangeSchema,
  severity: Type.Union(LSP_DIAGNOSTIC_SEVERITIES.map((severity) => Type.Literal(severity))),
  message: Type.String(),
  code: Type.Optional(Type.String()),
});
const lspSymbolSchema = Type.Object({
  name: Type.String(),
  kind: Type.String(),
  depth: Type.Integer({ minimum: 0 }),
  range: lspRangeSchema,
});
const lspSymbolsTruncatedSchema = Type.Object({
  depth: Type.Boolean(),
  count: Type.Integer({ minimum: 0 }),
});
const lspOutputSchema = Type.Union([
  Type.Object({
    kind: Type.Literal("locations"),
    locations: Type.Array(lspLocationSchema),
    resolvedWorkspaceUri: Type.String(),
  }),
  Type.Object({
    kind: Type.Literal("hover"),
    hover: Type.Union([lspHoverSchema, Type.Null()]),
  }),
  Type.Object({
    kind: Type.Literal("diagnostics"),
    diagnostics: Type.Array(lspDiagnosticSchema),
  }),
  Type.Object({
    kind: Type.Literal("symbols"),
    symbols: Type.Array(lspSymbolSchema),
    truncated: Type.Optional(lspSymbolsTruncatedSchema),
  }),
]);

/** A zero-based UTF-16 position in the canonical `details` value. */
export type LspToolPositionDetails = {
  readonly line: number;
  readonly character: number;
};

/** A zero-based UTF-16 range in the canonical `details` value. */
export type LspToolRangeDetails = {
  readonly start: LspToolPositionDetails;
  readonly end: LspToolPositionDetails;
};

/** One resolved location in the canonical `details` value. */
export type LspToolLocationDetails = {
  readonly uri: string;
  readonly range: LspToolRangeDetails;
};

/** The canonical hover in the `details` value: normalized contents plus its optional range. */
export type LspToolHoverDetails = {
  readonly contents: string;
  readonly range?: LspToolRangeDetails;
};

/** One canonical diagnostic in the `details` value. */
export type LspToolDiagnosticDetails = {
  readonly range: LspToolRangeDetails;
  readonly severity: "error" | "warning" | "hint";
  readonly message: string;
  readonly code?: string;
};

/** One canonical document-outline symbol in the `details` value. */
export type LspToolSymbolDetails = {
  readonly name: string;
  readonly kind: string;
  readonly depth: number;
  readonly range: LspToolRangeDetails;
};

/**
 * The canonical success value `lsp` commits in `details`: exactly the seam's closed union,
 * mapped into plain, mutable JSON (upstream index.ts:194-227). A Web renderer reads every acquired
 * location and zero-based range from here instead of re-parsing the rendered text.
 */
export type LspToolResultDetails =
  | {
      readonly kind: "locations";
      readonly locations: LspToolLocationDetails[];
      readonly resolvedWorkspaceUri: string;
    }
  | { readonly kind: "hover"; readonly hover: LspToolHoverDetails | null }
  | { readonly kind: "diagnostics"; readonly diagnostics: LspToolDiagnosticDetails[] }
  | {
      readonly kind: "symbols";
      readonly symbols: LspToolSymbolDetails[];
      /** Present only when the depth clamp dropped symbols; `count` is how many. */
      readonly truncated?: { readonly depth: boolean; readonly count: number };
    };

/**
 * Upstream's timeout-policy code (`packages/guard/timeout-policy/src/index.ts`).
 * This tool is the one call that arms a budget, so the identity lives on its result.
 */
export const TOOL_TIMEOUT = "TOOL_TIMEOUT";

/** A structured LSP failure: the stable code the model can route on, plus its message. */
export type LspToolFailureDetails = {
  readonly code: LspErrorCode | typeof TOOL_TIMEOUT;
  readonly error: string;
};

/** A failure without a structured code: cancellation, or an unexpected provider error. */
export type LspToolUncodedFailureDetails = {
  readonly error: string;
};

/** Everything `lsp` commits in `details`: the canonical result or a readable failure. */
export type LspToolDetails =
  | LspToolResultDetails
  | LspToolFailureDetails
  | LspToolUncodedFailureDetails;

/**
 * Default tool-call timeout budget (ms), covering the queued open/query/close lifecycle.
 * Upstream index.ts:49.
 */
export const DEFAULT_LSP_TOOL_TIMEOUT_MS = 60_000;

/**
 * Node's largest schedulable timer delay; a larger budget would be clamped instead.
 * Upstream packages/util/timeout/src/index.ts:25.
 */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** Result caps and the timeout budget, upstream's plugin config (index.ts:56-63) as factory options. */
export interface LspToolOptions {
  /** Largest number of rendered locations before an omission marker (default 100). */
  readonly maxLocations?: number;
  /** Largest number of rendered diagnostics before an omission marker (default 50). */
  readonly maxDiagnostics?: number;
  /** Largest number of rendered symbols before an omission marker (default 200). */
  readonly maxSymbols?: number;
  /**
   * Largest complete rendered result in characters, including truncation metadata (default 16000).
   * Upstream index.ts:61.
   */
  readonly maxResultChars?: number;
  /** Tool-call timeout budget in ms (default 60000). */
  readonly timeoutMs?: number;
}

/** Reject a non-positive-integer option at construction, so misconfiguration fails loud.
 * Upstream index.ts:233-238. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`lsp tool: ${name} must be a positive integer`);
  }
}

/** Reject a timer value Node would clamp instead of scheduling as configured.
 * Upstream index.ts:240-245. */
function assertTimer(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `lsp tool: ${name} must be a positive integer no greater than ${MAX_TIMER_DELAY_MS}`,
    );
  }
}

/** Exhaustiveness guard for the seam's closed result union.
 * Upstream util-values' assertNever, used at index.ts:175-177 and 224-226. */
function assertNever(value: never, label: string): never {
  throw new Error(`unexpected ${label}: ${String(value)}`);
}

/** Copy one seam range into the canonical plain-JSON shape (upstream index.ts:198-204). */
function canonicalRange(range: LspRange): LspToolRangeDetails {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

/** Copy one seam location into the canonical plain-JSON shape (upstream index.ts:198-204). */
function canonicalLocation(location: LspLocation): LspToolLocationDetails {
  return { uri: location.uri, range: canonicalRange(location.range) };
}

/** Copy one seam symbol into the canonical plain-JSON shape. */
function canonicalSymbol(symbol: LspSymbol): LspToolSymbolDetails {
  return {
    name: symbol.name,
    kind: symbol.kind,
    depth: symbol.depth,
    range: canonicalRange(symbol.range),
  };
}

/** Copy one seam diagnostic into the canonical plain-JSON shape. */
function canonicalDiagnostic(diagnostic: LspDiagnostic): LspToolDiagnosticDetails {
  return {
    range: canonicalRange(diagnostic.range),
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.code === undefined ? {} : { code: diagnostic.code }),
  };
}

/** Copy the seam hover, including its optional range, into plain JSON (upstream index.ts:208-223). */
function canonicalHover(hover: LspHover | null): LspToolHoverDetails | null {
  if (hover === null) return null;
  return {
    contents: hover.contents,
    ...(hover.range === undefined ? {} : { range: canonicalRange(hover.range) }),
  };
}

/** The message of an unexpected throw; a non-Error is stringified so the model still reads
 * something. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The structured failure result. An LspError keeps its stable code in both channels (the text
 * prefixes it, details carries it); a timeout is reported against the budget this tool armed;
 * anything else is reported by its own message.
 */
function failure(
  error: unknown,
  timeoutSignal: AbortSignal | undefined,
  timeoutMs: number,
): { output: ReturnType<typeof textOutput>; isError: true; details: LspToolDetails } {
  if (error instanceof LspError) {
    return {
      output: textOutput(`${error.code}: ${error.message}`),
      isError: true,
      details: { code: error.code, error: error.message },
    };
  }
  if (timeoutSignal !== undefined && timeoutSignal.aborted) {
    const errorText = `tool call timed out after ${timeoutMs}ms`;
    return {
      output: textOutput(`Error: ${errorText}`),
      isError: true,
      details: { code: TOOL_TIMEOUT, error: errorText },
    };
  }
  const message = messageOf(error);
  return { output: textOutput(message), isError: true, details: { error: message } };
}

/**
 * Build the `lsp` tool over the host's seam. Upstream registers the tool and its system-prompt
 * section from one Cordis plugin (index.ts:96-231); here the prompt section is
 * registerToolGuidance's job and this factory owns only the registration.
 * @param lsp - the host's LSP seam, from createLspService().
 * @param options - result caps and the tool-call timeout budget.
 * @returns the read-only tool registration; the host installs it and the result boundary bounds it.
 */
export function createLspTool(
  lsp: LspService,
  options: LspToolOptions = {},
): ToolRegistration<typeof lspParameters, LspToolDetails> {
  const maxLocations = options.maxLocations ?? DEFAULT_MAX_LOCATIONS;
  const maxDiagnostics = options.maxDiagnostics ?? DEFAULT_MAX_DIAGNOSTICS;
  const maxSymbols = options.maxSymbols ?? DEFAULT_MAX_SYMBOLS;
  const maxResultChars = options.maxResultChars ?? DEFAULT_MAX_RESULT_CHARS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LSP_TOOL_TIMEOUT_MS;
  assertPositiveInteger("maxLocations", maxLocations);
  assertPositiveInteger("maxDiagnostics", maxDiagnostics);
  assertPositiveInteger("maxSymbols", maxSymbols);
  assertPositiveInteger("maxResultChars", maxResultChars);
  assertTimer("timeoutMs", timeoutMs);
  return defineTool({
    name: "lsp",
    description: LSP_TOOL_DESCRIPTION,
    parameters: lspParameters,
    structuredOutputSchema: lspOutputSchema,
    async execute(args, api, context) {
      let timeoutSignal: AbortSignal | undefined;
      try {
        // The parser runs inside the try so its family refusals are structured results, not
        // uncaught throws; the harness has already rejected what the schema covers.
        const input = parseLspArgs(args);
        // No default: a call with no session workspace must not silently query the process cwd.
        // Upstream index.ts:184-187 (workingDirectory.ensure has no fallback here).
        const workspaceRoot = api.env?.cwd;
        if (workspaceRoot === undefined) {
          throw new LspError(
            "the lsp tool requires a session workspace cwd",
            "LSP_WORKSPACE_REQUIRED",
          );
        }
        // The tool owns its budget because this host has no tool-call timeout policy: fuse the
        // invocation's cancellation with a timeout that ends the queued open/query/close cycle.
        // Upstream index.ts:181-193 declares timeoutMs; packages/guard/timeout-policy/src/index.ts:61-79
        // is the extension upstream arms it with.
        timeoutSignal = AbortSignal.timeout(timeoutMs);
        const callerSignal = context.abortSignal;
        const signal = AbortSignal.any(
          callerSignal === undefined ? [timeoutSignal] : [callerSignal, timeoutSignal],
        );
        const request =
          "position" in input
            ? {
                operation: input.operation,
                filePath: input.filePath,
                position: input.position,
                workspaceRoot,
              }
            : { operation: input.operation, filePath: input.filePath, workspaceRoot };
        const result = await lsp.query(request, signal);
        switch (result.kind) {
          case "locations": {
            const details: LspToolResultDetails = {
              kind: "locations",
              locations: result.locations.map(canonicalLocation),
              resolvedWorkspaceUri: result.resolvedWorkspaceUri,
            };
            return {
              output: textOutput(
                formatLocations(
                  result.locations,
                  result.resolvedWorkspaceUri,
                  maxLocations,
                  maxResultChars,
                ),
              ),
              structuredOutput: details,
              details,
            };
          }
          case "hover": {
            const details: LspToolResultDetails = {
              kind: "hover",
              hover: canonicalHover(result.hover),
            };
            return {
              output: textOutput(formatHover(result.hover, maxResultChars)),
              structuredOutput: details,
              details,
            };
          }
          case "diagnostics": {
            const details: LspToolResultDetails = {
              kind: "diagnostics",
              diagnostics: result.diagnostics.map(canonicalDiagnostic),
            };
            return {
              output: textOutput(
                formatDiagnostics(
                  result.diagnostics,
                  input.filePath,
                  maxDiagnostics,
                  maxResultChars,
                ),
              ),
              structuredOutput: details,
              details,
            };
          }
          case "symbols": {
            const details: LspToolResultDetails = {
              kind: "symbols",
              symbols: result.symbols.map(canonicalSymbol),
              ...(result.truncated === undefined ? {} : { truncated: result.truncated }),
            };
            return {
              output: textOutput(
                formatSymbols(result.symbols, input.filePath, maxSymbols, maxResultChars),
              ),
              structuredOutput: details,
              details,
            };
          }
          default:
            return assertNever(result, "lsp query result");
        }
      } catch (error) {
        return failure(error, timeoutSignal, timeoutMs);
      }
    },
  });
}
