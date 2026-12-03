import type {
  RecoveredInputPage,
  RecoveredInputPageRequest,
  RecoveredInputResubmitRequest,
  RecoveredInputSubmitResult,
  SessionModel,
  SessionQueueAction,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  SessionView,
  SubmitAttachment,
  ThinkingLevel,
} from "@durable-agents/contracts";
import type { Conversation, ConversationId, Harness } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { StoredCommandRow } from "./commands.js";
import type { SessionStatusRecord } from "./session-status.js";

/**
 * The invocation context pi-durable's document methods take. This package does not
 * import Chord: the composition root passes its background context in, and a
 * caller-bound wait passes the response's own context through {@link
 * SessionLifecycle.submit}.
 */
export type SessionContext = Parameters<ExecutionEnv["exists"]>[1];

/** The opened harness `openHost` binds once it has one. */
export type SessionRuntime = Awaited<ReturnType<typeof Harness.open>>;

/** One model's display facts, as the session lifecycle needs them. */
export interface SessionModelFacts {
  readonly name: string;
  readonly contextWindow: number;
  /** The levels the model supports: `setThinking` validates a requested level against this. */
  readonly supportedThinkingLevels: readonly string[];
}

/**
 * The host's model catalog, narrowed to the one read the session lifecycle makes.
 * The provider collection belongs to the composition root; this package never builds,
 * refreshes, or reads a provider of its own.
 */
export interface SessionModelCatalog {
  model(providerId: string, modelId: string): SessionModelFacts | undefined;
}

/**
 * What one submission resolved to; the answer text is the committed assistant entry's.
 *
 * `queued` is an admission, not a settlement: the input was admitted while a run was live
 * and waits for a boundary, so the call returns before the run it will eventually join or
 * start. The view's queue carries the row until it is placed or withdrawn; the other two
 * arms are the run's own settlement.
 */
export interface SubmitResult {
  readonly submissionId: string;
  readonly status: "done" | "unanswered" | "queued";
  readonly answerText?: string;
  readonly reason?: string;
}

/**
 * One durable session identity fact, as the store's journal header records it. The
 * public `sessionId` is the UUID; `conversationId` is the internal pi-durable id the
 * registries still key by, and never leaves this package's numeric paths.
 */
export interface SessionIdentityFacts {
  readonly sessionId: string;
  /** The internal pi-durable conversation id as its decimal string. */
  readonly conversationId: string;
  /** Epoch milliseconds the store minted this session at creation. */
  readonly createdAt: number;
  /** The creating session, for a fork or a subagent session. */
  readonly parentId?: string;
  /** `subagent` when a task created the conversation; absent for an ordinary session. */
  readonly origin?: "subagent";
  /** The durable delegation depth recorded on the child session's header. */
  readonly delegationDepth?: number;
}

/**
 * One session whose journal the store refused at open. Its row still names the session
 * (so it is visible rather than silently omitted), but there is no conversation to open.
 */
export interface SessionRefusalFacts {
  readonly sessionId: string;
  readonly kind: "unsupported" | "corrupt";
  readonly createdAt?: number;
}

/**
 * The store's identity boundary, narrowed to the reads the session lifecycle makes.
 * The composition root owns the store; this package never imports the storage backend.
 * The map is durable: a session id exists once the creating commit is durable.
 */
export interface SessionIdentity {
  /** The public session UUID for one internal conversation id, or undefined before its commit. */
  sessionIdFor(conversationId: ConversationId | string | number): string | undefined;
  /** Every known session header, in creation order, for the list projection. */
  facts(): readonly SessionIdentityFacts[];
  /** Every refused journal, for the list's visible refused row. */
  refusals(): readonly SessionRefusalFacts[];
}

/**
 * One session creation: the fixed workspace cwd. The cwd never moves after this.
 */
export interface SessionCreation {
  readonly cwd: string;
  /** An explicit host-owned route; omitted keeps the live Settings default. */
  readonly route?: { readonly providerId: string; readonly modelId: string };
}

/**
 * The registry-owned archive set, narrowed to the list projection's one read. The
 * platform's archive truth is the workspace registry; this package does not own it.
 */
export interface SessionArchive {
  /** Whether the registry has archived the public session id. */
  isArchived(sessionId: string): boolean;
}

/** One ranked text match the store's index found, before the host names its session. */
export interface SessionLogMatch {
  /** The internal pi-durable conversation id as its decimal string. */
  readonly conversationId: string;
  readonly entryId: string;
  readonly kind: string;
  readonly snippet: string;
  readonly rank: number;
}

/**
 * One conversation's rail-row facts beyond the store's own scan: the four per-session
 * documents a list row needs. `cwd` is fixed when the session is created and never moves;
 * the title, the status and the `pi.usage` total are written through by the host's own
 * write paths.
 */
export interface SessionSummaryFacts {
  readonly title: string | undefined;
  readonly cwd: string | undefined;
  readonly status: SessionStatusRecord | undefined;
  /** The model buckets' four-counter total, absent when no ledger row parses. */
  readonly usageTokens: number | undefined;
}

/**
 * The per-conversation memo a session list reads instead of re-reading the store. The
 * host's view cache owns it: `get` answers only a conversation whose four documents
 * were already read, `set` records the one scan's read, and `forget` drops a
 * conversation the store no longer has. Absent, every page reads every row.
 */
export interface SessionSummarySource {
  get(conversationId: string): SessionSummaryFacts | undefined;
  /**
   * The conversation's write generation, bumped by every push that changes a memoized
   * fact. A fill samples it before its document reads and hands it back to `set`, so a
   * write that landed mid-fill is never overwritten by the older read.
   */
  generation(conversationId: string): number;
  /** Records the scan's read; discarded when `observed` is no longer the current one. */
  set(conversationId: string, facts: SessionSummaryFacts, observed: number): void;
  forget(conversationId: string): void;
}

/**
 * The store's hard-delete and search boundary, narrowed to the two operations the
 * session lifecycle cannot implement over `Storage`. The composition root binds it;
 * this package never imports the storage backend.
 */
export interface SessionStorageAdmin {
  /** Tombstone then purge the named sessions in one store operation. */
  deleteSessions(sessionIds: readonly string[]): Promise<void>;
  /** Ranked full-text matches across the committed logs of every served session. */
  searchEntries(query: string, limit: number): Promise<readonly SessionLogMatch[]>;
}

/**
 * One submit's admission split, reported around `conversation.submit` so a feed-driven run
 * observer can leave a run this host finalizes to the submit path.
 *
 * `admitting` is reported before the submission is made (a run may start before its
 * record is read back); exactly one of `placed` (this host waits on the run that input
 * starts and writes its end), `queued` (the input waits for a boundary, so its eventual
 * run belongs to the observer) or `refused` (the admission or its status read failed, so
 * no run this host finalizes started) follows it.
 */
export type SubmitAdmission =
  | { readonly phase: "admitting"; readonly requestId: string }
  | { readonly phase: "placed"; readonly requestId: string; readonly submissionId: string }
  | { readonly phase: "queued"; readonly requestId: string; readonly submissionId: string }
  | { readonly phase: "refused" };

/**
 * The presentation hooks a session write reports through. A `da.*` write publishes no
 * frame of its own, so every write that changes a presented fact asks the host's open
 * feeds to re-present. The caches those hooks read stay in the composition root: this
 * package moves the session lifecycle, not the view projection.
 */
export interface SessionPublisher {
  /**
   * Reports the admission split of one submit. A boundary start (a queued input placed
   * at a live run's final boundary) begins a run with no submit waiter, so the host's run
   * observer must not claim a run this submit path finalizes: while the split is unknown
   * the run may already be starting, and a `placed` submission is that run's input.
   * Optional so a host or test without the observer reports nothing.
   */
  noteSubmitAdmission?(id: ConversationId, admission: SubmitAdmission): void;
  /** Re-reads the session's title document after a write. */
  rememberTitle(id: ConversationId): Promise<void>;
  /** Re-reads (and reconciles) the session's command rows after a write. */
  rememberCommands(id: ConversationId): Promise<void>;
  /** Re-reads the session's durable run status after a write. */
  rememberStatus(id: ConversationId): Promise<void>;
  /**
   * Re-reads the conversation's durable `pi.usage` total after a write and patches the
   * session-list memo row. Its write path is the settle and the open-time crash repair:
   * the fact is memoized beside the title and status, and a memo hit never reads, so the
   * fact needs this dedicated re-read. Not folded into `rememberStatus`, which the open
   * feed calls once per committed frame. A no-op when the memo holds no row.
   */
  rememberUsage(id: ConversationId): Promise<void>;
  /** Re-reads the durable submission-time map after a write. */
  rememberMessageTimes(id: ConversationId): Promise<void>;
  /** Re-reads the durable settled-Turn bracket map after a write. */
  rememberTurnTimes(id: ConversationId): Promise<void>;
  /** Re-presents the open feeds for one conversation. */
  refreshSession(id: ConversationId): void;
  /** Re-reads the session-list subscriptions. */
  refreshSessions(): void;
  /**
   * Records that this host admitted a run: the pending footer's clock start. The same
   * observation is the durable Turn bracket's start, so the caller supplies the instant.
   */
  noteRunStarted(id: ConversationId, at: number): void;
  /**
   * The store's durability barrier for one settled run: every frame the run committed must
   * be on the medium before its settlement is reported as done. Optional so a host without
   * the store (a test publisher) keeps working.
   */
  flushJournal?(): Promise<void>;
  /**
   * Forgets the recorded start once its run settled; a settled run claims no clock. `at`
   * is the instant the caller recorded, so a settle can never forget a successor run's
   * newer start: a boundary hands the live run over, and its observer may note the next
   * clock before the settled run's own finalize gets here. Omitted forgets the entry.
   * A returned promise is the settlement's durability barrier: the host flushes the
   * journal there, so a settled run is on the medium.
   */
  noteRunSettled(id: ConversationId, at?: number): void | Promise<void>;
  /** Holds the admitted submission instant until the user entry it becomes is seen. */
  noteSubmissionPending(id: ConversationId, at: number): void;
  /** Takes (and clears) that instant, or undefined when none is pending. */
  takePendingSubmission(id: ConversationId): number | undefined;
}

/**
 * Reads the session's presented view. The projection stays in
 * `@durable-agents/host-session-view`; the composition root supplies the read so the
 * settle path can state the run's outcome from the frame it already presents.
 */
export type SessionViewReader = (conversation: Conversation) => Promise<SessionView>;

/**
 * Definition. Session lifecycle and run status over the host's one pi-durable
 * harness: create/rename/archive/list, title, model and thinking configure, submit,
 * abort, compact, the durable run-status document, and the crash reconciliation the
 * command rows and the session list read.
 *
 * `openHost` constructs the one local provider (`HostSession`) and keeps the public
 * `Host` object as the gateway's callable surface. Jobs, interaction, plan, workspace,
 * and storage stay in their own packages; this one receives their interfaces where a
 * moved path already called them and re-implements none of them.
 */
export interface SessionLifecycle {
  /** One row per conversation, with its UUID identity, archive fact, and run status. */
  list(): Promise<readonly SessionSummary[]>;
  /**
   * One cursor page of the same rows, oldest first with refused journals after every
   * served session. `cursor` is opaque and only round-trips; an absent cursor starts at
   * the beginning, and `next` is absent on the last page.
   */
  page(cursor: string | undefined, limit?: number): Promise<SessionSummaryPage>;
  /**
   * Hard-deletes one session and every session descended from it: the store writes one
   * durable tombstone first, then purges every journal. The caller has already refused
   * live work. Resolves with every public id the delete removed.
   */
  delete(id: string): Promise<readonly string[]>;
  /**
   * Forks one session at its newest visible entry, or at a named visible entry. The
   * child inherits the committed prefix, the fixed cwd, the model, the title, and the
   * session documents, then records its own seed fact and an idle status. Resolves with
   * the new public session UUID.
   */
  fork(id: string, entryId?: string): Promise<string>;
  /**
   * Ranked cross-session full-text matches, one row per matched session with at most a
   * few entry matches. Title matches are included even when no entry text matches.
   */
  search(query: string, limit?: number): Promise<readonly SessionSearchResult[]>;
  /**
   * Creates a session in a fixed workspace on the host's provider/model, recording the
   * one status it holds. Resolves with the public session UUID.
   */
  create(creation: SessionCreation): Promise<string>;
  /** Overwrites the title. An empty title is refused before anything is written. */
  rename(id: string, title: string): Promise<string>;
  /** Moves one session onto this host's provider. An unknown id fails before `configure`. */
  setModel(id: string, modelId: string): Promise<SessionModel>;
  /** Stores a level the current model supports. An unsupported level fails before `configure`. */
  setThinking(id: string, level: string): Promise<ThinkingLevel>;
  /** The session's stored provider/model, or null when it states none. */
  sessionModel(id: string): Promise<{ readonly provider: string; readonly modelId: string } | null>;
  /** One bounded page of committed, not-yet-resubmitted stopped inputs. */
  recoveredInputsPage(id: string, request: RecoveredInputPageRequest): Promise<RecoveredInputPage>;
  /** Explicitly read the exact retained payload and admit its stable request id once. */
  resubmitRecoveredInput(
    id: string,
    request: RecoveredInputResubmitRequest,
  ): Promise<RecoveredInputSubmitResult>;
  /** Stops one conversation. Queued inputs are withdrawn; background work is left alone. */
  abort(id: string): Promise<void>;
  /**
   * Acknowledges the finished run the rail marked unread: clears the completed
   * reminder and records when it was seen. Idempotent; a session with no status
   * document is a no-op, and the run status and its age are preserved.
   */
  acknowledgeRun(id: string): Promise<void>;
  /** Admits a manual compaction. Resolves with the durable task id as a decimal string. */
  compact(id: string, instructions?: string): Promise<string>;
  /**
   * Submits text, folded with any attachments, into one conversation. An over-limit
   * attachment is refused before anything is written. The trailing context cancels
   * only this wait: the durable run keeps going, and is stopped with `abort`.
   *
   * `id` is the internal conversation id, not the session UUID every other method takes:
   * the wire resolves the session first, and the hard delete claims and awaits this call
   * under the same key.
   */
  submit(
    id: string,
    text: string,
    requestId: string,
    attachments?: readonly SubmitAttachment[],
    callerContext?: SessionContext,
    clientTimeZone?: string,
  ): Promise<SubmitResult>;
  /**
   * Starts a run on one conversation's context as it is, without a user message: the
   * resume of the newest run that ended unanswered. Only an idle conversation admits one
   * (`ConversationBusyError` when a run is live, refused before anything is written). The
   * run's status writes belong to the run observer: a continue places no entry, so the
   * submit path's per-entry facts do not apply.
   */
  continueRun(id: string): Promise<void>;
  /**
   * Mutates one queued row: `remove` withdraws it, `steer` re-submits it into the live
   * run, and `edit` replaces its text and re-queues it. An id the session's inbox does not
   * carry is refused with `QueueItemNotFoundError`; a steer with no live run is refused
   * with `SteerUnavailableError` before anything is withdrawn.
   */
  updateQueue(id: string, itemId: string, action: SessionQueueAction): Promise<void>;
  /**
   * The command rows one session presents, crash-left rows reconciled first. The
   * presentation cache that consumes these stays in the composition root.
   */
  readCommandRows(id: ConversationId): Promise<readonly StoredCommandRow[]>;
}
