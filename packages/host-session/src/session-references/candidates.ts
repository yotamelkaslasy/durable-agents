/**
 * Reference candidate discovery: the other sessions the composer may cite, ranked by
 * working-directory affinity. Ported from upstream's `listCandidates`
 * (`packages/context/session-reference/src/index.ts`), with the
 * host's session summaries as the metadata source.
 *
 * Discovery reads metadata only: no other session's log is opened here, and archived
 * sessions stay listed (upstream lists them; the row's own state is the rail's fact).
 */

import type { SessionReferenceCandidate, SessionSummary } from "@durable-agents/contracts";

import { DEFAULT_SESSION_REFERENCE_SETTINGS } from "@durable-agents/contracts";

export interface SessionReferenceCandidateFacts {
  /** Every session summary the host lists, including the requesting one. */
  readonly sessions: readonly SessionSummary[];
  /** The requesting session's public id; it is never its own candidate. */
  readonly targetSessionId: string;
  /** The requesting session's fixed cwd, when bound. */
  readonly targetCwd?: string;
  /** Case-insensitive substring over id, cwd, label and display title. */
  readonly query: string;
  readonly limit?: number;
}

/** Whether one candidate's directory equals the requesting session's. */
function sameWorkspaceOf(cwd: string | undefined, targetCwd: string | undefined): boolean {
  return cwd !== undefined && targetCwd !== undefined && cwd === targetCwd;
}

/**
 * Upstream's affinity rank: same cwd first, an unrecorded cwd next, a different cwd last.
 * The tie-break is the host's listing order alone (the pin's `a.index - b.index`);
 * recency is not a candidate-ranking fact.
 */
function candidateRank(cwd: string | undefined, targetCwd: string | undefined): number {
  if (sameWorkspaceOf(cwd, targetCwd)) return 0;
  if (cwd === undefined) return 1;
  return 2;
}

/**
 * Rank the other sessions for one query. A label is the current title with the id as
 * its fallback; the display title is the same local fact (upstream additionally prefers a
 * subagent's creation label, which this host does not record separately). The excess
 * beyond `limit` is dropped, never rejected.
 */
export function rankSessionReferenceCandidates(
  facts: SessionReferenceCandidateFacts,
): readonly SessionReferenceCandidate[] {
  const limit = facts.limit ?? DEFAULT_SESSION_REFERENCE_SETTINGS.candidateLimit;
  const needle = facts.query.toLocaleLowerCase();
  const rows = facts.sessions
    .filter((session) => session.id !== facts.targetSessionId)
    .map((session, index) => {
      const label = session.title ?? session.id;
      const cwd = session.workspace?.path;
      return {
        index,
        sessionId: session.id,
        label,
        displayTitle: label,
        ...(cwd === undefined ? {} : { cwd }),
        sameWorkspace: sameWorkspaceOf(cwd, facts.targetCwd),
        directSubagent: session.origin === "subagent" && session.parentId === facts.targetSessionId,
        createdAt: session.createdAt,
        rank: candidateRank(cwd, facts.targetCwd),
        cwdText: cwd ?? "",
      };
    })
    .filter(({ sessionId, label, displayTitle, cwdText }) => {
      if (needle === "") return true;
      return (
        sessionId.toLocaleLowerCase().includes(needle) ||
        cwdText.toLocaleLowerCase().includes(needle) ||
        label.toLocaleLowerCase().includes(needle) ||
        displayTitle.toLocaleLowerCase().includes(needle)
      );
    })
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, limit);
  return rows.map(({ rank: _rank, index: _index, cwdText: _cwdText, ...candidate }) => candidate);
}
