import assert from "node:assert/strict";
import { test } from "node:test";
import type { EntryId } from "@earendil-works/pi-durable";
import {
  FORK_PROVIDER,
  SPAWN_PROVIDER,
  SUBAGENT_PROVIDERS,
  lastCompletedEntry,
} from "./providers.js";

function id(value: number): EntryId {
  return value as EntryId;
}

function entries(...values: number[]): { readonly id: EntryId }[] {
  return values.map((value) => ({ id: id(value) }));
}

test("both local providers are registered in delegation-tool order", () => {
  assert.deepEqual(SUBAGENT_PROVIDERS, ["spawn", "fork"]);
  assert.equal(SPAWN_PROVIDER, "spawn");
  assert.equal(FORK_PROVIDER, "fork");
});

test("the fork boundary is the entry before the current turn's opening user entry", () => {
  // A completed turn closed at 7; the live run opened its user entry at 9.
  assert.equal(lastCompletedEntry(entries(3, 5, 7, 9, 11), [9, 11]), id(7));
});

test("live entry order does not move the boundary off the earliest opening entry", () => {
  assert.equal(lastCompletedEntry(entries(3, 7, 9, 11), [11, 9]), id(7));
});

test("no live input entry means no boundary", () => {
  assert.equal(lastCompletedEntry(entries(3, 5, 7), []), undefined);
});

test("an opening entry with no predecessor starts an empty fork", () => {
  assert.equal(lastCompletedEntry(entries(1, 2, 3), [1]), undefined);
});

test("live ids that match no committed entry yield an empty fork", () => {
  assert.equal(lastCompletedEntry(entries(3, 5, 7), [99]), undefined);
});

test("an empty committed history yields an empty fork", () => {
  assert.equal(lastCompletedEntry([], [1]), undefined);
});
