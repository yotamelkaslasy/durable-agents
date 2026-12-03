import type { JsonValue } from "./types.js";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import { DEFAULT_TOOL_RESULT_SETTINGS, type ToolResultSettings } from "@durable-agents/contracts";
import { byteLength, buildBoundedResult, buildTokenBoundedResult } from "./retention.js";
import { RESULT_EVIDENCE_MARKERS, RESULT_EVIDENCE_TOOL_NAMES } from "./constants.js";
import type { ArtifactRef, ArtifactStore } from "./artifact-store.js";
import { stripInvisibleText } from "./result-text.js";
import { redactSecrets } from "./redact.js";
import { isToolPark } from "./tool-park.js";

/**
 * The tool-result boundary: a model-facing text over the configured inline byte cap
 * spills whole to the artifact store and comes back as head + marker + tail. The
 * cap, the token budget and the retained head/tail come from the `toolResults`
 * settings section; with no live provider the defaults
 * (`DEFAULT_TOOL_RESULT_SETTINGS`) apply, so a bare harness keeps the boundary byte
 * for byte.
 *
 * Cleaning runs on every result, bounded or not, before anything is measured:
 * invisible characters are stripped and known secret shapes are redacted (see
 * `result-text.ts` and `redact.ts`). That order matters twice — the bound must count
 * the bytes the model will actually read, so the omission marker is never itself
 * stripped away, and the artifact must hold exactly what the model saw, because the
 * committed log is the record and `read_tool_output` pages the artifact back into the
 * model. Redaction is not a document policy: a whole-file `read` and a paged artifact
 * are stripped of invisible characters only, never of a credential the reader asked
 * to see.
 *
 * Two channels are bounded, both at any depth: the model-facing `output` text, and
 * the strings inside `details` (the reference's `boundValue`, so one giant details
 * field cannot ride the entry past the cap). `structuredOutput` is left exactly as
 * the tool computed it, because the harness validates it against the tool's schema
 * *after* this boundary runs. The boundary never changes a result's shape, and a
 * failed spill keeps the bounded inline text instead of erroring the tool.
 *
 * Spilling is decided after the bounded projection, not before it: an artifact is
 * saved only when a marker will reference it. `details` that is over the cap only
 * by aggregation (many fields, none oversized) is therefore not spilled — no marker
 * would exist — and the case is a producer problem, capped where it is produced
 * (`job_list`'s roster), not a shape the boundary invents.
 *
 * The details artifact carries the same cleaning rule as the model text: the spill is
 * the redacted JSON, so a secret a `terminal_read` transcript holds in `details` is not
 * retrievable through `read_tool_output` just because the result sat between the inline
 * and details caps. A redactor that throws fails closed: the artifact holds a
 * placeholder, never the raw text.
 */

interface BoundaryOptions {
  readonly store: ArtifactStore | null;
  readonly sessionId: string;
  readonly toolName: string;
  readonly callId: string;
  /** The boundary measurements resolved for this call. */
  readonly limits: ToolResultSettings;
  readonly estimateTokens?: (text: string) => number;
}

type ContentBlock = { readonly type: string; readonly text?: string };

/** The model-facing text of a result, or undefined when the result is not plain text. */
function resultText(result: ToolExecutionResult, api: ToolExecutionApi): string | undefined {
  if (result.output === undefined) return api.retainedOutput().text;
  const blocks = result.output as readonly ContentBlock[];
  if (blocks.length === 0 || blocks.some((block) => block.type !== "text")) return undefined;
  return blocks.map((block) => block.text ?? "").join("");
}

function isPlainObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function estimatedTokens(text: string, estimate: (text: string) => number): number {
  const tokens = estimate(text);
  if (!Number.isFinite(tokens) || tokens < 0) {
    throw new RangeError("tool-result token estimator returned an invalid count");
  }
  return tokens;
}

/** Every oversized string in a details value, bounded in place with the same artifact ref. */
function boundDetails(
  value: JsonValue,
  ref: ArtifactRef | null,
  limits: ToolResultSettings,
): JsonValue {
  if (typeof value === "string") {
    return byteLength(value) <= limits.inlineMaxBytes
      ? value
      : buildBoundedResult(value, ref, {
          inlineMaxBytes: limits.inlineMaxBytes,
          headBytes: limits.headBytes,
          tailBytes: limits.tailBytes,
        }).body;
  }
  if (Array.isArray(value)) return value.map((item) => boundDetails(item, ref, limits));
  if (!isPlainObject(value)) return value;
  const next: Record<string, JsonValue> = {};
  for (const [key, field] of Object.entries(value)) next[key] = boundDetails(field, ref, limits);
  return next;
}

/** What a failed cleaning pass returns instead of the text it could not clean. */
const REDACTION_FAILED = "[tool result withheld: redaction failed]";

/**
 * The one cleaning pass for a model-facing result text: invisible characters first, so
 * a token split by a control byte cannot escape a rule, then redaction. Total: a
 * redactor that throws yields a placeholder, never the raw text.
 */
function cleanResultText(text: string): string {
  try {
    return redactSecrets(stripInvisibleText(text));
  } catch {
    return REDACTION_FAILED;
  }
}

/**
 * Wrap one tool so its model-facing text loses ANSI sequences, TAG characters and
 * control characters, without bounding it. The boundary leaves a whole-file `read` and
 * the paged artifact envelope out of its bounded set deliberately (each already has its
 * own window), but their text still reaches the model and the journal, so it still gets
 * stripped. Redaction does not apply here: these results are the content the reader
 * asked to see, and the module doc states that limit.
 */
export function withSanitizedText<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
): ToolRegistration<TParameters, TDetails> {
  return {
    ...tool,
    async execute(args, api, context) {
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      const raw = resultText(result, api);
      if (raw === undefined) return result;
      const cleaned = stripInvisibleText(raw);
      if (cleaned === raw) return result;
      return { ...result, output: [{ type: "text", text: cleaned }] };
    },
  };
}

/**
 * Bounds one result. The spilling text is saved first; a save that fails still
 * returns bounded inline content, with the marker saying the store was
 * unavailable. The tool never sees the failure.
 */
async function boundResult<TDetails extends JsonValue>(
  result: ToolExecutionResult<TDetails>,
  api: ToolExecutionApi<TDetails>,
  options: BoundaryOptions,
): Promise<ToolExecutionResult<TDetails>> {
  const limits = options.limits;
  // Cleaning is unconditional and precedes every measurement: the model reads the
  // stripped, redacted text, so the bound counts exactly those bytes and the artifact
  // holds exactly what the model saw.
  const rawText = resultText(result, api);
  const text = rawText === undefined ? undefined : cleanResultText(rawText);
  const textChanged = text !== undefined && text !== rawText;
  const overOutput = text !== undefined && byteLength(text) > limits.inlineMaxBytes;
  const overOutputTokens =
    text !== undefined &&
    options.estimateTokens !== undefined &&
    estimatedTokens(text, options.estimateTokens) > limits.inlineMaxTokens;
  const boundOutput = overOutput || overOutputTokens;
  const detailsText = result.details === undefined ? undefined : JSON.stringify(result.details);
  const overDetails = detailsText !== undefined && byteLength(detailsText) > limits.inlineMaxBytes;
  if (!boundOutput && !overDetails && !textChanged) return result;

  // Bound details first with no ref, so we know whether a marker will exist at all.
  // Aggregate-only growth (many fields, none over the cap) replaces nothing: there is
  // no marker to reference an artifact, so there is no spill and no artifact.
  const projected =
    overDetails && result.details !== undefined
      ? boundDetails(result.details as JsonValue, null, limits)
      : undefined;
  const detailsChanged = projected !== undefined && JSON.stringify(projected) !== detailsText;
  if (!boundOutput && !detailsChanged && !textChanged) return result;

  // The spill text is what the bounded channel came from: the model text, or the
  // details JSON whose bounded strings carry markers into the artifact. Both go
  // through cleaning, so an artifact never holds a secret the inline channel masked.
  const spill = boundOutput ? (text ?? "") : cleanResultText(detailsText ?? "");
  // Only a shell/job transcript gets the evidence count: a test-skip line in a file read
  // or a JSON payload carries no such meaning.
  const evidenceMarkers = (RESULT_EVIDENCE_TOOL_NAMES as readonly string[]).includes(
    options.toolName,
  )
    ? RESULT_EVIDENCE_MARKERS
    : undefined;
  let ref: ArtifactRef | null = null;
  // Only a bounded channel names an artifact. A cleaned-only result writes nothing: no
  // marker would reference it, and an unreferenced artifact is junk the reader cannot
  // reach.
  if ((boundOutput || detailsChanged) && options.store !== null) {
    try {
      ref = await options.store.save({
        sessionId: options.sessionId,
        toolName: options.toolName,
        callId: options.callId,
        content: spill,
      });
    } catch {
      // The boundary never errors the tool the spill was meant to protect.
      ref = null;
    }
  }
  const body = !boundOutput
    ? (text ?? "")
    : options.estimateTokens === undefined
      ? buildBoundedResult(spill, ref, {
          inlineMaxBytes: limits.inlineMaxBytes,
          headBytes: limits.headBytes,
          tailBytes: limits.tailBytes,
          ...(evidenceMarkers === undefined ? {} : { evidenceMarkers }),
        }).body
      : buildTokenBoundedResult(spill, ref, {
          inlineMaxBytes: limits.inlineMaxBytes,
          inlineMaxTokens: limits.inlineMaxTokens,
          headBytes: limits.headBytes,
          tailBytes: limits.tailBytes,
          estimateTokens: options.estimateTokens,
          ...(evidenceMarkers === undefined ? {} : { evidenceMarkers }),
        }).body;
  return {
    ...result,
    ...(boundOutput || textChanged ? { output: [{ type: "text", text: body }] } : {}),
    ...(detailsChanged && result.details !== undefined
      ? { details: boundDetails(result.details as JsonValue, ref, limits) as TDetails }
      : {}),
  };
}

/**
 * Wrap one tool so its result passes the boundary. The wrapper is total: nothing it
 * does can throw out of `execute`, because a throwing wrapper drops its target tool
 * from the agent (`@earendil-works/pi-durable/dist/harness/agent.js:250-264`).
 *
 * `limits` is a getter, not a snapshot (the `withShellLimits` pattern): `execute`
 * resolves it per call, so a settings save lands on the next result without
 * rebuilding the surface. Omitted, the defaults apply.
 */
export function withBoundedResults<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
  store: ArtifactStore | null,
  estimateTokens?: (text: string) => number,
  limits?: () => ToolResultSettings,
): ToolRegistration<TParameters, TDetails> {
  return {
    ...tool,
    async execute(args, api, context) {
      // Called on the tool itself, so an implementation that uses `this` keeps it.
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      const resolved = limits === undefined ? DEFAULT_TOOL_RESULT_SETTINGS : limits();
      return boundResult(result, api, {
        store,
        sessionId: String(api.conversationId),
        toolName: tool.name,
        callId: api.callId,
        limits: resolved,
        ...(estimateTokens === undefined ? {} : { estimateTokens }),
      });
    },
  };
}
