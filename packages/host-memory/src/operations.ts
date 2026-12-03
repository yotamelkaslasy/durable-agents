/**
 * One batch of memory operations against a single store:
 *
 * - `add`    appends an entry (an identical entry is refused);
 * - `replace` replaces the uniquely-matched entry with new content;
 * - `remove`  deletes the uniquely-matched entry.
 *
 * Nothing is written until the caller has run `validateOperations` and then applied the
 * batch with `applyOperations` in one atomic step (`writeMemoryStore`).
 */

import type { MemoryEntry, MemoryStore } from "./store.js";
import { MemoryError } from "./store.js";

export type MemoryTarget = MemoryStore;

export type MemoryOperation =
  | { readonly kind: "add"; readonly entry: MemoryEntry }
  | { readonly kind: "replace"; readonly substring: string; readonly content: MemoryEntry }
  | { readonly kind: "remove"; readonly substring: string };

/**
 * Validate a batch before anything is written. Returns every problem found; an empty
 * array means the batch may proceed. Each operation is checked independently.
 */
export function validateOperations(
  operations: readonly MemoryOperation[],
  store: MemoryStore,
  current: readonly MemoryEntry[],
): MemoryError[] {
  const problems: MemoryError[] = [];
  for (const op of operations) {
    switch (op.kind) {
      case "add": {
        if (op.entry.trim().length === 0) {
          problems.push(
            new MemoryError(`memory store "${store}": an added entry must not be empty`),
          );
        } else if (current.some((entry) => entry === op.entry)) {
          problems.push(
            new MemoryError(`memory store "${store}": an identical entry already exists`),
          );
        }
        break;
      }
      case "replace":
      case "remove": {
        let matches = 0;
        for (const entry of current) {
          if (entry.includes(op.substring)) matches += 1;
        }
        if (matches === 0) {
          problems.push(
            new MemoryError(`memory store "${store}": no entry contains "${op.substring}"`),
          );
        } else if (matches > 1) {
          problems.push(
            new MemoryError(
              `memory store "${store}": "${op.substring}" matches ${matches} entries`,
            ),
          );
        }
        break;
      }
    }
  }
  return problems;
}

/**
 * Apply a batch to a copy of the current entries and return the new store text. The
 * batch is applied contiguously in order. The caller asserts (via `validateOperations`)
 * that every step matched exactly one entry.
 */
export function applyOperations(
  store: MemoryStore,
  current: readonly MemoryEntry[],
  operations: readonly MemoryOperation[],
): MemoryEntry[] {
  let out = [...current];
  for (const op of operations) {
    switch (op.kind) {
      case "add": {
        out = [...out, op.entry];
        break;
      }
      case "replace": {
        const idx = out.findIndex((entry) => entry.includes(op.substring));
        if (idx === -1) {
          throw new MemoryError(`memory store "${store}": no entry contains "${op.substring}"`);
        }
        out = [...out.slice(0, idx), op.content, ...out.slice(idx + 1)];
        break;
      }
      case "remove": {
        const idx = out.findIndex((entry) => entry.includes(op.substring));
        if (idx === -1) {
          throw new MemoryError(`memory store "${store}": no entry contains "${op.substring}"`);
        }
        out = [...out.slice(0, idx), ...out.slice(idx + 1)];
        break;
      }
    }
  }
  return out;
}
