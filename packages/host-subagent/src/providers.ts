/**
 * The two in-process delegation providers and the fork seed boundary.
 *
 * Ported from upstream (packages/subagent/subagent-spawn-in-process and
 * packages/subagent/subagent-fork-in-process): spawn runs a fresh child, fork seeds the
 * child with the parent's completed turns. Upstream slices its session-event log up to the
 * last turn end; the local durable log is the transcript, so the boundary is a committed
 * entry id and the host copies the conversation through it.
 */

import type { EntryId } from "@earendil-works/pi-durable";
import type { SubagentProviderName } from "./types.js";

/** The fresh-child provider: the child starts with no parent transcript. */
export const SPAWN_PROVIDER: SubagentProviderName = "spawn";

/** The seeded provider: the child copies the parent's completed turns. */
export const FORK_PROVIDER: SubagentProviderName = "fork";

/** Every local provider, in the order the delegation tools register them. */
export const SUBAGENT_PROVIDERS: readonly SubagentProviderName[] = [SPAWN_PROVIDER, FORK_PROVIDER];

/**
 * The fork boundary: the committed entry immediately before the current turn's opening
 * user entry. A fork seeded through that entry replays only the parent's completed turns,
 * because the current turn's user entry opens a run whose tool calls are still unbalanced
 * and cannot be replayed as a valid child conversation.
 *
 * The opening user entry is the first committed entry whose id is one of the live input
 * entries (the entries the current run placed from its admissions). The entry before it is
 * the previous turn's closing entry; when the opening entry is the first committed entry,
 * the parent has no completed turn and the fork starts empty.
 *
 * @param entries - the parent's committed active entries, oldest first.
 * @param liveInputEntryIds - the entry ids the parent's live run placed, in any order.
 * @returns the entry id to fork through, or undefined for an empty seed.
 */
export function lastCompletedEntry(
  entries: readonly { readonly id: EntryId }[],
  liveInputEntryIds: readonly number[],
): EntryId | undefined {
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined || !liveInputEntryIds.includes(entry.id)) continue;
    if (index === 0) return undefined;
    return entries[index - 1]?.id;
  }
  return undefined;
}
