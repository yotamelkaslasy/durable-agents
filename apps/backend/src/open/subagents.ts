import type { HostSettings } from "@durable-agents/contracts";
import type { JobRegistry } from "@durable-agents/host-jobs";
import {
  hasLiveRun,
  liveInputEntryIds,
  type SessionModelCatalog,
} from "@durable-agents/host-session";
import {
  SubagentManager,
  type Subagents,
  type SubagentStorageFacts,
} from "@durable-agents/host-subagent";
import { createJobNoticeProducer } from "../job-notices.js";
import { createSubagentPorts, type SubagentPortsOptions } from "../subagents.js";

/** What the second phase needs: the session lifecycle, the context owner and the tools. */
interface SubagentDelegationBindDeps {
  readonly runtime: SubagentPortsOptions["harness"];
  readonly context: SubagentPortsOptions["context"];
  readonly storage: SubagentStorageFacts;
  /** The host's one session model catalog; forwarded to the ports, never rebuilt. */
  readonly catalog: SessionModelCatalog;
  readonly sessions: SubagentPortsOptions["sessions"];
  readonly settings: () => HostSettings;
  readonly presentation: SubagentPortsOptions["presentation"];
  readonly conversationContext: SubagentPortsOptions["conversationContext"];
  readonly plan: SubagentPortsOptions["plan"];
  readonly goal: SubagentPortsOptions["goal"];
  readonly childExcludedTools: SubagentPortsOptions["childExcludedTools"];
  readonly childToolPolicies: SubagentPortsOptions["childToolPolicies"];
  readonly jobs: JobRegistry;
  readonly terminals: SubagentPortsOptions["terminals"];
  readonly report: (error: unknown) => void;
  /** Recovery binds child ports without admitting automatic job notices. */
  readonly startNotices?: boolean;
}

export interface SubagentDelegation {
  /** The model-facing service the tool surface calls; a proxy until the manager binds. */
  readonly service: Subagents;
  /** Whether a session is a delegated child (its durable header says so). */
  readonly isSubagent: (sessionId: string) => boolean;
  /** Seeds the durable child sessions replayed from the store, before the manager binds. */
  seed(
    headers: readonly {
      readonly id: string;
      readonly conversation: string;
      readonly origin?: "subagent";
    }[],
  ): void;
  /**
   * Builds the management ports over the opened session lifecycle and binds the one
   * manager. Returns the job-notice producer's disposer; the host closes it before the
   * job registry drains.
   */
  bind(deps: SubagentDelegationBindDeps): {
    readonly startNotices: () => void;
    readonly disposeNotices: () => void;
  };
}

export interface SubagentDelegationOptions {
  readonly report: (error: unknown) => void;
  /** Registers the child-only delegation prompt context on the host's prompt registry. */
  readonly registerDelegationContext: (isSubagent: (sessionId: string) => boolean) => void;
}

/**
 * The two-phase subagent composition. The tool surface is installed before the harness
 * exists, so the `Subagents` service it receives is a proxy over a manager bound after
 * `Harness.open`; a tool call always runs after that binding. The predicate seeds from
 * the durable session headers so a reopened child keeps its scope and prompt context.
 */
export function createSubagentDelegation(options: SubagentDelegationOptions): SubagentDelegation {
  const children = new Set<string>();
  const isSubagent = (sessionId: string): boolean => children.has(sessionId);
  options.registerDelegationContext(isSubagent);
  let manager: Subagents | undefined;
  const requireManager = (): Subagents => {
    if (manager === undefined) {
      throw new Error("the subagent manager is not bound yet");
    }
    return manager;
  };
  const service: Subagents = {
    startActivation: (spec) => requireManager().startActivation(spec),
    sendMessage: (input) => requireManager().sendMessage(input),
    interrupt: (input) => requireManager().interrupt(input),
    waitFor: (input) => requireManager().waitFor(input),
    listAgentTree: (input) => requireManager().listAgentTree(input),
    dispose: async () => {
      await manager?.dispose();
    },
  };
  return {
    service,
    isSubagent,
    seed(headers) {
      // Every durable subagent session seeds the predicate and the delegation context, so
      // a reopened child keeps its fixed scope and its child-only prompt context.
      for (const header of headers) {
        if (header.origin !== "subagent") continue;
        children.add(header.id);
        children.add(header.conversation);
      }
    },
    bind(deps) {
      const ports = createSubagentPorts({
        harness: deps.runtime,
        context: deps.context,
        storage: {
          sessionIdFor: (id) => deps.storage.sessionIdFor(id),
          conversationIdFor: (id) => deps.storage.conversationIdFor(id),
          sessionHeaders: () => deps.storage.sessionHeaders(),
        },
        catalog: deps.catalog,
        sessions: deps.sessions,
        hostSettings: deps.settings,
        presentation: deps.presentation,
        conversationContext: deps.conversationContext,
        plan: deps.plan,
        goal: deps.goal,
        jobs: deps.jobs,
        terminals: deps.terminals,
        childExcludedTools: deps.childExcludedTools,
        childToolPolicies: deps.childToolPolicies,
        hasLiveRun: (uuid) => hasLiveRun(deps.runtime, deps.context, deps.storage, uuid),
        liveInputEntryIds: (conversation) =>
          liveInputEntryIds(deps.runtime, deps.context, conversation),
        onChildCreated: (publicId, numeric) => {
          children.add(publicId);
          children.add(numeric);
        },
        onReport: deps.report,
      });
      manager = new SubagentManager({ ports, onReport: deps.report });
      let notices: ReturnType<typeof createJobNoticeProducer> | undefined;
      const startNotices = (): void => {
        if (notices !== undefined) return;
        notices = createJobNoticeProducer({
          jobs: deps.jobs,
          sessionIdOf: (numeric) => deps.storage.sessionIdFor(numeric),
          deliverNotice: (draft) => ports.deliverNotice(draft),
          onReport: deps.report,
        });
      };
      if (deps.startNotices !== false) startNotices();
      return { startNotices, disposeNotices: () => notices?.dispose() };
    },
  };
}
