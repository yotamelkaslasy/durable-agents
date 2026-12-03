/**
 * The rail's per-workspace session watermark: how many session rows a group paints
 * before its "Show N more sessions" control. Pure; the state lives in
 * `use-session-list-watermarks.ts`.
 *
 * The reference's `SESSION_WATERMARK_BASE` / `requiredWatermark` /
 * `raiseWatermarks` over its session tree (`dsh WorkspaceBrowser.tsx:54-104`). Three
 * host gaps are named rather than invented: no blank session row ever appears in this
 * rail, so every row counts; no summary carries a running-subagent count; and there
 * is no question record separate from `interrupted` (approval, question and plan
 * review all park there). `failed` does not raise either: the host records no
 * acknowledgement for a failure, so a raised failed row could never be collapsed.
 */
import type { SessionSummary } from "@durable-agents/contracts";

/** Non-blank session rows visible per workspace while no row raises its watermark. */
export const SESSION_WATERMARK_BASE = 5;

/** Highest watermark attention-bearing rows raise automatically; a reveal may exceed it. */
export const SESSION_WATERMARK_AUTO_MAX = 50;

/** The rows a watermark keeps and how many it hides. */
export interface SessionWatermarkRows {
  readonly rows: readonly SessionSummary[];
  readonly hiddenCount: number;
}

/** The first `watermark` rows in list order, and the count after them. */
export function watermarkRows(
  sessions: readonly SessionSummary[],
  watermark: number,
): SessionWatermarkRows {
  if (watermark >= sessions.length) return { rows: sessions, hiddenCount: 0 };
  const shown = Math.max(0, watermark);
  return { rows: sessions.slice(0, shown), hiddenCount: sessions.length - shown };
}

/**
 * One row's claim on the reader's attention: a live run, a run parked on the reader's
 * answer (approval, question or plan review), an unread completion, or the open
 * session.
 */
export function sessionNeedsAttention(
  session: SessionSummary,
  currentSessionId: string | undefined,
): boolean {
  return (
    session.runStatus === "running" ||
    session.runStatus === "interrupted" ||
    session.completionUnread === true ||
    session.id === currentSessionId
  );
}

/**
 * The smallest watermark that covers every attention-bearing row within
 * {@link SESSION_WATERMARK_AUTO_MAX}. A search hit opened from the rail is raised
 * directly by the list's state hook, which is how a hit past this maximum is shown.
 */
export function requiredWatermark(
  sessions: readonly SessionSummary[],
  currentSessionId: string | undefined,
): number {
  let index = 0;
  let required = 0;
  for (const session of sessions) {
    index += 1;
    const attention =
      index <= SESSION_WATERMARK_AUTO_MAX && sessionNeedsAttention(session, currentSessionId);
    if (attention) required = index;
  }
  return required;
}

/**
 * Raise each group's watermark to its requirement, never lowering one. Returns
 * `marks` itself when nothing rises, which is what keeps the render-phase adjustment
 * from looping.
 */
export function raiseWatermarks(
  marks: Readonly<Record<string, number>>,
  required: ReadonlyMap<string, number>,
): Readonly<Record<string, number>> {
  let raised = marks;
  for (const [key, watermark] of required) {
    const current = raised[key] ?? SESSION_WATERMARK_BASE;
    if (watermark > current) raised = { ...raised, [key]: watermark };
  }
  return raised;
}
