import { ConversationBusy, type Conversation } from "@earendil-works/pi-durable";
import type { SessionContext, SessionPublisher } from "./definition.js";
import { ConversationBusyError } from "./errors.js";

/**
 * Starts a run on the conversation's context as it is, without a user message: the resume of
 * the newest run that ended unanswered, whose reason the page already states from
 * `SessionView.runFailure`. No input is placed and no entry is written, so the submit path's
 * per-entry facts (the title, the submission time, the Turn bracket) have nothing to key on.
 *
 * This host only admits the run. Its status writes belong to the run observer, which owns
 * every run no submit waits on: a continue places no input, so its own settlement is
 * `pi.live.runFailure` and no submission record states why it ended.
 *
 * The harness's admission rules are the refusal rules. A busy conversation rejects the
 * submission with `ConversationBusy` and writes nothing, so an impatient second click cannot
 * start a second run; a conversation with nothing to answer (empty, or ending in an answer)
 * starts a run that ends at once `unanswered` with `nothing_to_answer`, which the next
 * presented frame states rather than this call inventing an answer.
 */
export async function continueConversation(
  conversation: Conversation,
  context: SessionContext,
  publish: SessionPublisher,
): Promise<void> {
  try {
    await conversation.submit({ type: "continue" }, context);
  } catch (error) {
    if (error instanceof ConversationBusy) throw new ConversationBusyError(conversation.id);
    throw error;
  }
  // The admission committed the run; the open feed re-presents that frame. The nudge covers
  // a host whose run observer has not presented this conversation yet.
  publish.refreshSession(conversation.id);
}
