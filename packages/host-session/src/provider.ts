import type {
  RecoveredInputPage,
  RecoveredInputPageRequest,
  RecoveredInputResubmitRequest,
  RecoveredInputSubmitResult,
  SessionModel,
  SessionQueueAction,
  SessionReferenceCandidate,
  SessionReferenceSettings,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  SubmitAttachment,
  ThinkingLevel,
} from "@durable-agents/contracts";
import type { Skills } from "@durable-agents/host-skills";
import type { Conversation, ConversationId, Extension, Storage } from "@earendil-works/pi-durable";
import { compactSession, readCommandRows as readSessionCommandRows } from "./command-rows.js";
import { updateQueueCommand } from "./queue.js";
import type { StoredCommandRow } from "./commands.js";
import type { HostConversationContext } from "./conversation-context.js";
import type {
  SessionArchive,
  SessionContext,
  SessionCreation,
  SessionIdentity,
  SessionLifecycle,
  SessionModelCatalog,
  SessionPublisher,
  SessionRuntime,
  SessionStorageAdmin,
  SessionSummarySource,
  SessionViewReader,
  SubmitResult,
} from "./definition.js";
import {
  abortSession,
  boundRoot,
  acknowledgeSessionRun,
  createSession,
  DEFAULT_SESSION_PAGE_SIZE,
  listSessionSummaries,
  pageSessionSummaries,
  readSessionModel,
  renameSession,
  requireConversation,
  setSessionModel,
  setSessionThinking,
} from "./lifecycle.js";
import {
  createSessionReferenceExtension,
  SessionReferenceResolver,
  type ReferenceSpill,
} from "./session-references/index.js";
import {
  SessionAdminUnavailableError,
  SessionDeletingError,
  UnknownSessionError,
  sessionDeleteFailure,
} from "./errors.js";
import { continueConversation } from "./continue.js";
import { forkSession } from "./fork.js";
import { lineageDeleteOrder } from "./lineage.js";
import { searchSessions, DEFAULT_SEARCH_LIMIT } from "./search.js";
import { submitText } from "./submit.js";
import { RecoveredInputs } from "./recovered-inputs.js";
import { assertRecoveredInputAllowed, verifyRecoveredSubmission } from "./storage-recovery.js";
import { RecoveredInputError, StorageRecoveryCorruptError } from "./errors.js";
import type { ProviderTitleOptions, TitleGenerator } from "./provider-title.js";

/**
 * What the composition root hands the one provider. The harness, the store, the
 * background context, the model catalog, and the plan-mode interface are the
 * process's; the presentation hooks and the view read are the host's.
 */
export interface HostSessionOptions {
  readonly runtime: SessionRuntime;
  readonly storage: Storage;
  /** Generation-local committed archive index, attached after its one rebuild. */
  readonly recoveredInputs?: RecoveredInputs | undefined;
  /** The host's background context: every durable write this package makes uses it. */
  readonly context: SessionContext;
  /** The host's model collection, narrowed to one model's display facts. */
  readonly catalog: SessionModelCatalog;
  readonly providerId: string;
  /** The current settings default, read when a session is created. */
  readonly defaultModelId: () => string;
  /** The store's durable UUID identity, for the list projection and a created session's id. */
  readonly identity: SessionIdentity;
  /** The workspace registry's archive set, read by the list projection. */
  readonly archive?: SessionArchive | undefined;
  /**
   * The host's per-conversation memo of the four documents a list row needs (title, bound
   * directory, run status, `pi.usage` total). The view cache owns it, so a warm page reads
   * no document per row; absent, every page reads every row exactly as before.
   */
  readonly summarySource?: SessionSummarySource | undefined;
  /**
   * The store's hard-delete and full-text search boundary. Omitted leaves both methods a
   * typed refusal; the running composition root always provides it because the session
   * store owns those facts.
   */
  readonly admin?: SessionStorageAdmin | undefined;
  /**
   * Runs after a fork's conversation and its own seed fact exist, before the fork is
   * reported: the composition root resets the session-authority documents a branch must
   * not inherit. A failure fails the fork call; the child remains an ordinary session.
   */
  readonly onForked?: ((conversation: Conversation) => Promise<void>) | undefined;
  readonly publish: SessionPublisher;
  readonly viewReader: SessionViewReader;
  /**
   * The host's one skills instance, from `@durable-agents/host-skills`. Present
   * enables the reader's `/<name>` submit injection; omitted leaves submission
   * unchanged and writes no `da.skill-invocation` entry.
   */
  readonly skills?: Skills | undefined;
  /**
   * The host's runtime-context owner: sourced instruction/snapshot/time admission and
   * the request-fallback guard port. Required context is admitted only at request
   * admission: every submit re-ensures it before the user entry is placed, and the
   * request-fallback guard covers a resumed run's first request until the next submit.
   * A session is created with no model-visible rows (it stays blank until its first turn).
   */
  readonly conversationContext: HostConversationContext;
  /**
   * Whether one auxiliary model request may name a fresh session, read at each submit's
   * trigger point rather than captured at boot, so a saved toggle reaches the next
   * fresh session without a restart. Absent or false keeps the deterministic title.
   */
  readonly providerTitlesEnabled?: (() => boolean) | undefined;
  /**
   * The host's injected title model call. Absent disables provider titles entirely;
   * `host-session` never imports a model collection. The composition root owns the
   * one real generator and the host's close signal. TEST-ONLY overrides pass a fake.
   */
  readonly titleGenerator?: TitleGenerator | undefined;
  /** Receives failures a host contains; an optional context never fails the operation. */
  readonly onReport?: (error: unknown) => void;
  /**
   * The host's artifact store, narrowed to one text save. Present, a truncated
   * `@session:` preview spills its full projected transcript and the omission notice
   * names the opaque artifact `read_tool_output` pages back; absent, the notice states
   * `storage-not-configured`. The composition root builds it over the same store the
   * result boundary and `read_tool_output` use, so the id resolves for the asking
   * session.
   */
  readonly referenceSpill?: ReferenceSpill | undefined;
  /**
   * The validated `settings.sessionReferences` snapshot, read once at host open.
   * The session-reference resolver applies these bounds — the mention cap, the
   * candidate limit and the budget fraction — instead of fixed constants.
   */
  readonly sessionReferences: SessionReferenceSettings;
}

/**
 * Provider. The local session lifecycle over the host's one pi-durable harness: it
 * owns the `da.title`, `da.session-status`, `da.message-times`, and `da.command`
 * writes, the submit/settle path, and the crash reconciliation the command rows and
 * the session list read. The archive set belongs to the workspace registry.
 *
 * One instance per host process. `openHost` constructs it after `Harness.open` and
 * keeps the public `Host` object as the gateway's callable surface, so the gateway
 * never calls this interface directly.
 */
export class HostSession implements SessionLifecycle {
  readonly #options: HostSessionOptions;
  // Family keys this process is still between the running write and the task-id
  // write: their "running" row is not a crash, and an admission frame may read it.
  readonly #admittingCommands = new Set<string>();
  // The session-reference service (B9b): candidate discovery plus the committed
  // snapshot the request-preparation extension injects.
  readonly #references: SessionReferenceResolver;
  // The host-lifetime abort for in-flight auxiliary title requests: close stops waiting.
  readonly #titleAbort = new AbortController();
  // Submit calls still on the line, keyed by internal conversation id. A hard delete waits
  // for them: the settle path writes status/turn documents into the journal the purge is
  // about to remove, and a write after the reload would name a vanished document. The key
  // is the conversation id, not the public session UUID: `submit` is reached with a
  // conversation id (`wire/session.ts` resolves the session first), so the delete maps its
  // UUIDs through `identity.facts()` before it claims or waits.
  readonly #submitsByConversation = new Map<string, Set<Promise<unknown>>>();
  // Conversations a hard delete has claimed, same key space as the submits above. A submit
  // admitted after the claim is refused instead of racing the purge with a fresh run.
  readonly #deletingConversations = new Set<string>();
  readonly #recoveredRequests = new Map<string, Promise<RecoveredInputSubmitResult>>();
  #recoveredInputs: RecoveredInputs | undefined;

  constructor(options: HostSessionOptions) {
    this.#options = options;
    this.#recoveredInputs = options.recoveredInputs;
    this.#references = new SessionReferenceResolver({
      runtime: options.runtime,
      context: options.context,
      catalog: options.catalog,
      identity: options.identity,
      listSessions: () => this.list(),
      references: options.sessionReferences,
      ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
      ...(options.referenceSpill === undefined ? {} : { spill: options.referenceSpill }),
    });
  }

  /** The other sessions this one may cite as `@session:<id>`, ranked for one query. */
  async listSessionReferences(
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly SessionReferenceCandidate[]> {
    const known = this.#options.identity.facts().some((fact) => fact.sessionId === id);
    if (!known) throw new UnknownSessionError(id);
    return this.#references.listCandidates(id, query, signal);
  }

  /**
   * The request-preparation extension that commits and injects the referenced-session
   * snapshot (B9b). Installed before the time-context extension so the message order is
   * claimed user message, snapshot, clock reading.
   */
  sessionReferenceExtension(): Extension {
    return createSessionReferenceExtension(this.#references);
  }

  async list(): Promise<readonly SessionSummary[]> {
    const { runtime, context, identity, archive, summarySource } = this.#options;
    return listSessionSummaries(runtime, context, identity, archive, summarySource);
  }

  async page(
    cursor: string | undefined,
    limit = DEFAULT_SESSION_PAGE_SIZE,
  ): Promise<SessionSummaryPage> {
    const { runtime, context, identity, archive, summarySource } = this.#options;
    return pageSessionSummaries(runtime, context, identity, archive, cursor, limit, summarySource);
  }

  async delete(id: string): Promise<readonly string[]> {
    const { runtime, context, identity, archive, admin, publish, summarySource } = this.#options;
    if (admin === undefined) throw new SessionAdminUnavailableError("a hard delete");
    const summaries = await listSessionSummaries(
      runtime,
      context,
      identity,
      archive,
      summarySource,
    );
    if (!summaries.some((summary) => summary.id === id)) throw new UnknownSessionError(id);
    // The delete's own order, computed once for the whole lineage: a fork and a subagent
    // both name their creator, so removing a session must remove every descendant whose
    // history or creation record lives in its journal. Leaf-first, the named session last.
    const ids = lineageDeleteOrder(summaries, id);
    // The settle path of a submit in flight writes into the journal this purge removes.
    // Claim the conversations first (a later submit is refused), then let every admitted
    // submit finish before the tombstone/purge, so no write outlives its document.
    const conversations = ids.flatMap((sessionId) => {
      const fact = identity.facts().find((entry) => entry.sessionId === sessionId);
      return fact === undefined ? [] : [fact.conversationId];
    });
    for (const conversation of conversations) this.#deletingConversations.add(conversation);
    try {
      const pending = conversations.flatMap((conversation) => [
        ...(this.#submitsByConversation.get(conversation) ?? []),
      ]);
      if (pending.length > 0) await Promise.allSettled(pending);
      await admin.deleteSessions(ids);
      // The rows are gone: the memo must not keep answering for a conversation the store
      // no longer holds. Ids are never reused, so this is hygiene, not correctness.
      for (const conversation of conversations) summarySource?.forget(conversation);
    } catch (error) {
      throw sessionDeleteFailure(id, error);
    } finally {
      for (const conversation of conversations) this.#deletingConversations.delete(conversation);
    }
    publish.refreshSessions();
    return ids;
  }

  async fork(id: string, entryId?: string): Promise<string> {
    const { runtime, context, identity, publish, onForked } = this.#options;
    const forked = await forkSession(runtime, context, identity, id, entryId);
    // The child's title and idle status exist now, and this host is the only witness:
    // push them before the branch reconciliation, so a refused `onForked` still leaves
    // a correct row for the session the caller is about to hear about.
    await publish.rememberTitle(forked.conversation.id);
    await publish.rememberStatus(forked.conversation.id);
    try {
      await onForked?.(forked.conversation);
    } catch (error) {
      // The child exists and is an ordinary session; refresh the rail so it is not a
      // hidden row the reader cannot reach after the refusal.
      publish.refreshSessions();
      throw error;
    }
    publish.refreshSessions();
    return forked.sessionId;
  }

  async search(
    query: string,
    limit = DEFAULT_SEARCH_LIMIT,
  ): Promise<readonly SessionSearchResult[]> {
    const { runtime, context, identity, archive, admin, summarySource } = this.#options;
    if (admin === undefined) throw new SessionAdminUnavailableError("session search");
    return searchSessions(runtime, context, identity, archive, admin, query, limit, summarySource);
  }

  async create(creation: SessionCreation): Promise<string> {
    const { runtime, context, providerId, defaultModelId, identity, publish } = this.#options;
    // Required context is admitted at request admission (submit-path ensure), never eagerly
    // at session creation: a fresh session holds no model-visible rows and stays blank
    // until its first turn (Lead decision (b), PLAN U4 timing deviation). The model is
    // read here, not at construction, so a Settings default change reaches the next session.
    return createSession(
      runtime,
      context,
      creation.route?.providerId ?? providerId,
      creation.route?.modelId ?? defaultModelId(),
      creation,
      identity,
      publish,
    );
  }

  async rename(id: string, title: string): Promise<string> {
    const { runtime, context, publish } = this.#options;
    return renameSession(runtime, context, id, title, publish);
  }

  async setModel(id: string, modelId: string): Promise<SessionModel> {
    const { runtime, context, catalog, providerId } = this.#options;
    return setSessionModel(runtime, context, catalog, providerId, id, modelId);
  }

  async setThinking(id: string, level: string): Promise<ThinkingLevel> {
    const { runtime, context, catalog } = this.#options;
    return setSessionThinking(runtime, context, catalog, id, level);
  }

  async sessionModel(
    id: string,
  ): Promise<{ readonly provider: string; readonly modelId: string } | null> {
    const { runtime, context } = this.#options;
    return readSessionModel(runtime, context, id);
  }

  /** Bind the built generation-local index after its committed-history rebuild. */
  setRecoveredInputs(reader: RecoveredInputs): void {
    this.#recoveredInputs = reader;
  }

  async recoveredInputsPage(
    id: string,
    request: RecoveredInputPageRequest,
  ): Promise<RecoveredInputPage> {
    const fact = this.#options.identity.facts().find((candidate) => candidate.sessionId === id);
    if (fact === undefined) throw new UnknownSessionError(id);
    const reader = this.#recoveredInputs;
    if (reader === undefined)
      throw new RecoveredInputError("RECOVERED_INPUT_NOT_FOUND", "archive.id");
    return reader.page(id, Number(fact.conversationId) as ConversationId, request.cursor);
  }

  async resubmitRecoveredInput(
    id: string,
    request: RecoveredInputResubmitRequest,
  ): Promise<RecoveredInputSubmitResult> {
    const fact = this.#options.identity.facts().find((candidate) => candidate.sessionId === id);
    if (fact === undefined) throw new UnknownSessionError(id);
    const reader = this.#recoveredInputs;
    if (reader === undefined)
      throw new RecoveredInputError("RECOVERED_INPUT_NOT_FOUND", "archive.id");
    const conversationId = Number(fact.conversationId) as ConversationId;
    const key = `${fact.conversationId}:${request.id}`;
    const existing = this.#recoveredRequests.get(key);
    if (existing !== undefined) return existing;
    const pending = this.#resubmitRecovered(reader, conversationId, request.id);
    this.#recoveredRequests.set(key, pending);
    try {
      return await pending;
    } finally {
      this.#recoveredRequests.delete(key);
    }
  }

  async #resubmitRecovered(
    reader: RecoveredInputs,
    conversationId: ConversationId,
    id: string,
  ): Promise<RecoveredInputSubmitResult> {
    const { runtime, context, publish, viewReader, skills, conversationContext } = this.#options;
    if (this.#deletingConversations.has(String(conversationId)))
      throw new SessionDeletingError(String(conversationId));
    const data = await reader.exact(id, conversationId);
    const requestId = `recovery:${data.originalSubmissionId}`;
    const conversation = await requireConversation(runtime, context, String(conversationId));
    const receipt = await runtime.commit(
      (tx) => tx.submissionByRequest(conversationId, requestId),
      context,
    );
    if (receipt !== undefined) {
      await verifyRecoveredSubmission(runtime, context, conversationId, data, receipt);
      reader.recordSubmission(receipt);
      if (receipt.status !== "placed") {
        return { submissionId: String(receipt.id), status: receipt.status };
      }
      const handle = await runtime.submission(receipt.id, context);
      if (handle === undefined)
        throw new StorageRecoveryCorruptError(`submission.${String(receipt.id)}`);
      const settled = await handle.wait(context);
      return { submissionId: String(settled.id), status: settled.status };
    }
    if (!reader.isPending(id))
      throw new RecoveredInputError("RECOVERED_INPUT_NOT_ELIGIBLE", "archive.id");
    assertRecoveredInputAllowed(data.item);
    const text =
      typeof data.item.content === "string"
        ? data.item.content
        : data.item.content
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("");
    const cwd =
      skills === undefined ? undefined : await boundRoot(runtime, conversation.id, context);
    const providerTitle = await this.#providerTitleFor(conversation);
    const result = await submitText(
      conversation,
      context,
      text,
      requestId,
      runtime,
      publish,
      viewReader,
      [],
      context,
      undefined,
      skills,
      cwd,
      conversationContext,
      providerTitle,
      data.item,
    );
    const admitted = await runtime.commit(
      (tx) => tx.submissionByRequest(conversationId, requestId),
      context,
    );
    if (admitted === undefined || admitted.type !== "input")
      throw new StorageRecoveryCorruptError("submission.requestId");
    await verifyRecoveredSubmission(runtime, context, conversationId, data, admitted);
    reader.recordSubmission(admitted);
    return { submissionId: result.submissionId, status: result.status };
  }

  async abort(id: string): Promise<void> {
    const { runtime, context, publish } = this.#options;
    await abortSession(runtime, context, id, publish);
  }

  async acknowledgeRun(id: string): Promise<void> {
    const { runtime, context, publish } = this.#options;
    await acknowledgeSessionRun(runtime, context, id, publish);
  }

  async compact(id: string, instructions?: string): Promise<string> {
    const { runtime, storage, context, publish } = this.#options;
    return compactSession(
      runtime,
      storage,
      context,
      id,
      instructions,
      publish,
      this.#admittingCommands,
    );
  }

  async submit(
    id: string,
    text: string,
    requestId: string,
    attachments: readonly SubmitAttachment[] = [],
    callerContext: SessionContext = this.#options.context,
    clientTimeZone?: string,
  ): Promise<SubmitResult> {
    // `id` is the internal conversation id here, the key the delete claims and waits on.
    if (this.#deletingConversations.has(id)) throw new SessionDeletingError(id);
    const pending = this.#submit(id, text, requestId, attachments, callerContext, clientTimeZone);
    const running = this.#submitsByConversation.get(id) ?? new Set<Promise<unknown>>();
    running.add(pending);
    this.#submitsByConversation.set(id, running);
    try {
      return await pending;
    } finally {
      running.delete(pending);
      if (running.size === 0) this.#submitsByConversation.delete(id);
    }
  }

  async #submit(
    id: string,
    text: string,
    requestId: string,
    attachments: readonly SubmitAttachment[] = [],
    callerContext: SessionContext = this.#options.context,
    clientTimeZone?: string,
  ): Promise<SubmitResult> {
    const { runtime, context, publish, viewReader, skills, conversationContext } = this.#options;
    const conversation = await requireConversation(runtime, context, id);
    // The session's fixed cwd is where a project skill root lives; a legacy session
    // without one still resolves the user-level roots. Read only when injection is on,
    // so a host without skills keeps the submission path's reads unchanged.
    const cwd =
      skills === undefined ? undefined : await boundRoot(runtime, conversation.id, context);
    const providerTitle = await this.#providerTitleFor(conversation);
    return submitText(
      conversation,
      context,
      text,
      requestId,
      runtime,
      publish,
      viewReader,
      attachments,
      callerContext,
      clientTimeZone,
      skills,
      cwd,
      conversationContext,
      providerTitle,
    );
  }

  /**
   * Stops waiting on auxiliary title requests. The host calls this on close so an
   * in-flight request never writes into a draining runtime; the pending record then
   * stays pending, which is the crash case rather than an invented success.
   */
  dispose(): void {
    this.#titleAbort.abort(new Error("the host closed before the title request finished"));
  }

  /**
   * What one submit needs to schedule a provider title, or undefined when it may not:
   * the toggle is off (read live, so a save applies to the next fresh session), no
   * generator is composed, the session is not a top-level human session, or it names
   * no model route of its own. Freshness is decided below, once the title document is
   * read; the request record is the last gate and lives in the runner.
   */
  async #providerTitleFor(conversation: Conversation): Promise<ProviderTitleOptions | undefined> {
    const { identity, context, titleGenerator, providerTitlesEnabled } = this.#options;
    if (titleGenerator === undefined || providerTitlesEnabled?.() !== true) return undefined;
    // A fork inherits its parent's title and a subagent child has no human reader, so
    // neither spends a request: the durable header's parent/origin is the gate.
    const fact = identity.facts().find((entry) => entry.conversationId === String(conversation.id));
    if (fact === undefined || fact.parentId !== undefined || fact.origin !== undefined) {
      return undefined;
    }
    const agent = await conversation.agent(context);
    if (agent.model === undefined) return undefined;
    return {
      generator: titleGenerator,
      route: { provider: agent.model.provider, modelId: agent.model.modelId },
      signal: this.#titleAbort.signal,
    };
  }

  async continueRun(id: string): Promise<void> {
    const { runtime, context, publish } = this.#options;
    const conversation = await requireConversation(runtime, context, id);
    await continueConversation(conversation, context, publish);
  }

  async updateQueue(id: string, itemId: string, action: SessionQueueAction): Promise<void> {
    const { runtime, context, publish, conversationContext } = this.#options;
    const conversation = await requireConversation(runtime, context, id);
    await updateQueueCommand(runtime, context, conversation, itemId, action, {
      publish,
      conversationContext,
    });
  }

  async readCommandRows(id: ConversationId): Promise<readonly StoredCommandRow[]> {
    const { runtime, storage, context } = this.#options;
    return readSessionCommandRows(runtime, storage, context, id, this.#admittingCommands);
  }
}
