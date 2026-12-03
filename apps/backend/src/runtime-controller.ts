import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import type {
  HostFailure,
  HostHealthView,
  HostRecoveryOutcome,
  HostRecoveryRequest,
  HostRecoveryResult,
} from "@durable-agents/contracts";
import type {
  GatewayHost,
  GatewayInvocation,
  GatewayRuntimeController,
} from "@durable-agents/host-gateway";
import type { GenerationTeardownReport, TeardownResource } from "./host-contract.js";

const CLEANUP_DEADLINE_MS = 30_000;
const RESOURCES: readonly TeardownResource[] = [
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
];

type Generation = {
  readonly generation: string;
  readonly host: GatewayHost;
  readonly ended: Promise<HostFailure | undefined>;
  /** Stops producers and signals cancellation before invocation drain. */
  readonly seal?: () => void | Promise<void>;
  /** Closes resources after all admitted calls settle; never releases the claim. */
  readonly close: () => Promise<GenerationTeardownReport>;
};

type RecoveryOpenResult =
  | { readonly kind: "opened"; readonly handle: Generation }
  | {
      readonly kind: "failed";
      readonly failure: HostFailure;
      readonly teardown: GenerationTeardownReport;
      /** Host-only proof: false only for pre-drain persistence failure after complete cleanup. */
      readonly restartRequired?: boolean;
      /** A timed/unproved candidate close still owned by this process until it settles. */
      readonly pendingCleanup?: Promise<GenerationTeardownReport>;
    };

type ControllerOptions = {
  /** A process-owned data-directory claim, not a generation resource. */
  readonly claim: { release(outcome: "clean" | "preserve-unclean"): Promise<void> };
  readonly initial:
    | { readonly kind: "ready"; readonly handle: Generation }
    | {
        readonly kind: "unavailable";
        readonly generation: string;
        readonly failure: HostFailure;
        /** Only a complete report proves an initial quarantined candidate safe to replace. */
        readonly teardown?: GenerationTeardownReport;
      };
  readonly openRecovery: (
    generation: string,
    previousFailure: HostFailure,
  ) => Promise<RecoveryOpenResult>;
  /** Observation bound only: an expired cleanup continues running, never permits reopen. */
  readonly cleanupDeadlineMs?: number;
};

type Ticket = {
  readonly fromGeneration: string;
  readonly recoveryToken: string;
  outcome?: HostRecoveryOutcome;
  readonly done: Promise<void>;
};

export class RuntimeInvocationError extends Error {
  constructor(
    readonly code: "HOST_RUNTIME_STALE" | "HOST_RUNTIME_UNAVAILABLE",
    readonly field: string,
  ) {
    super(
      code === "HOST_RUNTIME_STALE" ? "Runtime generation is stale." : "Runtime is unavailable.",
    );
    this.name = "RuntimeInvocationError";
  }
}

function cleanupFailure(field: string): HostFailure {
  return {
    code: "HOST_RECOVERY_CLEANUP_INCOMPLETE",
    field,
    phase: "cleanup",
    diagnostic: "Resource teardown did not complete.",
  };
}

function openFailure(): HostFailure {
  return {
    code: "HOST_RECOVERY_OPEN_FAILED",
    field: "runtime.open",
    phase: "open",
    diagnostic: "Replacement runtime could not open.",
  };
}

function runtimeFailure(): HostFailure {
  return {
    code: "HOST_RUNTIME_FAILED",
    field: "runtime",
    diagnostic: "The shared runtime failed.",
  };
}

function reportComplete(report: GenerationTeardownReport, generation: string): boolean {
  return (
    report.generation === generation &&
    report.kind === "complete" &&
    report.pendingInvocationIds.length === 0 &&
    report.resources.length === RESOURCES.length &&
    new Set(report.resources.map((resource) => resource.resource)).size === RESOURCES.length &&
    report.resources.every(
      (resource) =>
        RESOURCES.includes(resource.resource) &&
        (resource.kind === "closed" || resource.kind === "not-acquired"),
    )
  );
}

function refused(
  code: "HOST_RUNTIME_STALE" | "HOST_RECOVERY_NOT_ALLOWED",
  field: "expectedGeneration" | "recoveryToken" | "health.kind" | "health.recoveryAllowed",
): HostRecoveryResult {
  return {
    kind: "refused",
    code,
    field,
    diagnostic:
      code === "HOST_RUNTIME_STALE"
        ? "Recovery request does not match the current runtime."
        : "Recovery is not allowed in the current runtime state.",
  };
}

/** Owns one process claim, a single active runtime, and at most two retained tickets. */
export class RuntimeController implements GatewayRuntimeController {
  #health: HostHealthView;
  #current: Generation | undefined;
  #listeners = new Set<(health: HostHealthView) => void>();
  #invocations = new Map<string, { operation: keyof GatewayHost; done: Promise<void> }>();
  #drainWaiters = new Set<() => void>();
  #teardown: Promise<boolean> | undefined;
  #pendingCleanups = new Set<Promise<boolean>>();
  #active: Ticket | undefined;
  #settled: Ticket | undefined;
  #shutdown: Promise<void> | undefined;
  #clean = true;
  readonly #options: ControllerOptions;

  constructor(options: ControllerOptions) {
    this.#options = options;
    if (options.initial.kind === "ready") {
      this.#current = options.initial.handle;
      this.#health = { kind: "ready", generation: options.initial.handle.generation };
      this.#observeEnd(options.initial.handle);
    } else {
      const { generation, failure, teardown } = options.initial;
      const allowed =
        teardown !== undefined && reportComplete(teardown, generation) && recoverable(failure);
      this.#health = allowed
        ? {
            kind: "unavailable",
            generation,
            failure,
            recoveryAllowed: true,
            recoveryToken: randomUUID(),
          }
        : { kind: "unavailable", generation, failure, recoveryAllowed: false };
      this.#clean = false;
    }
  }

  health(): HostHealthView {
    return this.#health;
  }

  watchHealth(listener: (health: HostHealthView) => void): () => void {
    this.#listeners.add(listener);
    listener(this.#health);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async invoke<T>(
    expectedGeneration: string,
    operation: keyof GatewayHost,
    body: (lease: GatewayInvocation) => Promise<T>,
    caller: Context,
  ): Promise<T> {
    const health = this.#health;
    if (expectedGeneration !== health.generation) {
      throw new RuntimeInvocationError("HOST_RUNTIME_STALE", String(operation));
    }
    const current = this.#current;
    if (health.kind !== "ready" || current === undefined) {
      throw new RuntimeInvocationError("HOST_RUNTIME_UNAVAILABLE", String(operation));
    }
    const id = randomUUID();
    const lease: GatewayInvocation = {
      id,
      generation: current.generation,
      host: current.host,
      context: caller,
    };
    let release!: () => void;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#invocations.set(id, { operation, done });
    try {
      // The body is joined, never raced with caller cancellation. Cancellation is
      // forwarded through Context, but only actual work settlement releases this lease.
      const result = await body(lease);
      if (this.#health.kind !== "ready" || this.#health.generation !== expectedGeneration) {
        throw new RuntimeInvocationError("HOST_RUNTIME_STALE", String(operation));
      }
      return result;
    } finally {
      this.#invocations.delete(id);
      release();
      if (this.#invocations.size === 0) {
        for (const wake of this.#drainWaiters) wake();
        this.#drainWaiters.clear();
      }
    }
  }

  /** Seal a fatal generation once; ordinary contained reports must never call this. */
  fail(failure: HostFailure): void {
    if (this.#health.kind !== "ready") return;
    const current = this.#current;
    if (current === undefined) return;
    this.#current = undefined;
    this.#clean = false;
    this.#teardown = this.#teardownGeneration(current).then((complete) => {
      if (this.#health.kind === "closing") return complete;
      if (complete && recoverable(failure)) {
        this.#publish({
          kind: "unavailable",
          generation: current.generation,
          failure,
          recoveryAllowed: true,
          recoveryToken: randomUUID(),
        });
      }
      return complete;
    });
    this.#publish({
      kind: "unavailable",
      generation: current.generation,
      failure,
      recoveryAllowed: false,
    });
  }

  recover(request: HostRecoveryRequest): HostRecoveryResult {
    if (this.#health.kind === "closing") {
      return refused("HOST_RECOVERY_NOT_ALLOWED", "health.kind");
    }
    const active = this.#active;
    if (
      active !== undefined &&
      active.fromGeneration === request.expectedGeneration &&
      active.recoveryToken === request.recoveryToken
    ) {
      return {
        kind: "accepted",
        fromGeneration: active.fromGeneration,
        recoveryToken: active.recoveryToken,
      };
    }
    const settled = this.#settled;
    if (
      settled !== undefined &&
      settled.fromGeneration === request.expectedGeneration &&
      settled.recoveryToken === request.recoveryToken &&
      settled.outcome !== undefined
    ) {
      return {
        kind: "settled",
        fromGeneration: settled.fromGeneration,
        recoveryToken: settled.recoveryToken,
        outcome: settled.outcome,
      };
    }
    if (request.expectedGeneration !== this.#health.generation) {
      return refused("HOST_RUNTIME_STALE", "expectedGeneration");
    }
    if (this.#health.kind !== "unavailable") {
      return refused("HOST_RECOVERY_NOT_ALLOWED", "health.kind");
    }
    if (!this.#health.recoveryAllowed) {
      return refused("HOST_RECOVERY_NOT_ALLOWED", "health.recoveryAllowed");
    }
    if (request.recoveryToken !== this.#health.recoveryToken) {
      return refused("HOST_RUNTIME_STALE", "recoveryToken");
    }
    const failure = this.#health.failure;
    // A synchronous CAS. The attempt belongs to the process, never to the caller.
    const ticket: Ticket = {
      fromGeneration: request.expectedGeneration,
      recoveryToken: request.recoveryToken,
      done: Promise.resolve().then(() => this.#runRecovery(ticket, failure)),
    };
    this.#active = ticket;
    this.#publish({
      kind: "recovering",
      generation: request.expectedGeneration,
      failure,
      recoveryToken: request.recoveryToken,
    });
    return {
      kind: "accepted",
      fromGeneration: ticket.fromGeneration,
      recoveryToken: ticket.recoveryToken,
    };
  }

  shutdown(): Promise<void> {
    if (this.#shutdown !== undefined) return this.#shutdown;
    const current = this.#current;
    this.#current = undefined;
    this.#publish({ kind: "closing", generation: this.#health.generation });
    this.#shutdown = (async () => {
      try {
        if (current !== undefined) {
          this.#teardown ??= this.#teardownGeneration(current);
        }
        await this.#teardown;
        await this.#active?.done;
        await Promise.all(this.#pendingCleanups);
      } finally {
        await this.#options.claim.release(this.#clean ? "clean" : "preserve-unclean");
      }
    })();
    return this.#shutdown;
  }

  #publish(health: HostHealthView): void {
    this.#health = health;
    for (const listener of this.#listeners) listener(health);
  }

  #observeEnd(handle: Generation): void {
    void handle.ended.then(
      (failure) => {
        if (this.#health.kind === "ready" && this.#current === handle) {
          this.fail(failure ?? runtimeFailure());
        }
      },
      () => {
        if (this.#health.kind === "ready" && this.#current === handle) this.fail(runtimeFailure());
      },
    );
  }

  async #teardownGeneration(handle: Generation): Promise<boolean> {
    let settled = false;
    let closeFailure = false;
    const cleanup = (async () => {
      try {
        await handle.seal?.();
      } catch {
        closeFailure = true;
      }
      if (this.#invocations.size > 0) {
        await new Promise<void>((resolve) => this.#drainWaiters.add(resolve));
      }
      try {
        const report = await handle.close();
        return !closeFailure && reportComplete(report, handle.generation);
      } catch {
        return false;
      } finally {
        settled = true;
      }
    })();
    this.#pendingCleanups.add(cleanup);
    void cleanup.finally(() => this.#pendingCleanups.delete(cleanup));
    // Continue observing the real promise even after the bound expires. A timeout
    // fences this process permanently rather than pretending cancellation succeeded.
    const deadline = this.#options.cleanupDeadlineMs ?? CLEANUP_DEADLINE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timed = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), deadline);
    });
    const complete = await Promise.race([cleanup, timed]);
    if (timer !== undefined) clearTimeout(timer);
    if (!complete) this.#clean = false;
    if (!complete && this.#health.kind !== "closing") {
      const pending = [...this.#invocations.values()][0];
      this.#publish({
        kind: "unavailable",
        generation: handle.generation,
        failure: cleanupFailure(
          pending === undefined ? "runtime.cleanup" : String(pending.operation),
        ),
        recoveryAllowed: false,
      });
    }
    // Suppress no failure: cleanup catches close failures and keeps ownership until
    // its real promise settles; the process may stop, but never reopens on this path.
    if (!settled) void cleanup;
    return complete;
  }

  async #runRecovery(ticket: Ticket, previousFailure: HostFailure): Promise<void> {
    let outcome: HostRecoveryOutcome;
    const nextGeneration = randomUUID();
    try {
      const opened = await this.#options.openRecovery(nextGeneration, previousFailure);
      if (opened.kind === "failed") {
        // The observation snapshot is never a cancellation of a live close. Retain
        // its actual promise even when this attempt has already been answered.
        if (opened.pendingCleanup !== undefined) {
          const pending = opened.pendingCleanup.then(
            (report) => reportComplete(report, nextGeneration),
            () => false,
          );
          this.#pendingCleanups.add(pending);
          void pending.then(() => {
            this.#pendingCleanups.delete(pending);
          });
        }
        const complete =
          opened.pendingCleanup === undefined && reportComplete(opened.teardown, nextGeneration);
        outcome = {
          kind: "failed",
          failure: complete ? opened.failure : cleanupFailure("runtime.cleanup"),
        };
        if (this.#health.kind !== "closing")
          this.#unavailable(nextGeneration, outcome.failure, complete, opened.restartRequired);
      } else {
        const handle = opened.handle;
        if (handle.generation !== nextGeneration) {
          await this.#teardownGeneration(handle);
          outcome = { kind: "failed", failure: cleanupFailure("runtime.generation") };
          if (this.#health.kind !== "closing")
            this.#unavailable(nextGeneration, outcome.failure, false);
        } else if (this.#health.kind === "closing") {
          const complete = await this.#teardownGeneration(handle);
          if (!complete) this.#clean = false;
          outcome = { kind: "cancelled", reason: "shutdown" };
        } else {
          this.#current = handle;
          this.#teardown = undefined;
          this.#clean = true;
          this.#publish({ kind: "ready", generation: nextGeneration });
          this.#observeEnd(handle);
          outcome = { kind: "ready", generation: nextGeneration };
        }
      }
    } catch {
      outcome = { kind: "failed", failure: openFailure() };
      if (this.#health.kind !== "closing")
        this.#unavailable(nextGeneration, outcome.failure, false);
    }
    if (this.#health.kind === "closing") outcome = { kind: "cancelled", reason: "shutdown" };
    ticket.outcome = outcome;
    this.#settled = ticket;
    if (this.#active === ticket) this.#active = undefined;
  }

  #unavailable(
    generation: string,
    failure: HostFailure,
    proved: boolean,
    restartRequired?: boolean,
  ): void {
    this.#clean = false;
    // A drain failure is restart-required unless the producer explicitly proves it
    // failed before scheduling the abort-handler drain. Code/phase alone cannot tell.
    const retryAllowed =
      restartRequired !== true &&
      (recoverable(failure) ||
        (failure.code === "HOST_RECOVERY_DRAIN_FAILED" && restartRequired === false));
    this.#publish(
      proved && retryAllowed
        ? {
            kind: "unavailable",
            generation,
            failure,
            recoveryAllowed: true,
            recoveryToken: randomUUID(),
          }
        : { kind: "unavailable", generation, failure, recoveryAllowed: false },
    );
  }
}

function recoverable(failure: HostFailure): boolean {
  switch (failure.code) {
    case "SESSION_JOURNAL_APPEND_FAILED":
    case "SESSION_JOURNAL_SYNC_FAILED":
    case "HOST_UNCLEAN_SHUTDOWN":
    case "HOST_RECOVERY_OPEN_FAILED":
      return true;
    case "SESSION_JOURNAL_RECOVERY_FAILED":
    case "HOST_RECOVERY_DRAIN_FAILED":
    case "HOST_RECOVERY_CLEANUP_INCOMPLETE":
    case "HOST_RUNTIME_FAILED":
      return false;
    default:
      return assertNever(failure);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected host failure: ${String(value)}`);
}

export function createRuntimeController(options: ControllerOptions): RuntimeController {
  return new RuntimeController(options);
}
export type { ControllerOptions, Generation, RecoveryOpenResult };
