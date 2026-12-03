import { defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { CommitSource } from "./message-times.js";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The one durable wall-clock bracket of a human Turn, keyed by the `pi.user` entry
 * that opened it. Neither the entry record nor the `pi.usage` fold carries a turn
 * boundary or a timestamp, so the host that admitted the run is the only observer of
 * both ends: it records the start it noted for the pending footer and the instant its
 * settlement was finalized. A Turn whose settlement this host never observed (a crash
 * mid-run) has no bracket, and the projection renders its duration absent rather than
 * inventing one.
 */
export interface TurnBracket {
  /** Epoch milliseconds the host noted the run start. */
  readonly openedAt: number;
  /** Epoch milliseconds the host finalized the settlement. */
  readonly closedAt: number;
}

type TurnTimesState = {
  /** Opening `pi.user` entry id → the observed run bracket. */
  brackets: Record<string, { openedAt: number; closedAt: number }>;
};

/**
 * Latest-only, fork copies the current map. The map grows by one member per settled
 * Turn; a session whose runs all settled before this document existed has none.
 */
const TurnTimesDoc = defineDoc<TurnTimesState>({
  kind: "da.turn-times",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ brackets: {} }),
});

/** The stored brackets, or undefined when the host has written none. */
export async function readTurnTimes(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<Readonly<Record<string, TurnBracket>> | undefined> {
  const value = await harness.snapshot(TurnTimesDoc, id, context);
  if (value === undefined) return undefined;
  return bracketsOf(value.brackets);
}

/** Records one settled Turn's bracket. The first write for an entry wins. */
export async function writeTurnTime(
  source: CommitSource,
  id: ConversationId,
  entryId: string,
  bracket: TurnBracket,
  context: SessionContext,
): Promise<void> {
  await source.commit(async (tx: Tx) => {
    const draft = await tx.doc(TurnTimesDoc, id);
    if (draft.brackets[entryId] === undefined) {
      draft.brackets[entryId] = { openedAt: bracket.openedAt, closedAt: bracket.closedAt };
    }
  }, context);
}

/** The stored values this version can read; a malformed member is skipped, never guessed. */
function bracketsOf(value: unknown): Readonly<Record<string, TurnBracket>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const brackets: Record<string, TurnBracket> = {};
  for (const [entryId, bracket] of Object.entries(value)) {
    if (typeof bracket !== "object" || bracket === null) continue;
    const openedAt = (bracket as { openedAt?: unknown }).openedAt;
    const closedAt = (bracket as { closedAt?: unknown }).closedAt;
    if (
      typeof openedAt !== "number" ||
      !Number.isFinite(openedAt) ||
      typeof closedAt !== "number" ||
      !Number.isFinite(closedAt)
    ) {
      continue;
    }
    brackets[entryId] = { openedAt, closedAt };
  }
  return Object.keys(brackets).length === 0 ? undefined : brackets;
}
