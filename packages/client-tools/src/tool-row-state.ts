/**
 * The row's status vocabulary and the two derivation-free helpers the row body needs.
 *
 * The reference derives both the five-value row state and the tone/label pair here, from
 * a TanStack-AI part (`apps/web/src/features/ai/ui/tool-row-state.ts:3-11`,
 * `apps/web/src/features/ai/utils/tool-call-part.ts:263-303`). On this host the row state
 * is a **host fact** — `ToolCallView.rowState` — so `toolRowState` is not ported and
 * `statusFor` (in `chat-tool-call-status-dot.tsx`) is a lookup over the host's two fields.
 * `toolResultCard` and `firstLine` are ported unchanged: both read page-owned facts.
 */

/**
 * The result card a row draws, chosen once per row in the reference's precedence order
 * (`apps/web/src/features/ai/ui/tool-row-state.ts:13-27`): a failure takes no card, a diff
 * or git-diff view takes the diff card, any other view takes the read card, a pending
 * change takes the pending card, and a nameless call with nothing resolved takes none.
 */
export type ToolResultCard = "diff" | "read" | "details" | "pending" | "none";

export function toolResultCard(input: {
  readonly toolName: string;
  readonly failed: boolean;
  readonly resolved: unknown;
  readonly viewKind: string | null;
  readonly pendingChange: boolean;
}): ToolResultCard {
  if (input.failed) return "none";
  if (input.viewKind === "diff" || input.viewKind === "git-diff") return "diff";
  if (input.viewKind !== null) return "read";
  if (input.pendingChange) return "pending";
  return input.resolved == null && input.toolName === "" ? "none" : "details";
}

/** The first non-empty line, so a result that opens with a blank line still states its failure. */
export function firstLine(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}
