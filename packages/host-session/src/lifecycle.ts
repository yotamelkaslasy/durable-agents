import type {
  SessionModel,
  SessionSummary,
  SessionSummaryPage,
  ThinkingLevel,
} from "@durable-agents/contracts";
import { isThinkingLevel } from "@durable-agents/contracts";
import { workspaceFor } from "@durable-agents/host-session-view";
import {
  AgentDoc,
  type Conversation,
  type ConversationId,
  type Cursor,
} from "@earendil-works/pi-durable";
import { newSessionAgent } from "./agent.js";
import type {
  SessionArchive,
  SessionContext,
  SessionCreation,
  SessionIdentity,
  SessionModelCatalog,
  SessionPublisher,
  SessionRuntime,
  SessionSummarySource,
} from "./definition.js";
import {
  InvalidSessionIdError,
  SessionCursorError,
  UnknownModelError,
  UnknownSessionError,
  UnsupportedThinkingLevelError,
} from "./errors.js";
import {
  acknowledgeRun as acknowledgeRunDocument,
  readSessionStatus,
  writeSessionStatus,
} from "./session-status.js";
import { readTitle, renameTitle } from "./title.js";
import { readSessionUsageTotal } from "./usage.js";

/**
 * The decimal conversation id the wire carries. The public `Host` methods take the
 * string form and every read helper converts here, so a malformed id is refused
 * before the harness sees it.
 */
export function conversationId(id: string): ConversationId {
  if (!/^[0-9]+$/.test(id)) {
    throw new InvalidSessionIdError(`session id must be decimal: ${id}`);
  }
  const value = Number(id);
  if (!Number.isSafeInteger(value)) {
    throw new InvalidSessionIdError(`session id is out of range: ${id}`);
  }
  return value as ConversationId;
}

/** One conversation by wire id, or the host's own `UnknownSessionError`. */
export async function requireConversation(
  runtime: SessionRuntime,
  context: SessionContext,
  id: string,
): Promise<Conversation> {
  const conversation = await runtime.conversation(conversationId(id), context);
  if (conversation === undefined) throw new UnknownSessionError(id);
  return conversation;
}

/** The agent's own stored `cwd`, the only binding. Not the label document. */
export async function boundRoot(
  runtime: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<string | undefined> {
  const agent = await runtime.snapshot(AgentDoc, id, context);
  const cwd = agent?.["cwd"];
  return typeof cwd === "string" && cwd.trim().length > 0 ? cwd : undefined;
}

/**
 * One row per conversation, with the UUID identity and fixed workspace the store
 * recorded. The list is ordered by creation time because a UUID carries no order; a
 * subagent row states `parentId` and `origin` so the rail can hide it and a tree can
 * nest it. The directory grouping reads the agent's own `cwd`; the archive fact comes
 * from the workspace registry's set, not from a per-session document.
 *
 * The scan reads the store once; the three per-row documents it needs come from
 * `source` when the host has one, and are written back there after the one cold read.
 * A cold source costs three document reads per row exactly as before.
 */
export async function listSessionSummaries(
  runtime: SessionRuntime,
  context: SessionContext,
  identity: SessionIdentity,
  archive: SessionArchive | undefined,
  source?: SessionSummarySource,
): Promise<SessionSummary[]> {
  const facts = new Map(identity.facts().map((entry) => [entry.conversationId, entry]));
  const summaries: SessionSummary[] = [];
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await runtime.commit((tx) => tx.scanConversations({}, 100, cursor), context);
    for (const record of page.items) {
      const fact = facts.get(String(record.id));
      // Every conversation has a journal header after recovery; a conversation whose
      // creating commit has not reached storage has no wire identity to state.
      if (fact === undefined) continue;
      const key = String(record.id);
      let row = source?.get(key);
      if (row === undefined) {
        // The writes that own these facts only update a row that already exists, so a
        // write landing between the sample and the read must invalidate this fill:
        // otherwise the older read would be installed over the newer value.
        const observed = source?.generation(key) ?? 0;
        row = {
          title: await readTitle(runtime, record.id, context),
          cwd: await boundRoot(runtime, record.id, context),
          status: await readSessionStatus(runtime, record.id, context),
          usageTokens: await readSessionUsageTotal(runtime, record.id, context),
        };
        source?.set(key, row, observed);
      }
      const title = row.title;
      const cwd = row.cwd;
      const usageTokens = row.usageTokens;
      const workspace = workspaceFor(cwd);
      const archived = archive?.isArchived(fact.sessionId) === true;
      const status = row.status;
      summaries.push({
        id: fact.sessionId,
        role: record.owner === undefined ? "session" : "worker",
        createdAt: fact.createdAt,
        ...(fact.parentId === undefined ? {} : { parentId: fact.parentId }),
        ...(fact.origin === undefined ? {} : { origin: fact.origin }),
        ...(title === undefined ? {} : { title }),
        ...(workspace === undefined ? {} : { workspace }),
        ...(archived ? { archived: true } : {}),
        ...(status === undefined
          ? {}
          : {
              runStatus: status.status,
              updatedAt: status.updatedAt,
              // The reminder is the rail's green completed mark; absent is no reminder.
              ...(status.completionUnread ? { completionUnread: true } : {}),
            }),
        // Absent when the ledger holds no parsable model row; a recorded zero is kept.
        ...(usageTokens === undefined ? {} : { usageTokens }),
      });
    }
    if (page.next === undefined) {
      // A refused journal gets a row of its own after every served session: dropping it
      // would hide a session the store knows about, and opening it is impossible. The id is
      // the header's when readable, else the directory's decoded segment.
      const listed = new Set(summaries.map((summary) => summary.id));
      for (const refusal of identity.refusals()) {
        if (listed.has(refusal.sessionId)) continue;
        summaries.push({
          id: refusal.sessionId,
          role: "session",
          createdAt: refusal.createdAt ?? 0,
          refusal: { kind: refusal.kind },
        });
      }
      return summaries.sort((left, right) =>
        compareSessionRows(pagePosition(left), pagePosition(right)),
      );
    }
    cursor = page.next;
  }
}

/** The default session-list page size; a caller may ask for fewer or more. */
export const DEFAULT_SESSION_PAGE_SIZE = 50;
/** The most rows one page returns. */
export const MAX_SESSION_PAGE_SIZE = 200;

/** The opaque tuple a session-list cursor carries. */
type SessionPageCursor = {
  readonly version: 1;
  readonly refused: 0 | 1;
  readonly createdAt: number;
  readonly id: string;
};

/** One row's place in the list's order: served first, then creation time, then id. */
type SessionRowPosition = readonly [0 | 1, number, string];

/** The row's position tuple. The cursor carries the same tuple, so both compare alike. */
function pagePosition(summary: SessionSummary): SessionRowPosition {
  return [summary.refusal === undefined ? 0 : 1, summary.createdAt, summary.id];
}

/**
 * The session list's one comparison. `listSessionSummaries` sorts with it and the cursor
 * resumes with it, so a page boundary can never disagree with the order it came from. The
 * id compares by code unit, never by locale: collation and string order differ on
 * punctuation and case, and a cursor written under one is wrong under the other.
 */
export function compareSessionRows(left: SessionRowPosition, right: SessionRowPosition): number {
  if (left[0] !== right[0]) return left[0] - right[0];
  if (left[1] !== right[1]) return left[1] - right[1];
  return left[2] < right[2] ? -1 : left[2] > right[2] ? 1 : 0;
}

/** Encode the last row of a page as the next page's opaque continuation. */
export function encodeSessionCursor(summary: SessionSummary): string {
  const [refused, createdAt, id] = pagePosition(summary);
  return Buffer.from(
    JSON.stringify({ version: 1, refused, createdAt, id } satisfies SessionPageCursor),
    "utf8",
  ).toString("base64url");
}

/** Decode one cursor this host wrote; anything else is a typed refusal. */
export function decodeSessionCursor(cursor: string): SessionPageCursor {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw new SessionCursorError(cursor);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SessionCursorError(cursor);
  }
  const record = value as Record<string, unknown>;
  const refused = record["refused"];
  const createdAt = record["createdAt"];
  const id = record["id"];
  if (
    record["version"] !== 1 ||
    (refused !== 0 && refused !== 1) ||
    typeof createdAt !== "number" ||
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0 ||
    typeof id !== "string" ||
    id.length === 0
  ) {
    throw new SessionCursorError(cursor);
  }
  return { version: 1, refused, createdAt, id };
}

/**
 * One cursor page of rows already in the list's order. Split from the store read so the
 * order rule itself is testable: the list sorts with `compareSessionRows`, and this resumes
 * with the same comparison, so a boundary can never disagree with the order it came from.
 * The cursor is a row identity, not an offset: a session created after the page was read
 * appears on a later page, and a row removed between reads never shifts the boundary.
 */
export function pageSessionRows(
  summaries: readonly SessionSummary[],
  cursor: string | undefined,
  limit: number,
): SessionSummaryPage {
  const capped = Math.max(1, Math.min(MAX_SESSION_PAGE_SIZE, Math.trunc(limit)));
  const after = cursor === undefined ? undefined : decodeSessionCursor(cursor);
  const start =
    after === undefined
      ? 0
      : summaries.findIndex(
          (summary) =>
            compareSessionRows(pagePosition(summary), [after.refused, after.createdAt, after.id]) >
            0,
        );
  if (start === -1) return { sessions: [] };
  const sessions = summaries.slice(start, start + capped);
  const last = sessions.at(-1);
  return last === undefined || start + sessions.length >= summaries.length
    ? { sessions }
    : { sessions, next: encodeSessionCursor(last) };
}

/**
 * One cursor page of the session list, read from the store and cut by `pageSessionRows`.
 * The page is a window over the whole list, so a cold `source` still reads every row
 * the list needs; a warm one reads only the rows it has never seen.
 */
export async function pageSessionSummaries(
  runtime: SessionRuntime,
  context: SessionContext,
  identity: SessionIdentity,
  archive: SessionArchive | undefined,
  cursor: string | undefined,
  limit: number,
  source?: SessionSummarySource,
): Promise<SessionSummaryPage> {
  const summaries = await listSessionSummaries(runtime, context, identity, archive, source);
  return pageSessionRows(summaries, cursor, limit);
}

/**
 * Creates one session in a fixed workspace on the host's provider/model and records
 * the one status it can truthfully hold: `idle`. The rail paints that as the shared
 * info dot, so the write is the session's real state, not an invented mark. The store
 * mints the UUID in the creating commit's `conversationCreated` hook; grouping the
 * session under a workspace is the host's registry write after this commit.
 */
export async function createSession(
  runtime: SessionRuntime,
  context: SessionContext,
  providerId: string,
  modelId: string,
  creation: SessionCreation,
  identity: SessionIdentity,
  publish: SessionPublisher,
): Promise<string> {
  const created = await runtime.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: newSessionAgent({ providerId, modelId, cwd: creation.cwd }),
    },
    context,
  );
  await writeSessionStatus(runtime, created.id, "idle", context);
  // The idle write publishes no frame of its own. The conversation is already in the
  // identity map, so a list read landing between this commit and the next one could
  // memoize "no status"; the push is what keeps a new row ageable and in place.
  await publish.rememberStatus(created.id);
  const sessionId = identity.sessionIdFor(created.id);
  if (sessionId === undefined) throw new UnknownSessionError(String(created.id));
  return sessionId;
}

/**
 * A title write publishes no frame of its own, so the open feed is re-presented
 * and the list subscriptions re-read after the commit.
 */
export async function renameSession(
  runtime: SessionRuntime,
  context: SessionContext,
  id: string,
  title: string,
  publish: SessionPublisher,
): Promise<string> {
  const conversation = await requireConversation(runtime, context, id);
  const stored = await renameTitle(runtime, conversation.id, title, context);
  await publish.rememberTitle(conversation.id);
  publish.refreshSession(conversation.id);
  publish.refreshSessions();
  return stored;
}

export async function abortSession(
  runtime: SessionRuntime,
  context: SessionContext,
  id: string,
  publish: SessionPublisher,
): Promise<void> {
  const conversation = await requireConversation(runtime, context, id);
  const before = await readSessionStatus(runtime, conversation.id, context);
  await conversation.abort(context);
  // Only a run that was live or waiting can end aborted. An abort on an idle session
  // changes no status rather than inventing one.
  const aborted = before?.status === "running" || before?.status === "interrupted";
  if (aborted) {
    await writeSessionStatus(runtime, conversation.id, "aborted", context);
    await publish.rememberStatus(conversation.id);
  }
  // The abort also withdraws every queued input, which changes the harness inbox: the
  // rendered view must lose those rows even when no run ended (an idle session whose
  // failed run left queued rows). One re-present covers the withdrawn rows and the status.
  publish.refreshSession(conversation.id);
  if (aborted) publish.refreshSessions();
}

/**
 * Clears the finished run's reminder. A session with no status document is a no-op:
 * the review card's acknowledgement must not invent a status to clear a flag.
 */
export async function acknowledgeSessionRun(
  runtime: SessionRuntime,
  context: SessionContext,
  id: string,
  publish: SessionPublisher,
): Promise<void> {
  const conversation = await requireConversation(runtime, context, id);
  await acknowledgeRunDocument(runtime, conversation.id, context);
  await publish.rememberStatus(conversation.id);
  publish.refreshSession(conversation.id);
  publish.refreshSessions();
}

export async function setSessionModel(
  runtime: SessionRuntime,
  context: SessionContext,
  catalog: SessionModelCatalog,
  providerId: string,
  id: string,
  modelId: string,
): Promise<SessionModel> {
  const known = catalog.model(providerId, modelId);
  if (known === undefined) throw new UnknownModelError(modelId);
  const conversation = await requireConversation(runtime, context, id);
  await conversation.configure({ model: { provider: providerId, modelId } }, context);
  return { provider: providerId, modelId, name: known.name, contextWindow: known.contextWindow };
}

export async function setSessionThinking(
  runtime: SessionRuntime,
  context: SessionContext,
  catalog: SessionModelCatalog,
  id: string,
  level: string,
): Promise<ThinkingLevel> {
  if (!isThinkingLevel(level)) throw new UnsupportedThinkingLevelError(level);
  const conversation = await requireConversation(runtime, context, id);
  const agent = await conversation.agent(context);
  const known =
    agent.model === undefined
      ? undefined
      : catalog.model(agent.model.provider, agent.model.modelId);
  const supported: readonly string[] =
    known === undefined ? ["off"] : known.supportedThinkingLevels;
  if (!supported.includes(level)) throw new UnsupportedThinkingLevelError(level);
  await conversation.configure({ thinkingLevel: level }, context);
  return level;
}

export async function readSessionModel(
  runtime: SessionRuntime,
  context: SessionContext,
  id: string,
): Promise<{ readonly provider: string; readonly modelId: string } | null> {
  const conversation = await runtime.conversation(conversationId(id), context);
  if (conversation === undefined) return null;
  const agent = await conversation.agent(context);
  if (agent.model === undefined) return null;
  return { provider: agent.model.provider, modelId: agent.model.modelId };
}

/**
 * The root session states the same presence a created one does. Seed it once, and
 * never overwrite a status a previous process recorded.
 */
export async function ensureIdleStatus(
  runtime: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<void> {
  if ((await readSessionStatus(runtime, id, context)) === undefined) {
    await writeSessionStatus(runtime, id, "idle", context);
  }
}
