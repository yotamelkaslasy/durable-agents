import type { Context } from "@earendil-works/chord/context";
import type {
  Conversation,
  ConversationId,
  ConversationView,
  Storage,
} from "@earendil-works/pi-durable";
import type { SessionView } from "@durable-agents/contracts";
import {
  boundRoot,
  requireConversation,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import { earlierPageStartId, storedCwd, tailPageStartId } from "@durable-agents/host-session-view";
import type { ViewCache } from "./cache.js";
import type { Presentation } from "./presentation.js";
import type {
  FeedAttempt,
  FeedMeasurements,
  FeedOperation,
  FeedStage,
} from "./feed-measurement.js";

// The absent/overflow arm invokes original work once and creates no attempt handle.
function stage<T>(
  attempt: FeedAttempt | undefined,
  name: FeedStage,
  run: () => Promise<T>,
): Promise<T> {
  return attempt === undefined ? run() : attempt.stage(name, run);
}
function operation<T>(
  attempt: FeedAttempt | undefined,
  name: FeedOperation,
  run: () => Promise<T>,
): Promise<T> {
  return attempt === undefined ? run() : attempt.operation(name, run);
}

export interface SessionFeedDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly storage: Pick<Storage, "scanSubmissions">;
  readonly cache: Pick<ViewCache, "rememberSubmission" | "submissionWrites">;
  readonly presentation: Presentation;
  readonly feedMeasurements?: FeedMeasurements;
}

export interface SessionFeed {
  /** One frame from the current committed state: the session page's first paint. */
  snapshot(
    conversation: Conversation,
    options?: {
      readonly repairStatus?: boolean;
      /** An internal settle reads the live receipt memo; only an open seeds from storage. */
      readonly seedSubmission?: boolean;
    },
  ): Promise<SessionView>;
  /**
   * Emits the current view, then each committed update, until the returned function
   * runs. One feed owns the readable window's start; `loadEarlier` moves it.
   */
  watchSession(id: string, listener: (view: SessionView) => void): Promise<() => void>;
  /**
   * Loads one earlier page of committed entries into the session's open-feed window
   * and re-presents it on that feed. Returns whether the window moved to an earlier
   * page; false when the session's first entry is already loaded, when the
   * 100-turn window cap answers the current start, or when no feed is open.
   */
  loadEarlier(id: string): Promise<boolean>;
}

/** Re-reads every cached view fact one frame needs before presenting. */
async function reloadPresentation(
  deps: SessionFeedDeps,
  id: ConversationId,
  cwd: string | undefined,
  seedSubmission = true,
  attempt?: FeedAttempt,
): Promise<void> {
  const { presentation, cache } = deps;
  if (seedSubmission) {
    await stage(attempt, "submission", async () => {
      const observed = cache.submissionWrites(id);
      // Input records stay admitted after settlement; Pi has no durable refused record.
      // Skip newer write/continue records without adding a scan to any warm frame or settle.
      const page = await deps.storage.scanSubmissions(
        { conversationId: id, order: "descending" },
        20,
        undefined,
        deps.context,
      );
      const input = page.items.find(
        (record) => record.type === "input" && record.requestId !== undefined,
      );
      cache.rememberSubmission(
        id,
        input?.requestId === undefined
          ? undefined
          : { requestId: input.requestId, submissionId: String(input.id) },
        observed,
      );
    });
  }
  await stage(attempt, "remember", async () => {
    await operation(attempt, "rememberGitFacts", () => presentation.rememberGitFacts(id, cwd));
    await operation(attempt, "rememberTitle", () => presentation.rememberTitle(id));
    await operation(attempt, "rememberCommands", () => presentation.rememberCommands(id));
    await operation(attempt, "rememberTodos", () => presentation.rememberTodos(id));
    await operation(attempt, "rememberPresented", () => presentation.rememberPresented(id));
    await operation(attempt, "rememberStatus", () => presentation.rememberStatus(id));
    await operation(attempt, "rememberPermission", () => presentation.rememberPermission(id));
    await operation(attempt, "rememberPlanMode", () => presentation.rememberPlanMode(id));
    await operation(attempt, "rememberGoal", () => presentation.rememberGoal(id));
    await operation(attempt, "rememberPlanReview", () => presentation.rememberPlanReview(id));
    await operation(attempt, "rememberMessageTimes", () => presentation.rememberMessageTimes(id));
    await operation(attempt, "rememberTurnTimes", () => presentation.rememberTurnTimes(id));
    await operation(attempt, "rememberRequestTimings", () =>
      presentation.rememberRequestTimings(id),
    );
    await operation(attempt, "rememberRequestOptions", () =>
      presentation.rememberRequestOptions(id),
    );
    await operation(attempt, "rememberRequestRetries", () =>
      presentation.rememberRequestRetries(id),
    );
  });
}

/** The session page's reads and its open feed. */
export function createSessionFeed(deps: SessionFeedDeps): SessionFeed {
  const { runtime, context, presentation } = deps;
  // One open feed owns the readable window's start: the tail page on open, moved
  // earlier by loadEarlier. The map is the gateway's way to reach that closure.
  const windowLoaders = new Map<string, () => boolean>();

  const snapshot: SessionFeed["snapshot"] = async (conversation, options = {}) => {
    // A one-shot load holds no feed open: the lease keeps the conversation's memo
    // through this frame and drops it after, so a load leaves no derived stages behind.
    const releaseMemo = presentation.retainFeed(conversation.id);
    try {
      await reloadPresentation(
        deps,
        conversation.id,
        await boundRoot(runtime, conversation.id, context),
        options.seedSubmission,
      );
      // Acquire after the asynchronous fact reads: pi.live must not be pinned across
      // them, or a short boundary-started run can lose its start/settle witness.
      // 1.5.0: the structural view is a watch, not a one-shot getter. A load takes one
      // revision and stops it at once, so a load leaves no listener behind.
      const watch = await conversation.watch(context);
      try {
        const view = watch.value;
        // The model's active context is `context()`: the view's entries are a window
        // over the committed log, not the transcript the model sees.
        const active = await conversation.context(context);
        await presentation.persistRequestObservations(view);
        presentation.observe(view);
        // The whole committed log, not the harness's active context: a load draws history
        // a compaction shadowed as well as the entries the model still sees.
        const committed = await presentation.readTranscript(conversation);
        // A load re-reads the working tree: a directory removed out of band marks
        // nothing dirty, and a stale empty summary would hide the failure.
        await presentation.refreshGit(conversation.id, storedCwd(view.docs["pi.agent"]), true);
        // A crash can leave a stored run status the process never settled; the view is
        // where that leftover is visible (no live run), so every load repairs it. The
        // settle path opts out: it writes the run's own end status right after this.
        if (options.repairStatus !== false) {
          await presentation.repairStatus(conversation.id, view, active.entries, committed);
        }
        return presentation.present(view, active.entries, undefined, committed);
      } finally {
        await watch.stop();
      }
    } finally {
      releaseMemo();
    }
  };

  const watchSession: SessionFeed["watchSession"] = async (id, listener) => {
    const conversation = await requireConversation(runtime, context, id);
    const attempt = deps.feedMeasurements?.start("open", id);
    let metadata = {
      highestEntryId: null as number | null,
      entries: null as number | null,
      windowTurns: null as number | null,
    };
    // The open feed owns the conversation's presentation memo; closing it drops the
    // derived stages, and the next open refolds from the committed log.
    const releaseMemo = presentation.retainFeed(conversation.id);
    try {
      await reloadPresentation(
        deps,
        conversation.id,
        await stage(attempt, "bound-root", () => boundRoot(runtime, conversation.id, context)),
        true,
        attempt,
      );
      // Keep the same acquisition barrier as a one-shot snapshot above.
      // 1.5.0: the structural view is a serialized watch. Its acquisition value is the
      // first frame; each later committed frame arrives as one `{ kind: "value" }` call.
      const watch = await stage(attempt, "watch", () => conversation.watch(context));
      const opening = watch.value;
      // The model's active context is `context()`; the view's entries are only a window
      // over the committed log, read for the newest-entry observation below.
      const openingContext = await stage(attempt, "active-context", () =>
        conversation.context(context),
      );
      await stage(attempt, "observations", () => presentation.persistRequestObservations(opening));
      // The readable window: the tail page on open, moving earlier only on request. It
      // pages the committed transcript, so the page a reader loads contains the turns and
      // the shadowed history the model's active context no longer carries.
      let committed = await stage(attempt, "transcript", () =>
        presentation.readTranscript(conversation),
      );
      metadata = {
        ...metadata,
        highestEntryId: committed.at(-1)?.id ?? null,
        entries: committed.length,
      };
      let fromEntryId = tailPageStartId(committed);
      presentation.observe(opening);
      await stage(attempt, "git-refresh", () =>
        presentation.refreshGit(conversation.id, storedCwd(opening.docs["pi.agent"]), true),
      );
      // Opening the session is the other place a crash leftover is visible: repair a
      // recorded status with no live run against the committed transcript before the
      // first frame, so neither the footer nor the rail keeps a stale Running.
      await stage(attempt, "status-repair", () =>
        presentation.repairStatus(conversation.id, opening, openingContext.entries, committed),
      );
      const presentOpening = () =>
        presentation.present(opening, openingContext.entries, fromEntryId, committed);
      const openingView =
        attempt === undefined ? presentOpening() : attempt.stageSync("presenter", presentOpening);
      metadata.windowTurns = openingView.turns?.length ?? null;
      listener(openingView);
      attempt?.finish("published", metadata);
      // A frame refreshes the command cache before it presents, so a lifecycle row
      // written between frames is not masked by a stale one. A landed write-class
      // tool result re-reads the working tree. Only the newest frame presents; an
      // earlier refresh that lost the race is dropped.
      let generation = 0;
      const emit = async (value: ConversationView) => {
        const frameAttempt = deps.feedMeasurements?.start("frame", id);
        let frameMetadata = {
          highestEntryId: null as number | null,
          entries: null as number | null,
          windowTurns: null as number | null,
        };
        try {
          const token = ++generation;
          const nextCommitted = await stage(frameAttempt, "transcript", () =>
            presentation.readTranscript(conversation),
          );
          frameMetadata = {
            ...frameMetadata,
            highestEntryId: nextCommitted.at(-1)?.id ?? null,
            entries: nextCommitted.length,
          };
          const nextActive = await stage(frameAttempt, "active-context", () =>
            conversation.context(context),
          );
          await stage(frameAttempt, "remember", async () => {
            await operation(frameAttempt, "rememberCommands", () =>
              presentation.rememberCommands(conversation.id),
            );
            await operation(frameAttempt, "rememberTodos", () =>
              presentation.rememberTodos(conversation.id),
            );
            await operation(frameAttempt, "rememberPresented", () =>
              presentation.rememberPresented(conversation.id),
            );
            await operation(frameAttempt, "rememberStatus", () =>
              presentation.rememberStatus(conversation.id),
            );
            await operation(frameAttempt, "rememberPlanReview", () =>
              presentation.rememberPlanReview(conversation.id),
            );
            await operation(frameAttempt, "rememberGoal", () =>
              presentation.rememberGoal(conversation.id),
            );
            await operation(frameAttempt, "rememberMessageTimes", () =>
              presentation.rememberMessageTimes(conversation.id),
            );
            await operation(frameAttempt, "rememberTurnTimes", () =>
              presentation.rememberTurnTimes(conversation.id),
            );
            await operation(frameAttempt, "rememberRequestTimings", () =>
              presentation.rememberRequestTimings(conversation.id),
            );
            await operation(frameAttempt, "rememberRequestRetries", () =>
              presentation.rememberRequestRetries(conversation.id),
            );
          });
          await stage(frameAttempt, "observations", () =>
            presentation.persistRequestObservations(value),
          );
          presentation.observe(value);
          await stage(frameAttempt, "git-facts", () =>
            presentation.rememberGitFacts(conversation.id, storedCwd(value.docs["pi.agent"])),
          );
          await stage(frameAttempt, "git-refresh", () =>
            presentation.refreshGit(conversation.id, storedCwd(value.docs["pi.agent"])),
          );
          await stage(frameAttempt, "status-repair", () =>
            presentation.repairStatus(conversation.id, value, nextActive.entries, nextCommitted),
          );
          if (token !== generation) {
            frameAttempt?.finish("superseded", frameMetadata);
            return;
          }
          committed = nextCommitted;
          const presentFrame = () =>
            presentation.present(value, nextActive.entries, fromEntryId, committed);
          const frameView =
            frameAttempt === undefined
              ? presentFrame()
              : frameAttempt.stageSync("presenter", presentFrame);
          frameMetadata.windowTurns = frameView.turns?.length ?? null;
          listener(frameView);
          frameAttempt?.finish("published", frameMetadata);
        } catch (error) {
          frameAttempt?.finish("aborted", frameMetadata);
          throw error;
        }
      };
      watch.start(async (call) => {
        // A recovering `failed` call never comes from Durable, whose failures end the
        // watch; the terminal end is observed on `watch.closed`.
        if (call.kind !== "value") return;
        try {
          await emit(call.value);
        } catch {
          // A frame's refresh reads are best-effort; the next committed frame retries them.
        }
      });
      // A workspace rebind writes a document the view mount does not carry, so it
      // publishes no frame; the host asks this feed to re-present instead.
      const releaseRefresh = presentation.registerRefresh(conversation.id, () => {
        const refreshAttempt = deps.feedMeasurements?.start("refresh", id);
        const refreshMetadata = {
          highestEntryId: null as number | null,
          entries: null as number | null,
          windowTurns: null as number | null,
        };
        try {
          const current = watch.value;
          presentation.observe(current);
          void stage(refreshAttempt, "git-facts", () =>
            presentation.rememberGitFacts(conversation.id, storedCwd(current.docs["pi.agent"])),
          )
            .then(async () => {
              await stage(refreshAttempt, "git-refresh", () =>
                presentation.refreshGit(conversation.id, storedCwd(current.docs["pi.agent"])),
              );
              const rebindContext = await stage(refreshAttempt, "active-context", () =>
                conversation.context(context),
              );
              committed = await stage(refreshAttempt, "transcript", () =>
                presentation.readTranscript(conversation),
              );
              refreshMetadata.highestEntryId = committed.at(-1)?.id ?? null;
              refreshMetadata.entries = committed.length;
              const presentRefresh = () =>
                presentation.present(current, rebindContext.entries, fromEntryId, committed);
              const refreshView =
                refreshAttempt === undefined
                  ? presentRefresh()
                  : refreshAttempt.stageSync("presenter", presentRefresh);
              refreshMetadata.windowTurns = refreshView.turns?.length ?? null;
              listener(refreshView);
              refreshAttempt?.finish("published", refreshMetadata);
            })
            .catch(() => {
              refreshAttempt?.finish("aborted", refreshMetadata);
            });
        } catch (error) {
          // Preserve a synchronous refresh failure while accounting for the attempt.
          refreshAttempt?.finish("aborted", refreshMetadata);
          throw error;
        }
      });
      // This feed owns its window: the gateway's loadEarlier reaches it through the
      // map. The page never sends a cursor; the host pages from its own committed log.
      const loadEarlier = (): boolean => {
        const next = earlierPageStartId(committed, fromEntryId);
        if (next === undefined) {
          // No earlier page starts on a turn boundary: the remaining prefix is now the
          // whole window (the reader's last reach before the session's first entry).
          if (fromEntryId === undefined) return false;
          fromEntryId = undefined;
          presentation.refreshSession(conversation.id);
          return false;
        }
        // The 100-turn cap answers the current start: the window already holds its limit,
        // so moving to the same id would re-present nothing and must not report a page.
        if (next === fromEntryId) return false;
        fromEntryId = next;
        presentation.refreshSession(conversation.id);
        return true;
      };
      const windowKey = String(conversation.id);
      windowLoaders.set(windowKey, loadEarlier);
      return () => {
        if (windowLoaders.get(windowKey) === loadEarlier) windowLoaders.delete(windowKey);
        releaseRefresh();
        // The feed's disposer ends the watch; a stopped watch keeps only its last value.
        void watch.stop();
        releaseMemo();
      };
    } catch (error) {
      attempt?.finish("aborted", metadata);
      releaseMemo();
      throw error;
    }
  };

  const loadEarlier: SessionFeed["loadEarlier"] = async (id) => {
    await requireConversation(runtime, context, id);
    const load = windowLoaders.get(id);
    return load === undefined ? false : load();
  };

  return { snapshot, watchSession, loadEarlier };
}
