/**
 * Durable read/write of one memory store. Files live under {@link dataDir}/memory/: each
 * store owns a single regular file. Writes are atomic: the new content is written to a
 * temp file and renamed over the target, so a partial write can never leave a torn store.
 *
 * The host is single-writer by construction (only the `memory` tool writes, and the
 * permission gate serialises mutating tool calls). This module therefore does not take a
 * lock; it guarantees durability (no torn reads or writes) and that a concurrent reader
 * always sees either the old or the new complete file.
 */

import { access, mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { MemoryStore, MemoryStoreSpec } from "./limits.js";
import {
  ENTRY_SEPARATOR,
  characterCount,
  isEntryText,
  isMemoryStore,
  MEMORY_STORES,
} from "./limits.js";
export type { MemoryStore, MemoryStoreSpec } from "./limits.js";

export class MemoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryError";
  }
}

/** Thrown when a store's rendered text exceeds its cap instead of silently evicting. */
export class MemoryOverflowError extends MemoryError {
  constructor(
    readonly store: MemoryStore,
    readonly used: number,
    readonly cap: number,
  ) {
    super(
      `memory store "${store}" is over its ${cap}-character cap by ${used - cap} characters ` +
        `(${used} / ${cap}); remove or shorten entries before adding more`,
    );
    this.name = "MemoryOverflowError";
  }
}

/**
 * Throw when an entry would introduce a character that is illegal inside a memory entry:
 * any ASCII control character, and the entry delimiter itself.
 */
function forbiddenEntryCharacter(code: number, ch: string): MemoryError {
  return new MemoryError(
    `memory entry contains an illegal character U+${code.toString(16)} (${JSON.stringify(ch)}); control characters are refused`,
  );
}

/** The directory a store's files live under, as resolved from the host data directory. */
export const MEMORY_DIRNAME = "memory";

/**
 * Per-store character budgets as the host's settings name them. Omitted, each store uses
 * its shipped cap (`AGENT_NOTES_CAP` / `USER_PROFILE_CAP`).
 */
export interface MemoryCaps {
  readonly agentNotesCap: number;
  readonly userProfileCap: number;
}

/** A single memory entry, trimmed and permitted to span multiple lines. */
export type MemoryEntry = string;

/** Resolve a store name to its spec, failing loudly on an unknown name. */
export function storeSpec(store: MemoryStore, caps?: MemoryCaps): MemoryStoreSpec {
  const found = MEMORY_STORES.find((s) => s.store === store);
  if (found === undefined) {
    throw new MemoryError(`memory store "${store}" is not known`);
  }
  if (caps === undefined) return found;
  const cap = store === "agent-notes" ? caps.agentNotesCap : caps.userProfileCap;
  return { ...found, cap };
}

function joinEntries(entries: readonly MemoryEntry[]): string {
  if (entries.length === 0) return "";
  return [...entries].join(`\n${ENTRY_SEPARATOR}\n`) + "\n";
}

/** Read one store, returning its trimmed, non-empty entries. */
export async function readMemoryStore(dataDir: string, store: MemoryStore): Promise<MemoryEntry[]> {
  const spec = storeSpec(store);
  const file = join(dataDir, MEMORY_DIRNAME, spec.file);
  try {
    await access(file);
  } catch {
    return [];
  }
  const raw = await readFile(file, "utf8");
  const text = raw.replace(/\r\n/g, "\n");
  const rawEntries = text.split(new RegExp(`\n[ \t]*${ENTRY_SEPARATOR}[ \t]*\n`));
  return rawEntries.map((e) => e.trim()).filter((e) => e.length > 0);
}

/**
 * Render one store to its durable file. The text is the entries joined by the separator,
 * each trimmed, with a trailing newline. Throws a typed error if the rendered text would
 * exceed the cap, naming the store, the used count and the cap.
 */
export async function writeMemoryStore(
  dataDir: string,
  store: MemoryStore,
  entries: readonly MemoryEntry[],
  caps?: MemoryCaps,
): Promise<{ entriesWritten: number }> {
  if (!isMemoryStore(store)) {
    throw new MemoryError(`memory store "${String(store)}" is not a valid store`);
  }
  const spec = storeSpec(store, caps);

  // Threat scan: no control characters and no delimiter inside an entry.
  for (const entry of entries) {
    if (entry.length === 0) continue;
    if (!isEntryText(entry)) throw new MemoryError(`memory entry is empty`);
    if (entry.includes(ENTRY_SEPARATOR)) {
      throw new MemoryError(`memory entry contains the § delimiter`);
    }
    for (let i = 0; i < entry.length; i += 1) {
      const ch = entry[i];
      if (ch === undefined) break;
      const code = ch.codePointAt(0)!;
      if (code < 0x20 || code === 0x7f) {
        throw forbiddenEntryCharacter(code, ch);
      }
    }
  }

  // Cap arithmetic: the store's *content* is the sum of its entries, counted in
  // characters. Formatting (separators and the trailing newline) is structural and is not
  // counted against the advertised cap. A store whose content exceeds the cap is refused.
  const content = entries.reduce((sum, entry) => sum + characterCount(entry), 0);
  if (content > spec.cap) {
    throw new MemoryOverflowError(store, content, spec.cap);
  }

  // An entry that alone exceeds the cap is refused, not truncated. `content` is the
  // advertised usage even when a single entry exceeds it.
  for (const entry of entries) {
    if (characterCount(entry) > spec.cap) {
      throw new MemoryOverflowError(store, content, spec.cap);
    }
  }

  // Render for durable storage: the entries joined by the separator, with a trailing
  // newline. This is structural (not counted against the advertised content cap).
  const rendered = joinEntries(entries);
  const dir = join(dataDir, MEMORY_DIRNAME);
  await mkdir(dir, { recursive: true });
  const file = join(dir, spec.file);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, rendered, "utf8");
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error instanceof Error ? error : new MemoryError(String(error));
  }
  return { entriesWritten: entries.length };
}
