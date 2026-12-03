import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { HostFailure } from "@durable-agents/contracts";
import {
  RecoveredInputs,
  readStorageRecoveryCheckpointAdmission,
} from "@durable-agents/host-session";
import { createRegistry, type ConversationId } from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import {
  acquireDataDirLock,
  DATA_DIR_LOCK_FILE_NAME,
  openSessionStorage,
  prepareDataDirectory,
  sessionStorageConfig,
  type DataDirLock,
  type SessionJournalStorage,
  type StorageTrustSnapshot,
  SessionJournalRecoveryError,
  SessionJournalSyncError,
  SessionJournalAppendError,
} from "@durable-agents/host-storage";
import { Decisions } from "@durable-agents/host-interaction";
import { GoalProvider } from "@durable-agents/host-goal";
import { PlanModeProvider } from "@durable-agents/host-plan";
import { ScheduleOperationQueue, ScheduleProvider } from "@durable-agents/host-schedule";
import {
  DEFAULT_INSTRUCTIONS_CONFIG,
  HostConversationContext,
  UnknownSessionError,
  conversationId,
  type SessionIdentity,
  type SessionIdentityFacts,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import { JobRegistry } from "@durable-agents/host-jobs";
import { readSubagentState } from "@durable-agents/host-subagent";
import { sessionMutationPermission } from "@durable-agents/host-tools";
import { createSessionCheckout } from "./open/session-checkout.js";
import { waitForDecision } from "./decision-wait.js";
import { createAgentIdentityReader } from "./agent-identity.js";
import { registerSubagentDelegationContext } from "./host-prompt.js";
import { instrumentModels, RequestObservationRecorder } from "./request-timings.js";
import { createGoalJudge } from "./goal-judge.js";
import { createTitleGenerator } from "./title-generation.js";
import { CreationQueue } from "./open/creation-queue.js";
import { openHostConfiguration } from "./open/settings.js";
import { resolveFirstUse } from "./open/first-use.js";
import { openHarness } from "./open/harness.js";
import { openWorkspaceRegistry } from "./open/workspace.js";
import { openToolStack } from "./open/tools.js";
import { openRootSession } from "./open/root.js";
import { openSessionLifecycle } from "./open/sessions.js";
import { openSchedule, prepareSchedule } from "./open/schedule.js";
import { createWorkspaceSessionFactory } from "./open/session-creation.js";
import { createSessionModelCatalog } from "./open/model-catalog.js";
import { openHostRuntime } from "./open/runtime.js";
import { createGoalGateRunner } from "./goal-gate.js";
import { openToolSurface } from "./open/tool-surface.js";
import { openTerminals } from "./open/terminals.js";
import { createJobJournal } from "./job-lifecycle.js";
import { createSubagentDelegation } from "./open/subagents.js";
import { closeHostGeneration, createHostClose, type HostCloseDeps } from "./open/close.js";
import { runPausedRecovery, HostRecoveryDrainError } from "./open/recovery.js";
import type { Generation } from "./runtime-controller.js";
import type { GenerationTeardownReport } from "./host-contract.js";
import {
  createRefreshCoalescer,
  DEFAULT_ROSTER_REFRESH_WINDOW_MS,
} from "./view/refresh-coalescer.js";
import { createHostSurface } from "./wire/surface.js";
import { instructionRootsFor, reportHarnessFailure } from "./host-support.js";
import { openBackendTelemetry, type BackendTelemetry } from "./telemetry.js";

import type { Host, OpenHostOptions } from "./host-contract.js";

export type { Host, OpenHostOptions } from "./host-contract.js";

/** A generation borrows the process claim; only its controller may release it. */
export interface HostGeneration extends Generation {
  readonly host: Host;
  readonly trustedSnapshot: () => StorageTrustSnapshot;
}
export type HostGenerationOpenResult =
  | { readonly kind: "opened"; readonly handle: HostGeneration }
  | {
      readonly kind: "failed";
      readonly failure: HostFailure;
      readonly teardown: GenerationTeardownReport;
      readonly trustedSnapshot?: StorageTrustSnapshot;
      readonly restartRequired?: boolean;
      readonly pendingCleanup?: Promise<GenerationTeardownReport>;
    };

class ActiveRecoveryCheckpoint extends Error {
  constructor() {
    super("A storage recovery checkpoint is active");
  }
}
class HostGenerationOpenCleanupError extends Error {
  constructor(
    readonly original: unknown,
    readonly cleanup: Promise<GenerationTeardownReport>,
  ) {
    super("Generation open failed after resource acquisition");
  }
}

function publicFile(value: string): string {
  // Paths can contain terminal escapes and control characters. Health publishes only
  // the bounded file identity, never an OS error message or its environment-bearing cause.
  const chars = Array.from(value);
  let cleaned = "";
  for (let i = 0; i < chars.length; i++) {
    const code = chars[i]!.codePointAt(0)!;
    if (code === 27) {
      const introducer = chars[i + 1];
      if (introducer === "[" || introducer === "]") {
        i++;
        while (i + 1 < chars.length) {
          i++;
          const next = chars[i]!.codePointAt(0)!;
          if (introducer === "[" && next >= 64 && next <= 126) break;
          if (introducer === "]" && (next === 7 || (next === 27 && chars[i + 1] === "\\"))) {
            if (next === 27) i++;
            break;
          }
        }
      }
      continue;
    }
    if (code < 32 || (code >= 127 && code <= 159)) continue;
    if (cleaned.length + chars[i]!.length > 4096) break;
    cleaned += chars[i];
  }
  return cleaned === "" ? "journal.file" : cleaned;
}

function uncleanFailure(canonicalRoot: string): HostFailure {
  return {
    code: "HOST_UNCLEAN_SHUTDOWN",
    file: publicFile(join(canonicalRoot, DATA_DIR_LOCK_FILE_NAME)),
    diagnostic: "The previous runtime ended before recovery completed.",
  };
}

export function storageFailure(error: unknown): HostFailure | undefined {
  // Pi's failed Session wraps the Storage rejection in a SessionFailed cause. Only
  // inspect the bounded typed cause chain from a fatal Harness end or prompt failure;
  // an arbitrary contained onReport is never promoted into storage health.
  const seen = new Set<unknown>();
  for (let depth = 0; depth < 8 && error instanceof Error && !seen.has(error); depth++) {
    seen.add(error);
    if (error instanceof SessionJournalRecoveryError)
      return {
        code: "SESSION_JOURNAL_RECOVERY_FAILED",
        file: publicFile(error.file),
        phase: error.phase,
        diagnostic: "Session journal restoration could not be proven.",
      };
    if (error instanceof SessionJournalSyncError)
      return {
        code: "SESSION_JOURNAL_SYNC_FAILED",
        file: publicFile(error.file),
        diagnostic: "Session journal sync failed.",
      };
    if (error instanceof SessionJournalAppendError)
      return {
        code: "SESSION_JOURNAL_APPEND_FAILED",
        file: publicFile(error.file),
        attempts: error.attempts,
        diagnostic: `Session journal append failed after ${error.attempts} attempt(s).`,
      };
    error = error.cause;
  }
  return undefined;
}

/** Reject an active checkpoint in the read-only admission pass, before migrations or writes. */
async function openAdmittedStorage(
  options: OpenHostOptions,
  context: Context,
  previousFailure?: HostFailure,
  trustedSnapshot?: StorageTrustSnapshot,
): Promise<SessionJournalStorage> {
  return openSessionStorage(
    sessionStorageConfig(options.dataDir, process.env, options.sessionStorage),
    context,
    {
      mode: previousFailure === undefined ? "normal" : "recovery",
      ...(trustedSnapshot === undefined ? {} : { trustedSnapshot }),
      beforeMutations: async (read) => {
        const checkpoint = await readStorageRecoveryCheckpointAdmission(read, context);
        if (checkpoint.active !== null && previousFailure === undefined)
          throw new ActiveRecoveryCheckpoint();
      },
    },
  );
}

/** Healthy convenience opener. An unclean claim is not silently resumed. */
export async function openHost(options: OpenHostOptions): Promise<Host> {
  const context = BACKGROUND_CONTEXT;
  // The store holds every transcript, including whatever a tool printed; keep the
  // directory private to this user even when it already existed with a wider mode.
  const dataDirReal = await prepareDataDirectory(options.dataDir);
  // One process owns one session store and the package ships no cross-process lock.
  // A second backend would otherwise reconcile and resume this backend's live tasks
  // against the same files before its port bind fails. This is the only caller of
  // acquireDataDirLock.
  const lock = await acquireDataDirLock(options.dataDir);
  let telemetry: BackendTelemetry | undefined;
  let storageOpened = false;
  try {
    if (lock.reclaimedDeadOwner) throw new ActiveRecoveryCheckpoint();
    const storage = await openAdmittedStorage(options, context);
    storageOpened = true;
    telemetry = await openBackendTelemetry(
      options.dataDir,
      options.telemetry ?? {
        durable: false,
        ai: false,
      },
    );
    // The store is one upstream-shaped sessions root under the data directory; the config
    // seam carries the root, the physical encoding and the listing parallelism.
    // One unreadable journal refuses its session, not the host. Name every refusal in the
    // host's one failure channel so the file at fault is discoverable outside the page,
    // which receives only the refusal kind.
    for (const refusal of storage.refusals()) {
      (options.onReport ?? reportHarnessFailure)(
        new Error(
          `session "${refusal.sessionId}" was refused (${refusal.kind}): ${refusal.message}`,
        ),
      );
    }
    return await openLockedHost(options, context, lock, dataDirReal, storage, telemetry);
  } catch (error) {
    let cleanupError: unknown;
    try {
      await telemetry?.close();
    } catch (closeError) {
      cleanupError = closeError;
    }
    // No caller can release a lock this open never returned, and a release failure
    // must not hide the error the open actually failed with.
    await lock
      .release(
        error instanceof ActiveRecoveryCheckpoint || storageOpened ? "preserve-unclean" : "clean",
      )
      .catch(() => {});
    if (cleanupError !== undefined) {
      throw new AggregateError([error, cleanupError], "host open and telemetry cleanup failed");
    }
    if (error instanceof ActiveRecoveryCheckpoint)
      throw Object.assign(new Error(error.message), uncleanFailure(dataDirReal));
    throw error;
  }
}

const generationResources = [
  "gateway-feeds",
  "invocations",
  "goal-driver",
  "goal-watch",
  "job-notices",
  "job-roster",
  "title-requests",
  "schedule",
  "subagents",
  "terminals",
  "tools",
  "job-journal",
  "lsp",
  "presentation",
  "view",
  "harness",
  "temporary-paths",
  "telemetry",
] as const;
function unopenedGenerationReport(
  generation: string,
  failure: HostFailure,
): GenerationTeardownReport {
  return {
    generation,
    kind: "complete",
    resources: generationResources.map((resource) => ({
      resource,
      kind: "not-acquired" as const,
    })),
    pendingInvocationIds: [],
    originalFailure: failure,
  };
}
function partialReport(generation: string, failure: HostFailure): GenerationTeardownReport {
  return {
    generation,
    kind: "incomplete",
    resources: generationResources.map((resource) => ({
      resource,
      kind: "pending" as const,
    })),
    pendingInvocationIds: [],
    originalFailure: failure,
  };
}

/** Open one controller-owned generation without ever releasing its borrowed claim. */
export async function openHostGeneration(
  options: OpenHostOptions,
  claim: DataDirLock,
  generation: string,
  previousFailure?: HostFailure,
  trustedSnapshot?: StorageTrustSnapshot,
  fromGeneration?: string,
): Promise<HostGenerationOpenResult> {
  const context = BACKGROUND_CONTEXT;
  const claimedRoot = await realpath(options.dataDir).catch(() => undefined);
  if (claimedRoot !== claim.canonicalRoot)
    throw Object.assign(new Error("Data directory claim does not match the canonical root."), {
      code: "DATA_DIR_LOCK_ROOT_MISMATCH" as const,
      file: join(claim.canonicalRoot, DATA_DIR_LOCK_FILE_NAME),
    });
  const dataDirReal = await prepareDataDirectory(options.dataDir);
  if (claim.reclaimedDeadOwner && previousFailure === undefined) {
    const failure = uncleanFailure(claim.canonicalRoot);
    return { kind: "failed", failure, teardown: unopenedGenerationReport(generation, failure) };
  }
  let storage: SessionJournalStorage;
  try {
    storage = await openAdmittedStorage(options, context, previousFailure, trustedSnapshot);
  } catch (error) {
    const failure =
      error instanceof ActiveRecoveryCheckpoint
        ? uncleanFailure(claim.canonicalRoot)
        : storageFailure(error);
    if (failure === undefined && previousFailure === undefined) throw error;
    const recorded = failure ?? {
      code: "HOST_RECOVERY_OPEN_FAILED" as const,
      field: "runtime.open",
      phase: "open" as const,
      diagnostic: "Recovery storage admission failed.",
    };
    return {
      kind: "failed",
      failure: recorded,
      teardown: unopenedGenerationReport(generation, recorded),
    };
  }
  let telemetry: BackendTelemetry | undefined;
  try {
    telemetry = await openBackendTelemetry(
      options.dataDir,
      options.telemetry ?? { durable: false, ai: false },
    );
    const opened = await openLockedHost(
      options,
      context,
      undefined,
      dataDirReal,
      storage,
      telemetry,
      {
        generation,
        recovering: previousFailure !== undefined,
        ...(fromGeneration === undefined ? {} : { fromGeneration }),
      },
    );
    return {
      kind: "opened",
      handle: {
        generation,
        host: opened.host,
        ended: opened.ended,
        seal: opened.seal,
        close: opened.close,
        trustedSnapshot: () => storage.trustedSnapshot(),
      },
    };
  } catch (error) {
    const cause = error instanceof HostGenerationOpenCleanupError ? error.original : error;
    const failure =
      storageFailure(cause) ??
      (cause instanceof HostRecoveryDrainError
        ? {
            code: "HOST_RECOVERY_DRAIN_FAILED" as const,
            field: cause.phase,
            phase: "stopping" as const,
            diagnostic: "Paused recovery could not drain safely.",
          }
        : {
            code: "HOST_RECOVERY_OPEN_FAILED" as const,
            field: "runtime.open",
            phase: "open" as const,
            diagnostic: "Runtime generation could not open.",
          });
    const initialConfigurationFailure =
      previousFailure === undefined &&
      storageFailure(cause) === undefined &&
      !(cause instanceof HostRecoveryDrainError);
    if (error instanceof HostGenerationOpenCleanupError) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 30_000);
      });
      const teardown = await Promise.race([error.cleanup, timeout]);
      if (timer !== undefined) clearTimeout(timer);
      // Do not throw an initial configuration error while teardown still runs:
      // only a complete report proves it safe to leave this process without an owner.
      if (initialConfigurationFailure && teardown?.kind === "complete") throw cause;
      return {
        kind: "failed",
        failure,
        teardown:
          teardown === undefined
            ? partialReport(generation, failure)
            : { ...teardown, originalFailure: failure },
        trustedSnapshot: storage.trustedSnapshot(),
        ...(teardown === undefined ? { pendingCleanup: error.cleanup } : {}),
        ...(cause instanceof HostRecoveryDrainError
          ? { restartRequired: cause.restartRequired || teardown === undefined }
          : {}),
      };
    }
    await telemetry?.close().catch(() => undefined);
    if (initialConfigurationFailure) throw cause;
    // A failure before closeDeps exists has no proof about which resources opened.
    // Keep the claim fenced and never manufacture a complete teardown report.
    return {
      kind: "failed",
      failure,
      teardown: partialReport(generation, failure),
      trustedSnapshot: storage.trustedSnapshot(),
    };
  }
}

/** The open itself, over a data-directory lock and the session store it guards. */
interface ComposedGeneration {
  readonly host: Host;
  readonly ended: Promise<HostFailure | undefined>;
  readonly seal: () => void;
  readonly close: () => Promise<GenerationTeardownReport>;
}
function openLockedHost(
  options: OpenHostOptions,
  context: Context,
  lock: DataDirLock,
  dataDirReal: string,
  storage: SessionJournalStorage,
  telemetry: BackendTelemetry,
): Promise<Host>;
function openLockedHost(
  options: OpenHostOptions,
  context: Context,
  lock: undefined,
  dataDirReal: string,
  storage: SessionJournalStorage,
  telemetry: BackendTelemetry,
  generationMode: {
    readonly generation: string;
    readonly recovering: boolean;
    readonly fromGeneration?: string;
  },
): Promise<ComposedGeneration>;
async function openLockedHost(
  options: OpenHostOptions,
  context: Context,
  lock: DataDirLock | undefined,
  dataDirReal: string,
  storage: SessionJournalStorage,
  telemetry: BackendTelemetry,
  generationMode?: {
    readonly generation: string;
    readonly recovering: boolean;
    readonly fromGeneration?: string;
  },
): Promise<Host | ComposedGeneration> {
  // Every host write path reports through this one channel; tests capture it.
  const report = options.onReport ?? reportHarnessFailure;
  const { hostSettings, sandboxProvider, sandboxDefaultMode, app } = await openHostConfiguration({
    options,
    dataDirReal,
    report,
  });
  // The terminal capability: one owner-scoped PTY service, its local node-pty backend
  // (Linux/macOS) started under the same sandbox seam the shell tools use, and the
  // mode fence the Settings write consults. The service is composed before the tool
  // surface, which installs the six `terminal_*` tools over it only when a backend is
  // registered (on other platforms the surface advertises none). Host close disposes it.
  const terminals = openTerminals({
    sandboxProvider,
    sandboxDefaultMode,
    // Standing extra roots are a live settings fact: a terminal spawned after a save
    // sees the new list, like the mode itself.
    sandboxAdditionalWritableRoots: () => hostSettings.current().sandbox.additionalWritableRoots,
    // The live section: the backend resolves the scrollback and send bound at each spawn.
    terminalSettings: () => hostSettings.current().terminal,
  });
  // The waiting decisions are process-owned: a pending approval belongs to a live submit
  // call or tool task, whose invocation waits and cleans up. The broker's
  // Definition is `InteractionBroker`; this is its one provider per host process.
  const decisions = new Decisions();
  // Plan mode's durable state is owned by @durable-agents/host-plan. The tool registry
  // (and its plan-mode gate) is built before the harness exists, so the provider is
  // constructed here and bound after `Harness.open`; the gate receives this interface,
  // never the whole `Host`.
  const plan = new PlanModeProvider();
  // The goal's durable state is owned by @durable-agents/host-goal, constructed here for the
  // same reason: the tool registry needs it before the harness exists. The round driver is
  // created once the harness is bound (it needs the host's background context).
  const goal = new GoalProvider();
  // The scheduler's durable state is owned by @durable-agents/host-schedule, constructed here
  // for the same reason. Its document loads before resume; the timer starts only after
  // lifecycle and delegation ports bind, on the same operation lane as workspace mutations.
  const operations = new ScheduleOperationQueue();
  const enqueueMutation = <T>(run: () => Promise<T>): Promise<T> => operations.run(run);
  const schedule = new ScheduleProvider({
    report,
    operations,
    ...(options.scheduleClock === undefined ? {} : { now: options.scheduleClock.now }),
  });
  const {
    firstUsePath,
    rootCwd,
    resolve: resolveFirstUseWorkspace,
  } = await resolveFirstUse(
    options,
    storage.sessionHeaders().length === 0 && storage.refusals().length === 0,
  );
  // The creation-context fallback for an ownerless top-level conversation the host did
  // not queue itself; once the registry opens it points at the first registered row.
  let defaultCwd = rootCwd;
  // The creation context the store consumes. The store mints each session's UUID in
  // the harness's `conversationCreated` hook, which runs inside the creating commit
  // before that commit reaches storage. The hook needs the workspace, so the host
  // queues one entry per ownerless top-level creation: the root at open, then each
  // serialized `createSession`.
  const creations = new CreationQueue();
  // The session lifecycle's narrow view of the store's durable identity map: the UUID
  // for a conversation, and the header facts the list projects (createdAt/parent/origin).
  const sessionIdentity: SessionIdentity = {
    sessionIdFor: (id) => storage.sessionIdFor(id),
    facts: () =>
      storage.sessionHeaders().map((header): SessionIdentityFacts => ({
        sessionId: header.id,
        conversationId: header.conversation,
        createdAt: header.createdAt,
        ...(header.parentSession === undefined ? {} : { parentId: header.parentSession }),
        ...(header.origin === undefined ? {} : { origin: header.origin }),
        ...(header.delegationDepth === undefined
          ? {}
          : { delegationDepth: header.delegationDepth }),
      })),
    // A refused journal has no conversation: its row names the session and states why it
    // cannot be opened, and every served session keeps working around it.
    refusals: () =>
      storage.refusals().map((refusal) => ({
        sessionId: refusal.sessionId,
        kind: refusal.kind,
        ...(refusal.createdAt === undefined ? {} : { createdAt: refusal.createdAt }),
      })),
  };
  const { models, providerId } = options.runtime;
  // The host's one model catalog over the raw collection. The session lifecycle validates
  // writes against it and the runtime-context owner scales the instruction budget with the
  // selected model's window; both receive this same instance.
  const sessionModels = createSessionModelCatalog(models);
  // New sessions and the root read the settings document at creation, so a Settings
  // default-model change reaches the next session without reopening the harness.
  const defaultModelId = (): string => hostSettings.current().general.defaultModel;
  // The request-observation producer: the wrapper observes the streams the harness asks
  // this same collection for, and the presentation path drains the observations to
  // `da.request-timings` and `da.request-options` once their assistant messages commit.
  const requestObservations = new RequestObservationRecorder();
  const harnessModels = instrumentModels(models, requestObservations);
  // A decision request changes no document the view mounts, so the broker asks the host
  // to re-present the current state after the tool's own status/plan write.
  decisions.bind(async (sessionId) => {
    const id = conversationId(sessionId);
    await presentation.rememberStatus(id);
    await presentation.rememberPlanReview(id);
    presentation.refreshSession(id);
    presentation.refreshSessions();
  });

  const registry = createRegistry();
  registry.install(createCodingTools());
  // Files the execution environment created outside the workspace (spill directories
  // and temp helpers). They are not durable state: shutdown removes them.
  const tempPaths = new Set<string>();
  // This host's own model-facing surface: the plan document, the presented-files
  // declaration, the tool-result boundary with `read_tool_output`, the background-job
  // roster, and the wrap that promotes a shell tool's own structured output into the
  // committed result's `details`. Installed after the coding tools because the wraps
  // resolve by name against the registry, and the default selection is everything.
  // The factory's `close()` owns the background job roster: a promoted command runs
  // detached from the harness's tasks, so only its owner can stop it before shutdown.
  // One registry for the tool installer and the presentation.
  const jobRegistry = new JobRegistry();
  // Lifecycle changes ask the open feed to re-present: the page never polls the registry.
  // Coalesce a burst of register/promote/settle calls into one watched frame per session
  // per upstream's 100 ms window. The frame holds no young row back — a foreground command
  // is not painted at all, and a background job is a real row the header should show as
  // soon as the frame lands.
  const jobRosterRefreshMs = options.jobRosterRefreshMs ?? DEFAULT_ROSTER_REFRESH_WINDOW_MS;
  const jobRosterRefresh = createRefreshCoalescer({
    windowMs: jobRosterRefreshMs,
    refresh: (sessionId) => presentation.refreshSession(conversationId(sessionId)),
  });
  // The page origin the runtime context names. Upstream reads the URL its own web app
  // advertises; this host serves no page (apps/web is a separate process), so the value is
  // configuration supplied by the run mode. A connected page's `Origin` header is transport
  // metadata: deriving the fact from it made a model-visible value depend on whether a
  // browser was attached, which no committed entry can reconstruct across a restart.
  const configuredPageUrl = options.webUrl?.trim();
  const pageUrl =
    configuredPageUrl === undefined || configuredPageUrl === "" ? undefined : configuredPageUrl;
  const { skills, agentDefinitions, lsp, lspStack, prompt, directoryMirror, identityMirror } =
    await openToolStack({
      options,
      hostSettings,
      pageUrl,
      // The prompt section reads the plan-mode provider's sync projection; the document stays
      // the owner and the provider aligns the projection at open, on a toggle and on `end`.
      planPolicy: plan.policyMirror,
    });
  // A session is a delegated child when its durable header says so; the predicate gates
  // the child-only delegation context and the never-approval permission rule. The service
  // is a proxy over a manager bound after `Harness.open` (the tools install before it).
  const delegation = createSubagentDelegation({
    report,
    registerDelegationContext: (isSubagent) =>
      registerSubagentDelegationContext(prompt, isSubagent),
  });
  const { service: subagents, isSubagent } = delegation;
  const instructions = {
    config: DEFAULT_INSTRUCTIONS_CONFIG,
    userGlobalRoots: instructionRootsFor(options),
  };
  // The host-session runtime-context owner exists only after the harness opens; the
  // file-touch callback below is yielded to it through this closure.
  let conversationContext: HostConversationContext | undefined;
  let runtime: Runtime | undefined;
  const hostTools = openToolSurface({
    options,
    context,
    decisions,
    jobs: jobRegistry,
    subagents,
    isSubagent,
    plan,
    goal,
    schedule,
    skills,
    agentDefinitions,
    lsp,
    // The composed PTY service the six `terminal_*` tools run over; the tool surface installs
    // them only when it has a registered backend.
    terminals: terminals.service,
    prompt,
    hostSettings,
    sandboxDefaultMode,
    // The coalescer keeps the reference's roster window: a burst of lifecycle commits is
    // one watched frame, read after the window, so a short foreground command never paints.
    presentationRefreshSession: (sessionId) => jobRosterRefresh.schedule(sessionId),
    directoryMirror,
    conversationContext: () => conversationContext,
    runtime: () => runtime,
    report,
  });
  for (const extension of hostTools.extensions) {
    registry.install(extension);
  }
  const harness = await openHarness({
    storage,
    models: harnessModels,
    registry,
    telemetry,
    hostSettings,
    dataDirReal,
    sandboxProvider,
    sandboxDefaultMode,
    tempPaths,
    creations,
    defaultCwd: () => defaultCwd,
    context,
    report,
  });
  runtime = harness;
  // J6: the durable lifecycle writer over the opened harness. The registry stays the live
  // roster; this records what a session started and how it ended into the owning Session's
  // journal as log-only entries (paired by `durableJobFacts`). It is kept out of the
  // presentation/harness lifecycle exactly as the notice producer is: recording a fact
  // never delivers a message and is flushed before the harness closes.
  const jobJournal = createJobJournal({ runtime: harness, context, storage, onReport: report });
  const detachJobJournal = jobRegistry.attachJournal(jobJournal, report);
  plan.bind(harness);
  goal.bind(harness);
  schedule.bind(harness, context);
  // The identity line's async source: the durable header carries the lineage and
  // `da.subagent` the address name. The runtime's prime fills the mirror before an assembly.
  const readAgentIdentity = createAgentIdentityReader({
    headers: () => storage.sessionHeaders(),
    sessionIdFor: (id) => storage.sessionIdFor(id),
    readState: (sessionId) => {
      const conversation = storage.conversationIdFor(sessionId);
      return conversation === undefined
        ? Promise.resolve(undefined)
        : readSubagentState(harness, conversationId(conversation), context);
    },
    maxDepth: () => hostSettings.current().subagent.maxDepth,
  });
  // The raw collection the title generator uses: it is NOT the instrumented one the
  // harness asks for streams, because an auxiliary title call commits no assistant
  // entry the request-observation recorder could match.
  const titleGenerator = options.titleGenerator ?? createTitleGenerator(models);
  // The one goal judge over the session's own route (plan D3): no second provider and no
  // second key. Its raw collection is the same one the title generator uses, because an
  // auxiliary call commits no assistant entry for the request observer to match.
  const goalJudge = options.goalJudge ?? createGoalJudge({ runtime: harness, context, models });
  // The presenter opens before the archive index, so it reads through a late-bound
  // generation-local port. Recovery rebuilds before its paused drain can add archives.
  let recoveredInputs: RecoveredInputs | undefined;
  const hostRuntime = await openHostRuntime({
    recoveredInputs: {
      page: (sessionId: string, id: ConversationId) => {
        if (recoveredInputs === undefined) throw new Error("recovered input index has not opened");
        return recoveredInputs.page(sessionId, id);
      },
    },
    ...(generationMode?.recovering === true ? { producersEnabled: false } : {}),
    runtime: harness,
    context,
    models,
    sessionModels,
    decisions,
    jobs: jobRegistry,
    requestObservations,
    storage,
    plan,
    goal,
    goalJudge,
    goalGate: createGoalGateRunner({
      runtime: harness,
      context,
      hostSettings,
      sandboxProvider,
      dataDir: dataDirReal,
      tempPaths,
    }),
    hostSettings,
    hostTools,
    prompt,
    instructions,
    directoryMirror,
    identityMirror,
    readAgentIdentity,
    skills,
    ...(options.commandRows === undefined ? {} : { commandRows: options.commandRows }),
    ...(options.feedMeasurements === undefined
      ? {}
      : { feedMeasurements: options.feedMeasurements }),
    dataDir: dataDirReal,
    readCommandRows: (id) => sessions.readCommandRows(id),
    report,
  });
  const { view, presentation, feed, narratePermission, scheduleGoalDrive } = hostRuntime;
  conversationContext = hostRuntime.conversationContext;
  recoveredInputs = new RecoveredInputs({
    generation: generationMode?.generation ?? randomUUID(),
    runtime: harness,
    storage,
    context,
    watchChanged: (id) => presentation.refreshSession(id),
  });
  await recoveredInputs.rebuild();

  const { conversation, rootSessionId } = await openRootSession({
    runtime: harness,
    context,
    storage,
    creations,
    rootCwd,
    providerId,
    modelId: defaultModelId(),
  });

  const { registry: workspaceRegistry, defaultCwd: openedDefaultCwd } = await openWorkspaceRegistry(
    {
      runtime: harness,
      context,
      storage,
      firstUsePath,
      rootCwd,
      rootSessionId,
      dataDir: options.dataDir,
      view,
    },
  );
  defaultCwd = openedDefaultCwd;

  // The wire carries UUIDs; the harness, the registries and every document key by the
  // internal numeric conversation id. This is the one boundary where a UUID becomes
  // numeric; an id the store does not know is the host's own UnknownSessionError.
  const resolveSession = (id: string): ConversationId => {
    const numeric = storage.conversationIdFor(id);
    if (numeric === undefined) throw new UnknownSessionError(id);
    return conversationId(numeric);
  };

  // Validate scheduler state and referents before resumed tools can execute.
  try {
    await prepareSchedule({
      schedule,
      runtime: harness,
      context,
      workspace: workspaceRegistry,
      resolveSession,
      rootConversationId: String(conversation.id),
      isDeletedSession: (id) => storage.isDeletedSession(id),
    });
  } catch (error) {
    hostRuntime.disposeGoalDriver();
    hostRuntime.disposeGoalWatch();
    jobRosterRefresh.dispose();
    await Promise.allSettled([
      schedule.dispose(),
      terminals.dispose(),
      hostTools.close(),
      jobJournal.dispose(),
      lspStack.dispose(),
    ]);
    detachJobJournal();
    presentation.dispose();
    view.dispose();
    await harness.close(context).catch(() => undefined);
    throw error;
  }

  const sessions = await openSessionLifecycle({
    runtime: harness,
    context,
    storage,
    catalog: sessionModels,
    providerId,
    defaultModelId,
    identity: sessionIdentity,
    registry,
    summarySource: view.summarySource,
    plan,
    goal,
    workspace: workspaceRegistry,
    skills,
    conversationContext,
    presentation,
    feed,
    report,
    titleGenerator,
    ...(generationMode?.recovering === true ? { resumeScheduling: false } : {}),
    // The live toggle: a saved value reaches the next fresh session without a restart.
    providerTitles: () => hostSettings.current().general.providerTitles,
    // The session-reference bounds are read once at host open: a hand edit applies at the
    // next open, like every settings section without a page.
    sessionReferences: hostSettings.current().sessionReferences,
    // A truncated `@session:` preview's full snapshot spills through the same artifact
    // store `read_tool_output` pages back, under the asking session's own namespace.
    // There is no model-issued call id, so the provenance carries the producer name only.
    referenceSpill: {
      saveText: (input) =>
        hostTools.artifactStore.save({
          sessionId: input.sessionId,
          toolName: "session-reference",
          callId: "",
          content: input.content,
        }),
    },
  });
  sessions.setRecoveredInputs(recoveredInputs);

  delegation.seed(storage.sessionHeaders());
  // The manager over the host's session, permission, notice and interrupt ports, and the
  // job-notice producer over the same delivery. Both bind only after the lifecycle exists.
  const { disposeNotices, startNotices } = delegation.bind({
    ...(generationMode?.recovering === true ? { startNotices: false } : {}),
    runtime: harness,
    context,
    storage: {
      sessionIdFor: (id) => storage.sessionIdFor(id),
      conversationIdFor: (id) => storage.conversationIdFor(id),
      sessionHeaders: () => storage.sessionHeaders(),
    },
    catalog: sessionModels,
    sessions,
    settings: () => hostSettings.current(),
    presentation,
    conversationContext,
    plan,
    goal,
    childExcludedTools: hostTools.childExcludedTools,
    childToolPolicies: hostTools.childToolPolicies,
    jobs: jobRegistry,
    terminals: terminals.service,
    report,
  });

  const createWorkspaceSession = createWorkspaceSessionFactory({
    sessions,
    workspace: workspaceRegistry,
    creations,
    resolveSession,
    refreshSessions: () => presentation.refreshSessions(),
    notifyWorkspaces: () => view.notifyWorkspaces(),
    report,
  });
  const scheduledRuntime = openSchedule({
    ...(generationMode?.recovering === true ? { start: false } : {}),
    schedule,
    runtime: harness,
    context,
    workspace: workspaceRegistry,
    presentation,
    conversationContext,
    createWorkspaceSession,
    resolveSession,
    rootConversationId: String(conversation.id),
    isDeletedSession: (id) => storage.isDeletedSession(id),
    report,
    ...(options.scheduleClock ?? {}),
  });

  const closeDeps: HostCloseDeps = {
    disposeSchedule: () => schedule.dispose(),
    disposeGoalDriver: hostRuntime.disposeGoalDriver,
    disposeGoalWatch: hostRuntime.disposeGoalWatch,
    disposeJobNotices: disposeNotices,
    disposeJobRosterRefresh: () => jobRosterRefresh.dispose(),
    disposeJobJournal: async () => {
      try {
        await jobJournal.dispose();
      } finally {
        detachJobJournal();
      }
    },
    markClosing: hostRuntime.markClosing,
    disposeTitleRequests: () => sessions.dispose(),
    subagents,
    terminals: () => terminals.dispose(),
    hostTools,
    lsp: lspStack,
    disposePresentation: () => presentation.dispose(),
    view,
    runtime: harness,
    context,
    tempPaths,
    telemetry,
    ...(lock === undefined ? {} : { lock }),
  };

  if (generationMode?.recovering === true) {
    try {
      await runPausedRecovery({
        runtime: harness,
        context,
        storage,
        conversationIds: storage
          .sessionHeaders()
          .map((header) => conversationId(header.conversation)),
        checkpointSessionId: rootSessionId,
        fromGeneration: generationMode.fromGeneration ?? generationMode.generation,
        recoveredInputs,
        conversationContext,
      });
      hostRuntime.startProducers();
      startNotices();
      scheduledRuntime.requestDrive();
    } catch (error) {
      // A failed barrier cannot publish the candidate. Close the fully acquired
      // resources under their ordinary order; a stuck abort-handler keeps its
      // cleanup promise live and fences any replacement until process shutdown.
      const cleanup = closeHostGeneration(closeDeps, generationMode.generation);
      throw new HostGenerationOpenCleanupError(error, cleanup);
    }
  }

  /** One public UUID validated against the store and the registry. */
  const resolveSessionUuid = (id: string): string => {
    const numeric = resolveSession(id);
    const found = storage.sessionIdFor(numeric);
    if (found === undefined) throw new UnknownSessionError(id);
    return found;
  };

  // This root owns the runtime, identity, settings and confinement lifetimes; the
  // admission consumes them without discovering providers or opening a second host.
  const sessionCheckout = createSessionCheckout({
    runtime: harness,
    context,
    presentation: { readTranscript: (target) => presentation.readTranscript(target) },
    permission: sessionMutationPermission,
    approvals: { decisions, waitForDecision },
    isSubagent,
    defaultPermission: () => hostSettings.current().general.defaultPermission,
    sandboxProvider,
    sandboxDefaultMode,
    additionalWritableRoots: () => hostSettings.current().sandbox.additionalWritableRoots,
    dataDirReal,
    tempPaths,
    sessionUuidFor: (id) => {
      const found = storage.sessionIdFor(id);
      if (found === undefined) throw new UnknownSessionError(String(id));
      return found;
    },
    report,
  });

  const ended = harness.closed.then((end): HostFailure | undefined =>
    end.kind === "closed"
      ? undefined
      : (storageFailure(end.error) ?? {
          code: "HOST_RUNTIME_FAILED",
          field: "runtime.closed",
          diagnostic: "Harness stopped unexpectedly.",
        }),
  );
  const host = createHostSurface({
    ended,
    runtime: harness,
    sessionCheckout,
    context,
    root: conversation,
    rootSessionId,
    closed: harness.closed.then((end) => end.kind),
    close:
      generationMode === undefined
        ? createHostClose(closeDeps)
        : async () => {
            const report = await closeHostGeneration(closeDeps, generationMode.generation);
            if (report.kind !== "complete") throw new Error("host generation close incomplete");
          },
    storage,
    sessions,
    workspace: workspaceRegistry,
    view,
    presentation,
    feed,
    plan,
    goal,
    schedule,
    decisions,
    jobs: jobRegistry,
    skills,
    hostTools,
    hostSettings,
    lspStack,
    terminals: terminals.service,
    app,
    report,
    dataDir: options.dataDir,
    dataDirReal,
    creations,
    createWorkspaceSession,
    enqueueMutation,
    resolveSession,
    resolveSessionUuid,
    resolveFirstUseWorkspace,
    narratePermission,
    scheduleGoalDrive,
    models,
    providerId,
  });
  if (generationMode === undefined) return host;
  let close: Promise<GenerationTeardownReport> | undefined;
  return {
    host,
    ended,
    seal: () => {
      hostRuntime.markClosing();
      hostRuntime.disposeGoalDriver();
      hostRuntime.disposeGoalWatch();
      disposeNotices();
    },
    close: () =>
      (close ??= (async () => {
        const report = await closeHostGeneration(closeDeps, generationMode.generation);
        const originalFailure = await ended;
        return originalFailure === undefined ? report : { ...report, originalFailure };
      })()),
  };
}
