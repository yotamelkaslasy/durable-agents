/**
 * The transcript's derived layout, remembered across streamed commits.
 *
 * Grouping and the group summaries are derived, not stored, but they must not be
 * recomputed on every frame: a streamed commit rewrites the same entry ids and slot
 * counts roughly every 100ms, and the reference caches on exactly this structure
 * signature for that reason (`utils/transcript-layout.ts:56-67`,
 * `ui/chat-message-list.tsx:59-65`). The signature also ignores prose growth, so a
 * reply that only gets longer keeps the layout it already had.
 *
 * A module-level single slot rather than a `useRef` in the transcript: reading a ref
 * during render is what React Compiler's `react/refs` rule forbids, and a
 * `useMemo` keyed on the signature alone would be a lie to `react/exhaustive-deps`
 * because the derivation also reads the entry list. Only one transcript is mounted
 * at a time, so one slot is enough — and the slot is replaced rather than appended,
 * so nothing accumulates.
 *
 * Two keys, because the two halves answer different questions. The layout depends on
 * the *structure* (which entries exist and which slots they carry). The summaries
 * additionally depend on a call's own state and arguments, which `groupSummarySignature`
 * captures; that is what keeps a tool row's preview fresh without re-summarizing an
 * unchanged transcript.
 */

import type { TranscriptEntry, TurnView } from "@durable-agents/contracts";
import {
  buildGroupSummaries,
  buildTranscriptLayout,
  groupSummarySignature,
  transcriptStructureKey,
  type GroupSummary,
  type TranscriptLayout,
} from "./layout.js";

export type DerivedTranscript = {
  /** The signature the layout was built from. Exposed for tests and assertions. */
  readonly structureKey: string;
  readonly layout: TranscriptLayout;
  readonly summaries: ReadonlyMap<string, GroupSummary>;
};

type Slot = {
  readonly structureKey: string;
  readonly layout: TranscriptLayout;
  readonly summaryKey: string;
  readonly summaries: ReadonlyMap<string, GroupSummary>;
};

let slot: Slot | null = null;

/** Every Turn bracket the layout would consult, reduced to what can change the items. */
function turnsSignature(turns: readonly TurnView[] | undefined): string {
  if (turns === undefined) return "-";
  return turns.map((turn) => `${turn.index}:${turn.kind}:${turn.round ?? ""}`).join(",");
}

/**
 * The layout and summaries for this entry list, reused while nothing structural moved.
 *
 * `entries` is read fresh whenever a key moves, so a grown reply is rendered from the
 * current list even though the layout object is the one built earlier — the items carry
 * entry *indices*, not entry snapshots.
 *
 * The two keys are checked separately on purpose. A tool call moving from `pending` to
 * `done` leaves the structure alone (the same entry still carries one call) but changes
 * its summary, so the layout is reused while the summaries are rebuilt. Reusing on the
 * structure key alone would serve a stale preview.
 */
export function deriveTranscript(
  entries: readonly TranscriptEntry[],
  turns: readonly TurnView[] | undefined,
  turnOffset = 0,
): DerivedTranscript {
  // The offset is part of the structure key: the same entry list loaded as two
  // different windows (before and after an earlier page) numbers its turns
  // differently, so a cached layout built at another offset is not reusable.
  const structureKey = `${transcriptStructureKey(entries)}\u0001${turnsSignature(turns)}\u0002${String(turnOffset)}`;
  const reusable = slot !== null && slot.structureKey === structureKey ? slot.layout : null;
  const layout =
    reusable ??
    buildTranscriptLayout({
      entries,
      ...(turns === undefined ? {} : { turns }),
      ...(turnOffset === 0 ? {} : { turnOffset }),
    });
  const summaryKey = groupSummarySignature(layout, entries);
  if (reusable !== null && slot !== null && slot.summaryKey === summaryKey) return slot;
  slot = {
    structureKey,
    layout,
    summaryKey,
    summaries: buildGroupSummaries(layout, entries),
  };
  return slot;
}

/** Test seam: one suite's transcript must not answer the next one's derivation. */
export function clearDerivedTranscript(): void {
  slot = null;
}
