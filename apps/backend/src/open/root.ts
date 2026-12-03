import type { Context } from "@earendil-works/chord/context";
import type { Conversation } from "@earendil-works/pi-durable";
import {
  ensureIdleStatus,
  newSessionAgent,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import type { CreationQueue } from "./creation-queue.js";

export interface RootOpenDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly storage: SessionJournalStorage;
  readonly creations: CreationQueue;
  readonly rootCwd: string;
  readonly providerId: string;
  readonly modelId: string;
}

/** The root session and its public UUID. */
export interface RootSession {
  readonly conversation: Conversation;
  readonly rootSessionId: string;
}

/**
 * Creates the root session in the first-use/default cwd. Its creation context is
 * queued before `root` because the hook runs inside that commit; a reopen creates
 * nothing, so the unconsumed entry is withdrawn before any page creation could shift
 * it. The root states the same idle presence a created session does: seeded once,
 * never overwriting a status a previous process recorded.
 */
export async function openRootSession(deps: RootOpenDeps): Promise<RootSession> {
  const { runtime, context, storage, creations, rootCwd, providerId, modelId } = deps;
  const pending = creations.queue(rootCwd);
  const conversation = await runtime.root(context, {
    agent: newSessionAgent({ providerId, modelId, cwd: rootCwd }),
  });
  if (!pending.consumed) creations.withdraw(pending);
  await ensureIdleStatus(runtime, conversation.id, context);
  const rootSessionId = storage.sessionIdFor(conversation.id);
  if (rootSessionId === undefined) {
    throw new Error("the session store did not mint a public id for the root session");
  }
  return { conversation, rootSessionId };
}
