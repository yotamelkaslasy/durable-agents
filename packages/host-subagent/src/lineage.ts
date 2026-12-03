import { isAbsolute, relative, resolve } from "node:path";
import type { EntryRecord } from "@earendil-works/pi-durable";

/** The session-header facts the delegation lineage reads, as the store exposes them. */
export interface SubagentHeaderFacts {
  readonly id: string;
  readonly conversation: string;
  readonly parentSession?: string;
  readonly origin?: "subagent";
  readonly delegationDepth?: number;
  readonly createdAt: number;
}

/** The store reads the lineage and the child creation need. */
export interface SubagentStorageFacts {
  sessionIdFor(id: string | number): string | undefined;
  conversationIdFor(sessionId: string): string | undefined;
  sessionHeaders(): readonly SubagentHeaderFacts[];
}

/**
 * Whether a resolved child directory stays inside the delegating session's root. The
 * comparison is over resolved absolute paths, so a `..` segment cannot escape and a
 * caller's relative form never changes the answer.
 */
export function insideRoot(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** One child session's creation facts, read from the store header. */
export function headerOf(
  storage: SubagentStorageFacts,
  sessionId: string,
): SubagentHeaderFacts | undefined {
  return storage.sessionHeaders().find((header) => header.id === sessionId);
}

/** The parent chain of one session, nearest first, cycle-safe. */
export function ancestorsOf(
  storage: SubagentStorageFacts,
  sessionId: string,
): readonly SubagentHeaderFacts[] {
  const seen = new Set<string>([sessionId]);
  const chain: SubagentHeaderFacts[] = [];
  let current = headerOf(storage, sessionId);
  while (current?.parentSession !== undefined) {
    const parent = headerOf(storage, current.parentSession);
    if (parent === undefined || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.push(parent);
    current = parent;
  }
  return chain;
}

/**
 * The child's own-run ending: the last committed assistant stop reason, scanned only
 * after the last user entry. That user entry is the task prompt the child was started
 * (or continued) with; a seeded fork's parent answer sits before it and must never be
 * read as this run's ending.
 */
export function lastAssistantStopReason(entries: readonly EntryRecord[]): string | undefined {
  let start = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]?.model?.some((message) => message.role === "user") === true) {
      start = index;
      break;
    }
  }
  for (let index = entries.length - 1; index >= start; index -= 1) {
    const messages = entries[index]?.model;
    if (messages === undefined) continue;
    for (let position = messages.length - 1; position >= 0; position -= 1) {
      const message = messages[position];
      if (message?.role === "assistant") return message.stopReason;
    }
  }
  return undefined;
}
