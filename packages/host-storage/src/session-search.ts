import { DatabaseSync } from "node:sqlite";
import type { EntryRecord, StorageWrite } from "@earendil-works/pi-durable";

/** One committed entry the cross-session search matched, with its owning conversation. */
export interface SessionLogSearchHit {
  /** The internal pi-durable conversation id as its decimal string. */
  readonly conversationId: string;
  /** The committed entry id as its decimal string. */
  readonly entryId: string;
  readonly kind: string;
  /** A bounded fragment around the matched terms, with an ellipsis where text was cut. */
  readonly snippet: string;
  /** FTS5's BM25 rank: lower is a better match. */
  readonly rank: number;
  /**
   * True when the exact pass answered nothing and this row came from the relaxed OR
   * pass. The flag stays inside the store's index: the wire result names the session
   * and its matches, never how the row was found.
   */
  readonly relaxed: boolean;
}

/** The maximum characters taken from one entry's application payload. */
const DATA_TEXT_LIMIT = 4_096;
/** How deep the payload walk goes: a tool payload nests, the prose a reader searches does not. */
const DATA_TEXT_DEPTH = 4;
/**
 * How many BM25-ordered rows the relaxed pass re-ranks before slicing to `limit`. The
 * relaxed expression is an OR, so its tail is every row carrying any query term; ranking
 * more than a few pages of it would trade the one query for an unbounded read.
 */
const RELAXED_CANDIDATE_FACTOR = 4;
/** The relaxed ranking scores this leading slice of an entry's text, never the whole one. */
const RELAXED_TEXT_LIMIT = 16_384;
/**
 * Above this many terms a query is not relaxed: an OR chain of that length is not a
 * paraphrase, and each term costs one branch of the relaxed statement.
 */
const RELAXED_TERM_LIMIT = 24;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text one model message contributes: its string content or its text/thinking parts. */
function messageText(message: unknown): string {
  if (typeof message === "string") return message;
  if (!isRecord(message)) return "";
  const content = message["content"];
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
      continue;
    }
    if (!isRecord(part)) continue;
    const text = part["text"];
    if (typeof text === "string") parts.push(text);
    else {
      const thinking = part["thinking"];
      if (typeof thinking === "string") parts.push(thinking);
    }
  }
  return parts.join("\n");
}

/**
 * Text an application payload contributes. The committed `data` of a display entry
 * (a notice, a relay, a context record) is part of what a reader can search for, but a
 * tool payload can nest deeply and carry large structured values: walk a few levels,
 * keep only strings, and stop at a fixed budget.
 */
function dataText(value: unknown, budget: { left: number }, depth = 0): string {
  if (budget.left <= 0 || depth > DATA_TEXT_DEPTH) return "";
  if (typeof value === "string") {
    const text = value.slice(0, budget.left);
    budget.left -= text.length;
    return text;
  }
  if (Array.isArray(value)) {
    return value
      .map((member) => dataText(member, budget, depth + 1))
      .filter((text) => text.length > 0)
      .join("\n");
  }
  if (!isRecord(value)) return "";
  const parts: string[] = [];
  for (const member of Object.values(value)) {
    parts.push(dataText(member, budget, depth + 1));
    if (budget.left <= 0) break;
  }
  return parts.filter((text) => text.length > 0).join("\n");
}

/** Every searchable string one committed entry carries. */
export function entrySearchText(entry: EntryRecord): string {
  const parts: string[] = [];
  for (const message of entry.model ?? []) {
    const text = messageText(message);
    if (text.length > 0) parts.push(text);
  }
  if (entry.data !== undefined) {
    const text = dataText(entry.data, { left: DATA_TEXT_LIMIT });
    if (text.length > 0) parts.push(text);
  }
  return parts.join("\n").trim();
}

/** Every letter/number run of a query, as FTS5's `unicode61` tokenizer splits it. */
function queryTokens(query: string): readonly string[] | undefined {
  const tokens = query.normalize("NFKC").match(/[\p{L}\p{N}_]+/gu);
  return tokens === null || tokens.length === 0 ? undefined : tokens;
}

/**
 * An FTS5 expression over a token list: every token quoted and prefix-matched, joined by
 * the operator. The token class excludes the quote character and the FTS5 operators, so
 * a query can never reach FTS5's own grammar.
 */
function matchExpression(tokens: readonly string[], operator: "AND" | "OR"): string {
  return tokens.map((token) => `"${token}"*`).join(` ${operator} `);
}

/** The folded runs of one string: the comparison vocabulary of the relaxed ranking. */
function foldedRuns(value: string): readonly string[] {
  return (
    value
      .normalize("NFKC")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .match(/[\p{L}\p{N}_]+/gu) ?? []
  );
}

/** How many of the query's terms the text carries, by the index's own prefix rule. */
function matchedTerms(text: string, terms: readonly string[]): number {
  const words = foldedRuns(text);
  let matched = 0;
  for (const term of terms) {
    if (words.some((word) => word.startsWith(term))) matched += 1;
  }
  return matched;
}

/** One result row as a hit, or undefined when its columns are not the stored strings. */
function hitOf(row: Record<string, unknown>, relaxed: boolean): SessionLogSearchHit | undefined {
  const conversationId = row["conversation"];
  const entryId = row["entry"];
  const kind = row["kind"];
  if (
    typeof conversationId !== "string" ||
    typeof entryId !== "string" ||
    typeof kind !== "string"
  ) {
    return undefined;
  }
  const snippet = row["snippet"];
  const rank = row["rank"];
  return {
    conversationId,
    entryId,
    kind,
    snippet: typeof snippet === "string" ? snippet : "",
    rank: typeof rank === "number" ? rank : Number.POSITIVE_INFINITY,
    relaxed,
  };
}

/** The index row projection every pass shares: identity, snippet and BM25 rank. */
const HIT_COLUMNS = `conversation, entry, kind,
              snippet(session_entries, 3, '', '', '…', 16) AS snippet,
              bm25(session_entries) AS rank`;

/**
 * The host's cross-session full-text index. It is a process-local SQLite FTS5 table
 * rebuilt from the committed log; it is a derived read surface, never a second store,
 * and rebuilding it from the journals is always allowed. One instance belongs to one
 * `SessionJournalStorage`; it is closed with it.
 */
export class SessionLogSearch {
  readonly #database = new DatabaseSync(":memory:");

  constructor() {
    this.#database.exec(`
      CREATE VIRTUAL TABLE session_entries USING fts5(
        conversation UNINDEXED,
        entry UNINDEXED,
        kind UNINDEXED,
        text,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }

  /** Add every committed entry write in one commit batch. */
  index(writes: readonly StorageWrite[]): void {
    this.indexEntries(writes.flatMap((write) => (write.type === "entry" ? [write.value] : [])));
  }

  /**
   * Add committed entries, in one transaction. `conversation` attributes inherited
   * entries to the scanned conversation: a fork's `scanEntries` returns its parent's
   * entries with the parent's own conversation id, and the child must still match them.
   */
  indexEntries(entries: Iterable<EntryRecord>, conversation?: string): void {
    const insert = this.#database.prepare(
      "INSERT INTO session_entries (conversation, entry, kind, text) VALUES (?, ?, ?, ?)",
    );
    try {
      this.#database.exec("BEGIN");
      for (const entry of entries) {
        const text = entrySearchText(entry);
        if (text.length === 0) continue;
        insert.run(
          conversation ?? String(entry.conversationId),
          String(entry.id),
          entry.kind,
          text,
        );
      }
      this.#database.exec("COMMIT");
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  /** Drop every indexed entry of one conversation, for a hard delete. */
  remove(conversationId: string): void {
    this.#database
      .prepare("DELETE FROM session_entries WHERE conversation = ?")
      .run(conversationId);
  }

  /** Delete every row and prepare for one rebuild from the committed log. */
  reset(): void {
    this.#database.exec("DELETE FROM session_entries");
  }

  /**
   * Ranked matches across every indexed session. A query with no letter or number
   * answers nothing; it never reaches FTS5's own query grammar.
   *
   * The exact pass is every term ANDed, which is what a reader who types two words
   * intends when both are there. When it answers nothing, a paraphrased query is retried
   * with the same terms ORed — a single wrong word costs the row's rank, not the result.
   * A single term, a quoted phrase and an over-long term list keep their exact form.
   */
  search(query: string, limit: number): readonly SessionLogSearchHit[] {
    const tokens = queryTokens(query);
    if (tokens === undefined || limit < 1) return [];
    const exact = this.#matched(matchExpression(tokens, "AND"), limit, false);
    if (exact.length > 0) return exact;
    if (tokens.length === 1 || tokens.length > RELAXED_TERM_LIMIT) return exact;
    // A quote is the reader asking for a phrase, never a bag of words.
    if (query.includes('"')) return exact;
    return this.#relaxed(tokens, limit);
  }

  /** One pass over the index: the rows the expression matches, best rank first. */
  #matched(expression: string, limit: number, relaxed: boolean): readonly SessionLogSearchHit[] {
    const rows = this.#database
      .prepare(
        `SELECT ${HIT_COLUMNS}
           FROM session_entries
          WHERE session_entries MATCH ?
          ORDER BY rank
          LIMIT ?`,
      )
      .all(expression, limit);
    const hits: SessionLogSearchHit[] = [];
    for (const row of rows) {
      const hit = hitOf(row, relaxed);
      if (hit !== undefined) hits.push(hit);
    }
    return hits;
  }

  /**
   * The relaxation pass: the same terms joined by `OR`, ranked by how many of them the
   * row carries and then by BM25. Only a page of BM25-ordered candidates is re-ranked,
   * so the pass stays one bounded statement. Duplicate rows (the same entry indexed
   * under one conversation twice) collapse to their best place.
   */
  #relaxed(tokens: readonly string[], limit: number): readonly SessionLogSearchHit[] {
    const rows = this.#database
      .prepare(
        `SELECT ${HIT_COLUMNS},
                substr(text, 1, ${RELAXED_TEXT_LIMIT}) AS head
           FROM session_entries
          WHERE session_entries MATCH ?
          ORDER BY rank
          LIMIT ?`,
      )
      .all(matchExpression(tokens, "OR"), limit * RELAXED_CANDIDATE_FACTOR);
    const terms = tokens.map((token) => foldedRuns(token)[0] ?? token);
    const seen = new Set<string>();
    const scored: { readonly hit: SessionLogSearchHit; readonly terms: number }[] = [];
    for (const row of rows) {
      const hit = hitOf(row, true);
      if (hit === undefined) continue;
      const key = `${hit.conversationId}\u0000${hit.entryId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const head = row["head"];
      scored.push({
        hit,
        terms: matchedTerms(typeof head === "string" ? head : "", terms),
      });
    }
    scored.sort((left, right) => right.terms - left.terms || left.hit.rank - right.hit.rank);
    return scored.slice(0, limit).map((entry) => entry.hit);
  }

  close(): void {
    this.#database.close();
  }
}
