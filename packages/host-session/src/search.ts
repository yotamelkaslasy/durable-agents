import type { SessionSearchMatch, SessionSearchResult } from "@durable-agents/contracts";
import type {
  SessionArchive,
  SessionContext,
  SessionIdentity,
  SessionRuntime,
  SessionStorageAdmin,
  SessionSummarySource,
} from "./definition.js";
import { listSessionSummaries } from "./lifecycle.js";

/** The most entry matches one session row carries. */
const MATCHES_PER_SESSION = 3;
/** The default and hard cap on returned session rows. */
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

/** Every letter/number run in a query, lowercased; the title match's one vocabulary. */
function queryTokens(query: string): readonly string[] {
  return (
    query
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}_]+/gu) ?? []
  );
}

/** A title matches when every query token appears in its normalized text. */
function titleMatches(title: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const normalized = title.normalize("NFKC").toLowerCase();
  return tokens.every((token) => normalized.includes(token));
}

/**
 * Cross-session full-text search. The store ranks the committed entry text; this
 * projection names the public session and folds the best matches into one row per
 * session, then adds sessions whose title matched without an entry hit. Refused rows
 * have no readable log to search and never appear.
 *
 * The list read takes the host's summary memo: a search that misses the exact expression
 * is answered by the store's relaxation pass, and neither needs a per-row document read.
 */
export async function searchSessions(
  runtime: SessionRuntime,
  context: SessionContext,
  identity: SessionIdentity,
  archive: SessionArchive | undefined,
  admin: SessionStorageAdmin,
  query: string,
  limit = DEFAULT_SEARCH_LIMIT,
  source?: SessionSummarySource,
): Promise<readonly SessionSearchResult[]> {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];
  const capped = Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(limit)));
  const summaries = await listSessionSummaries(runtime, context, identity, archive, source);
  const byId = new Map(summaries.map((summary) => [summary.id, summary]));
  const facts = new Map(identity.facts().map((fact) => [fact.conversationId, fact]));

  const groups = new Map<string, SessionSearchMatch[]>();
  const hits = await admin.searchEntries(query, capped * 4);
  for (const hit of hits) {
    const fact = facts.get(hit.conversationId);
    if (fact === undefined) continue;
    const summary = byId.get(fact.sessionId);
    if (summary === undefined || summary.refusal !== undefined) continue;
    const matches = groups.get(fact.sessionId) ?? [];
    if (matches.length >= MATCHES_PER_SESSION) continue;
    matches.push({
      entryId: hit.entryId,
      kind: hit.kind,
      snippet: hit.snippet,
      rank: hit.rank,
    });
    groups.set(fact.sessionId, matches);
  }

  const results: SessionSearchResult[] = [];
  for (const summary of summaries) {
    if (summary.refusal !== undefined) continue;
    const matches = groups.get(summary.id) ?? [];
    const titleMatched = summary.title === undefined ? false : titleMatches(summary.title, tokens);
    if (matches.length === 0 && !titleMatched) continue;
    results.push({
      sessionId: summary.id,
      role: summary.role,
      createdAt: summary.createdAt,
      matches,
      ...(summary.title === undefined ? {} : { title: summary.title }),
      ...(summary.workspace === undefined ? {} : { workspace: summary.workspace }),
      ...(summary.archived === true ? { archived: true } : {}),
      ...(titleMatched ? { titleMatched: true } : {}),
    });
  }

  const bestRank = (result: SessionSearchResult): number => result.matches[0]?.rank ?? Infinity;
  return results
    .sort(
      (left, right) =>
        bestRank(left) - bestRank(right) ||
        right.createdAt - left.createdAt ||
        left.sessionId.localeCompare(right.sessionId),
    )
    .slice(0, capped);
}
