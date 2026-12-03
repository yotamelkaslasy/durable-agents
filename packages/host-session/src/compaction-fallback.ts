import {
  CompactionTask,
  defineExtension,
  hook,
  LiveDoc,
  type Extension,
} from "@earendil-works/pi-durable";
import { contentText } from "./model-text.js";

/**
 * The deterministic compaction fallback.
 *
 * A blocking compaction that ends without a summary fails the run: Pi's generation
 * preparation answers the run with `model_error` when its child compaction did not commit
 * an entry (`pi-durable dist/harness/generation.js`). HA degrades that failure on a
 * deterministic rung instead; Pi already exposes the seam one phase earlier -
 * `beforeCompact` runs after range selection and before summarizing, and its first
 * returned decision wins, so a supplied `summary` needs no Pi change and no second path.
 *
 * Only the generation-owned (blocking) compaction receives the fallback: a manual or
 * background compaction cannot fail a run, keeps the model summary and keeps a manual
 * `/compact` focus instruction. The fallback is staged from the replaced range only: no
 * model call, no clock, no I/O, so the same range always produces the same text. It is
 * lossy and says so in its first line.
 */

/** The marker every deterministic summary opens with. */
export const COMPACTION_FALLBACK_MARKER = "Compaction fell back to a deterministic summary";

/** The largest summary the hook supplies, in UTF-8 bytes. */
export const COMPACTION_FALLBACK_MAX_BYTES = 4 * 1024;

/** Characters kept from the earliest user message. */
const FIRST_USER_CHARS = 400;
/** Characters kept from each of the last three user messages. */
const RECENT_USER_CHARS = 200;
/** How many of the newest user messages the summary states. */
const RECENT_USER_COUNT = 3;

/** The durable entry kind of one human message. */
const USER_ENTRY_KIND = "pi.user";

const FINAL_LINE =
  "The full range remains in the session log; ask for a file or entry by name if it is missing.";

/** One model message, as the fallback reads it; both Pi roles are structural here. */
export interface CompactionFallbackMessage {
  readonly role: string;
  readonly content?: unknown;
}

/** One active entry the summary replaces. */
export interface CompactionFallbackEntry {
  readonly kind: string;
  readonly model?: readonly CompactionFallbackMessage[];
}

/** The range one blocking compaction selected for replacement. */
export interface CompactionFallbackInput {
  readonly reason: string;
  /** The active entries the summary replaces, the head marker first when there is one. */
  readonly entries: readonly CompactionFallbackEntry[];
  /** Their model context: the summarizer's source, ordered like model context. */
  readonly messages: readonly CompactionFallbackMessage[];
}

/** The decision the hook returns; `undefined` leaves the range to the model route. */
export interface CompactionFallbackDecision {
  readonly kind: "summary";
  readonly summary: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first `maxChars` code points of one text; never splits a surrogate pair. */
function truncateChars(value: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  const points = Array.from(value);
  return points.length <= maxChars ? value : points.slice(0, maxChars).join("");
}

/**
 * The user messages the replaced range carries, oldest first.
 *
 * The entries are the only source: a `pi.user` entry is a human message, while the host's
 * sourced context (`da.context`: instructions, the clock reading, the skill catalog), a
 * goal round and a notice are host-authored and must never be quoted as the user's words.
 * The head marker is a `pi.compaction` entry, so a range that opens with a previous summary
 * never presents that summary as the earliest user text. A range with no human entry says
 * so instead of promoting some other user-role message.
 */
function replacedUserTexts(input: CompactionFallbackInput): string[] {
  const texts: string[] = [];
  for (const entry of input.entries) {
    if (entry.kind !== USER_ENTRY_KIND) continue;
    const message = entry.model?.[0];
    if (message === undefined || message.role !== "user") continue;
    const text = contentText(message.content).trim();
    if (text.length > 0) texts.push(text);
  }
  return texts;
}

/** Tool names used in the replaced range with their call counts, in first-use order. */
function toolUseCounts(
  messages: readonly CompactionFallbackMessage[],
): readonly (readonly [string, number])[] {
  const counts = new Map<string, number>();
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (!isRecord(block) || block["type"] !== "toolCall") continue;
      const name = block["name"];
      if (typeof name !== "string" || name.length === 0) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts];
}

/**
 * Assemble the summary under the byte bound.
 *
 * The first and final lines are the contract and are never dropped. Under pressure the
 * recent-message list goes first, then the tool list, then the earliest text shrinks: a
 * summary that silently exceeded its bound would be a second, invisible failure.
 */
function boundedSummary(
  build: (firstUserChars: number, includeRecent: boolean, includeTools: boolean) => string,
): string {
  let text = build(FIRST_USER_CHARS, true, true);
  if (Buffer.byteLength(text, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES) return text;
  text = build(FIRST_USER_CHARS, false, true);
  if (Buffer.byteLength(text, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES) return text;
  text = build(FIRST_USER_CHARS, false, false);
  if (Buffer.byteLength(text, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES) return text;
  for (let chars = FIRST_USER_CHARS; chars > 0;) {
    chars = Math.floor(chars / 2);
    text = build(chars, false, false);
    if (Buffer.byteLength(text, "utf8") <= COMPACTION_FALLBACK_MAX_BYTES) return text;
  }
  return text;
}

/**
 * The deterministic summary for one replaced range.
 *
 * States, in order: a fixed first line naming the entry and message counts and the
 * compaction reason; the earliest user text (400 characters); the last three user
 * messages (200 characters each); the tool names and call counts; a fixed final line
 * naming where the full range still lives. With no user text it says so instead of
 * inventing intent. The result is at most {@link COMPACTION_FALLBACK_MAX_BYTES}.
 *
 * @returns the hook decision, or `undefined` when there is no message to summarize.
 */
export function deterministicCompactionSummary(
  input: CompactionFallbackInput,
): CompactionFallbackDecision | undefined {
  if (input.messages.length === 0) return undefined;
  const users = replacedUserTexts(input);
  const tools = toolUseCounts(input.messages);
  const firstLine =
    "[" +
    COMPACTION_FALLBACK_MARKER +
    ": " +
    input.entries.length +
    " entries, " +
    input.messages.length +
    " messages, reason " +
    input.reason +
    "]";
  const build = (firstUserChars: number, includeRecent: boolean, includeTools: boolean): string => {
    const lines: string[] = [firstLine];
    const first = users[0];
    if (first === undefined) {
      lines.push("", "No user text was found in the replaced range.");
    } else {
      lines.push("", "Earliest user message:", truncateChars(first, firstUserChars));
    }
    if (includeRecent && users.length > 0) {
      lines.push("", "Most recent user messages:");
      for (const text of users.slice(-RECENT_USER_COUNT)) {
        lines.push("- " + truncateChars(text, RECENT_USER_CHARS));
      }
    }
    if (includeTools && tools.length > 0) {
      lines.push("", "Tools used in the replaced range:");
      for (const [name, count] of tools) lines.push("- " + name + " × " + count);
    }
    lines.push("", FINAL_LINE);
    return lines.join("\n");
  };
  return { kind: "summary", summary: boundedSummary(build) };
}

/**
 * The Pi compaction extension: only a blocking (generation-owned) compaction can fail a
 * run, so only it is handed the deterministic checkpoint. The hook supplies the text
 * before the summarizer runs, so it is deterministic by construction, not a retry; a
 * manual or background compaction returns no decision and keeps its model summary and its
 * `/compact` instructions.
 *
 * Pi reports a throwing hook as an `extension_error` and continues to the summarizer, so a
 * broken fallback degrades to today's route rather than becoming a second failure path;
 * this module adds no catch of its own.
 */
export function createCompactionFallbackExtension(): Extension {
  return defineExtension({
    name: "compaction-fallback",
    hooks: [
      hook(CompactionTask, {
        async beforeCompact(compaction, api, context) {
          // The live status names the owner: `blocking` is the compaction a generation
          // waits for, and the only one whose missing summary ends the run.
          const live = await api.snapshot(LiveDoc, api.conversationId, context);
          const blocking =
            live?.compactions?.some(
              (status) => String(status.taskId) === String(api.taskId) && status.blocking === true,
            ) ?? false;
          if (!blocking) return undefined;
          return deterministicCompactionSummary({
            reason: compaction.reason,
            entries: compaction.entries,
            messages: compaction.messages,
          });
        },
      }),
    ],
  });
}
