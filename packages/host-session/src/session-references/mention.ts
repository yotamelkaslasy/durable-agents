/**
 * The local `@session:<id>` mention: the composer inserts that bare scheme token
 * (PLAN deviation 4), so the host parses the same token shape out of the claimed user
 * text. The upstream markdown session-link codec is intentionally not ported
 * (`packages/context/session-reference/src/uri.ts` at the pin).
 */

import { DEFAULT_SESSION_REFERENCE_SETTINGS } from "@durable-agents/contracts";

/** The composer's session-mention prefix. */
export const SESSION_MENTION_PREFIX = "@session:";

/** One distinct mention, in first-mention order. */
export interface SessionReferenceMention {
  readonly sessionId: string;
  /** 0-based first-mention position, kept so the commit records citation order. */
  readonly index: number;
}

const SESSION_TOKEN = /^session:([A-Za-z0-9_-]+)/;

/**
 * Every `@session:<id>` token in one text, in mention order. The id spelling is the
 * composer's own: `session-<uuid>` or a raw subagent uuid, never the internal numeric
 * id. The token shape matches the client's session grammar (`mention-grammar.ts`'s
 * `SESSION_TOKEN_RE`), so any text the composer can produce is parsed here.
 */
export function parseSessionMentions(text: string): SessionReferenceMention[] {
  const mentions: SessionReferenceMention[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const at = text.indexOf("@", cursor);
    if (at === -1) break;
    cursor = at + 1;
    const match = SESSION_TOKEN.exec(text.slice(at + 1));
    const sessionId = match?.[1];
    if (match === null || sessionId === undefined) continue;
    mentions.push({ sessionId, index: mentions.length });
    cursor = at + 1 + match[0].length;
  }
  return mentions;
}

/**
 * Normalize mentions into the sources one message prepares: first-mention order,
 * deduplicated, the requesting session dropped (self-reference), and the excess beyond
 * `maxReferences` ignored rather than rejected (PLAN deviation: the fourth reference is
 * ignored, so a stray mention never fails the request it decorates).
 */
export function normalizeReferences(
  targetSessionId: string,
  mentions: readonly SessionReferenceMention[],
  maxReferences: number = DEFAULT_SESSION_REFERENCE_SETTINGS.maxReferences,
): SessionReferenceMention[] {
  const seen = new Set<string>();
  const normalized: SessionReferenceMention[] = [];
  for (const mention of mentions) {
    if (mention.sessionId === targetSessionId) continue;
    if (seen.has(mention.sessionId)) continue;
    seen.add(mention.sessionId);
    normalized.push({ sessionId: mention.sessionId, index: normalized.length });
    if (normalized.length >= maxReferences) break;
  }
  return normalized;
}
