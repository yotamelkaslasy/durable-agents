/**
 * The `@` mention grammar: what a token is, which tokens a draft carries, and how a
 * path is written back as one. Ported 1:1 from the reference's
 * `packages/context/mentions/src/grammar.ts` — the package becomes this module, which
 * is why the constants and names below are the package's own.
 */

export const MENTION_MAX_REFERENCES = 3;

export type Mention = { kind: "file"; path: string } | { kind: "session"; sessionId: string };

export type ActiveMentionToken = {
  start: number;
  end: number;
  query: string;
  quoted: boolean;
};

const SESSION_TOKEN_RE = /^session:([A-Za-z0-9_-]+)/;
const SESSION_PREFIX = "session:";
const QUOTE = '"';
const ESCAPE = "\\";
const BARE_STOP_RE = /[\s@"]/;
const NEEDS_QUOTE_RE = /[\s"\\@]/;

function opensToken(text: string, at: number): boolean {
  return at === 0 || /\s/.test(text.charAt(at - 1));
}

function readSessionToken(text: string, at: number): { id: string; end: number } | null {
  const match = SESSION_TOKEN_RE.exec(text.slice(at + 1));
  if (match === null) return null;
  return { id: match[1] as string, end: at + 1 + match[0].length };
}

function readFileToken(text: string, at: number): { path: string; end: number } | null {
  let index = at + 1;
  if (text.charAt(index) === QUOTE) {
    let path = "";
    index += 1;
    while (index < text.length) {
      const char = text.charAt(index);
      if (char === ESCAPE && index + 1 < text.length) {
        path += text.charAt(index + 1);
        index += 2;
        continue;
      }
      if (char === QUOTE) return { path, end: index + 1 };
      path += char;
      index += 1;
    }
    return null;
  }
  const start = index;
  while (index < text.length && !BARE_STOP_RE.test(text.charAt(index))) index += 1;
  return index === start ? null : { path: text.slice(start, index), end: index };
}

export function extractMentions(text: string): Mention[] {
  const sessions: Mention[] = [];
  const files: Mention[] = [];
  const sessionIds = new Set<string>();
  const seenFiles = new Set<string>();

  let cursor = 0;
  while (cursor < text.length) {
    const at = text.indexOf("@", cursor);
    if (at === -1) break;
    cursor = at + 1;

    const session = readSessionToken(text, at);
    if (session !== null) {
      cursor = session.end;
      if (!sessionIds.has(session.id)) {
        sessionIds.add(session.id);
        sessions.push({ kind: "session", sessionId: session.id });
      }
      continue;
    }

    if (!opensToken(text, at)) continue;
    const token = readFileToken(text, at);
    if (token === null) continue;
    cursor = token.end;
    if (token.path === "" || token.path.startsWith(SESSION_PREFIX)) continue;
    if (sessions.length + files.length >= MENTION_MAX_REFERENCES) continue;
    if (seenFiles.has(token.path)) continue;
    seenFiles.add(token.path);
    files.push({ kind: "file", path: token.path });
  }

  return [...sessions, ...files].slice(0, MENTION_MAX_REFERENCES);
}

export function activeAtToken(text: string, caret: number): ActiveMentionToken | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, end);
  let at = before.lastIndexOf("@");
  while (at !== -1) {
    if (opensToken(before, at)) {
      const token = readActiveToken(before, at, end);
      if (token !== null) return token;
    }
    if (at === 0) break;
    at = before.lastIndexOf("@", at - 1);
  }
  return null;
}

function readActiveToken(before: string, at: number, end: number): ActiveMentionToken | null {
  const afterAt = before.slice(at + 1);
  if (afterAt.startsWith(QUOTE)) {
    let query = "";
    let index = 1;
    while (index < afterAt.length) {
      const char = afterAt.charAt(index);
      if (char === ESCAPE && index + 1 < afterAt.length) {
        query += afterAt.charAt(index + 1);
        index += 2;
        continue;
      }
      if (char === QUOTE) return null;
      query += char;
      index += 1;
    }
    return { start: at, end, query, quoted: true };
  }

  if (BARE_STOP_RE.test(afterAt)) return null;
  return { start: at, end, query: afterAt, quoted: false };
}

function escapeQuoted(path: string): string {
  return path.replaceAll(ESCAPE, ESCAPE + ESCAPE).replaceAll(QUOTE, ESCAPE + QUOTE);
}

export function formatFileMention(path: string, options: { openQuote?: boolean } = {}): string {
  if (!NEEDS_QUOTE_RE.test(path)) return `@${path}`;
  const body = escapeQuoted(path);
  return options.openQuote === true ? `@"${body}` : `@"${body}"`;
}
