import type {
  CompactionResult,
  Conversation,
  ConversationId,
  EntryId,
  Storage,
  TaskId,
  TaskOutcome,
} from "@earendil-works/pi-durable";
import {
  readCommands,
  writeCommand,
  type CommandWrite,
  type StoredCommand,
  type StoredCommandRow,
} from "./commands.js";
import type { SessionContext, SessionPublisher, SessionRuntime } from "./definition.js";
import { requireConversation } from "./lifecycle.js";

/** Newest attempt key. The row's own `id` becomes the committed checkpoint's id. */
function newCommandKey(): string {
  return `cmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The command rows one session presents, crash-left rows reconciled first. A read
 * never publishes a frame of its own: the caller is already re-presenting after this
 * read (the presentation cache that consumes these rows lives in the composition root).
 */
export async function readCommandRows(
  runtime: SessionRuntime,
  storage: Storage,
  context: SessionContext,
  conversationId: ConversationId,
  admittingCommands: ReadonlySet<string>,
): Promise<readonly StoredCommandRow[]> {
  const stored = await readCommands(runtime, storage, conversationId, context);
  const reconciled = await reconcileCommands(
    runtime,
    storage,
    context,
    conversationId,
    stored,
    admittingCommands,
  );
  return reconciled ? await readCommands(runtime, storage, conversationId, context) : stored;
}

/**
 * Writes the `running` member, admits the compaction, and returns its task id.
 * Settlement runs on its own: the contract resolves with the task id, not the
 * summary entry, and an await inside a commit callback would deadlock.
 */
export async function compactSession(
  runtime: SessionRuntime,
  storage: Storage,
  context: SessionContext,
  id: string,
  instructions: string | undefined,
  publish: SessionPublisher,
  admittingCommands: Set<string>,
): Promise<string> {
  const conversation = await requireConversation(runtime, context, id);
  const key = newCommandKey();
  const createdAt = Date.now();
  // The row sits after the newest committed entry when it is admitted, so it has a
  // real position rather than asserting one; a settle re-anchors it to the compaction
  // entry itself when one lands. The page draws a running or failed `/compact` as a
  // normal command card at that anchor and a committed one as the entry's inline
  // marker, so this is the command card's placement, not the once-only guard.
  const anchorEntryId = await newestEntryIdOf(runtime, conversation.id, context);
  admittingCommands.add(key);
  let taskId: TaskId<CompactionResult>;
  try {
    await writeCommand(
      runtime,
      storage,
      conversation.id,
      key,
      {
        id: key,
        state: "running",
        summary: "Running…",
        createdAt,
        ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
      },
      context,
    );
    await publish.rememberCommands(conversation.id);
    try {
      taskId = await conversation.compact(instructions, context);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      await writeCommand(
        runtime,
        storage,
        conversation.id,
        key,
        {
          id: key,
          state: "failed",
          summary: `Compaction failed · ${reason}`,
          outcome: reason,
          createdAt,
          ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
        },
        context,
      );
      await publish.rememberCommands(conversation.id);
      // The failed row is a `da.*` write, so no commit follows that could publish it.
      publish.refreshSession(conversation.id);
      throw error;
    }
    // Persist the task id after admission, so a crash from here on can rejoin the
    // row to its task on the next read. The running row was written first: the
    // admission commit's own frame already shows it while this second write lands.
    await writeCommand(
      runtime,
      storage,
      conversation.id,
      key,
      {
        id: key,
        state: "running",
        summary: "Running…",
        createdAt,
        taskId: String(taskId),
        ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
      },
      context,
    );
    await publish.rememberCommands(conversation.id);
  } finally {
    admittingCommands.delete(key);
  }
  void settleCommand(
    runtime,
    storage,
    context,
    conversation,
    publish,
    key,
    taskId,
    createdAt,
    anchorEntryId,
  ).catch(() => {});
  return String(taskId);
}

/**
 * Rewrites the member from the task's own terminal receipt. A committed attempt
 * takes the checkpoint entry's id so the page draws one row, not two.
 */
async function settleCommand(
  runtime: SessionRuntime,
  storage: Storage,
  context: SessionContext,
  conversation: Conversation,
  publish: SessionPublisher,
  key: string,
  taskId: TaskId<CompactionResult>,
  createdAt: number,
  anchorEntryId: string | undefined,
): Promise<void> {
  const settled = await runtime.waitForTask(taskId, context);
  const outcome = settled.state.outcome;
  // A conversation-owned compaction places its summary through a write submission at
  // the next boundary. Awaiting it here is what gives the row the checkpoint's id
  // instead of its local key; the settle path is detached, so the wait blocks only
  // this background rewrite.
  const found =
    outcome.status === "completed"
      ? await committedEntry(runtime, conversation.id, taskId, outcome.result, context, {
          awaitPlacement: true,
        })
      : undefined;
  const entryId = found === "pending" ? undefined : found;
  const row = settledRow(outcome);
  await writeCommand(
    runtime,
    storage,
    conversation.id,
    key,
    {
      id: entryId === undefined ? key : String(entryId),
      state: row.state,
      summary: row.summary,
      createdAt,
      taskId: String(taskId),
      ...(row.outcome === undefined ? {} : { outcome: row.outcome }),
      ...(entryId === undefined
        ? anchorEntryId === undefined
          ? {}
          : { anchorEntryId }
        : { anchorEntryId: String(entryId) }),
    },
    context,
  );
  await publish.rememberCommands(conversation.id);
  // The terminal row is a `da.*` write with no commit after it: the open feed must
  // be asked to re-present, or the page keeps the running row forever.
  publish.refreshSession(conversation.id);
}

/** The lifecycle's own words for a settled task. Never a missing row: a failure still reports. */
function settledRow(outcome: TaskOutcome<CompactionResult>): {
  readonly state: "done" | "failed";
  readonly summary: string;
  readonly outcome?: string;
} {
  switch (outcome.status) {
    case "completed":
      return { state: "done", summary: "Compacted." };
    case "failed":
      return {
        state: "failed",
        summary: `Compaction failed · ${outcome.error.message}`,
        outcome: outcome.error.message,
      };
    case "faulted":
      return {
        state: "failed",
        summary: `Compaction failed · ${outcome.error.message}`,
        outcome: outcome.error.message,
      };
    case "aborted":
      return {
        state: "failed",
        summary: `Compaction failed · ${outcome.reason ?? "aborted"}`,
        outcome: outcome.reason ?? "aborted",
      };
    case "orphaned":
      return {
        state: "failed",
        summary: `Compaction failed · ${outcome.reason}`,
        outcome: outcome.reason,
      };
  }
}

/**
 * The committed summary entry's id: the result's own `entryId` for a blocking
 * compaction, the write submission's placed entry for a conversation-owned one,
 * and otherwise the newest `pi.compaction` entry this task appended.
 *
 * With `awaitPlacement` the submission's settlement is awaited (the detached settle
 * path may block); without it a still-queued placement returns `"pending"` so a read
 * never blocks on a boundary it does not own, and retries on its next read.
 */
async function committedEntry(
  runtime: SessionRuntime,
  conversationId: ConversationId,
  taskId: TaskId<CompactionResult>,
  result: CompactionResult,
  context: SessionContext,
  options: { readonly awaitPlacement: boolean },
): Promise<EntryId | "pending" | undefined> {
  if (result.entryId !== undefined) return result.entryId;
  if (result.submissionId !== undefined) {
    const submission = await runtime.submission(result.submissionId, context);
    if (options.awaitPlacement) {
      const settled = await submission?.wait(context);
      if (settled?.type === "write" && settled.status === "done") return settled.entry;
    } else {
      const record = await submission?.status(context);
      if (record?.type === "write" && record.status === "done") return record.entry;
      // A write that is still queued or placed may land at the next boundary; one
      // that settled unanswered never will, so it falls through to the scan instead.
      if (record !== undefined && record.status !== "unanswered") return "pending";
    }
  }
  const page = await runtime.commit(
    (tx) => tx.scanEntries({ conversationId, order: "descending" }, 500, undefined),
    context,
  );
  return page.items.find(
    (entry) => entry.kind === "pi.compaction" && String(entry.byTaskId) === String(taskId),
  )?.id;
}

/**
 * Closes the command rows a crash left "running". A live task keeps its row; a
 * terminal task is rewritten from its own receipt and checkpoint id; a row whose
 * task cannot be rejoined is failed with the honest reason. Reads never publish a
 * frame themselves — the caller is already re-presenting after this read.
 */
async function reconcileCommands(
  runtime: SessionRuntime,
  storage: Storage,
  context: SessionContext,
  conversationId: ConversationId,
  rows: readonly StoredCommandRow[],
  admittingCommands: ReadonlySet<string>,
): Promise<boolean> {
  let changed = false;
  for (const row of rows) {
    // This process is between the running write and the task-id write: not a crash.
    if (row.value.state !== "running" || admittingCommands.has(row.key)) continue;
    const rewrite = await reconcileRunningCommand(runtime, conversationId, row, context);
    if (rewrite === undefined) continue;
    await writeCommand(runtime, storage, conversationId, row.key, rewrite, context);
    changed = true;
  }
  return changed;
}

/**
 * One running row's replacement, or undefined while its task is still live (or its
 * summary entry has not been placed yet, which the next read retries).
 */
async function reconcileRunningCommand(
  runtime: SessionRuntime,
  conversationId: ConversationId,
  row: StoredCommandRow,
  context: SessionContext,
): Promise<CommandWrite | undefined> {
  const value = row.value;
  const taskId = commandTaskId(value.taskId);
  if (value.taskId !== undefined && taskId === undefined) {
    return interruptedCommand(
      value,
      "Compaction failed · its recorded task id is unreadable",
      "task id unreadable",
    );
  }
  if (taskId === undefined) {
    // The crash landed in the tiny window between the running write and the task-id
    // write: the row cannot be rejoined, and must not stay "running" forever.
    return interruptedCommand(
      value,
      "Compaction failed · interrupted before the task id was recorded",
      "interrupted",
    );
  }
  const task = await runtime.getTask(taskId, context);
  if (task === undefined) {
    return interruptedCommand(
      value,
      "Compaction failed · its task record is missing",
      "task record missing",
      value.taskId,
    );
  }
  const state = task.state;
  if (state.status !== "terminal" && state.status !== "completing") return undefined;
  const outcome = state.outcome;
  const found =
    outcome.status === "completed"
      ? await committedEntry(runtime, conversationId, taskId, outcome.result, context, {
          awaitPlacement: false,
        })
      : undefined;
  if (found === "pending") return undefined;
  const entryId = found === undefined ? undefined : found;
  const rowWords = settledRow(outcome);
  return {
    id: entryId === undefined ? value.id : String(entryId),
    state: rowWords.state,
    summary: rowWords.summary,
    createdAt: value.createdAt,
    ...(value.taskId === undefined ? {} : { taskId: value.taskId }),
    ...(rowWords.outcome === undefined ? {} : { outcome: rowWords.outcome }),
    ...(entryId === undefined
      ? value.anchorEntryId === undefined
        ? {}
        : { anchorEntryId: value.anchorEntryId }
      : { anchorEntryId: String(entryId) }),
  };
}

/** A running row whose task cannot be rejoined; the lifecycle's failure shape. */
function interruptedCommand(
  value: StoredCommand,
  summary: string,
  outcome: string,
  taskId?: string,
): CommandWrite {
  return {
    id: value.id,
    state: "failed",
    summary,
    outcome,
    createdAt: value.createdAt,
    ...(taskId === undefined ? {} : { taskId }),
    ...(value.anchorEntryId === undefined ? {} : { anchorEntryId: value.anchorEntryId }),
  };
}

/** The decimal task id a row stores, or undefined when it is absent or not one. */
function commandTaskId(value: string | undefined): TaskId<CompactionResult> | undefined {
  if (value === undefined || !/^[0-9]+$/.test(value)) return undefined;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0
    ? (numeric as TaskId<CompactionResult>)
    : undefined;
}

/** The newest committed entry's id, or undefined for an empty transcript. */
async function newestEntryIdOf(
  runtime: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<string | undefined> {
  const page = await runtime.commit(
    (tx) => tx.scanEntries({ conversationId: id, order: "descending" }, 1, undefined),
    context,
  );
  const entry = page.items[0];
  return entry === undefined ? undefined : String(entry.id);
}
