/**
 * The subagent capability's public contract: the service the model tools call, the
 * activation lifetime, and the host ports the manager needs.
 *
 * Ported from upstream's ctx.subagents seam (packages/subagent/subagent):
 * a provider registry, one managed activation per child, parent/caller delivery, and
 * discovery. The local child is a durable pi-durable conversation; the app's ports own
 * session creation, the detached submit, notice delivery and interruption, so this
 * package stays a pure manager over a narrow environment.
 */

import type { HostNoticeData, SubagentStopReason } from "@durable-agents/contracts";
import type { EntryId, TaskId } from "@earendil-works/pi-durable";

export type { SubagentStopReason } from "@durable-agents/contracts";

/** The in-process delegation backends AD2 ports. */
export type SubagentProviderName = "spawn" | "fork";

/**
 * The child's tool-surface policy. `inherit` (the default) offers the parent's composed
 * tools minus the host's child exclusions; `read-only` additionally drops every tool the
 * host does not put on its read-only child allowlist; `orchestrator` offers the read-only
 * surface plus `read_tool_output`, `write`, `edit` and the five delegation tools. This is
 * tool removal, not process isolation: the child keeps the session's sandbox, permission
 * preset, model and cwd.
 */
export type SubagentToolPolicy = "inherit" | "read-only" | "orchestrator";

/**
 * The agent definition a start was resolved from, as the tool hands it to the manager.
 * The id addresses the definition for diagnostics; the optional model is the opaque
 * model id the definition declared. An absent model inherits the parent's provider and
 * model. The host resolves and validates it against its own catalog at admission.
 */
export interface SubagentDefinitionSelection {
  readonly id: string;
  readonly model?: string;
}

/** The one result a parent or caller receives after teardown. */
export interface SubagentResult {
  /** The child's closing text, empty when it left none. */
  readonly output: string;
  readonly stopReason: SubagentStopReason;
  /** A non-fatal diagnostic the child recorded (a denied operation, a tool failure). */
  readonly diagnostic?: string;
  /** Why the caller asked this child to stop, when it was interrupted through the manager. */
  readonly interruptReason?: string;
  /**
   * The steers delivered to this child during the activation, as the settlement found
   * them: `consumed` when at least one was read and none was missed, `missed` when any
   * was still unread when the child finished. Absent when no steer was sent. The send
   * call itself reports `admitted` — a receipt, not proof of reading.
   */
  readonly steer?: "consumed" | "missed";
}

/** What one accepted `send_message` returns: the durable receipt, and its admission state. */
export interface SubagentSendResult {
  readonly messageId: string;
  /** Always `admitted`: delivery was accepted, not read; the settlement reports more. */
  readonly delivery: "admitted";
}

/**
 * One `waitFor` outcome: the settled child's account, the timeout that left it running,
 * or a child this manager no longer holds a settlement for. A timed-out or unavailable
 * wait never cancels the child.
 */
export type SubagentWaitResult = {
  /** The resolved target's public session id. */
  readonly id: string;
  /** The resolved target's display label. */
  readonly label: string;
  /** The target's stable address name, or its id when no name was recorded. */
  readonly name: string;
  /**
   * `settled` carries the child's terminal result; `timedOut` means the timeout expired
   * first; `unavailable` means the child is a known descendant but this manager holds
   * neither a live activation nor a retained settlement for it.
   */
  readonly status: "settled" | "timedOut" | "unavailable";
  /** True only for `timedOut`, as a convenience beside the status discriminant. */
  readonly timedOut: boolean;
  /** Present once settled. */
  readonly stopReason?: SubagentStopReason;
  /** The child's closing text when it settled; empty when it left none. */
  readonly output?: string;
  /** A non-fatal diagnostic the child recorded. */
  readonly diagnostic?: string;
  /** Why the child was interrupted, when its caller supplied a reason. */
  readonly interruptReason?: string;
};

/** The stable failure codes a start, message, interrupt, wait or listing can answer with. */
export type SubagentErrorCode =
  | "ACTIVATION_LIMIT_REACHED"
  | "SUBAGENT_DEPTH_EXCEEDED"
  | "UNAUTHORIZED"
  | "CHILD_UNAVAILABLE"
  | "MESSAGE_REFUSED"
  | "INTERRUPT_REFUSED"
  | "SUBTREE_INVALID"
  /** A supplied subagent name is not the accepted lower-case pattern or is `lead`. */
  | "AGENT_NAME_INVALID"
  /** A supplied subagent name is already taken by a sibling. */
  | "AGENT_NAME_TAKEN"
  /** A wait timeout the manager or the `wait_agent` tool refused as unusable. */
  | "WAIT_INVALID_TIMEOUT";

/** A typed, located failure. */
export class SubagentError extends Error {
  readonly code: SubagentErrorCode;
  constructor(message: string, code: SubagentErrorCode) {
    super(message);
    this.name = "SubagentError";
    this.code = code;
  }
}

/** One start request from a model tool or a programmatic caller. */
export interface SubagentStartSpec {
  readonly provider: SubagentProviderName;
  /** The short display label, also the child's title and its row label. */
  readonly label: string;
  /**
   * The stable address name, unique among the caller's direct children. An omitted name
   * is generated as `agent-1`, `agent-2`, and so on.
   */
  readonly name?: string;
  /** The complete task text. */
  readonly prompt: string;
  /** Optional agent instructions stored on the child, separate from its first user entry. */
  readonly instructions?: string;
  /** Optional definition policy forwarded for the host's later instruction-file decision. */
  readonly omitInstructions?: boolean;
  /**
   * The child's tool-surface policy; omitted means `inherit`. A `read-only` child is
   * created with the host's read-only allowlist, which is how a declarative agent
   * definition starts a reviewer that cannot write.
   */
  readonly toolPolicy?: SubagentToolPolicy;
  /** The caller's effective directory, or undefined to inherit the session root. */
  readonly cwd?: string;
  /** The caller's numeric conversation id, for host lookups and notice delivery. */
  readonly parentConversationId: string;
  /**
   * The definition this start was resolved from, when a definition started it. A
   * definition child is a fresh spawn; its declared model is selected here and the
   * definition's id names the dispatch in a refusal. Absent for generic starts.
   */
  readonly definition?: SubagentDefinitionSelection;
  /** The calling tool task, so the child is owned by the call that started it. */
  readonly ownerTaskId: TaskId;
  /** Parent delivery notifies the model; caller delivery only returns the result. */
  readonly delivery: "parent" | "caller";
  /** Cancels unpublished work only. */
  readonly signal?: AbortSignal;
}

/** One managed child execution. */
export interface SubagentActivation {
  /** The child session's public id. */
  readonly childId: string;
  /** The child's stable address name, unique among its creator's direct children. */
  readonly name: string;
  /** Resolves after teardown, notice delivery and slot release; never rejects. */
  readonly result: Promise<SubagentResult>;
  /** Stop this exact activation and its owned descendants; idempotent. */
  dispose(): Promise<void>;
}

/** One listing row's status: turn activity, or why this row's own descriptor is unreadable. */
export type SubagentListStatus = "running" | "inactive" | "corrupt" | "unsupported" | "unavailable";

/** One catalog row the control tool and the header surface can read. */
export interface SubagentRow {
  /** The child's public session id. */
  readonly id: string;
  /** The stable address name; an old child without one falls back to its id. */
  readonly name: string;
  /** The root-relative slash path; an old child's segment falls back to its id. */
  readonly path: string;
  readonly label: string;
  readonly parentSessionId?: string;
  readonly depth: number;
  readonly status: SubagentListStatus;
  /** Why a `corrupt`, `unsupported` or `unavailable` row cannot be read. */
  readonly detail?: string;
  readonly mode: SubagentProviderName | "unknown";
}

/** One whole-tree listing: the root row the caller may not address, and its descendants. */
export interface SubagentTree {
  readonly root: SubagentRow;
  readonly rows: readonly SubagentRow[];
}

/** The listing scope: direct children or every descendant. */
export type SubagentScope = "children" | "descendants";

/** The service the model tools call. One instance per host. */
export interface Subagents {
  /** Start one managed child and return at once (the parent is notified on settlement). */
  startActivation(spec: SubagentStartSpec): Promise<SubagentActivation>;
  /**
   * Send one adjacent-agent message; returns the accepted message id. The caller is
   * named by its numeric conversation id (the tool's native identity); the manager
   * resolves it to the public session id the ports speak. The target is a public
   * session id or the unique label of a direct child or the direct parent.
   */
  sendMessage(input: {
    readonly fromConversationId: string;
    readonly toAgentId: string;
    readonly message: string;
  }): Promise<SubagentSendResult>;
  /**
   * Interrupt one descendant's current turn, preserving its inbox. The target is a
   * public session id or the unique label of a descendant. A supplied reason is
   * recorded on the live activation and carried into its settlement notice.
   */
  interrupt(input: {
    readonly callerConversationId: string;
    readonly targetAgentId: string;
    readonly reason?: string;
  }): Promise<"accepted">;
  /**
   * Wait for one descendant's activation to settle without cancelling it. The target
   * is a public session id or the unique label of a descendant. Resolves with the
   * settled result (live or retained), the timeout, or `unavailable` when the child
   * settled before this manager retained it.
   */
  waitFor(input: {
    readonly callerConversationId: string;
    readonly agentId: string;
    readonly timeoutMs: number;
    /** Cancels the wait only; the child keeps running. */
    readonly signal?: AbortSignal;
  }): Promise<SubagentWaitResult>;
  /** The whole tree from the caller's root, including the root row and every descendant. */
  listAgentTree(input: { readonly callerConversationId: string }): Promise<SubagentTree>;
  /** Stop admitting and dispose every live activation. */
  dispose(): Promise<void>;
}

/** The child session the host factory created for one start. */
export interface SubagentChild {
  readonly sessionId: string;
  /** The internal pi-durable conversation id, as its decimal string. */
  readonly conversationId: string;
}

/** One child's submitted run, as the host submit path reports it. */
export interface ChildRunOutcome {
  readonly answer: string;
  readonly status: "done" | "unanswered" | "queued";
  readonly reason?: string;
  /** True when the child's run was aborted (a stop or teardown). */
  readonly aborted?: boolean;
}

/** One session's lineage and status facts, as the manager needs them. */
export interface SubagentFacts {
  readonly sessionId: string;
  readonly parentId?: string;
  readonly delegationDepth: number;
  readonly title?: string;
  /** The stable address name, when the session's subagent descriptor records one. */
  readonly name?: string;
  readonly running: boolean;
}

/** What the host factory must supply to create one child. */
export interface ChildCreation {
  readonly parentSessionId: string;
  readonly parentConversationId: string;
  readonly ownerTaskId: TaskId;
  readonly provider: SubagentProviderName;
  readonly label: string;
  /** The stable address name resolved from the start spec or generated by the manager. */
  readonly name: string;
  readonly cwd: string | undefined;
  /** The start spec's tool policy; omitted means `inherit`. The host applies it. */
  readonly toolPolicy?: SubagentToolPolicy;
  /** The definition selection the start spec carried, forwarded unchanged. */
  readonly definition?: SubagentDefinitionSelection;
  /** Optional agent instructions forwarded unchanged from the start spec. */
  readonly instructions?: string;
  /** Optional instruction-file omission forwarded unchanged from the start spec. */
  readonly omitInstructions?: boolean;
  /** The child's delegation depth (the parent's + 1). */
  readonly depth: number;
  /** The fork seed boundary; absent for spawn or an empty fork. */
  readonly seedAt?: EntryId;
}

/** One sourced notice or relay the manager delivers to a target session. */
export interface SubagentNoticeDraft {
  readonly targetSessionId: string;
  readonly entryKind: string;
  readonly source: string;
  readonly producer: string;
  readonly form: "notice" | "relay";
  readonly text: string;
  /** Conversation-scoped idempotency key for the input admission. */
  readonly requestId: string;
  readonly data: HostNoticeData;
}

/** The host composition behind the manager. */
export interface SubagentPorts {
  /** Create the child session (spawn or fork) and write its creation facts. */
  createChild(input: ChildCreation): Promise<SubagentChild>;
  /** Submit the task and resolve when its run settles; never rejects. */
  startChild(child: SubagentChild, prompt: string): Promise<ChildRunOutcome>;
  /** Wait for the child's owned descendants after the submitted run. */
  awaitIdle(child: SubagentChild): Promise<void>;
  /** Abort the child's subtree and await cleanup. */
  abortChild(child: SubagentChild, reason?: string): Promise<void>;
  /** Deliver one sourced notice/relay through the host's notice path. */
  deliverNotice(draft: SubagentNoticeDraft): Promise<{ readonly submissionId: string }>;
  /**
   * Whether one delivered steer was read by the target before it settled: a committed
   * assistant entry after the message's entry is `consumed`; a queued, unplaced, or
   * never-answered message is `missed`. The host owns the transcript read.
   */
  steerState(input: {
    readonly targetSessionId: string;
    readonly submissionId: string;
  }): Promise<"consumed" | "missed">;
  /** The public session id for one numeric conversation id, or undefined. */
  sessionIdOf(conversationId: string): Promise<string | undefined>;
  /** One session's lineage/status facts, or undefined when it is gone. */
  facts(sessionId: string): Promise<SubagentFacts | undefined>;
  /** The top-level session of a lineage (walks parentId). */
  rootOf(sessionId: string): Promise<string>;
  /** The parent's completed-turn seed boundary, or undefined for an empty seed. */
  forkSeedAt(parentSessionId: string): Promise<EntryId | undefined>;
  /** Interrupt one session's current run, preserving its inbox. */
  interruptRun(sessionId: string): Promise<"requested" | "not-running">;
  /** The manager's listing projection over the host's session facts. */
  listRows(input: {
    readonly callerSessionId: string;
    readonly scope: SubagentScope;
  }): Promise<readonly SubagentRow[]>;
  /** The live settings reader; sampled at every start and listing. */
  readonly maxDepth: () => number;
  readonly maxActiveSubagents: () => number;
}
