import type { SessionQueueAction } from "@durable-agents/contracts";
import { isRunning } from "@durable-agents/host-session-view";
import {
  InboxDoc,
  LiveDoc,
  type Conversation,
  type ConversationId,
  type InboxItem,
  type Submission,
  type SubmissionId,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";
import type { HostConversationContext } from "./conversation-context.js";
import type { SessionContext, SessionPublisher, SessionRuntime } from "./definition.js";
import { QueueItemNotFoundError, SteerUnavailableError } from "./errors.js";
import { writeMessageTime } from "./message-times.js";

/** One input the inbox carries: the `write` arm is never a queued row. */
type QueuedInputItem = Extract<InboxItem, { readonly mode: "steer" | "followUp" }>;

/**
 * What a queue mutation reports through. The presentation hooks stay in the composition
 * root: the command moves the queue, not the view projection.
 */
export interface QueueCommandOptions {
  /** Re-presents the open feed after the inbox changed (the dock's rows). */
  readonly publish?: SessionPublisher | undefined;
  /**
   * Drops a withdrawn input's recorded browser zone. An input that will never place must
   * not leave a zone another turn's request preparation would claim.
   */
  readonly conversationContext?: HostConversationContext | undefined;
}

/**
 * Mutates one queued row of a conversation, the reference's `session.updateQueue` actions
 * over Pi's own capabilities.
 *
 * No submission handle is retained between calls: the row is located on the harness's
 * `pi.inbox` and its submission is re-opened by id (`runtime.submission`), so the host
 * keeps its single-owner shape. `remove` is Pi's own withdrawal. `steer`/`edit` are
 * withdraw + re-submit (the accepted D4 parity deviation): the replacement is a new
 * submission with a new id, it lands at the queue's tail instead of its old position, and
 * an edit's replacement carries the new text only (the original attachments are retired;
 * Pi 1.4 has no in-place queue edit). A steer with no live run is refused before anything
 * is withdrawn.
 */
export async function updateQueueCommand(
  runtime: SessionRuntime,
  context: SessionContext,
  conversation: Conversation,
  itemId: string,
  action: SessionQueueAction,
  options: QueueCommandOptions = {},
): Promise<void> {
  const item = await queuedInput(runtime, context, conversation.id, itemId);
  const submission = await runtime.submission(item.id, context);
  if (submission === undefined) throw new QueueItemNotFoundError(itemId);
  switch (action.kind) {
    case "remove": {
      const record = await withdraw(submission, itemId, context);
      if (record.requestId !== undefined) {
        await options.conversationContext?.forgetSubmitZone(conversation, record.requestId);
      }
      options.publish?.refreshSession(conversation.id);
      return;
    }
    case "steer": {
      // D2: a reader steer is input admitted at this seam. The reset is the arm's first
      // statement, so a refused steer or a throwing withdrawal still cleared the chain;
      // that one-sided cost can only delay a reminder, never invent one.
      options.conversationContext?.resetLoopHygiene(String(conversation.id));
      // The reference refuses a steer with no run before it withdraws: the row must stay
      // queued for a later boundary rather than be replaced by a submit that would start
      // an ordinary follow-up run.
      if (!(await runIsLive(runtime, context, conversation.id))) {
        throw new SteerUnavailableError(itemId);
      }
      const record = await withdraw(submission, itemId, context);
      // The reader's steer instant, captured before the replacement is admitted as the
      // submit path captures its own: the clock is the submission's, never the placement's.
      const steeredAt = Date.now();
      const steered = await conversation.submit(
        {
          type: "input",
          content: item.content,
          whenBusy: "steer",
          requestId: replacementRequestId(record, item.id, "steer"),
        },
        context,
      );
      await recordSteerTime(conversation, steered, steeredAt, context, options);
      options.publish?.refreshSession(conversation.id);
      return;
    }
    case "edit": {
      // D2: an edit is reader input too; the reset precedes the withdrawal, so a refused
      // replacement has already cleared the chain.
      options.conversationContext?.resetLoopHygiene(String(conversation.id));
      const record = await withdraw(submission, itemId, context);
      // The row's own placement mode: a steer edit stays a steer, a follow-up edit stays a
      // follow-up. The replacement carries the new text only (the named deviation).
      await conversation.submit(
        {
          type: "input",
          content: action.text,
          whenBusy: item.mode,
          requestId: replacementRequestId(record, item.id, "edit"),
        },
        context,
      );
      options.publish?.refreshSession(conversation.id);
      return;
    }
    default:
      assertNever(action, "queue action");
  }
}

/**
 * The inbox row one mutation names. Only a queued input is a row (a display-only write is
 * appended at once and never waits), and an id this conversation's inbox does not carry is
 * the reference's `queue-item-not-found`: it was placed, withdrawn or never admitted.
 */
async function queuedInput(
  runtime: SessionRuntime,
  context: SessionContext,
  conversationId: ConversationId,
  itemId: string,
): Promise<QueuedInputItem> {
  const inbox = await runtime.snapshot(InboxDoc, conversationId, context);
  const items: readonly InboxItem[] = inbox?.items ?? [];
  const found = items.find((item) => String(item.id) === itemId);
  if (found === undefined || found.mode === "write") throw new QueueItemNotFoundError(itemId);
  return found;
}

/**
 * Withdraws one queued input and answers its record. Only `aborted` means the input was
 * still waiting: a boundary that placed it (or a settlement that reached it) first won the
 * race, and the row left the inbox by being placed, which is the same "no longer pending"
 * refusal for the action that asked to replace it.
 */
async function withdraw(
  submission: Submission,
  itemId: string,
  context: SessionContext,
): Promise<SubmissionRecord> {
  const record = await submission.status(context);
  const outcome = await submission.abort(context);
  if (outcome !== "aborted") throw new QueueItemNotFoundError(itemId);
  return record;
}

/** Whether the conversation currently holds a live run (`pi.live.run` present). */
async function runIsLive(
  runtime: SessionRuntime,
  context: SessionContext,
  conversationId: ConversationId,
): Promise<boolean> {
  const live = await runtime.snapshot(LiveDoc, conversationId, context);
  return live !== undefined && isRunning(live);
}

/**
 * The replacement submission's request id, derived from the withdrawn input's own so the
 * re-submit is deterministic rather than random. It must differ from the original: Pi's
 * request-id dedupe answers the existing submission without writing, which would hand back
 * the submission this command just withdrew.
 */
function replacementRequestId(
  record: SubmissionRecord,
  itemId: SubmissionId,
  kind: "steer" | "edit",
): string {
  const base = record.requestId ?? `queue-item-${String(itemId)}`;
  return `${base}:requeue-${kind}`;
}

/**
 * Records the replacement submission's instant against the `pi.user` entry it is placed
 * as — the same fact, in the same first-write-wins document, the submit path records.
 *
 * A steered input joins the live run at its next boundary, so it usually has no entry
 * when this command returns: an entry the replacement was already placed as (the run
 * ended between the liveness check and the re-submit) is recorded now, and a queued one
 * when its settlement names the entry. A replacement withdrawn before it is placed writes
 * nothing; the clock is absent, never invented. Best-effort, as on the submit path: a
 * failed read or write loses that observation call (the settlement below may still record
 * the fact), and {@link writeMessageTime} keeps whichever observation of the instant
 * landed first.
 */
async function recordSteerTime(
  conversation: Conversation,
  submission: Submission,
  submittedAt: number,
  context: SessionContext,
  options: QueueCommandOptions,
): Promise<void> {
  const record = async (entryId: string): Promise<void> => {
    await writeMessageTime(conversation, conversation.id, entryId, submittedAt, context);
    await options.publish?.rememberMessageTimes(conversation.id);
    options.publish?.refreshSession(conversation.id);
  };
  try {
    const current = await submission.status(context);
    if (current.entry !== undefined) {
      await record(String(current.entry));
      return;
    }
  } catch {
    // A failed read or immediate write is one lost observation, not a failed command; the
    // settlement below may still name the entry, and no clock is invented here.
  }
  void submission
    .wait(context)
    .then(
      async (settled) => {
        // A terminal input that was never placed has no entry: absent, not invented.
        if (settled.entry !== undefined) await record(String(settled.entry));
      },
      () => {
        // A host closing rejects every waiter: the clock stays absent for this input.
      },
    )
    .catch(() => {
      // The write itself is best-effort: a lost clock must never reject the command.
    });
}

/** Exhaustiveness guard for the closed queue-action union. */
function assertNever(value: never, label: string): never {
  throw new Error(`unexpected ${label}: ${String(value)}`);
}
