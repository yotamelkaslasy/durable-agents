import type { JsonValue } from "@earendil-works/chord/json";
import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { LiveDoc, type ConversationId } from "@earendil-works/pi-durable";
import type { CommandRowView, PermissionPresetKey } from "@durable-agents/contracts";
import { GOAL_VERDICT_ENTRY_KIND, GoalRoundDriver } from "@durable-agents/host-goal";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { Jobs } from "@durable-agents/host-jobs";
import type { PlanMode } from "@durable-agents/host-plan";
import type {
  Goal as GoalDefinition,
  GoalGateRunner,
  GoalJudge,
  GoalVerdictEntryData,
} from "@durable-agents/host-goal";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import {
  AgentIdentityMirror,
  HostConversationContext,
  RunSupervisor,
  WorkingDirectoryMirror,
  boundRoot,
  conversationId,
  writeSessionStatus,
  writeTurnTime,
  type AgentIdentityFacts,
  type HostConversationContextOptions,
  type SessionModelCatalog,
  type SessionRuntime as Runtime,
  type Skills,
} from "@durable-agents/host-session";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import { readPermission, readWorkingDirectory, type HostTools } from "@durable-agents/host-tools";
import type { RequestObservationRecorder } from "../request-timings.js";
import type { HostSettingsStore } from "../host-settings.js";
import { createViewCache, type ViewCache } from "../view/cache.js";
import { createSessionFeed, type SessionFeed } from "../view/feed.js";
import type { FeedMeasurements } from "../view/feed-measurement.js";
import { createPresentation, type Presentation } from "../view/presentation.js";
import { createPermissionNarration } from "../wire/policy.js";

/** The opened runtime: the view pipeline, run supervision and the runtime-context owner. */
export interface HostRuntime {
  readonly view: ViewCache;
  readonly presentation: Presentation;
  readonly feed: SessionFeed;
  /** The one runtime-context owner: instruction/snapshot/time admission per session. */
  readonly conversationContext: HostConversationContext;
  readonly narratePermission: (
    sessionId: string,
    previous: PermissionPresetKey,
    next: PermissionPresetKey,
  ) => Promise<void>;
  /** Schedule one goal drive after a run this host admitted settled. */
  readonly scheduleGoalDrive: (id: ConversationId) => void;
  /** Open automatic goal producers only after recovery publication. */
  readonly startProducers: () => void;
  /** Marks the host closing so a chained write refused after close is not reported. */
  readonly markClosing: () => void;
  readonly disposeGoalDriver: () => void;
  /** Stops the settlement watch that wakes a parked goal. */
  readonly disposeGoalWatch: () => void;
}

export interface HostRuntimeDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly models: Models;
  /** The host's one session model catalog: the instruction budget reads its windows. */
  readonly sessionModels: SessionModelCatalog;
  readonly decisions: InteractionBroker;
  readonly jobs: Jobs;
  readonly requestObservations: RequestObservationRecorder;
  /** The bounded recovered-input reader, late-bound by the generation opener. */
  readonly recoveredInputs?: NonNullable<
    Parameters<typeof createPresentation>[0]["recoveredInputs"]
  >;
  readonly storage: SessionJournalStorage;
  readonly plan: PlanMode;
  readonly goal: GoalDefinition;
  /** The one judge a settling goal consults; absent, rounds continue unjudged. */
  readonly goalJudge?: GoalJudge;
  /** The sandboxed gate runner a goal with a gate consults before its judge. */
  readonly goalGate?: GoalGateRunner;
  readonly hostSettings: HostSettingsStore;
  readonly hostTools: HostTools;
  readonly prompt: ReturnType<typeof createPromptRegistry>;
  readonly instructions: NonNullable<HostConversationContextOptions["instructions"]>;
  readonly directoryMirror: WorkingDirectoryMirror;
  /** The identity facts the runtime snapshot reads; the prime below fills it per session. */
  readonly identityMirror: AgentIdentityMirror;
  /** The async identity source (durable header + child descriptor) the mirror is primed from. */
  readonly readAgentIdentity: (sessionId: string) => Promise<AgentIdentityFacts | undefined>;
  /** The one skill discovery provider: the catalog context and the `skill` tool share it. */
  readonly skills: Skills;
  readonly commandRows?: readonly CommandRowView[];
  readonly feedMeasurements?: FeedMeasurements;
  /** The real data directory the view cache's workspace reads refuse to leave. */
  readonly dataDir: string;
  /** The session lifecycle's command read, late-bound: it opens after this runtime. */
  readonly readCommandRows: (id: ConversationId) => Promise<readonly { readonly value: unknown }[]>;
  readonly report: (error: unknown) => void;
  /** Keep automatic goal drives sealed until recovery has completed all barriers. */
  readonly producersEnabled?: boolean;
}

/** One verdict record as plain JSON: only strings, numbers and absent optional fields. */
function verdictData(record: GoalVerdictEntryData): JsonValue {
  return {
    goalId: record.goalId,
    revision: record.revision,
    round: record.round,
    verdict: record.verdict,
    objective: record.objective,
    ...(record.reason === undefined ? {} : { reason: record.reason }),
    ...(record.entryId === undefined ? {} : { entryId: record.entryId }),
  };
}

/**
 * Opens everything that exists only over the opened harness: the one view cache and its
 * presentation pipeline, the open feeds, the run supervisor, the goal round driver, and
 * the one runtime-context owner (plus the permission narration it feeds).
 *
 * The cache opens first because the tool surface's job hint and the run observer reach
 * it; its one late-bound read is the session lifecycle's command rows. The supervisor
 * opens after the presentation because every presented frame is its only witness of a
 * boundary-started run, and a frame cannot be observed before it exists.
 */
export async function openHostRuntime(deps: HostRuntimeDeps): Promise<HostRuntime> {
  const { runtime, context } = deps;
  let goalDriver: GoalRoundDriver | undefined;
  // Set before the first close step: a write that lands after `runtime.close` is refused,
  // and the supervisor must not report that expected refusal as a harness failure.
  let closing = false;
  let producersEnabled = deps.producersEnabled !== false;
  let supervisor: RunSupervisor | undefined;
  const sessionIdOf = (id: ConversationId): string => {
    const found = deps.storage.sessionIdFor(id);
    if (found === undefined) {
      throw new Error(`no public session id for conversation "${String(id)}"`);
    }
    return found;
  };
  /**
   * Ask the goal round driver for one drive of a settled run. The drive re-reads the
   * durable goal and waits for quiescence itself, so a redundant schedule costs one read
   * and never a second round.
   */
  function scheduleGoalDrive(id: ConversationId): void {
    const driver = goalDriver;
    if (driver === undefined || !producersEnabled || closing) return;
    void (async () => {
      const conversation = await runtime.conversation(id, context);
      if (conversation === undefined) return;
      driver.schedule(conversation);
    })().catch((error: unknown) => {
      if (closing) return;
      deps.report(error);
    });
  }
  // The host's one view cache and presentation pipeline.
  const view = createViewCache({
    runtime,
    context,
    storage: deps.storage,
    readCommandRows: (id) => deps.readCommandRows(id),
    plan: deps.plan,
    goal: deps.goal,
    defaultPermission: () => deps.hostSettings.current().general.defaultPermission,
    planWaitAlive: (id) => deps.decisions.pendingPlan(String(id)) !== undefined,
    dataDir: deps.dataDir,
    // The `@file` bounds are a settings snapshot: the index reads them once here, so a
    // settings save applies at the next host open.
    fileReferences: deps.hostSettings.current().fileReferences,
    ...(deps.commandRows === undefined ? {} : { commandRows: deps.commandRows }),
  });
  const presentation = createPresentation({
    runtime,
    context,
    cache: view,
    models: deps.models,
    decisions: deps.decisions,
    jobs: deps.jobs,
    requestObservations: deps.requestObservations,
    ...(deps.recoveredInputs === undefined ? {} : { recoveredInputs: deps.recoveredInputs }),
    sessionUuid: sessionIdOf,
    // The supervisor opens below; no frame can be observed before it does.
    onFrame: (value) => supervisor?.observe(value.conversation.id, value),
    onRunSettled: (id) => scheduleGoalDrive(id),
    flushJournal: () => deps.storage.flush(),
    report: deps.report,
  });
  const feed = createSessionFeed({
    runtime,
    context,
    storage: deps.storage,
    cache: view,
    presentation,
    ...(deps.feedMeasurements === undefined ? {} : { feedMeasurements: deps.feedMeasurements }),
  });
  // The supervisor watches `pi.live` on every presented frame and writes the run status,
  // Turn bracket and completion reminder for boundary-started runs that `submitText` never
  // waited on. It shares the run clock with the admit path, so a run this host admitted
  // is never written twice, and the admission notices keep a boundary start it is about
  // to observe from being mistaken for one the submit path finalizes.
  supervisor = new RunSupervisor({
    isHostRun: (id, inputIds) => view.isHostRun(id, inputIds),
    readRunTask: async (taskId) => {
      const task = await runtime.getTask(taskId, context);
      return task === undefined
        ? undefined
        : { ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }) };
    },
    readInput: async (submissionId) => {
      const submission = await runtime.submission(submissionId, context);
      if (submission === undefined) return undefined;
      const record = await submission.status(context);
      if (record.type !== "input") return undefined;
      return {
        status: record.status,
        ...(record.entry === undefined ? {} : { entryId: String(record.entry) }),
        ...(record.status === "unanswered" ? { reason: record.reason } : {}),
      };
    },
    readLiveDoc: async (id) => runtime.snapshot(LiveDoc, id, context),
    noteRunStarted: (id, at) => presentation.noteRunStarted(id, at),
    noteRunSettled: async (id, at) => {
      presentation.noteRunSettled(id, at);
      // The run's durability barrier: every frame this run committed is on the medium
      // before the settle resolves. A failing flush is reported by the caller, not invented.
      await deps.storage.flush();
    },
    writeStatus: async (id, status, options) => {
      await writeSessionStatus(runtime, id, status, context, options);
    },
    writeBracket: async (id, entryId, bracket) => {
      await writeTurnTime(runtime, id, entryId, bracket, context);
    },
    rememberStatus: (id) => presentation.rememberStatus(id),
    rememberUsage: (id) => presentation.rememberUsage(id),
    rememberTurnTimes: (id) => presentation.rememberTurnTimes(id),
    refreshSession: (id) => {
      presentation.refreshSession(id);
    },
    refreshSessions: () => {
      presentation.refreshSessions();
    },
    onReport: (error) => {
      // A chained write that lands after close is refused by the session, exactly as the
      // submit path's background waiter is; it is an expected shutdown race, not a failure.
      if (closing) return;
      deps.report(error);
    },
  });
  // The round driver runs on the host's background context: a goal round is host work,
  // not a reader's wait, and its failures are reported like any other host write. The
  // judge is consulted once per settle of an active goal, and its verdict is committed as
  // a log-only `da.goal-verdict` entry before the driver acts on it.
  goalDriver = new GoalRoundDriver({
    goal: deps.goal,
    context,
    // A transition or record refused after close is the expected shutdown race, not a
    // harness failure; the same rule the supervisor and the schedule path follow.
    onReport: (error) => {
      if (closing) return;
      deps.report(error);
    },
    ...(deps.goalJudge === undefined ? {} : { judge: deps.goalJudge }),
    recordVerdict: async (conversation, record) => {
      await runtime.commit(async (tx) => {
        await tx.appendEntry(conversation.id, {
          kind: GOAL_VERDICT_ENTRY_KIND,
          data: verdictData(record),
        });
      }, context);
    },
    jobs: deps.jobs,
    ...(deps.goalGate === undefined ? {} : { gate: deps.goalGate }),
  });
  // A park's second trigger: the registry's settlement. A clearing drive is normally woken
  // by the completion notice's follow-up run, so the one settlement the notice skips and a
  // run cannot cover is a model kill: the tool result is the model's delivery, yet the
  // killed job is exactly what a park may be waiting on. Only a model-kill settlement that
  // names a job the goal is parked on schedules a drive, so ordinary job lifecycle never
  // spends an auxiliary judge call.
  const disposeGoalWatch = deps.jobs.watchSettled((event) => {
    if (closing || !producersEnabled || event.killSource !== "model") return;
    void (async () => {
      const id = conversationId(event.job.sessionId);
      const view = await deps.goal.view(id, context);
      if (view?.barrier === undefined) return;
      if (!view.barrier.jobIds.includes(event.job.id)) return;
      scheduleGoalDrive(id);
    })().catch((error: unknown) => {
      if (closing) return;
      deps.report(error);
    });
  });
  // The one runtime-context owner for this host: sourced instruction/snapshot/time
  // admission over the session runtime, plus the request-fallback guard's required texts.
  const primeContexts = async (sessionId: string): Promise<void> => {
    const id = conversationId(sessionId);
    const storedPermission = await readPermission(runtime, id, context);
    deps.hostTools.permissionMirror.set(
      sessionId,
      storedPermission?.preset ?? deps.hostSettings.current().general.defaultPermission,
    );
    const storedDirectory = await readWorkingDirectory(runtime, id, context);
    const root = await boundRoot(runtime, id, context);
    if (storedDirectory !== undefined) deps.directoryMirror.set(sessionId, storedDirectory);
    else if (root !== undefined) deps.directoryMirror.set(sessionId, root);
    // The identity line renders from the mirror; a session the store no longer knows keeps
    // its last primed facts rather than losing them mid-run.
    const identity = await deps.readAgentIdentity(sessionId);
    if (identity !== undefined) deps.identityMirror.set(sessionId, identity);
  };
  const conversationContext = new HostConversationContext({
    runtime,
    context,
    prompt: deps.prompt,
    instructions: deps.instructions,
    // The instruction budget scales from the selected model's window; the catalog read is
    // the one `HostSession` validates a session write against, not a second provider read.
    windowOf: (providerId, modelId) => deps.sessionModels.model(providerId, modelId)?.contextWindow,
    skills: deps.skills,
    // The one detector the tool surface's wrap counts with: a reader admission clears the
    // same chains the loop check observes.
    loopHygiene: deps.hostTools.loopHygiene,
    onReport: deps.report,
    prime: primeContexts,
  });
  const narratePermission = createPermissionNarration({
    runtime,
    context,
    conversationContext: () => conversationContext,
    hostTools: deps.hostTools,
  });
  return {
    view,
    presentation,
    feed,
    conversationContext,
    narratePermission,
    scheduleGoalDrive,
    startProducers: () => {
      if (!closing) producersEnabled = true;
    },
    markClosing: () => {
      closing = true;
    },
    disposeGoalDriver: () => goalDriver?.dispose(),
    disposeGoalWatch,
  };
}
