import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Context } from "@earendil-works/chord/context";
import {
  InboxDoc,
  type ConversationId,
  type Harness,
  type InboxState,
  type SubmissionRecord,
  type TaskId,
} from "@earendil-works/pi-durable";
import {
  STORAGE_RECOVERY_DOCUMENT_KIND,
  type StorageRecoveryCheckpointDoc,
} from "@durable-agents/contracts";
import {
  archiveRecoveredInput,
  readStorageRecoveryCheckpoint,
  verifyRecoveryNotice,
  writeStorageRecoveryCheckpoint,
  RecoveredInputError,
  StorageRecoveryCorruptError,
  type HostConversationContext,
  type RecoveredInputs,
} from "@durable-agents/host-session";
import type { SessionJournalStorage } from "@durable-agents/host-storage";

const RECOVERY_DRAIN_DEADLINE_MS = 30_000;

/** A failed drain cannot admit another generation while handlers may still run. */
export class HostRecoveryDrainError extends Error {
  readonly code = "HOST_RECOVERY_DRAIN_FAILED";
  readonly restartRequired: boolean;
  constructor(
    readonly phase: string,
    options?: ErrorOptions,
    restartRequired = false,
  ) {
    super(`storage recovery cannot finish ${phase}`, options);
    this.name = "HostRecoveryDrainError";
    this.restartRequired = restartRequired;
  }
}

export interface PausedRecoveryDeps {
  readonly runtime: Harness;
  readonly context: Context;
  readonly storage: SessionJournalStorage;
  /** Every stored conversation, not only those that currently have inspected tasks. */
  readonly conversationIds: readonly ConversationId[];
  /** The root's public id owns the Session-scoped checkpoint journal. */
  readonly checkpointSessionId: string;
  readonly fromGeneration: string;
  /** A rebuilt, generation-local index of committed archives and resubmission receipts. */
  readonly recoveredInputs: Pick<
    RecoveredInputs,
    "archiveIdForSubmission" | "exact" | "recordArchive"
  >;
  readonly conversationContext: Pick<HostConversationContext, "admitNotice">;
  /** Test-only deadline override; production uses thirty seconds. */
  readonly drainDeadlineMs?: number;
}

type Active = NonNullable<StorageRecoveryCheckpointDoc["active"]>;

function assertNever(value: never): never {
  throw new TypeError(`unexpected recovery submission variant: ${JSON.stringify(value)}`);
}

function queuedKind(record: SubmissionRecord): "input" | "write" | undefined {
  switch (record.type) {
    case "input":
    case "write":
      return record.status === "queued" ? record.type : undefined;
    case "continue":
      // Pinned Pi never queues a continuation. Its placed task is marked below.
      return undefined;
    default:
      return assertNever(record);
  }
}

function checkpoint(active: Active | null): StorageRecoveryCheckpointDoc {
  return { kind: STORAGE_RECOVERY_DOCUMENT_KIND, version: 1, active };
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => Number(a) - Number(b));
}

function requiredSessions(deps: PausedRecoveryDeps, ids: readonly string[]): string[] {
  const sessions = new Set<string>([deps.checkpointSessionId]);
  for (const id of ids) {
    const sessionId = deps.storage.sessionIdFor(id);
    if (sessionId === undefined) {
      throw new HostRecoveryDrainError(`checkpoint.affectedConversationIds.${id}`);
    }
    sessions.add(sessionId);
  }
  return [...sessions].sort();
}

async function withDrainDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new HostRecoveryDrainError("task abort-handler deadline", undefined, true)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Run only after strict read-only storage admission, paused Harness installation and
 * all automatic producers being sealed. This sequence never submits a queued prompt.
 * The caller owns candidate teardown if a barrier fails and cannot publish ready until
 * this operation resolves. A deadline failure retains the draining candidate and needs
 * a backend restart rather than a concurrent replacement.
 */
export async function runPausedRecovery(deps: PausedRecoveryDeps): Promise<void> {
  const { runtime, context, storage } = deps;
  const first = await runtime.inspect(context);
  if (first.scheduling !== "paused") throw new HostRecoveryDrainError("paused inspection");
  const previous = (await readStorageRecoveryCheckpoint(runtime, context)).active;
  const affected = new Set<string>(previous?.affectedConversationIds ?? []);
  const tasks = new Set<string>(previous?.taskIds ?? []);
  const queued = new Map<string, Active["queuedSubmissions"][number]>(
    (previous?.queuedSubmissions ?? []).map((record) => [record.id, record]),
  );
  const indexed = new Map(first.submissions.map((record) => [String(record.id), record]));
  for (const task of first.tasks) {
    tasks.add(String(task.record.id));
    affected.add(String(task.record.conversationId));
  }
  for (const record of first.submissions) {
    affected.add(String(record.conversationId));
    const kind = queuedKind(record);
    if (kind !== undefined)
      queued.set(String(record.id), {
        id: String(record.id),
        conversationId: String(record.conversationId),
        kind,
      });
  }
  const allIds = new Set(deps.conversationIds.map(String));
  for (const id of affected) allIds.add(id);
  // Snapshot every conversation before any abort: task ownership cascades can remove
  // another conversation's inbox, including queued-only conversations.
  const inboxes = new Map<string, InboxState>();
  for (const raw of sorted(allIds)) {
    const id = Number(raw) as ConversationId;
    const conversation = await runtime.conversation(id, context);
    if (conversation === undefined) throw new HostRecoveryDrainError(`conversation.${raw}`);
    const inbox = await runtime.snapshot(InboxDoc, id, context);
    if (inbox === undefined || inbox.items.length === 0) continue;
    affected.add(raw);
    inboxes.set(raw, inbox);
    for (const item of inbox.items) {
      const record = indexed.get(String(item.id));
      if (
        record === undefined ||
        record.conversationId !== id ||
        queuedKind(record) === undefined ||
        queuedKind(record) !== (item.mode === "write" ? "write" : "input")
      ) {
        throw new HostRecoveryDrainError(`inbox.${raw}.${String(item.id)}`);
      }
    }
  }
  const active: Active =
    previous === null
      ? {
          id: randomUUID(),
          fromGeneration: deps.fromGeneration,
          startedAt: Date.now(),
          noticeVersion: 1,
          phase: "preserving",
          affectedConversationIds: sorted(affected),
          taskIds: sorted(tasks),
          queuedSubmissions: [...queued.values()].sort((a, b) => Number(a.id) - Number(b.id)),
        }
      : {
          ...previous,
          phase: "preserving",
          affectedConversationIds: sorted(affected),
          taskIds: sorted(tasks),
          queuedSubmissions: [...queued.values()].sort((a, b) => Number(a.id) - Number(b.id)),
        };
  await writeStorageRecoveryCheckpoint(runtime, context, checkpoint(active));
  for (const [raw, inbox] of inboxes) {
    for (const item of inbox.items) {
      if (item.mode === "write") continue;
      const archiveId = deps.recoveredInputs.archiveIdForSubmission(String(item.id));
      if (archiveId !== undefined) {
        // An interrupted preservation attempt may already have an immutable archive.
        // Its source id alone cannot prove that its payload is still this inbox item.
        // Re-read the committed full entry, not the bounded preview, before allowing
        // any withdrawal or abort mark past the preservation barrier.
        let archived: Awaited<ReturnType<RecoveredInputs["exact"]>>;
        try {
          archived = await deps.recoveredInputs.exact(archiveId, Number(raw) as ConversationId);
        } catch (error) {
          if (error instanceof RecoveredInputError && error.code === "RECOVERED_INPUT_NOT_FOUND") {
            throw new StorageRecoveryCorruptError(`entry.${archiveId}`);
          }
          throw error;
        }
        if (archived.recoveryId !== active.id) {
          throw new StorageRecoveryCorruptError(`entry.${archiveId}.recoveryId`);
        }
        if (archived.originalSubmissionId !== String(item.id)) {
          throw new StorageRecoveryCorruptError(`entry.${archiveId}.originalSubmissionId`);
        }
        if (!isDeepStrictEqual(archived.item, item)) {
          throw new StorageRecoveryCorruptError(`entry.${archiveId}.item`);
        }
        continue;
      }
      const entry = await archiveRecoveredInput(
        runtime,
        context,
        Number(raw) as ConversationId,
        active.id,
        item,
      );
      deps.recoveredInputs.recordArchive(entry);
    }
  }
  // Barrier 1 is required on every attempt, even if the checkpoint phase or archive
  // records survived from an earlier attempt. Failed sync leaves every source inbox live.
  await storage.flushRequiredSessions(requiredSessions(deps, active.affectedConversationIds));
  await writeStorageRecoveryCheckpoint(
    runtime,
    context,
    checkpoint({ ...active, phase: "stopping" }),
  );
  for (const record of first.submissions) {
    if (queuedKind(record) === undefined) continue;
    const result = await runtime.abortSubmission(record.id, context, record.conversationId);
    if (result !== "aborted" && result !== "already_placed" && result !== "settled") {
      throw new HostRecoveryDrainError(`submission.${String(record.id)}`);
    }
  }
  // Mark every live task, including nested and background work; inspect again until
  // every remaining task is marked. Neither inspect nor abortTask resumes Pi scheduling.
  for (;;) {
    const inspection = await runtime.inspect(context);
    if (inspection.scheduling !== "paused") throw new HostRecoveryDrainError("task marking pause");
    const pending = inspection.tasks.filter((task) => !task.record.abortRequested);
    if (pending.length === 0) break;
    for (const task of pending) {
      tasks.add(String(task.record.id));
      affected.add(String(task.record.conversationId));
      const result = await runtime.abortTask(task.record.id, context);
      if (result !== "marked" && result !== "terminal") {
        throw new HostRecoveryDrainError(`task.${String(task.record.id)}`);
      }
    }
  }
  const stopping: Active = {
    ...active,
    phase: "stopping",
    taskIds: sorted(tasks),
    affectedConversationIds: sorted(affected),
  };
  await writeStorageRecoveryCheckpoint(runtime, context, checkpoint(stopping));
  await storage.flushRequiredSessions(requiredSessions(deps, stopping.affectedConversationIds));
  runtime.resume();
  const deadline = deps.drainDeadlineMs ?? RECOVERY_DRAIN_DEADLINE_MS;
  try {
    await withDrainDeadline(
      Promise.all([...tasks].map((id) => runtime.waitForTask(Number(id) as TaskId, context))),
      deadline,
    );
    const final = await runtime.inspect(context);
    if (
      final.tasks.length > 0 ||
      final.submissions.some((record) => queuedKind(record) !== undefined)
    ) {
      throw new HostRecoveryDrainError("final inspection");
    }
  } catch (error) {
    if (error instanceof HostRecoveryDrainError) throw error;
    throw new HostRecoveryDrainError("abort-handler drain", { cause: error }, true);
  }
  const notifying: Active = { ...stopping, phase: "notifying" };
  await writeStorageRecoveryCheckpoint(runtime, context, checkpoint(notifying));
  for (const raw of notifying.affectedConversationIds) {
    const conversation = await runtime.conversation(Number(raw) as ConversationId, context);
    if (conversation === undefined) throw new HostRecoveryDrainError(`notice.conversation.${raw}`);
    try {
      await verifyRecoveryNotice(
        runtime,
        context,
        conversation,
        notifying,
        deps.conversationContext,
      );
    } catch (error) {
      throw new HostRecoveryDrainError(`notice.conversation.${raw}`, { cause: error });
    }
  }
  // Barrier 2 keeps checkpoint membership live until all required notice journals sync.
  await storage.flushRequiredSessions(requiredSessions(deps, notifying.affectedConversationIds));
  await writeStorageRecoveryCheckpoint(runtime, context, checkpoint(null));
  // Barrier 3: a cleared in-memory checkpoint alone cannot make a generation ready.
  await storage.flushRequiredSessions([deps.checkpointSessionId]);
}
