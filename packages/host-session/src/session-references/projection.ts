/**
 * Current-surface projection and byte-bounded rendering for one referenced session,
 * ported from upstream's `packages/context/session-reference/src/projection.ts`.
 *
 * The projection keeps direct user text, assistant text and compaction checkpoints
 * only: tool results, reasoning and injected context are excluded, which also stops a
 * referenced session's own reference snapshots from propagating recursively.
 */

import { contentText } from "../model-text.js";
import { stringifyTagSafeJson } from "./serialization.js";

/** One committed source entry, structurally. Extra fields are ignored. */
export interface ReferenceSourceEntry {
  readonly id: number | string;
  readonly kind: string;
  readonly model?: readonly ReferenceSourceMessage[];
}

/** One model message carried by a committed source entry. */
interface ReferenceSourceMessage {
  readonly role: string;
  readonly content?: unknown;
}

/** One projected message inside the untrusted snapshot. */
export interface ReferencedConversationItem {
  readonly role: "user" | "assistant";
  readonly text: string;
}

/** Snapshot data serialized inside the untrusted prompt. */
export interface ReferencedSessionData {
  readonly sessionId: string;
  readonly label: string;
  readonly cwd: string | null;
  /** The newest source entry id captured: the immutable read cut. */
  readonly capturedThroughEntryId: string | null;
  readonly conversation: ReferencedConversationItem[];
}

/** Retention facts stored beside the durable context and stated in the omission notice. */
export interface ReferenceRetentionStats {
  readonly compacted: boolean;
  readonly originalMessages: number;
  readonly retainedMessages: number;
  readonly omittedMessages: number;
  readonly omittedBytes: number;
  readonly truncated: boolean;
}

/** One source session, as its current surface was read. */
export interface ReferenceSourceSnapshot {
  readonly sessionId: string;
  readonly label: string;
  readonly cwd: string | null;
  readonly capturedThroughEntryId: string | null;
  readonly entries: readonly ReferenceSourceEntry[];
}

interface ProjectedItem extends ReferencedConversationItem {
  readonly checkpoint: boolean;
  readonly originalText: string;
  omittedBytes: number;
}

/**
 * The compaction summary inside pi-durable's fixed user-message envelope. The rule's
 * home is `packages/host-session-view/src/present.ts` (the transcript's compaction row);
 * it is private there, so this is a named copy rather than a second invention. If the
 * presenter exports it, import it here instead.
 */
const COMPACTION_SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTION_SUMMARY_SUFFIX = "\n</summary>";

/** The summary body inside pi-durable's envelope, or the text unchanged when unwrapped. */
export function unwrapCompactionSummary(text: string): string {
  if (!text.startsWith(COMPACTION_SUMMARY_PREFIX) || !text.endsWith(COMPACTION_SUMMARY_SUFFIX)) {
    return text;
  }
  return text.slice(COMPACTION_SUMMARY_PREFIX.length, -COMPACTION_SUMMARY_SUFFIX.length).trim();
}

/**
 * Project one source's current surface: user text, assistant text and compaction
 * checkpoints. Injected context (`da.context`/`da.skill-invocation`), tool results,
 * reasoning and every other entry kind are excluded.
 */
export function projectSessionConversation(
  entries: readonly ReferenceSourceEntry[],
): ProjectedItem[] {
  const conversation: ProjectedItem[] = [];
  for (const entry of entries) {
    const message = entry.model?.[0];
    if (message === undefined) continue;
    if (entry.kind === "pi.user") {
      if (message.role !== "user") continue;
      const text = contentText(message.content);
      if (text !== "") {
        conversation.push({
          role: "user",
          text,
          checkpoint: false,
          originalText: text,
          omittedBytes: 0,
        });
      }
      continue;
    }
    if (entry.kind === "pi.assistant") {
      if (message.role !== "assistant") continue;
      const text = contentText(message.content);
      if (text !== "") {
        conversation.push({
          role: "assistant",
          text,
          checkpoint: false,
          originalText: text,
          omittedBytes: 0,
        });
      }
      continue;
    }
    if (entry.kind === "pi.compaction") {
      // The wrapped summary is committed as a user message; it is a checkpoint, not a
      // person's words, so retention treats it as the one message it may never drop
      // while anything else remains.
      const text = unwrapCompactionSummary(contentText(message.content));
      if (text !== "") {
        conversation.push({
          role: "user",
          text,
          checkpoint: true,
          originalText: text,
          omittedBytes: 0,
        });
      }
    }
  }
  return conversation;
}

/**
 * Fit one projected snapshot into an exact rendered JSON-object byte cap, upstream's
 * retention order: drop older non-checkpoint messages first (never the newest), then
 * shorten the longest retained text with a head+tail exact-omission marker.
 *
 * @returns the retained data, the full projected data a truncated preview spills, and
 *   the stats; or `undefined` when even the fixed JSON cannot fit — the caller must
 *   then leave no partial snapshot and no commit.
 */
export function retainReferencedSession(
  snapshot: ReferenceSourceSnapshot,
  maxBytes: number,
):
  | {
      readonly data: ReferencedSessionData;
      /** The whole projected snapshot before retention: what a spill saves. */
      readonly fullData: ReferencedSessionData;
      readonly stats: ReferenceRetentionStats;
    }
  | undefined {
  const original = projectSessionConversation(snapshot.entries);
  const retained = original.map((item) => ({ ...item }));
  let omittedMessages = 0;
  let droppedOmittedBytes = 0;
  const data = (): ReferencedSessionData => ({
    sessionId: snapshot.sessionId,
    label: snapshot.label,
    cwd: snapshot.cwd,
    capturedThroughEntryId: snapshot.capturedThroughEntryId,
    conversation: retained.map(({ role, text }) => ({ role, text })),
  });
  const size = (): number => Buffer.byteLength(stringifyTagSafeJson(data()), "utf8");

  while (size() > maxBytes) {
    const newestIndex = retained.length - 1;
    const dropIndex = retained.findIndex(
      (item, index) => !item.checkpoint && index !== newestIndex,
    );
    if (dropIndex < 0) break;
    const removed = retained.splice(dropIndex, 1)[0];
    if (removed === undefined) {
      throw new Error("session-reference retention selected a missing message");
    }
    omittedMessages += 1;
    droppedOmittedBytes += Buffer.byteLength(removed.originalText, "utf8");
  }

  while (size() > maxBytes) {
    let longestIndex = -1;
    let longestBytes = 0;
    for (const [index, item] of retained.entries()) {
      const bytes = Buffer.byteLength(item.text, "utf8");
      if (bytes > longestBytes) {
        longestBytes = bytes;
        longestIndex = index;
      }
    }
    if (longestIndex < 0 || longestBytes === 0) return undefined;
    const item = retained[longestIndex];
    if (item === undefined) return undefined;
    const overflow = size() - maxBytes;
    const target = Math.max(0, longestBytes - overflow);
    const shortened = truncateWithNotice(item.originalText, target);
    if (shortened.text === item.text) return undefined;
    retained[longestIndex] = {
      ...item,
      text: shortened.text,
      omittedBytes: shortened.omittedBytes,
    };
  }

  const compacted = original.some((item) => item.checkpoint);
  const retainedOmittedBytes = retained.reduce((sum, item) => sum + item.omittedBytes, 0);
  const omittedBytes = retainedOmittedBytes + droppedOmittedBytes;
  return {
    data: data(),
    fullData: {
      sessionId: snapshot.sessionId,
      label: snapshot.label,
      cwd: snapshot.cwd,
      capturedThroughEntryId: snapshot.capturedThroughEntryId,
      conversation: original.map(({ role, text }) => ({ role, text })),
    },
    stats: {
      compacted,
      originalMessages: original.length,
      retainedMessages: retained.length,
      omittedMessages,
      omittedBytes,
      truncated: omittedMessages > 0 || omittedBytes > 0,
    },
  };
}

/** Take whole code points from the head until the byte budget is reached. */
function takeHead(text: string, bytes: number): { readonly text: string; readonly bytes: number } {
  let used = 0;
  let retained = "";
  for (const point of text) {
    const size = Buffer.byteLength(point, "utf8");
    if (used + size > bytes) break;
    used += size;
    retained += point;
  }
  return { text: retained, bytes: used };
}

/** Take whole code points from the tail until the byte budget is reached. */
function takeTail(text: string, bytes: number): { readonly text: string; readonly bytes: number } {
  const points = Array.from(text);
  let used = 0;
  let start = points.length;
  while (start > 0) {
    const point = points[start - 1] ?? "";
    const size = Buffer.byteLength(point, "utf8");
    if (used + size > bytes) break;
    used += size;
    start -= 1;
  }
  return { text: points.slice(start).join(""), bytes: used };
}

/** The exact omission marker one shortened message carries. */
function omissionMarker(omittedBytes: number): string {
  return `\n[… omitted ${omittedBytes} UTF-8 bytes …]`;
}

/**
 * Shorten one text to a byte cap with a head+tail split and an exact omission marker,
 * Upstream's `truncateWithNotice`. The omitted count is exact: it is the source's UTF-8
 * byte length minus the retained head and tail bytes.
 */
export function truncateWithNotice(
  text: string,
  maxOutputBytes: number,
): { readonly text: string; readonly omittedBytes: number } {
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= maxOutputBytes) return { text, omittedBytes: 0 };
  let low = 0;
  let high = maxOutputBytes;
  let best: { text: string; omittedBytes: number } = { text: "", omittedBytes: totalBytes };
  while (low <= high) {
    const retainedBytes = Math.floor((low + high) / 2);
    const head = takeHead(text, Math.ceil(retainedBytes / 2));
    const tail = takeTail(text, Math.floor(retainedBytes / 2));
    const omitted = totalBytes - head.bytes - tail.bytes;
    const candidate = `${head.text}${tail.text}${omissionMarker(omitted)}`;
    if (Buffer.byteLength(candidate, "utf8") <= maxOutputBytes) {
      best = { text: candidate, omittedBytes: omitted };
      low = retainedBytes + 1;
    } else {
      high = retainedBytes - 1;
    }
  }
  return best;
}
