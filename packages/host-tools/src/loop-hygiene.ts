import { createHash } from "node:crypto";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { isNestedToolCall } from "./code-mode-results.js";
import { isToolPark } from "./tool-park.js";

/** The run lengths that fire a reminder: the third, fifth and eighth consecutive call. */
export const LOOP_HYGIENE_THRESHOLDS = [3, 5, 8] as const;

/** The detailed copy's argument preview cap, in Unicode code points. */
export const LOOP_HYGIENE_PREVIEW_CHARS = 500;

/** The process-local chain bound: a determinism device for the eviction test, not a capacity claim. */
export const LOOP_HYGIENE_MAX_SESSIONS = 256;

/** The extension name the composition root sees; only the source and label key must match it. */
export const LOOP_HYGIENE_EXTENSION_NAME = "loop-hygiene";

/**
 * The constructor seam. Production constructs `new LoopHygiene()`; a test may lower the
 * thresholds or the preview cap. No validator and no factory option: an out-of-range value
 * is a test bug.
 */
export interface LoopHygieneOptions {
  readonly thresholds?: readonly number[];
  readonly previewChars?: number;
}

/** One fired threshold: the call identity, its run length and the model-facing text. */
export interface RepeatCall {
  readonly sessionId: string;
  readonly tool: string;
  readonly count: number;
  readonly text: string;
}

/** Who receives a firing. A failure is reported here and never reaches the tool. */
export interface LoopHygieneHooks {
  readonly onRepeatCall?: (repeat: RepeatCall) => void | Promise<void>;
  readonly onRepeatCallError?: (error: unknown, repeat: RepeatCall) => void;
}

/** The one process-local record per session: the last call's digest and its run length. */
interface Chain {
  digest: string;
  count: number;
}

const GENTLE_COPY = `You are repeating the exact same tool call with identical arguments. Carefully analyze
the previous result before calling again: if the task is not complete, try a different
approach or different arguments instead of repeating the call.`;

/**
 * The arguments a repeat is judged by: object keys deep-sorted, arrays kept in order, and
 * the `undefined` rules `JSON.stringify` applies (object properties dropped, array elements
 * `null`). The input is a JSON value decoded from the model's call, so a BigInt, symbol,
 * `NaN`, `Infinity` or circular value is not special-cased.
 */
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalValue(item)));
  }
  if (typeof value === "object" && value !== null) {
    const source = value as Record<string, unknown>;
    // A null prototype keeps a model-sent `__proto__` key an ordinary own property; the
    // assignment on `{}` would set the prototype and silently drop the key.
    const sorted = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(source).sort()) {
      const item = source[key];
      if (item === undefined) continue;
      sorted[key] = canonicalValue(item);
    }
    return sorted;
  }
  return value;
}

/** The canonical JSON the chain hashes. A top-level `undefined` becomes its own marker. */
export function canonicalToolArguments(args: unknown): string {
  return JSON.stringify(canonicalValue(args)) ?? "undefined";
}

/** The raw call's one-line argument preview, head-capped without splitting a surrogate pair. */
function previewOf(args: unknown, previewChars: number): string {
  const raw = JSON.stringify(args) ?? "undefined";
  const codePoints = Array.from(raw);
  if (codePoints.length <= previewChars) return raw;
  return `${codePoints.slice(0, previewChars).join("")}… (+${codePoints.length - previewChars} more code points)`;
}

/** The detailed copy at the fifth and eighth call: the tool, the count and the preview. */
function detailedCopy(tool: string, count: number, args: unknown, previewChars: number): string {
  return `Repeated tool call detected:
- tool: ${tool}
- consecutive_calls: ${count}
- arguments: ${previewOf(args, previewChars)}
The repeated calls are not making progress. Do not call this tool with these exact
arguments again. Inspect the latest result and choose a different action, different
arguments, or finish the task if enough evidence has been gathered.`;
}

/**
 * The per-session consecutive repeated-call detector. One chain per session: the identity
 * digest of the last observed call and its run length. A different call restarts at 1; a
 * reader admission deletes the chain; the process holds at most {@link LOOP_HYGIENE_MAX_SESSIONS}
 * chains, evicting the oldest insertion first.
 */
export class LoopHygiene {
  readonly #thresholds: ReadonlySet<number>;
  readonly #firstThreshold: number | undefined;
  readonly #previewChars: number;
  readonly #chains = new Map<string, Chain>();

  constructor(options: LoopHygieneOptions = {}) {
    const thresholds = options.thresholds ?? LOOP_HYGIENE_THRESHOLDS;
    this.#thresholds = new Set(thresholds);
    this.#firstThreshold = thresholds[0];
    this.#previewChars = options.previewChars ?? LOOP_HYGIENE_PREVIEW_CHARS;
  }

  /**
   * Count one call and answer the reminder when its run length is a threshold. The count
   * advances before the caller's hook runs, so a failing hook cannot lose a later threshold.
   */
  observe(sessionId: string, tool: string, args: unknown): RepeatCall | undefined {
    const digest = createHash("sha1")
      .update(`${tool}\u0000${canonicalToolArguments(args)}`)
      .digest("hex");
    const current = this.#chains.get(sessionId);
    let count: number;
    if (current !== undefined && current.digest === digest) {
      current.count += 1;
      count = current.count;
    } else {
      count = 1;
      if (current !== undefined) this.#chains.delete(sessionId);
      if (this.#chains.size >= LOOP_HYGIENE_MAX_SESSIONS) {
        const oldest = this.#chains.keys().next().value;
        if (oldest !== undefined) this.#chains.delete(oldest);
      }
      this.#chains.set(sessionId, { digest, count });
    }
    if (!this.#thresholds.has(count)) return undefined;
    return {
      sessionId,
      tool,
      count,
      text:
        count === this.#firstThreshold
          ? GENTLE_COPY
          : detailedCopy(tool, count, args, this.#previewChars),
    };
  }

  /** Clear one session's chain. Total and synchronous; a reader admission calls it. */
  reset(sessionId: string): void {
    this.#chains.delete(sessionId);
  }
}

/**
 * Count every completed call of one tool and report a threshold firing. The observation
 * runs in a `finally`, so a throwing tool still advances the chain; a parked return or nested
 * Code Mode call (`api.callId` carries `/`) updates nothing. A hook failure is reported through
 * `onRepeatCallError` and never reaches the tool result.
 */
export function withRepeatCallObservation(
  tool: ToolRegistration,
  hygiene: LoopHygiene,
  hooks: LoopHygieneHooks = {},
): ToolRegistration {
  const onRepeatCall = hooks.onRepeatCall;
  if (onRepeatCall === undefined) return tool;
  return {
    ...tool,
    async execute(args, api, context) {
      let parked = false;
      try {
        const result = await tool.execute(args, api, context);
        parked = isToolPark(result);
        return result;
      } finally {
        if (!parked && !isNestedToolCall(api.callId)) {
          const repeat = hygiene.observe(String(api.conversationId), tool.name, args);
          if (repeat !== undefined) {
            try {
              await onRepeatCall(repeat);
            } catch (error) {
              try {
                hooks.onRepeatCallError?.(error, repeat);
              } catch {
                // A reporter must not fail the tool either.
              }
            }
          }
        }
      }
    },
  };
}
