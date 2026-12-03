/**
 * The subagents manager: the one process-local owner of activation admission, the
 * delegation-depth budget, per-root capacity, child settlement, parent notice delivery,
 * adjacent-agent relaying, interruption, settlement waiting and discovery.
 *
 * Ported from upstream's `ctx.subagents` manager
 * (packages/subagent/subagent/src/manager.ts) with the local session composition moved
 * behind {@link SubagentPorts}: this package owns the policy and the activation lifetime,
 * while the host owns child creation (spawn or fork), the detached submit, notice
 * delivery, interruption and the session projections.
 *
 * One activation is one publication of a child session: the manager returns it as soon as
 * the child exists and has been handed its task; the child's result resolves after its own
 * teardown, its owned descendants are idle, and any parent settlement notice has been
 * delivered. The result promise never rejects.
 */

import { randomUUID } from "node:crypto";
import {
  AGENT_MESSAGE_ENTRY_KIND,
  AGENT_MESSAGE_SOURCE,
  NOTICE_FORM,
  NOTICE_PRODUCER,
  RELAY_FORM,
  SUBAGENT_SETTLED_ENTRY_KIND,
  SUBAGENT_SETTLED_SOURCE,
  type SubagentRelayNoticeData,
  type SubagentSettlementNoticeData,
} from "@durable-agents/contracts";
import { isValidAgentName, nextAgentName, ROOT_AGENT_NAME } from "./names.js";
import { FORK_PROVIDER } from "./providers.js";
import { settlementNotice, toResult } from "./settlement.js";
import {
  SubagentError,
  type ChildRunOutcome,
  type SubagentActivation,
  type SubagentChild,
  type SubagentFacts,
  type SubagentNoticeDraft,
  type SubagentPorts,
  type SubagentResult,
  type SubagentSendResult,
  type Subagents,
  type SubagentStartSpec,
  type SubagentToolPolicy,
  type SubagentTree,
  type SubagentWaitResult,
} from "./types.js";

/** How many settled activations the manager remembers for a wait that started too late. */
const SETTLED_RETENTION_LIMIT = 64;

/** The target families a control call accepts: send's adjacency or the descendant tree. */
type TargetScope = "adjacent" | "descendants";

/** How one control call's `agent_id` resolved. */
type AgentTarget =
  | { readonly kind: "target"; readonly id: string; readonly label: string; readonly name: string }
  | { readonly kind: "id"; readonly id: string }
  | { readonly kind: "none" };

/** One held address name: the chosen name and the idempotent release for a failed start. */
interface NameReservation {
  readonly name: string;
  release(): void;
}

/** One candidate a control call may name, projected from the host's listing. */
interface TargetCandidate {
  readonly id: string;
  readonly label: string;
  readonly name?: string;
  readonly path?: string;
}

/** One retained settlement, remembered by child id in insertion order. */
interface RetainedSettlement {
  readonly label: string;
  readonly name: string;
  readonly result: SubagentResult;
}

/** The manager's composition: the host ports and the reporter for contained failures. */
export interface SubagentManagerOptions {
  readonly ports: SubagentPorts;
  /**
   * Receives a failure the manager contains instead of failing an activation: a parent
   * notice or relay the host could not deliver, or a child wait that failed after the
   * result was captured. Omitted: contained failures are dropped after their effect
   * (the settled result still carries the child's own outcome).
   */
  readonly onReport?: (error: unknown) => void;
}

/** The message of a caught value without throwing on it. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return String(error);
  } catch {
    return "an unprintable error";
  }
}

/** A promise and its resolver, for a state another step completes. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** A promise and its resolver for a step with no value. */
interface Signal {
  readonly promise: Promise<void>;
  resolve(): void;
}

function signal(): Signal {
  const settled = deferred<void>();
  return {
    promise: settled.promise,
    resolve: () => {
      settled.resolve(undefined);
    },
  };
}

/** One published child activation and everything its lifetime still owns. */
interface LiveActivation {
  readonly child: SubagentChild;
  /** The display label the caller started it with, also its row title. */
  readonly label: string;
  /** The stable address name, unique among the creator's direct children. */
  readonly name: string;
  /** The parent's public session id, the settlement notice's target. */
  readonly parentSessionId: string;
  /** Whether settlement notifies the parent model or only resolves the caller's result. */
  readonly delivery: "parent" | "caller";
  /** The result the caller receives; resolved once with a captured terminal result. */
  readonly result: Deferred<SubagentResult>;
  /** Resolves once teardown, notice delivery and slot release are done; never rejects. */
  readonly settled: Signal;
  /** Return this child's capacity slot; idempotent. */
  readonly releaseSlot: () => void;
  /** The memoized stop transaction, set by the first dispose. */
  disposePromise: Promise<void> | undefined;
  /** The caller's reason for stopping this activation, set by an accepted interrupt. */
  interruptReason: string | undefined;
  /** True once the settlement pipeline released the slot and resolved the result. */
  completed: boolean;
}

/**
 * The manager implementation. Construct one per host, then bind it where the delegation
 * and control tools read it.
 */
export class SubagentManager implements Subagents {
  readonly #ports: SubagentPorts;
  readonly #onReport: ((error: unknown) => void) | undefined;
  /** Child public session id → its published activation; at most one epoch per child. */
  readonly #live = new Map<string, LiveActivation>();
  /** Child public session id → its last settlement, bounded to the newest 64. */
  readonly #settled = new Map<string, RetainedSettlement>();
  /** Child public session id → the steers delivered during its activation. */
  readonly #steers = new Map<string, { readonly submissionId: string }[]>();
  /** Parent public session id → the address names reserved or held by its children. */
  readonly #names = new Map<string, Map<string, symbol>>();
  /** Top-level root session id → the capacity slots of its whole activation tree. */
  readonly #slots = new Map<string, Set<symbol>>();
  /** Starts that passed the draining check and have not returned yet. */
  readonly #admissions = new Set<Promise<SubagentActivation>>();
  #disposing = false;
  #disposePromise: Promise<void> | undefined;

  constructor(options: SubagentManagerOptions) {
    this.#ports = options.ports;
    this.#onReport = options.onReport;
  }

  async startActivation(spec: SubagentStartSpec): Promise<SubagentActivation> {
    this.#assertAdmitting();
    const admission = this.#admit(spec);
    this.#admissions.add(admission);
    try {
      return await admission;
    } finally {
      this.#admissions.delete(admission);
    }
  }

  async sendMessage(input: {
    readonly fromConversationId: string;
    readonly toAgentId: string;
    readonly message: string;
  }): Promise<SubagentSendResult> {
    this.#assertAdmitting();
    // The tool names its caller by the numeric conversation id; the ports speak the
    // public session id. Resolve at this entry point, as startActivation does.
    const fromSessionId = await this.#ports.sessionIdOf(input.fromConversationId);
    if (fromSessionId === undefined) {
      throw new SubagentError(
        `sender conversation "${input.fromConversationId}" has no public session id`,
        "UNAUTHORIZED",
      );
    }
    const sender = await this.#ports.facts(fromSessionId);
    if (sender === undefined) {
      throw new SubagentError(
        `sender session "${fromSessionId}" is unavailable; send_message requires a live session caller`,
        "UNAUTHORIZED",
      );
    }
    this.#assertAdmitting();
    // `agent_id` names a public session id or a unique label; ids win, then a label among
    // the caller's adjacent targets (direct children and the direct parent).
    const resolved = await this.#resolveAgent({
      caller: sender,
      agentId: input.toAgentId,
      scope: "adjacent",
    });
    if (resolved.kind === "none") {
      throw new SubagentError(
        `no agent with id or unique label "${input.toAgentId}" is adjacent to session "${fromSessionId}"; ` +
          "send_message targets a direct child or the direct parent",
        "CHILD_UNAVAILABLE",
      );
    }
    const toSessionId = resolved.id;
    const target = await this.#ports.facts(toSessionId);
    if (target === undefined) {
      throw new SubagentError(
        `target session "${toSessionId}" is unavailable`,
        "CHILD_UNAVAILABLE",
      );
    }
    // Exact adjacency only: a message travels from a parent to its direct child, or from
    // a direct child to its parent. A sibling, an uncle or a stranger is not a channel.
    if (target.parentId !== fromSessionId && sender.parentId !== toSessionId) {
      throw new SubagentError(
        `session "${fromSessionId}" is not adjacent to session "${toSessionId}"; ` +
          "send_message targets a direct child or the direct parent",
        "UNAUTHORIZED",
      );
    }
    let delivered: { readonly submissionId: string };
    try {
      delivered = await this.#ports.deliverNotice({
        targetSessionId: toSessionId,
        entryKind: AGENT_MESSAGE_ENTRY_KIND,
        source: AGENT_MESSAGE_SOURCE,
        producer: NOTICE_PRODUCER,
        form: RELAY_FORM,
        // Upstream's createAgentMessage text: the recipient is told which agent spoke,
        // by its stable name with the public id as the fallback.
        text: `Agent ${sender.name ?? fromSessionId} sent a message: ${input.message}`,
        requestId: `da.agent-message:${fromSessionId}:${randomUUID()}`,
        data: {
          senderSessionId: fromSessionId,
          ...(sender.name === undefined || sender.name.length === 0
            ? {}
            : { senderLabel: sender.name }),
        } satisfies SubagentRelayNoticeData,
      });
    } catch (error) {
      throw new SubagentError(
        `the message to session "${toSessionId}" was not delivered: ${messageOf(error)}`,
        "MESSAGE_REFUSED",
      );
    }
    const steers = this.#steers.get(toSessionId) ?? [];
    steers.push({ submissionId: delivered.submissionId });
    this.#steers.set(toSessionId, steers);
    // The receipt is `admitted`; the settlement reports whether it was read.
    return { messageId: delivered.submissionId, delivery: "admitted" };
  }

  async interrupt(input: {
    readonly callerConversationId: string;
    readonly targetAgentId: string;
    readonly reason?: string;
  }): Promise<"accepted"> {
    this.#assertAdmitting();
    const callerSessionId = await this.#ports.sessionIdOf(input.callerConversationId);
    if (callerSessionId === undefined) {
      throw new SubagentError(
        `caller conversation "${input.callerConversationId}" has no public session id`,
        "INTERRUPT_REFUSED",
      );
    }
    const caller = await this.#ports.facts(callerSessionId);
    if (caller === undefined) {
      throw new SubagentError(
        `caller session "${callerSessionId}" is unavailable; interrupt_agent requires a live session caller`,
        "INTERRUPT_REFUSED",
      );
    }
    this.#assertAdmitting();
    // Only descendants are interruptible: a label never reaches the caller's own parent.
    const resolved = await this.#resolveAgent({
      caller,
      agentId: input.targetAgentId,
      scope: "descendants",
    });
    if (resolved.kind !== "target") {
      throw new SubagentError(
        `session "${input.targetAgentId}" is not a descendant of session "${callerSessionId}"; ` +
          "interrupt_agent targets a session this caller started",
        "INTERRUPT_REFUSED",
      );
    }
    // Record the reason on the live activation before the stop request: settlement may
    // capture the result before the host reports the abort, and the notice must carry it.
    const reason = input.reason?.trim();
    const live = this.#live.get(resolved.id);
    if (live !== undefined && reason !== undefined && reason.length > 0) {
      live.interruptReason = reason;
    }
    // A descendant that already settled is not running; the interrupt is accepted as a
    // no-op, matching upstream's best-effort stop.
    await this.#ports.interruptRun(resolved.id);
    return "accepted";
  }

  async waitFor(input: {
    readonly callerConversationId: string;
    readonly agentId: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
  }): Promise<SubagentWaitResult> {
    this.#assertAdmitting();
    // The model-facing tool bounds the window; the manager still refuses a value no timer
    // can express, so a programmatic caller cannot turn a bad deadline into an instant miss.
    if (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) {
      throw new SubagentError(
        `invalid wait timeout: expected a positive number of milliseconds, ` +
          `got ${JSON.stringify(input.timeoutMs)}`,
        "WAIT_INVALID_TIMEOUT",
      );
    }
    const callerSessionId = await this.#ports.sessionIdOf(input.callerConversationId);
    if (callerSessionId === undefined) {
      throw new SubagentError(
        `caller conversation "${input.callerConversationId}" has no public session id`,
        "UNAUTHORIZED",
      );
    }
    const caller = await this.#ports.facts(callerSessionId);
    if (caller === undefined) {
      throw new SubagentError(
        `caller session "${callerSessionId}" is unavailable; wait_agent requires a live session caller`,
        "UNAUTHORIZED",
      );
    }
    this.#assertAdmitting();
    // Waiting is a read over the caller's descendants only; a label never reaches the
    // caller's own parent or an unrelated tree.
    const resolved = await this.#resolveAgent({
      caller,
      agentId: input.agentId,
      scope: "descendants",
    });
    if (resolved.kind !== "target") {
      throw new SubagentError(
        `session "${input.agentId}" is not a descendant of session "${callerSessionId}"; ` +
          "wait_agent targets a session this caller started",
        "CHILD_UNAVAILABLE",
      );
    }
    this.#assertAdmitting();
    // A live activation is the authority while it runs; a retained settlement answers a
    // wait that started after teardown. Neither arm is cancelled by this wait.
    const live = this.#live.get(resolved.id);
    if (live !== undefined) {
      const settled = await this.#waitOnActivation(live, input.timeoutMs, input.signal);
      const base = { id: resolved.id, label: live.label, name: live.name };
      if (settled === undefined) {
        return { ...base, status: "timedOut", timedOut: true };
      }
      return { ...base, status: "settled", timedOut: false, ...waitResultFields(settled) };
    }
    const retained = this.#settled.get(resolved.id);
    if (retained !== undefined) {
      return {
        id: resolved.id,
        label: retained.label,
        name: retained.name,
        status: "settled",
        timedOut: false,
        ...waitResultFields(retained.result),
      };
    }
    return {
      id: resolved.id,
      label: resolved.label,
      name: resolved.name,
      status: "unavailable",
      timedOut: false,
    };
  }

  async listAgentTree(input: { readonly callerConversationId: string }): Promise<SubagentTree> {
    this.#assertAdmitting();
    const callerSessionId = await this.#ports.sessionIdOf(input.callerConversationId);
    if (callerSessionId === undefined) {
      throw new SubagentError(
        `caller conversation "${input.callerConversationId}" has no public session id`,
        "UNAUTHORIZED",
      );
    }
    const caller = await this.#ports.facts(callerSessionId);
    if (caller === undefined) {
      throw new SubagentError(
        `caller session "${callerSessionId}" is unavailable; list_agents requires a live session caller`,
        "UNAUTHORIZED",
      );
    }
    const rootId = await this.#ports.rootOf(callerSessionId);
    const rootFacts = await this.#ports.facts(rootId);
    if (rootFacts === undefined) {
      throw new SubagentError(
        `root session "${rootId}" is unavailable; its tree cannot be listed`,
        "CHILD_UNAVAILABLE",
      );
    }
    this.#assertAdmitting();
    // The whole tree is discovery only: every subagent-origin session below the root,
    // including the caller when the caller is itself a child.
    const rows = await this.#ports.listRows({
      callerSessionId: rootId,
      scope: "descendants",
    });
    const title = rootFacts.title?.trim();
    return {
      root: {
        id: rootId,
        name: ROOT_AGENT_NAME,
        path: "",
        label: title === undefined || title.length === 0 ? "root agent" : title,
        depth: 0,
        status: rootFacts.running ? "running" : "inactive",
        mode: "unknown",
      },
      rows,
    };
  }

  dispose(): Promise<void> {
    if (this.#disposePromise !== undefined) return this.#disposePromise;
    this.#disposing = true;
    this.#disposePromise = this.#drain();
    return this.#disposePromise;
  }

  /** Admit one start through the depth and capacity checks, then publish its activation. */
  async #admit(spec: SubagentStartSpec): Promise<SubagentActivation> {
    spec.signal?.throwIfAborted();
    const parentSessionId = await this.#ports.sessionIdOf(spec.parentConversationId);
    if (parentSessionId === undefined) {
      throw new SubagentError(
        `parent session for conversation "${spec.parentConversationId}" is unavailable: ` +
          "the host returned no session id for the caller",
        "CHILD_UNAVAILABLE",
      );
    }
    this.#assertAdmitting();
    const parentFacts = await this.#ports.facts(parentSessionId);
    if (parentFacts === undefined) {
      throw new SubagentError(
        `parent session "${parentSessionId}" has no session facts; the delegation depth cannot be read`,
        "CHILD_UNAVAILABLE",
      );
    }
    // The child's depth is the parent's durable depth plus one, checked against the live
    // settings cap; maxDepth 0 therefore refuses every delegation.
    const depth = parentFacts.delegationDepth + 1;
    const maxDepth = this.#ports.maxDepth();
    if (depth > maxDepth) {
      throw new SubagentError(
        `subagent depth ${depth} for parent session "${parentSessionId}" exceeds maxDepth ${maxDepth}`,
        "SUBAGENT_DEPTH_EXCEEDED",
      );
    }
    const rootSessionId = await this.#ports.rootOf(parentSessionId);
    spec.signal?.throwIfAborted();
    this.#assertAdmitting();
    // Reserve before any provider work: a slot is capacity, not a promise to create.
    const releaseSlot = this.#reserveSlot(rootSessionId);
    let nameReservation: NameReservation;
    try {
      nameReservation = await this.#reserveName(parentSessionId, spec.name);
    } catch (error) {
      releaseSlot();
      throw error;
    }
    let child: SubagentChild;
    try {
      child = await this.#createChild(
        spec,
        parentSessionId,
        depth,
        releaseSlot,
        nameReservation.name,
      );
    } catch (error) {
      // The child was never published: give the generated name back. A child that did
      // exist keeps its reservation below, so a later start cannot reuse its name.
      nameReservation.release();
      throw error;
    }
    if (this.#disposing) {
      // The manager began closing while the child was being created, so this activation
      // was never published; the caller is not told and the child must still go away.
      await this.#abortUnpublished(child);
      releaseSlot();
      throw new SubagentError(
        "subagents are unavailable: the manager is disposed",
        "CHILD_UNAVAILABLE",
      );
    }
    if (spec.signal?.aborted === true) {
      await this.#abortUnpublished(child);
      releaseSlot();
      throw (
        spec.signal.reason ??
        new SubagentError(
          `starting a subagent for conversation "${spec.parentConversationId}" was cancelled before publication`,
          "CHILD_UNAVAILABLE",
        )
      );
    }
    const activation = this.#track({
      child,
      label: spec.label,
      name: nameReservation.name,
      parentSessionId,
      delivery: spec.delivery,
      releaseSlot,
    });
    this.#begin(activation, spec);
    return {
      childId: child.sessionId,
      name: nameReservation.name,
      result: activation.result.promise,
      dispose: () => this.#disposeActivation(activation),
    };
  }

  /**
   * Reserve one address name for a new child. The reservation is synchronous after the
   * host listing read, so two concurrent starts cannot pick the same generated default.
   */
  async #reserveName(
    parentSessionId: string,
    requested: string | undefined,
  ): Promise<NameReservation> {
    const requestedName = requested?.trim();
    if (requestedName !== undefined && !isValidAgentName(requestedName)) {
      throw new SubagentError(
        `agent name ${JSON.stringify(requested)} is invalid: use lower-case letters, digits ` +
          'and hyphens, starting with a letter, at most 32 characters, other than "lead"',
        "AGENT_NAME_INVALID",
      );
    }
    const rows = await this.#ports.listRows({
      callerSessionId: parentSessionId,
      scope: "children",
    });
    const reserved = this.#names.get(parentSessionId) ?? new Map<string, symbol>();
    const taken = new Set<string>(reserved.keys());
    for (const row of rows) taken.add(row.name);
    const name = requestedName ?? nextAgentName(taken);
    if (requestedName !== undefined && taken.has(requestedName)) {
      throw new SubagentError(
        `agent name "${requestedName}" is already taken among the children of session ` +
          `"${parentSessionId}"; pass a different name or omit it`,
        "AGENT_NAME_TAKEN",
      );
    }
    const token = Symbol();
    reserved.set(name, token);
    this.#names.set(parentSessionId, reserved);
    return {
      name,
      release: () => {
        if (reserved.get(name) !== token) return;
        reserved.delete(name);
        if (reserved.size === 0 && this.#names.get(parentSessionId) === reserved) {
          this.#names.delete(parentSessionId);
        }
      },
    };
  }

  /** Create the child through the ports, releasing the reserved slot when it fails. */
  async #createChild(
    spec: SubagentStartSpec,
    parentSessionId: string,
    depth: number,
    releaseSlot: () => void,
    name: string,
  ): Promise<SubagentChild> {
    try {
      // The fork boundary is read only for a fork; a spawn contributes no seed.
      const seedAt =
        spec.provider === FORK_PROVIDER ? await this.#ports.forkSeedAt(parentSessionId) : undefined;
      spec.signal?.throwIfAborted();
      this.#assertAdmitting();
      return await this.#ports.createChild({
        parentSessionId,
        parentConversationId: spec.parentConversationId,
        ownerTaskId: spec.ownerTaskId,
        provider: spec.provider,
        label: spec.label,
        name,
        cwd: spec.cwd,
        ...(spec.toolPolicy === undefined ? {} : { toolPolicy: spec.toolPolicy }),
        ...(spec.definition === undefined ? {} : { definition: spec.definition }),
        ...(spec.instructions === undefined ? {} : { instructions: spec.instructions }),
        ...(spec.omitInstructions === undefined ? {} : { omitInstructions: spec.omitInstructions }),
        depth,
        ...(seedAt === undefined ? {} : { seedAt }),
      });
    } catch (error) {
      releaseSlot();
      throw error;
    }
  }

  /** Abort a child whose activation never reached its caller; failures are contained. */
  async #abortUnpublished(child: SubagentChild): Promise<void> {
    try {
      await this.#ports.abortChild(child, "the activation was not published");
    } catch (error) {
      this.#report(error);
    }
  }

  /** Publish one activation in the process-local maps. */
  #track(input: {
    readonly child: SubagentChild;
    readonly label: string;
    readonly name: string;
    readonly parentSessionId: string;
    readonly delivery: "parent" | "caller";
    readonly releaseSlot: () => void;
  }): LiveActivation {
    const activation: LiveActivation = {
      child: input.child,
      label: input.label,
      name: input.name,
      parentSessionId: input.parentSessionId,
      delivery: input.delivery,
      result: deferred<SubagentResult>(),
      settled: signal(),
      releaseSlot: input.releaseSlot,
      disposePromise: undefined,
      interruptReason: undefined,
      completed: false,
    };
    this.#live.set(input.child.sessionId, activation);
    return activation;
  }

  /** Hand the task to the child and run its settlement detached from the start call. */
  #begin(activation: LiveActivation, spec: SubagentStartSpec): void {
    const guidedPrompt = promptWithReturnGuidance(
      activation.parentSessionId,
      spec.prompt,
      spec.toolPolicy,
    );
    void this.#settle(activation, guidedPrompt).catch((error: unknown) => {
      // #settle captures every port failure and resolves the result in its finally; a
      // value escaping it is a bookkeeping bug, reported rather than crashing the host.
      this.#report(error);
    });
  }

  /** The detached settlement pipeline: run, join the subtree, notify, release, resolve. */
  async #settle(activation: LiveActivation, prompt: string): Promise<void> {
    let terminal: SubagentResult | undefined;
    try {
      const outcome = await this.#runChild(activation, prompt);
      terminal = await this.#withSteerOutcome(
        activation.child.sessionId,
        toResult(outcome, activation.interruptReason),
      );
      await this.#notifyParent(activation, terminal);
    } finally {
      // Every path resolves the result and its settlement signal, so a caller awaiting
      // the result or disposing this activation can never hang on a contained failure.
      const captured = terminal ?? { output: "", stopReason: "error" as const };
      activation.releaseSlot();
      // Retain before the live entry disappears: a wait that starts between the two sees
      // one of them, never neither. Only the result and label are kept; transcripts stay
      // in the host's own session store.
      this.#rememberSettled(activation, captured);
      this.#live.delete(activation.child.sessionId);
      activation.completed = true;
      activation.result.resolve(captured);
      activation.settled.resolve();
    }
  }

  /**
   * Fold the activation's steers into its terminal result. A port failure is contained
   * and reads as `missed`: an unread steer must never disappear because the read failed.
   */
  async #withSteerOutcome(childId: string, result: SubagentResult): Promise<SubagentResult> {
    const steers = this.#steers.get(childId);
    if (steers === undefined) return result;
    this.#steers.delete(childId);
    let consumed = false;
    let missed = false;
    for (const steer of steers) {
      try {
        const state = await this.#ports.steerState({
          targetSessionId: childId,
          submissionId: steer.submissionId,
        });
        if (state === "consumed") consumed = true;
        else missed = true;
      } catch (error: unknown) {
        missed = true;
        this.#report(error);
      }
    }
    if (missed) return { ...result, steer: "missed" };
    return consumed ? { ...result, steer: "consumed" } : result;
  }

  /** Keep one settled activation for a later wait, evicting the oldest beyond the bound. */
  #rememberSettled(activation: LiveActivation, result: SubagentResult): void {
    const childId = activation.child.sessionId;
    // Re-inserting keeps the freshest settlements last, so eviction takes the oldest head.
    this.#settled.delete(childId);
    this.#settled.set(childId, { label: activation.label, name: activation.name, result });
    while (this.#settled.size > SETTLED_RETENTION_LIMIT) {
      const oldest = this.#settled.keys().next();
      if (oldest.done === true) return;
      this.#settled.delete(oldest.value);
    }
  }

  /**
   * Resolve one control call's `agent_id`, which may be a public session id, a root-relative
   * path, a bare name unique among the valid targets, or the existing display label. An
   * existing id wins over every name; then path, name and label in that order. A valid-target
   * match comes back as `target`, an existing id outside the valid targets as `id` (the
   * calling tool owns that refusal), and a miss as `none`.
   */
  async #resolveAgent(input: {
    readonly caller: SubagentFacts;
    readonly agentId: string;
    readonly scope: TargetScope;
  }): Promise<AgentTarget> {
    const candidates = await this.#targetCandidates(input.caller, input.scope);
    // A listed target's id wins first: the host's listing is the authority on which
    // sessions this caller may reach, and the name/label lookups share its projection.
    const byId = candidates.find((candidate) => candidate.id === input.agentId);
    if (byId !== undefined) {
      return { kind: "target", id: byId.id, label: byId.label, name: byId.name ?? byId.id };
    }
    // Ids before names: an input that is some existing session's id is never reinterpreted
    // as another session's name, even when that session is outside this call's targets.
    if ((await this.#ports.facts(input.agentId)) !== undefined) {
      return { kind: "id", id: input.agentId };
    }
    const byPath = candidates.filter((candidate) => candidate.path === input.agentId);
    if (byPath.length > 1) {
      throw this.#ambiguousAddress(input.agentId, "path", byPath);
    }
    const [pathMatch] = byPath;
    if (pathMatch !== undefined) {
      return {
        kind: "target",
        id: pathMatch.id,
        label: pathMatch.label,
        name: pathMatch.name ?? pathMatch.id,
      };
    }
    const byName = candidates.filter((candidate) => candidate.name === input.agentId);
    if (byName.length > 1) {
      throw this.#ambiguousAddress(input.agentId, "name", byName);
    }
    const [nameMatch] = byName;
    if (nameMatch !== undefined) {
      return {
        kind: "target",
        id: nameMatch.id,
        label: nameMatch.label,
        name: nameMatch.name ?? nameMatch.id,
      };
    }
    const byLabel = candidates.filter((candidate) => candidate.label === input.agentId);
    if (byLabel.length > 1) {
      throw this.#ambiguousAddress(input.agentId, "label", byLabel);
    }
    const [labelMatch] = byLabel;
    return labelMatch === undefined
      ? { kind: "none" }
      : {
          kind: "target",
          id: labelMatch.id,
          label: labelMatch.label,
          name: labelMatch.name ?? labelMatch.id,
        };
  }

  /** One ambiguous address's typed refusal, naming every candidate the input matched. */
  #ambiguousAddress(
    agentId: string,
    kind: "path" | "name" | "label",
    matches: readonly TargetCandidate[],
  ): SubagentError {
    return new SubagentError(
      `agent ${kind} "${agentId}" is ambiguous: it names ${matches.length} of the caller's ` +
        `valid targets (${matches.map((match) => match.id).join(", ")}); pass the session id instead`,
      "CHILD_UNAVAILABLE",
    );
  }

  /** The targets a control call may name: direct children and parent, or every descendant. */
  async #targetCandidates(
    caller: SubagentFacts,
    scope: TargetScope,
  ): Promise<readonly TargetCandidate[]> {
    if (scope === "descendants") {
      const rows = await this.#ports.listRows({
        callerSessionId: caller.sessionId,
        scope: "descendants",
      });
      return rows.map((row) => ({
        id: row.id,
        label: row.label,
        name: row.name,
        path: row.path,
      }));
    }
    const children = await this.#ports.listRows({
      callerSessionId: caller.sessionId,
      scope: "children",
    });
    const candidates: TargetCandidate[] = children.map((row) => ({
      id: row.id,
      label: row.label,
      name: row.name,
      path: row.path,
    }));
    if (caller.parentId !== undefined) {
      // The parent is not part of the children listing; its facts carry its title and
      // stable name, and the id alone is still a usable label when neither was recorded.
      const parent = await this.#ports.facts(caller.parentId);
      candidates.push({
        id: caller.parentId,
        label: parent?.title ?? caller.parentId,
        ...(parent?.name === undefined ? {} : { name: parent.name }),
      });
    }
    return candidates;
  }

  /**
   * The activation's result, or undefined when the timeout expires first. An abort rejects
   * with the signal's reason. Both exits clear the timer and the abort listener, and this
   * wait never touches the activation: a timeout leaves the child running.
   */
  async #waitOnActivation(
    activation: LiveActivation,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<SubagentResult | undefined> {
    signal?.throwIfAborted();
    return await new Promise<SubagentResult | undefined>((resolve, reject) => {
      let done = false;
      const finish = (settle: () => void): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        settle();
      };
      const onAbort = (): void => {
        finish(() => {
          reject(signal?.reason);
        });
      };
      const timer = setTimeout(() => {
        finish(() => {
          resolve(undefined);
        });
      }, timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      void activation.result.promise.then(
        (result) => {
          finish(() => {
            resolve(result);
          });
        },
        (error: unknown) => {
          finish(() => {
            reject(error);
          });
        },
      );
    });
  }

  /** Submit the task and wait for the child's owned descendants; never throws. */
  async #runChild(activation: LiveActivation, prompt: string): Promise<ChildRunOutcome> {
    let outcome: ChildRunOutcome;
    try {
      outcome = await this.#ports.startChild(activation.child, prompt);
    } catch (error) {
      // The port contract says this never rejects; a rejection still names a child that
      // failed to run, and its message becomes the settlement diagnostic.
      this.#report(error);
      outcome = { answer: "", status: "unanswered", reason: messageOf(error) };
    }
    try {
      await this.#ports.awaitIdle(activation.child);
    } catch (error) {
      // The captured result is the child's own; a descendant wait failure is a host
      // bookkeeping failure the parent notice need not contradict.
      this.#report(error);
    }
    return outcome;
  }

  /** Deliver the settlement notice to the parent model for parent delivery only. */
  async #notifyParent(activation: LiveActivation, result: SubagentResult): Promise<void> {
    if (activation.delivery !== "parent") return;
    try {
      await this.#ports.deliverNotice(this.#settlementDraft(activation, result));
    } catch (error) {
      // The child is settled either way: a missing notice is reported, never rethrown,
      // so the result and the slot release still complete.
      this.#report(error);
    }
  }

  /** The settlement notice draft: contracts' subagent-settled kind, source, form. */
  #settlementDraft(activation: LiveActivation, result: SubagentResult): SubagentNoticeDraft {
    const notice = settlementNotice(activation.child.sessionId, result, activation.name);
    return {
      targetSessionId: activation.parentSessionId,
      entryKind: SUBAGENT_SETTLED_ENTRY_KIND,
      source: SUBAGENT_SETTLED_SOURCE,
      producer: NOTICE_PRODUCER,
      form: NOTICE_FORM,
      text: notice.text,
      requestId: `da.subagent-settled:${activation.child.sessionId}`,
      data: {
        senderSessionId: activation.child.sessionId,
        ...(activation.name.length === 0 ? {} : { senderLabel: activation.name }),
        summary: notice.summary,
        stopReason: result.stopReason,
        // The reason is a fact the notice text also states; a client card reads it from
        // here instead of parsing prose. `toResult` keeps it only for an aborted child.
        ...(result.interruptReason === undefined
          ? {}
          : { interruptReason: result.interruptReason }),
      } satisfies SubagentSettlementNoticeData,
    };
  }

  /** Reserve one capacity slot in a root tree, or refuse admission. */
  #reserveSlot(rootSessionId: string): () => void {
    const capacity = this.#ports.maxActiveSubagents();
    const existing = this.#slots.get(rootSessionId);
    const slots = existing ?? new Set<symbol>();
    if (existing === undefined) this.#slots.set(rootSessionId, slots);
    if (slots.size >= capacity) {
      if (existing === undefined) this.#slots.delete(rootSessionId);
      throw new SubagentError(
        `subagent limit reached for root session "${rootSessionId}" (maxActiveSubagents: ${capacity}); ` +
          "wait for a live child to settle or finish this work with the current agents",
        "ACTIVATION_LIMIT_REACHED",
      );
    }
    const token = Symbol();
    slots.add(token);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      slots.delete(token);
      if (slots.size === 0 && this.#slots.get(rootSessionId) === slots) {
        this.#slots.delete(rootSessionId);
      }
    };
  }

  /** Stop one activation and await its settlement; idempotent, rejects on abort failure. */
  #disposeActivation(activation: LiveActivation): Promise<void> {
    if (activation.disposePromise !== undefined) return activation.disposePromise;
    activation.disposePromise = this.#stopActivation(activation);
    return activation.disposePromise;
  }

  async #stopActivation(activation: LiveActivation): Promise<void> {
    let failure: unknown;
    if (!activation.completed) {
      try {
        await this.#ports.abortChild(activation.child, "the subagent activation was disposed");
      } catch (error) {
        failure = error;
      }
    }
    // The settlement pipeline resolves this even when aborting failed: the result is the
    // child's captured outcome, and a teardown failure is reported by this rejection.
    await activation.settled.promise;
    if (failure !== undefined) throw failure;
  }

  /** Stop admission, join in-flight starts, then stop every published activation. */
  async #drain(): Promise<void> {
    await Promise.allSettled([...this.#admissions]);
    const failures = await Promise.all(
      [...this.#live.values()].map(async (activation) => {
        try {
          await this.#disposeActivation(activation);
          return undefined;
        } catch (error) {
          return error;
        }
      }),
    );
    const failure = failures.find((candidate) => candidate !== undefined);
    if (failure !== undefined) throw failure;
  }

  #assertAdmitting(): void {
    if (this.#disposing) {
      throw new SubagentError(
        "subagents are unavailable: the manager is disposed",
        "CHILD_UNAVAILABLE",
      );
    }
  }

  #report(error: unknown): void {
    try {
      this.#onReport?.(error);
    } catch {
      // A reporter's own failure is not reportable through the same channel; dropping it
      // keeps a contained failure from turning into a settlement failure.
    }
  }
}

/** The settled fields one wait result carries from the activation's captured result. */
function waitResultFields(result: SubagentResult): {
  readonly stopReason: SubagentResult["stopReason"];
  readonly output: string;
  readonly diagnostic?: string;
  readonly interruptReason?: string;
} {
  return {
    stopReason: result.stopReason,
    output: result.output,
    ...(result.diagnostic === undefined ? {} : { diagnostic: result.diagnostic }),
    ...(result.interruptReason === undefined ? {} : { interruptReason: result.interruptReason }),
  };
}

/**
 * Upstream's adjacent-Agent return guidance appended to a continuable child's initial task
 * (packages/subagent/subagent/src/continuation-messages.ts, withContinuableReturnGuidance).
 * The local child receives one text prompt, so the guidance is its final paragraph; the
 * parent id is JSON-encoded, exactly as the reference interpolates it.
 *
 * A read-only child's surface removes every subagent tool, `send_message` included, so the
 * guidance names the channel that child actually has: its final message is the result the
 * parent receives. Telling it to call a removed tool was a measured defect: the child tried
 * the call, the tool was absent, and it looped on `read` without ever returning a report.
 *
 * An orchestrator child keeps `send_message` and the delegation tools, so it gets the
 * progress channel plus the labeled reply contract its parent parses once.
 */
function promptWithReturnGuidance(
  parentSessionId: string,
  prompt: string,
  toolPolicy: SubagentToolPolicy | undefined,
): string {
  const parentId = JSON.stringify(parentSessionId);
  if (toolPolicy === "read-only") {
    return `${prompt}

Your parent agent id is ${parentId}. This child's tool surface has no messaging tools. End your turn with your complete, self-contained result as your final message; the parent receives it as your result. The parent shares your workspace but does not automatically receive your transcript, tool output, or reasoning.`;
  }
  if (toolPolicy === "orchestrator") {
    return `${prompt}

Your parent agent id is ${parentId}. You have \`send_message\`: send progress there when a finding changes what the parent should do next, and keep it short. Finish your turn with the result itself, opening with \`Status:\`, \`Path:\`, \`Summary:\`, \`Objections:\` and \`Not run:\` on their own lines. The parent reads the brief once; a result it cannot parse stops the run.`;
  }
  return (
    `${prompt}

Your parent agent id is ${parentId}. Before you finish, send your result to that agent with ` +
    `send_message({ agent_id: ${parentId}, message: "<self-contained result>" }). The parent shares your workspace but does not ` +
    "automatically receive your transcript, tool output, or reasoning. Send earlier messages as well when a finding " +
    "changes what the parent should do next; sending a message does not end your turn."
  );
}
