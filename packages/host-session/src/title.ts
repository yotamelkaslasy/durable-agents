import { defineDoc, type ConversationId, type JsonObject } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { TitleError } from "./errors.js";

/** Where the accepted title came from. */
export type TitleSource = "fallback" | "provider" | "user";

/** The model route a provider-written title used, recorded beside it. */
export type TitleRoute = {
  readonly provider: string;
  readonly modelId: string;
};

/**
 * The v2 stored title. `messageEntryIds` cites the exact committed entries the title
 * was derived from, in this host's durable entry-id vocabulary (the reference calls
 * the same fact `messageSeqs`; this log has no numeric per-entry seq).
 */
type TitleState = {
  title: string;
  source: TitleSource;
  messageEntryIds: string[];
  /** Present only for a provider title; absent for fallback and user titles. */
  route?: TitleRoute;
};

/**
 * Latest title of one conversation. Absent until the host writes it. Not a page label.
 *
 * Version 2 adds the source, the cited entry ids and the provider route. Version 1
 * stored `{ title }` only, so it migrates to a fallback title with no citations and
 * no route: those facts never existed.
 */
const TitleDoc = defineDoc<TitleState>({
  kind: "da.title",
  version: 2,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ title: "", source: "fallback", messageEntryIds: [] }),
  migrate: (value: JsonObject, fromVersion: number): TitleState => {
    if (fromVersion !== 1) {
      throw new TypeError(`da.title has no migration from version ${String(fromVersion)}`);
    }
    return {
      title: typeof value["title"] === "string" ? value["title"] : "",
      source: "fallback",
      messageEntryIds: [],
    };
  },
});

/**
 * The title's UTF-8 byte budget. The reference's default is 120 bytes, and the bound is
 * bytes rather than UTF-16 units so a title cannot split a code point at the edge.
 */
export const TITLE_MAX_BYTES = 120;

/** Operating-system-command escapes, including an unterminated tail. */
// oxlint-disable-next-line no-control-regex -- control bytes are the pattern.
const OSC_SEQUENCE = /(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu;
/** Control-sequence-introducer escapes such as SGR colour codes. */
// oxlint-disable-next-line no-control-regex -- control bytes are the pattern.
const CSI_SEQUENCE = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu;
/** Remaining two-byte ESC control sequences. */
// oxlint-disable-next-line no-control-regex -- control bytes are the pattern.
const ESC_SEQUENCE = /\u001B[@-_]/gu;
/** Non-whitespace C0/C1 control characters. */
// oxlint-disable-next-line no-control-regex -- control bytes are the pattern.
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
/** Directional and invisible controls that can make a displayed title deceptive. */
// oxlint-disable-next-line no-control-regex -- control bytes are the pattern.
const DIRECTIONAL_CONTROL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu;

/** Remove terminal controls and produce one trimmed, whitespace-normalized line. */
export function normalizeTitleText(text: string): string {
  return text
    .replace(OSC_SEQUENCE, "")
    .replace(CSI_SEQUENCE, "")
    .replace(ESC_SEQUENCE, "")
    .replace(CONTROL_CHARACTER, "")
    .replace(DIRECTIONAL_CONTROL, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** The longest leading code-point prefix of `text` within a UTF-8 byte budget. */
export function truncateTitleBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let used = 0;
  let output = "";
  for (const character of text) {
    const bytes = Buffer.byteLength(character, "utf8");
    if (used + bytes > maxBytes) break;
    output += character;
    used += bytes;
  }
  return output;
}

/** One line, terminal-safe, clipped on a code point. An empty result is not a title. */
export function clipTitle(text: string): string {
  const normalized = normalizeTitleText(text);
  if (normalized.length === 0) return "";
  if (Buffer.byteLength(normalized, "utf8") <= TITLE_MAX_BYTES) return normalized;
  const ellipsis = "…";
  const body = truncateTitleBytes(
    normalized,
    TITLE_MAX_BYTES - Buffer.byteLength(ellipsis, "utf8"),
  ).trimEnd();
  return body.length === 0 ? ellipsis : `${body}${ellipsis}`;
}

/** The accepted title document as every reader sees it. */
export interface TitleRecord {
  /** The normalized, clipped text; never empty on a record. */
  readonly title: string;
  readonly source: TitleSource;
  /** Committed entries the title was derived from; empty when none was committed. */
  readonly messageEntryIds: readonly string[];
  /** The route a provider title used; absent for fallback and user titles. */
  readonly route?: TitleRoute;
}

/** A stored route, or undefined when it is not two non-empty strings. */
function routeOf(route: Readonly<TitleRoute> | undefined): TitleRoute | undefined {
  if (route === undefined || typeof route !== "object") return undefined;
  const provider = route.provider;
  const modelId = route.modelId;
  if (
    typeof provider !== "string" ||
    provider.length === 0 ||
    typeof modelId !== "string" ||
    modelId.length === 0
  ) {
    return undefined;
  }
  return { provider, modelId };
}

/** One stored state read as the record every reader sees; the text is cleaned on read. */
function recordOf(value: Readonly<TitleState>): TitleRecord | undefined {
  const title = typeof value.title === "string" ? clipTitle(value.title) : "";
  if (title.length === 0) return undefined;
  const source: TitleSource =
    value.source === "provider" || value.source === "user" ? value.source : "fallback";
  const cited = Array.isArray(value.messageEntryIds) ? value.messageEntryIds : [];
  const route = routeOf(value.route);
  return {
    title,
    source,
    messageEntryIds: cited.filter((entry): entry is string => typeof entry === "string"),
    ...(route === undefined ? {} : { route }),
  };
}

/**
 * The stored title record, or undefined when the document has not been created (or its
 * stored text cleans to nothing). `snapshot` does not create. `tx.doc` would, so a read
 * must not use it.
 */
export async function readTitleRecord(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<TitleRecord | undefined> {
  const value = await harness.snapshot(TitleDoc, id, context);
  if (value === undefined) return undefined;
  return recordOf(value);
}

/**
 * The stored title text, or undefined when the document has not been created.
 * A title written before the terminal-safe writer keeps its stored bytes until the
 * next write; the read cleans it anyway so an old value cannot reach a terminal.
 */
export async function readTitle(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<string | undefined> {
  return (await readTitleRecord(harness, id, context))?.title;
}

/**
 * Writes the clipped first prompt when no title document exists.
 * A later prompt does not rewrite it. A reader rename writes it through `renameTitle`.
 */
export async function ensureTitle(
  harness: SessionRuntime,
  id: ConversationId,
  text: string,
  context: SessionContext,
): Promise<string | undefined> {
  const existing = await readTitle(harness, id, context);
  if (existing !== undefined) return existing;
  const title = clipTitle(text);
  if (title.length === 0) return undefined;
  await harness.commit(async (tx) => {
    const draft = await tx.doc(TitleDoc, id);
    // A control-only stored value reads as absent, so it may be replaced; a value another
    // writer set between the read and this commit is kept.
    const stored = typeof draft.title === "string" ? clipTitle(draft.title) : "";
    if (stored.length === 0) {
      draft.title = title;
      draft.source = "fallback";
      draft.messageEntryIds = [];
      delete draft.route;
    }
  }, context);
  return readTitle(harness, id, context);
}

/**
 * Records the committed user entry a deterministic fallback title was written from.
 * The title is written before admission so the list has a name whatever the split;
 * this pins that name to the entry once the admission says it placed one. A user
 * rename, a provider title, a rewritten title or a different citation set wins.
 */
export async function citeTitleEntry(
  harness: SessionRuntime,
  id: ConversationId,
  expectedTitle: string,
  entryId: string,
  context: SessionContext,
): Promise<boolean> {
  return harness.commit(async (tx) => {
    const draft = await tx.doc(TitleDoc, id);
    if (draft.source !== "fallback") return false;
    const stored = typeof draft.title === "string" ? clipTitle(draft.title) : "";
    if (stored !== expectedTitle) return false;
    const cited = Array.isArray(draft.messageEntryIds) ? draft.messageEntryIds : [];
    if (cited.length > 0 && !(cited.length === 1 && cited[0] === entryId)) return false;
    draft.messageEntryIds = [entryId];
    return true;
  }, context);
}

/**
 * Overwrites the stored title. An empty, whitespace-only or control-only title is
 * refused; the stored value is sanitized and clipped the same way the first prompt is.
 * A user rename pins: it cites nothing and names no route, and a provider result that
 * was already in flight never replaces it.
 */
export async function renameTitle(
  harness: SessionRuntime,
  id: ConversationId,
  text: string,
  context: SessionContext,
): Promise<string> {
  const title = clipTitle(text);
  if (title.length === 0) throw new TitleError("Session title is empty");
  await harness.commit(async (tx) => {
    const draft = await tx.doc(TitleDoc, id);
    draft.title = title;
    draft.source = "user";
    draft.messageEntryIds = [];
    delete draft.route;
  }, context);
  return title;
}

/** One provider title as it is offered to the title document. */
export interface ProviderTitleWrite {
  /** The deterministic fallback the generator was asked about. */
  readonly expectedFallback: string;
  /** The model's returned text, cleaned and clipped by this writer. */
  readonly title: string;
  /** The committed first prompt entry the title used. */
  readonly entryId: string;
  readonly route: TitleRoute;
}

/**
 * Replaces the fallback title a provider result answers, and only that one.
 *
 * The guard is the same-prompt test: the stored text must still be the fallback
 * computed from the prompt the request used, the source must still be `fallback`, and
 * the citations must be empty (a queued first prompt) or exactly the entry this result
 * used. A user rename (source `user`), an earlier provider title, or a newer fallback
 * therefore wins, and no in-flight result overwrites it. Returns whether it wrote.
 */
export async function applyProviderTitle(
  harness: SessionRuntime,
  id: ConversationId,
  write: ProviderTitleWrite,
  context: SessionContext,
): Promise<boolean> {
  const title = clipTitle(write.title);
  if (title.length === 0) return false;
  return harness.commit(async (tx) => {
    const draft = await tx.doc(TitleDoc, id);
    if (draft.source !== "fallback") return false;
    const stored = typeof draft.title === "string" ? clipTitle(draft.title) : "";
    if (stored !== write.expectedFallback) return false;
    const cited = Array.isArray(draft.messageEntryIds) ? draft.messageEntryIds : [];
    if (cited.length > 0 && !(cited.length === 1 && cited[0] === write.entryId)) return false;
    draft.title = title;
    draft.source = "provider";
    draft.messageEntryIds = [write.entryId];
    draft.route = { provider: write.route.provider, modelId: write.route.modelId };
    return true;
  }, context);
}
