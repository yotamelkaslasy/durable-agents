/**
 * The two durable memory stores of this host and their hard caps. Caps are character
 * budgets on the rendered store text; the model-visible block is a frozen snapshot of the
 * last committed record (never the file at request time).
 *
 *   agent-notes  -> MEMORY.md   (2,200 chars)
 *   user-profile -> USER.md     (1,375 chars)
 */

export const AGENT_NOTES_CAP = 2200;
export const USER_PROFILE_CAP = 1375;

export type MemoryStore = "agent-notes" | "user-profile";

export interface MemoryStoreSpec {
  readonly store: MemoryStore;
  /** File name held under <dataDir>/memory/. */
  readonly file: string;
  /** Character cap for the rendered store text (used for the cap arithmetic and the */
  readonly cap: number;
}

/**
 * The two stores. `store` is the operation target name the `memory` tool accepts; `file`
 * is the durable file; `cap` is the character budget.
 */
export const MEMORY_STORES: ReadonlyArray<MemoryStoreSpec> = [
  { store: "agent-notes", file: "MEMORY.md", cap: AGENT_NOTES_CAP },
  { store: "user-profile", file: "USER.md", cap: USER_PROFILE_CAP },
];

/** The delimiter HA renders memory entries on its own line; entries are trimmed. */
export const ENTRY_SEPARATOR = "§";

/**
 * A store's budget is counted in characters, not UTF-8 bytes: the cap is a count of what
 * the reader sees, so 2,200 characters of Hebrew or CJK text fit the same as 2,200 ASCII
 * ones. Counting code points (not UTF-16 units) matches the upstream store's `len()`.
 */
export function characterCount(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** Type guard: true when `value` names one of this host's two stores. */
export function isMemoryStore(value: string): value is MemoryStore {
  return MEMORY_STORES.some((s) => s.store === value);
}

/** A memory entry is never an empty string. */
export function isEntryText(text: string): boolean {
  return text.length > 0;
}
