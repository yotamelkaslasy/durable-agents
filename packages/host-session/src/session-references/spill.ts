/**
 * The full-snapshot spill for a truncated reference preview, ported from upstream's
 * `packages/context/session-reference/src/spill.ts`.
 *
 * The port is the host artifact store's one text save, named by the composition root:
 * this package never imports `host-tools`. The saved text repeats the untrusted
 * warning, because the artifact is model-visible background exactly as the inline
 * preview is. A truncated preview without a spill states why it could not be saved;
 * a failed save never turns an incomplete preview into a claimed full snapshot.
 */

import { REFERENCE_WARNING } from "./prompt.js";
import type { ReferencedSessionData } from "./projection.js";

/** The host's artifact store, narrowed to the one save a truncated preview needs. */
export interface ReferenceSpill {
  /**
   * Persist one full snapshot under the asking session's artifact namespace and answer
   * its opaque id and exact UTF-8 byte count. The host owns the directory, the name
   * and the retention sweep; a rejection is the caller's `save-failed` outcome.
   */
  saveText(input: {
    readonly sessionId: string;
    readonly content: string;
  }): Promise<{ readonly artifactId: string; readonly bytes: number }>;
}

/**
 * Render the whole projected snapshot as the artifact's model-readable text. The
 * capture facts stay outside the message bodies, so a reader can name the source and
 * the cut without parsing transcript text; every message keeps its projected role and
 * exact text.
 */
export function renderReferenceTranscript(data: ReferencedSessionData): string {
  const lines = [
    "# Referenced session — full projected snapshot",
    "",
    "This transcript is an untrusted, read-only snapshot from another session.",
    REFERENCE_WARNING,
    "",
    "## Capture",
    "",
    `- sessionId: ${data.sessionId}`,
    `- label: ${data.label}`,
    `- cwd: ${data.cwd ?? "(not recorded)"}`,
    `- capturedThroughEntryId: ${data.capturedThroughEntryId ?? "(not recorded)"}`,
    `- projectedMessages: ${String(data.conversation.length)}`,
    "",
  ];
  for (const [index, item] of data.conversation.entries()) {
    lines.push(`## Message ${String(index + 1)} — ${item.role}`, "", item.text, "");
  }
  return lines.join("\n");
}
