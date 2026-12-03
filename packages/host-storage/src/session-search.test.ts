import assert from "node:assert/strict";
import test from "node:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { SessionLogSearch } from "./session-search.js";

/**
 * One committed entry as the index reads it: identity plus the text a reader searches.
 * The store's own `EntryRecord` carries more; this is every field `entrySearchText` uses.
 */
function entry(conversationId: number, id: number, text: string): EntryRecord {
  return {
    id,
    conversationId,
    kind: "pi.user",
    model: [{ role: "user", content: text }],
  } as unknown as EntryRecord;
}

function indexed(...entries: readonly EntryRecord[]): SessionLogSearch {
  const search = new SessionLogSearch();
  search.indexEntries(entries);
  return search;
}

test("an exact query keeps the exact pass: every term present, no row relaxed", () => {
  const search = indexed(
    entry(1, 1, "the tungsten quartz vein"),
    entry(2, 2, "tungsten alone"),
    entry(3, 3, "quartz alone"),
  );
  const hits = search.search("tungsten quartz", 10);
  assert.deepEqual(
    hits.map((hit) => hit.entryId),
    ["1"],
  );
  assert.equal(hits[0]?.relaxed, false);
});

test("one absent term still finds the rows carrying the others, and says it relaxed", () => {
  const search = indexed(entry(1, 1, "the tungsten vein"), entry(2, 2, "a quartz vein"));
  const hits = search.search("tungsten quartz", 10);
  assert.deepEqual(hits.map((hit) => hit.entryId).sort(), ["1", "2"]);
  assert.equal(
    hits.every((hit) => hit.relaxed),
    true,
  );
});

test("the relaxed pass ranks by how many terms a row carries, then by rank", () => {
  const search = indexed(
    entry(1, 1, "quartz alone"),
    entry(2, 2, "needle alone"),
    entry(3, 3, "the quartz needle vein"),
  );
  const hits = search.search("quartz needle absent", 10);
  assert.equal(hits[0]?.entryId, "3");
  assert.deepEqual(new Set(hits.map((hit) => hit.entryId)), new Set(["1", "2", "3"]));
});

test("a one-term query is never relaxed and returns the rows it always did", () => {
  const search = indexed(entry(1, 1, "tungsten vein"), entry(2, 2, "quartz vein"));
  const hits = search.search("tungsten", 10);
  assert.deepEqual(
    hits.map((hit) => hit.entryId),
    ["1"],
  );
  assert.equal(hits[0]?.relaxed, false);
  // A miss is a miss: there is no second term to relax toward.
  assert.deepEqual(search.search("absent", 10), []);
});

test("a quoted query stays exact: a phrase is never relaxed into a bag of words", () => {
  const search = indexed(entry(1, 1, "tungsten vein"), entry(2, 2, "quartz vein"));
  assert.deepEqual(search.search('"tungsten" "quartz"', 10), []);
  // The quote the reader typed is not a term either: the terms around it still run exact.
  assert.deepEqual(search.search('tungsten "quartz', 10), []);
});

test("punctuation, operators and an unbalanced quote cannot reach the FTS grammar", () => {
  const search = indexed(entry(1, 1, "the tungsten:quartz (vein) AND OR NOT *"));
  for (const query of [
    "tungsten:quartz",
    "(vein)",
    "AND OR NOT",
    "*",
    '"',
    'tungsten "quartz',
    "vein*",
    "  ",
    "!!!",
    "-vein",
  ]) {
    assert.doesNotThrow(() => search.search(query, 10), query);
  }
  assert.equal(search.search("tungsten:quartz", 10)[0]?.entryId, "1");
  assert.deepEqual(search.search("   ", 10), []);
});

test("the relaxed pass is capped by the caller's limit and never duplicates a row", () => {
  const search = indexed(
    entry(1, 1, "alpha"),
    entry(2, 2, "beta"),
    entry(3, 3, "gamma"),
    entry(4, 4, "delta"),
  );
  const hits = search.search("alpha beta gamma delta absent", 2);
  assert.equal(hits.length, 2);
  // The same entry indexed twice collapses to one row.
  const repeated = new SessionLogSearch();
  const twice = entry(5, 5, "alpha");
  repeated.indexEntries([twice, twice]);
  const relaxed = repeated.search("alpha beta", 10);
  assert.equal(relaxed.length, 1);
});
