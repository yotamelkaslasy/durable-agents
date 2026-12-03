import type { JsonValue } from "@earendil-works/chord/json";
import type { Context } from "@earendil-works/chord/context";
import {
  JOB_REGISTERED_ENTRY_KIND,
  JOB_SETTLED_ENTRY_KIND,
  type DurableJobRegistered,
  type DurableJobSettled,
} from "@durable-agents/contracts";
import type { JobJournal, JobJournalEntry, JobSettlementEntry } from "@durable-agents/host-jobs";
import { requireConversation, type SessionRuntime as Runtime } from "@durable-agents/host-session";

/**
 * J6: the durable writer behind the process-local job registry.
 *
 * The registry is the live roster and stays that way: its ids, output rings and
 * settlements die with the process. This writer commits the two log-only facts that
 * outlive it — `da.job-registered` at admission and `da.job-settled` at the single
 * settlement — into the owning Session, so a reader pairs them with
 * `durableJobFacts` (packages/host-jobs). Upstream's reference commits the same pair from
 * its jobs controller; these entries carry no model message, and they are not a
 * sourced notice: the completion notice (job-notices.ts) is a separate, model-facing
 * delivery.
 *
 * The registry hands each entry under its owner key, the decimal conversation id. The
 * record's `owner` is that conversation's public Session id, resolved through the
 * store's durable identity map.
 */

export interface JobJournalOptions {
  /** The opened harness every record commits through. */
  readonly runtime: Runtime;
  /** The host's background context: recording is not part of any run. */
  readonly context: Context;
  /** The store's durable conversation-id → Session-id map (the public session id). */
  readonly storage: {
    /** The public session id for one internal conversation id (string or number form). */
    sessionIdFor(conversationId: string | number): string | undefined;
  };
  /** Receives a recording failure; recording never throws into the registry. */
  readonly onReport?: (error: unknown) => void;
}

/** The writer plus the host-close flush that stops it accepting further records. */
export interface JobLifecycleJournal extends JobJournal {
  /**
   * Await every queued commit, then stop accepting new records. Idempotent; the host
   * calls it after the job registry has drained so the last teardown settlements are
   * recorded before the harness closes.
   */
  dispose(): Promise<void>;
}

/** One owner key's record: the kind and a data builder that receives the public id. */
type RecordRun = (owner: string) => JsonValue;

/**
 * Create the durable job-lifecycle writer over one opened host runtime.
 *
 * Records are serialized on a per-Session promise chain: a Session's committed entries
 * keep the registry's registration → settlement order even though the registry calls
 * the writer synchronously. A failed commit is reported through the host's channel and
 * never fails, delays or reorders the job: the chain recovers and the next record for
 * that Session proceeds.
 * @param options - the opened runtime, its context, the identity map and a reporter.
 * @returns The journal the registry attaches, plus its close-time flush.
 */
export function createJobJournal(options: JobJournalOptions): JobLifecycleJournal {
  // The last queued commit per owner key. Each link resolves once its own commit ran,
  // success or failure, so a later record appends after it.
  const pending = new Map<string, Promise<void>>();
  let closed = false;

  const report = (error: unknown): void => {
    try {
      options.onReport?.(error);
    } catch {
      // A reporter that throws must not turn a recording failure into a job failure.
    }
  };

  /** Resolve the owner's public id, then append one log-only entry to its Session. */
  const commit = async (ownerKey: string, kind: string, dataOf: RecordRun): Promise<void> => {
    const owner = options.storage.sessionIdFor(ownerKey);
    if (owner === undefined) {
      throw new Error(`job record: no public session id for the owner conversation ${ownerKey}`);
    }
    const conversation = await requireConversation(options.runtime, options.context, ownerKey);
    const data = dataOf(owner);
    await options.runtime.commit(async (tx) => {
      await tx.appendEntry(conversation.id, { kind, data });
    }, options.context);
  };

  const enqueue = (ownerKey: string, run: () => Promise<void>): void => {
    if (closed) return;
    const previous = pending.get(ownerKey) ?? Promise.resolve();
    // Both handlers run the next commit: a failed one must not drop the chain.
    const next = previous.then(run, run).catch(report);
    pending.set(ownerKey, next);
    void next.finally(() => {
      // Only the tail may clear the chain: a commit queued meanwhile updates the entry.
      if (pending.get(ownerKey) === next) pending.delete(ownerKey);
    });
  };

  const registeredData = (owner: string, entry: JobJournalEntry): JsonValue =>
    ({
      jobId: entry.jobId,
      owner,
      kind: entry.kind,
      label: entry.label,
      startedAt: entry.startedAt,
      origin: entry.origin,
    }) satisfies DurableJobRegistered;

  const settledData = (owner: string, entry: JobSettlementEntry): JsonValue =>
    ({
      jobId: entry.jobId,
      owner,
      kind: entry.kind,
      label: entry.label,
      startedAt: entry.startedAt,
      origin: entry.origin,
      finishedAt: entry.finishedAt,
      status: entry.status,
      cause: entry.cause,
      producerReported: entry.producerReported,
      ...(entry.detail === undefined ? {} : { detail: entry.detail }),
    }) satisfies DurableJobSettled;

  return {
    registered(entry: JobJournalEntry): void {
      enqueue(entry.sessionId, () =>
        commit(entry.sessionId, JOB_REGISTERED_ENTRY_KIND, (owner) => registeredData(owner, entry)),
      );
    },
    settled(entry: JobSettlementEntry): void {
      enqueue(entry.sessionId, () =>
        commit(entry.sessionId, JOB_SETTLED_ENTRY_KIND, (owner) => settledData(owner, entry)),
      );
    },
    async dispose(): Promise<void> {
      closed = true;
      // Every queued link resolves: a failure was contained by `enqueue`.
      await Promise.all([...pending.values()]);
    },
  };
}
