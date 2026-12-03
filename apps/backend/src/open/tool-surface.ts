import { resolve } from "node:path";
import { copyJson } from "@earendil-works/chord/json";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import type { Context } from "@earendil-works/chord/context";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { AgentDefinitions } from "@durable-agents/host-agent-definitions";
import type { Goal } from "@durable-agents/host-goal";
import type { PlanMode } from "@durable-agents/host-plan";
import type { ScheduleService } from "@durable-agents/host-schedule";
import type { Skills } from "@durable-agents/host-skills";
import {
  requireConversation,
  WorkingDirectoryMirror,
  type HostConversationContext,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import {
  createHostTools,
  WORKING_DIRECTORY_NOTICE_FORM,
  WORKING_DIRECTORY_NOTICE_KEY,
  WORKING_DIRECTORY_NOTICE_PRODUCER,
  WORKING_DIRECTORY_NOTICE_SOURCE,
  type HostTools,
} from "@durable-agents/host-tools";
import { createMemoryWriter } from "@durable-agents/host-memory";
import type { JobRegistry } from "@durable-agents/host-jobs";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { SandboxMode } from "@durable-agents/contracts";
import type { Subagents } from "@durable-agents/host-subagent";
import type { LspService } from "@durable-agents/host-lsp";
import type { TerminalSessionService } from "@durable-agents/host-terminal";
import type { OpenHostOptions } from "../host-contract.js";
import type { HostSettingsStore } from "../host-settings.js";
import { waitForDecision } from "../decision-wait.js";
import { ARTIFACT_DIR_NAME } from "./settings.js";

export interface ToolSurfaceDeps {
  readonly options: OpenHostOptions;
  readonly context: Context;
  readonly decisions: InteractionBroker;
  readonly jobs: JobRegistry;
  readonly subagents: Subagents;
  readonly isSubagent: (sessionId: string) => boolean;
  readonly plan: PlanMode;
  readonly goal: Goal;
  readonly schedule: ScheduleService;
  readonly skills: Skills;
  /** The declarative agent-definition registry the spawn tool reads. */
  readonly agentDefinitions: AgentDefinitions;
  /** The navigation seam; undefined when no server is configured at open. */
  readonly lsp: LspService | undefined;
  /**
   * The host's composed terminal service. `createHostTools` installs the six `terminal_*` tools
   * only when it holds a registered backend, so an unsupported platform advertises none of them.
   */
  readonly terminals: TerminalSessionService;
  readonly prompt: Parameters<typeof createHostTools>[0]["prompt"];
  readonly hostSettings: HostSettingsStore;
  readonly sandboxDefaultMode: () => SandboxMode;
  readonly presentationRefreshSession: (sessionId: string) => void;
  readonly directoryMirror: WorkingDirectoryMirror;
  readonly conversationContext: () => HostConversationContext | undefined;
  readonly runtime: () => Runtime | undefined;
  readonly report: (error: unknown) => void;
}

/**
 * Installs the host's model-facing tool surface: the plan document, the presented-files
 * declaration, the tool-result boundary, the background-job roster, the sandbox fields
 * and the policy contexts. The tools are installed before the harness exists, so any
 * provider they call is a proxy or a late-bound accessor over an object bound after
 * `Harness.open`; a tool call always runs after that binding.
 */
export function openToolSurface(deps: ToolSurfaceDeps): HostTools {
  const {
    options,
    context,
    decisions,
    jobs,
    subagents,
    isSubagent,
    plan,
    goal,
    schedule,
    skills,
    agentDefinitions,
    lsp,
    terminals,
    prompt,
    hostSettings,
    sandboxDefaultMode,
    presentationRefreshSession,
    directoryMirror,
    conversationContext,
    runtime,
    report,
  } = deps;
  const memorySettings = hostSettings.current().memory;
  return createHostTools({
    artifactDir: resolve(options.dataDir, ARTIFACT_DIR_NAME),
    estimateTokens: estimateTextTokens,
    decisions,
    jobs,
    subagents,
    isSubagent,
    plan,
    goal,
    schedule,
    skills,
    agentDefinitions,
    ...(lsp === undefined ? {} : { lsp }),
    // The terminal tools and their guidance, over the service `openHost` composed. The package
    // checks the backend registry itself, so a platform with no PTY backend advertises none.
    terminals,
    // The tool gate and the shell wrapper read the live document, so a Settings save
    // reaches the next tool call without rebuilding the registry.
    hostSettings: () => hostSettings.current(),
    // The bounded memory store, wired once from the settings' caps and the host data
    // directory. A disabled section installs no tool; the files stay on disk untouched.
    // A committed batch also commits the store's prompt record: the model sees the
    // record, never the file, and a compaction rebuild restores that same text.
    ...(memorySettings.enabled
      ? {
          memory: {
            writer: createMemoryWriter({
              dataDir: options.dataDir,
              caps: {
                agentNotesCap: memorySettings.agentNotesCap,
                userProfileCap: memorySettings.userProfileCap,
              },
            }),
            onWritten: async (rendered, store, sessionId) => {
              const owner = conversationContext();
              if (owner === undefined) return;
              const opened = runtime();
              if (opened === undefined) return;
              const conversation = await requireConversation(opened, context, sessionId);
              await owner.admitMemorySnapshot(conversation, store, rendered);
            },
          },
        }
      : {}),
    // The sandbox seam: the shell schema fields, the file-tool fence and the model-facing
    // policy context are installed only when the host composes confinement.
    sandbox: {
      defaultMode: sandboxDefaultMode,
      additionalWritableRoots: () => hostSettings.current().sandbox.additionalWritableRoots,
    },
    // The selfdev reload seam: installed only when `main.ts` runs under the supervisor,
    // so every ordinary host omits the tool instead of offering a restart nothing respawns.
    ...(options.reload === undefined ? {} : { reload: options.reload }),
    // The app owns the Chord helpers; the package composes the surface and passes them
    // to its wraps instead of importing Chord.
    copyJson,
    hold: () => withCancel(BACKGROUND_CONTEXT),
    waitForDecision,
    // A job registers, is promoted or settles outside the conversation's commit path, so
    // no frame follows it on its own. Re-present the watched session instead: that frame
    // is the page's only roster update path (the page never polls the registry).
    onJobsChanged: (sessionId) => presentationRefreshSession(sessionId),
    // Every model-visible context the host injects goes through the one prompt registry.
    prompt,
    // One successful read/write/edit is a discovery trigger for agent instructions; the
    // reconcile admits a queued write (never waits its placement), so it cannot deadlock a
    // tool round. A failure is reported and never fails the tool result.
    onFileTouched: (sessionId, path) => conversationContext()?.onFileTouched(sessionId, path),
    onFileTouchedError: (error) => report(error),
    // The loop check's nudge: a repeated identical call is admitted as one sourced-context
    // entry. The detached method resolves the conversation itself, so a call made before
    // the runtime resolves is dropped instead of requiring one here.
    onRepeatCall: (repeat) => conversationContext()?.admitLoopReminder(repeat.sessionId, repeat),
    onRepeatCallError: (error) => report(error),
    onReport: report,
    onDirectoryChanged: async (change) => {
      directoryMirror.set(change.sessionId, change.next);
      const owner = conversationContext();
      if (owner === undefined) return;
      const opened = runtime();
      if (opened === undefined) return;
      const conversation = await requireConversation(opened, context, change.sessionId);
      await owner.admitNotice(
        conversation,
        {
          source: WORKING_DIRECTORY_NOTICE_SOURCE,
          producer: WORKING_DIRECTORY_NOTICE_PRODUCER,
          text: change.notice,
          form: WORKING_DIRECTORY_NOTICE_FORM,
        },
        WORKING_DIRECTORY_NOTICE_KEY,
      );
      await owner.ensureSessionContext(conversation);
    },
  });
}
