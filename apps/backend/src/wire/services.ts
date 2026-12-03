import type { Context } from "@earendil-works/chord/context";
import type { Conversation, ConversationId } from "@earendil-works/pi-durable";
import type { AppInfo, PermissionPresetKey } from "@durable-agents/contracts";
import type { Goal } from "@durable-agents/host-goal";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { Jobs } from "@durable-agents/host-jobs";
import type { PlanMode } from "@durable-agents/host-plan";
import type { ScheduleProvider } from "@durable-agents/host-schedule";
import type { HostSession, SessionRuntime as Runtime } from "@durable-agents/host-session";
import type { TerminalSessionService } from "@durable-agents/host-terminal";
import type { Skills } from "@durable-agents/host-skills";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import type { HostTools } from "@durable-agents/host-tools";
import type {
  DefaultWorkspaceResolution,
  HostWorkspaceRegistry,
} from "@durable-agents/host-workspace";
import type { ConfiguredLsp } from "@durable-agents/host-lsp";
import type { HostSettingsStore } from "../host-settings.js";
import type { CreationQueue } from "../open/creation-queue.js";
import type { WorkspaceSessionCreation } from "../open/session-creation.js";
import type { SessionCheckout } from "../open/session-checkout.js";
import type { ViewCache } from "../view/cache.js";
import type { SessionFeed } from "../view/feed.js";
import type { Presentation } from "../view/presentation.js";

/**
 * Everything the host's wire adapters read. The composition root builds this once,
 * after the open sequence has constructed and bound every provider, and hands each
 * binder a `Pick` of exactly the services it uses — no binder receives the whole
 * composition root or another binder.
 */
export interface HostServices {
  readonly runtime: Runtime;
  readonly context: Context;
  /** The root conversation: `submit`, `snapshot` and `settled` address it. */
  readonly root: Conversation;
  readonly storage: SessionJournalStorage;
  readonly sessions: HostSession;
  /** Every submit's in-flight checkout guard and optional first-turn creation, before journaling. */
  readonly sessionCheckout: SessionCheckout;
  readonly workspace: HostWorkspaceRegistry;
  readonly view: ViewCache;
  readonly presentation: Presentation;
  readonly feed: SessionFeed;
  readonly plan: PlanMode;
  readonly goal: Goal;
  /** The host-owned scheduler: task reads for the tools and the archive prune. */
  readonly schedule: ScheduleProvider;
  readonly decisions: InteractionBroker;
  readonly jobs: Jobs;
  readonly skills: Skills;
  readonly hostTools: HostTools;
  readonly hostSettings: HostSettingsStore;
  /** The configured LSP capability: status, warm-up, restart and the operational log ring. */
  readonly lspStack: ConfiguredLsp;
  /** The host's terminal capability service: the sandbox-mode fence reads its activity. */
  readonly terminals: TerminalSessionService;
  readonly app: AppInfo;
  readonly report: (error: unknown) => void;
  readonly dataDir: string;
  readonly dataDirReal: string;
  readonly creations: CreationQueue;
  /** Unqueued creation; caller must hold enqueueMutation. */
  readonly createWorkspaceSession: (input: WorkspaceSessionCreation) => Promise<string>;
  readonly enqueueMutation: <T>(run: () => Promise<T>) => Promise<T>;
  readonly resolveSession: (id: string) => ConversationId;
  readonly resolveSessionUuid: (id: string) => string;
  readonly resolveFirstUseWorkspace: () => Promise<DefaultWorkspaceResolution>;
  readonly narratePermission: (
    sessionId: string,
    previous: PermissionPresetKey,
    next: PermissionPresetKey,
  ) => Promise<void>;
  readonly scheduleGoalDrive: (id: ConversationId) => void;
}
