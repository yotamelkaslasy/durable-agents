import { LiveDoc, type Conversation } from "@earendil-works/pi-durable";
import { conversationId } from "./lifecycle.js";
import type { SessionContext, SessionRuntime } from "./definition.js";

/** The store's public-UUID to internal-id map, as the liveness reads need it. */
export interface SessionIdStore {
  conversationIdFor(uuid: string): string | undefined;
}

/**
 * Whether one conversation holds a live run, read from the harness's `pi.live`
 * document (present exactly while busy). The persisted `da.session-status` is not
 * this fact: a crash can leave it saying `running` until a view load repairs it, and
 * the reference's `turn` provider reads the live agent status too.
 */
export async function hasLiveRun(
  runtime: SessionRuntime,
  context: SessionContext,
  storage: SessionIdStore,
  uuid: string,
): Promise<boolean> {
  const numeric = storage.conversationIdFor(uuid);
  if (numeric === undefined) return false;
  const conversation = await runtime.conversation(conversationId(numeric), context);
  if (conversation === undefined) return false;
  const live = await runtime.snapshot(LiveDoc, conversation.id, context);
  return live?.run !== undefined;
}

/**
 * The entry ids the owner's live run claimed; the fork seed boundary reads them.
 * `pi.live.run.inputs` are submission ids, a different id space from committed entry
 * ids: map each placed submission back to the entry it appended (the same mapping the
 * run supervisor makes when it keys a Turn bracket).
 */
export async function liveInputEntryIds(
  runtime: SessionRuntime,
  context: SessionContext,
  conversation: Conversation,
): Promise<readonly number[]> {
  const live = await runtime.snapshot(LiveDoc, conversation.id, context);
  const submissionIds = live?.run?.inputs ?? [];
  const entryIds: number[] = [];
  for (const submissionId of submissionIds) {
    const submission = await runtime.submission(submissionId, context);
    if (submission === undefined) continue;
    const record = await submission.status(context);
    const entry = "entry" in record ? record.entry : undefined;
    if (entry !== undefined) entryIds.push(entry);
  }
  return entryIds;
}
