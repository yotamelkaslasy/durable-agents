import {
  defineDoc,
  type AgentChange,
  type Conversation,
  type ConversationId,
  type EntryId,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionIdentity, SessionRuntime } from "./definition.js";
import { SessionEmptyError, SessionForkTargetError, UnknownSessionError } from "./errors.js";
import { newSessionAgent } from "./agent.js";
import { boundRoot, requireConversation } from "./lifecycle.js";
import { writeSessionStatus } from "./session-status.js";

/**
 * The durable fork seed fact. `da.fork` names the exact boundary a branch inherited:
 * the parent's public id, the internal conversation it names, the entry the branch was
 * cut through, and how many visible entries that prefix carried. It is written in the
 * child's own journal; the parent is unchanged.
 *
 * The document starts from its initial value rather than a copy of the parent's own
 * `da.fork`, so a branch of a branch records its own source.
 */
export const SESSION_FORK_KIND = "da.fork";

export type ForkState = {
  sourceSessionId: string;
  sourceConversationId: string;
  atEntryId: string;
  inheritedEntries: number;
  mode: "head" | "entry";
  createdAt: number;
};

const ForkDoc = defineDoc<ForkState>({
  kind: SESSION_FORK_KIND,
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({
    sourceSessionId: "",
    sourceConversationId: "",
    atEntryId: "",
    inheritedEntries: 0,
    mode: "head",
    createdAt: 0,
  }),
});

/** One branch the host created, with the child handle and the exact seed record. */
export interface ForkedSession {
  readonly conversation: Conversation;
  readonly sessionId: string;
  readonly record: Readonly<ForkState>;
}

/** A wire entry id as the branded number, or undefined for anything else. */
function branchEntry(value: string): EntryId | undefined {
  if (!/^[0-9]+$/.test(value)) return undefined;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) return undefined;
  return id as EntryId;
}

/** How many visible entries the prefix through `at` carries, across a fork chain. */
async function inheritedEntryCount(
  conversation: Conversation,
  at: EntryId,
  context: SessionContext,
): Promise<number> {
  let count = 0;
  let cursor: Parameters<Conversation["entries"]>[2];
  for (;;) {
    const page = await conversation.entries(
      { order: "ascending", maxEntryId: at },
      500,
      cursor,
      context,
    );
    count += page.items.length;
    if (page.next === undefined) return count;
    cursor = page.next;
  }
}

/**
 * Fork one conversation at its newest visible entry, or at a named visible entry. The
 * harness copies the entries as lineage, the documents with their declared fork policy,
 * and the fixed cwd; this host then records the seed fact and the child's own idle
 * status. Nothing is written to the parent.
 */
export async function forkSession(
  runtime: SessionRuntime,
  context: SessionContext,
  identity: SessionIdentity,
  sessionId: string,
  entryId: string | undefined,
): Promise<ForkedSession> {
  // The lifecycle's public surface takes the session UUID; the harness keys by the
  // internal conversation id, so resolve through the store's own identity facts here.
  const fact = identity.facts().find((entry) => entry.sessionId === sessionId);
  if (fact === undefined) throw new UnknownSessionError(sessionId);
  const parent = await requireConversation(runtime, context, fact.conversationId);
  const mode: ForkState["mode"] = entryId === undefined ? "head" : "entry";
  let at: EntryId;
  if (entryId === undefined) {
    const page = await parent.entries({ order: "descending" }, 1, undefined, context);
    const newest = page.items[0];
    if (newest === undefined) throw new SessionEmptyError(sessionId);
    at = newest.id;
  } else {
    const parsed = branchEntry(entryId);
    if (parsed === undefined) throw new SessionForkTargetError(sessionId, entryId);
    // `context(at)` is the harness's own visibility check: a branch cut through an entry
    // this conversation does not inherit is refused, never guessed.
    try {
      await parent.context(context, { at: parsed });
    } catch {
      throw new SessionForkTargetError(sessionId, entryId);
    }
    at = parsed;
  }

  // The child starts on the parent's resolved model, fixed cwd and thinking level. The
  // harness would inherit `pi.agent` too, but passing the resolved facts keeps a branch on
  // the model and level the parent is actually running, not only the stored default.
  const agent = await parent.agent(context);
  const root = await boundRoot(runtime, parent.id, context);
  const thinkingLevel = agent.thinkingLevel ?? "off";
  const change: AgentChange =
    agent.model === undefined
      ? {
          ...(root === undefined ? {} : { cwd: root }),
          thinkingLevel,
        }
      : newSessionAgent({
          providerId: agent.model.provider,
          modelId: agent.model.modelId,
          ...(root === undefined ? {} : { cwd: root }),
          thinkingLevel,
        });
  const created = await parent.fork(
    at,
    { ownership: { kind: "ownerless" }, agent: change },
    context,
  );
  const childSessionId = identity.sessionIdFor(created.id);
  if (childSessionId === undefined) throw new UnknownSessionError(String(created.id));

  const record: ForkState = {
    sourceSessionId: sessionId,
    sourceConversationId: String(parent.id),
    atEntryId: String(at),
    inheritedEntries: await inheritedEntryCount(parent, at, context),
    mode,
    createdAt: Date.now(),
  };
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(ForkDoc, created.id);
    draft.sourceSessionId = record.sourceSessionId;
    draft.sourceConversationId = record.sourceConversationId;
    draft.atEntryId = record.atEntryId;
    draft.inheritedEntries = record.inheritedEntries;
    draft.mode = record.mode;
    draft.createdAt = record.createdAt;
  }, context);
  // The child inherited the parent's current status document with its fork policy; a
  // branch has not run, so its own first status is the idle presence the rail expects.
  await writeSessionStatus(runtime, created.id, "idle", context);

  return { conversation: created, sessionId: childSessionId, record };
}

/** One stored fork seed, or undefined for a session that was not created by a fork. */
export async function readForkRecord(
  runtime: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<Readonly<ForkState> | undefined> {
  const value = await runtime.snapshot(ForkDoc, id, context);
  if (value === undefined || value.sourceSessionId.length === 0) return undefined;
  return value;
}
