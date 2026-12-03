import type { Context } from "@earendil-works/chord/context";
import type { createRegistry } from "@earendil-works/pi-durable";
import type { SessionReferenceSettings } from "@durable-agents/contracts";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import type { Goal } from "@durable-agents/host-goal";
import type { PlanMode } from "@durable-agents/host-plan";
import type { Skills } from "@durable-agents/host-skills";
import { createRequiredContextGuardExtension } from "@durable-agents/host-system-prompt";
import {
  conversationId,
  HostSession,
  type HostConversationContext,
  type ReferenceSpill,
  type SessionIdentity,
  type SessionModelCatalog,
  type SessionRuntime as Runtime,
  type SessionSummarySource,
  type TitleGenerator,
} from "@durable-agents/host-session";
import type { HostWorkspaceRegistry } from "@durable-agents/host-workspace";
import { RequestRetryRecorder } from "../request-retries.js";
import type { SessionFeed } from "../view/feed.js";
import type { Presentation } from "../view/presentation.js";

export interface SessionLifecycleDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly storage: SessionJournalStorage;
  /** The host's one model catalog (`openHost` constructs it over the raw collection). */
  readonly catalog: SessionModelCatalog;
  readonly providerId: string;
  readonly defaultModelId: () => string;
  readonly identity: SessionIdentity;
  readonly registry: ReturnType<typeof createRegistry>;
  /** The view cache's per-conversation list memo; the rail page reads it row by row. */
  readonly summarySource: SessionSummarySource;
  readonly plan: PlanMode;
  readonly goal: Goal;
  readonly workspace: HostWorkspaceRegistry;
  readonly skills: Skills;
  readonly conversationContext: HostConversationContext;
  readonly presentation: Presentation;
  readonly feed: SessionFeed;
  readonly report: (error: unknown) => void;
  /** The injected auxiliary title call; the app builds the real one over its raw models. */
  readonly titleGenerator: TitleGenerator;
  /** The live `settings.general.providerTitles`, read at each first prompt. */
  readonly providerTitles: () => boolean;
  /**
   * The host's artifact store narrowed to one text save, for a truncated `@session:`
   * preview's full snapshot. Absent leaves the omission notice's `storage-not-configured`
   * answer; the running composition root always supplies it over the tool surface's store.
   */
  readonly referenceSpill?: ReferenceSpill | undefined;
  /** The validated `settings.sessionReferences` snapshot, read once at host open. */
  readonly sessionReferences: SessionReferenceSettings;
  /** Recovery installs and reconciles extensions while Pi scheduling remains paused. */
  readonly resumeScheduling?: boolean;
}

/**
 * Opens the session lifecycle over the host's one harness, installs the three
 * request-preparation extensions in their served order, migrates any surviving
 * removed-mock session, reconciles plan mode against the durable documents, and only
 * then resumes scheduling. A resumed run issues its first request inside `resume()`,
 * so every fact that request reads must be repaired before that line.
 */
export async function openSessionLifecycle(deps: SessionLifecycleDeps): Promise<HostSession> {
  const {
    runtime,
    context,
    storage,
    catalog,
    providerId,
    defaultModelId,
    identity,
    registry,
    summarySource,
    plan,
    goal,
    workspace,
    skills,
    conversationContext,
    presentation,
    feed,
    report,
    titleGenerator,
    providerTitles,
    referenceSpill,
    sessionReferences,
  } = deps;
  // The session lifecycle over this host's one harness. It owns the session documents
  // and the submit/settle path; the caches stay the view cache's, and every write it
  // makes is reported back through `presentation`. Archive truth is the registry's.
  const sessions = new HostSession({
    runtime,
    storage,
    context,
    catalog,
    providerId,
    defaultModelId,
    identity,
    archive: {
      isArchived: (sessionId) => workspace.view().archivedSessionIds.includes(sessionId),
    },
    // The list's per-conversation memo lives in the view cache: a page reads the rows it
    // has already read once, and the write paths above it keep title, status and the
    // ledger total current.
    summarySource,
    // The store owns the tombstone ledger and the derived FTS index; this package says
    // which sessions and which query, never how the files or the index are kept.
    admin: {
      deleteSessions: (sessionIds) => storage.deleteSessions(sessionIds),
      searchEntries: (query, limit) => storage.searchEntries(query, limit),
    },
    // A branch inherits the parent's documents with their fork policy. The goal is the
    // one document that must not follow a branch: the copy would name an objective the
    // branch never adopted. Plan mode is the parent's mode projection (the child's own
    // document is already copied), so reconcile it in this process before first paint.
    onForked: async (conversation) => {
      await plan.reconcile(conversation, context);
      const goalView = await goal.view(conversation.id, context);
      if (goalView !== undefined) {
        await goal.clear(
          conversation.id,
          { id: goalView.id, revision: goalView.revision },
          context,
        );
      }
    },
    // The same Skills instance the prompt section and the loader use: present enables
    // the durable /name submit injection; absent leaves the submit path unchanged.
    skills,
    conversationContext,
    // One auxiliary title request per fresh top-level session when the live setting is
    // on; the generator is the composition root's, so this package imports no model SDK.
    titleGenerator,
    providerTitlesEnabled: providerTitles,
    ...(referenceSpill === undefined ? {} : { referenceSpill }),
    sessionReferences,
    publish: presentation,
    // Finalization owns the run status and keeps the receipt already observed at admission;
    // it is not a page open and must not replace that memo with a bounded cold seed.
    viewReader: (target) => feed.snapshot(target, { repairStatus: false, seedSubmission: false }),
    // The session-reference snapshot is optional context: a failed preparation is
    // reported through the host's one failure channel, never thrown into the request.
    onReport: report,
  });
  // The required-context request fallback is installed before scheduling: a run resumed by
  // the previous process sends its first request before any submit re-ensures the durable
  // context, so this guard is the only protection against a mid-run compaction that removed
  // it. Its port keys by the INTERNAL pi conversation id string (the same id space the
  // prompt carrier assembles with) and reads cached/derived texts, never a commit.
  registry.install(
    createRequiredContextGuardExtension({
      requiredUserMessages: (sessionId) => conversationContext.requiredUserMessages(sessionId),
    }),
  );
  // A run resumed at its `request` checkpoint has no `prepare` pass to re-run, and the
  // plan policy is a prompt section rendered from the mode projection, so there is no
  // per-attempt request patch to install: the open-time reconcile below primes the
  // projection before `resume()` issues that first request.
  // The referenced-session snapshot (B9b) is committed and injected at request
  // preparation like the clock reading, but installed BEFORE it: the served order is
  // claimed user message, referenced-sessions snapshot, then the clock reading (last).
  registry.install(sessions.sessionReferenceExtension());
  // The clock reading is a generation request-preparation extension (B6b): each attempt
  // derives the upstream-shaped reading, commits it as a durable sourced entry, and injects it
  // after the attempt's messages. Installed after the guard and the snapshot so it is
  // the last message.
  registry.install(conversationContext.timeContextExtension());
  // A blocking compaction that cannot complete its summary route fails the run; this
  // extension supplies the deterministic checkpoint at the seam that runs before the
  // summarizer, so the run continues on the committed summary instead of `model_error`.
  // Installed beside the time-context extension: both are host-owned context producers.
  registry.install(conversationContext.compactionFallbackExtension());
  // The transient-retry record (T1): Pi's own generation hooks write one durable record
  // per retry Pi schedules, before its backoff wait, and mark the retry started before
  // its attempt. This host adds no retry loop: the policy Pi executes is configured in
  // `settingsHarnessOptions`.
  const retries = new RequestRetryRecorder({
    runtime,
    storage,
    context,
    publish: presentation,
    onReport: report,
  });
  registry.install(retries.extension());
  // Plan mode's durable document is the only state, and the `plan-policy` section reads the
  // provider's sync projection. A resumed run issues its first post-restart request inside
  // `harness.resume()`, so prime every known conversation's projection here first; the same
  // pass clears the one bounded legacy residue an older host wrote (the retired instruction
  // text and the stale plan-tool offer filter), so a session upgraded from that host is
  // already renderable. A clean conversation is not written to, so a reopen adds no commit.
  for (const header of storage.sessionHeaders()) {
    const id = conversationId(header.conversation);
    const found = await runtime.conversation(id, context);
    if (found === undefined) continue;
    await plan.reconcile(found, context);
  }
  if (deps.resumeScheduling !== false) runtime.resume();
  return sessions;
}
