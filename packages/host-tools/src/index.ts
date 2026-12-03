import {
  defineExtension,
  wrapTool,
  wrapSection,
  type Extension,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import { CODEMODE_TOOL_NAME, createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import {
  createJobKill,
  createJobList,
  createJobOutput,
  type CopyJson,
  type JobHold,
  type JobRegistry,
  withJobTracking,
} from "@durable-agents/host-jobs";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { LspService } from "@durable-agents/host-lsp";
import type { Goal } from "@durable-agents/host-goal";
import type { ScheduleService } from "@durable-agents/host-schedule";
import type { PlanMode } from "@durable-agents/host-plan";
import type { AgentDefinitions } from "@durable-agents/host-agent-definitions";
import type { Skills } from "@durable-agents/host-skills";
import type { Subagents } from "@durable-agents/host-subagent";
import type { TerminalSessionService } from "@durable-agents/host-terminal";
import { createPromptExtension, type PromptRegistry } from "@durable-agents/host-system-prompt";
import type { HostSettings, PermissionPresetKey, SandboxMode } from "@durable-agents/contracts";
import { registerTerminalGuidance, registerToolGuidance } from "./prompt-guidance.js";
import { createGoalTools, registerGoalGuidance } from "./goal.js";
import { createScheduleTools, registerScheduleGuidance } from "./schedule-tools.js";
import { createExitPlanModeTool } from "./exit-plan-mode.js";
import { createAskUserQuestionTool } from "./ask-user-question.js";
import { createArtifactStore, type ArtifactStore } from "./artifact-store.js";
import { withBoundedResults, withSanitizedText } from "./bound-results.js";
import { classifiedAs } from "./classification.js";
import {
  COMMAND_FLOOR_EXTENSION_NAME,
  COMMAND_TOOL_NAMES,
  withCommandFloor,
} from "./command-floor.js";
import { withFileErrorCodes } from "./file-error.js";
import { withFileObservation, withShellObservation, type FileTouch } from "./file-observation.js";
import { withPermissionGate } from "./permission-gate.js";
import { withFileSandboxFence } from "./sandbox-fence.js";
import { registerSandboxPolicyContext } from "./sandbox-policy-context.js";
import {
  PermissionPresetMirror,
  registerPermissionPresetContext,
} from "./permission-preset-context.js";
import {
  createWorkingDirectoryTool,
  effectiveDirectoryForCall,
  withEffectiveDirectory,
  type DirectoryChange,
} from "./working-directory.js";
import { withShellSandbox } from "./sandbox-shell.js";
import { createGitWorktree, countPoolCheckouts } from "@durable-agents/host-workspace";
import { createWorktreeTool } from "./create-worktree.js";
import { presentTool } from "./present.js";
import { createReadToolOutput } from "./read-tool-output.js";
import { withReadDetails } from "./read-details.js";
import { createSearchTools } from "./search.js";
import { withSecretPathRefusal } from "./secret-path.js";
import { withShellLimits } from "./shell-limits.js";
import { createLspTool } from "./lsp-tool.js";
import { createWebFetchTool } from "./web-fetch.js";
import { createSkillTool } from "./skill-tool.js";
import { createSkillManageTool } from "./skill-manage-tool.js";
import { createMemoryTool, type MemoryToolSeam } from "./memory-tool.js";
import { createSubagentControlTools } from "./subagent-control.js";
import { createSubagentTool } from "./subagent.js";
import { createTerminalTools } from "./terminal.js";
import { withStructuredDetails } from "./structured-details.js";
import { withCodeModeResults, withNestedResultObservation } from "./code-mode-results.js";
import {
  LOOP_HYGIENE_EXTENSION_NAME,
  LoopHygiene,
  withRepeatCallObservation,
  type RepeatCall,
} from "./loop-hygiene.js";
import { withCodeModeDescription } from "./codemode-description.js";
import { withCodeModeVisibility } from "./codemode-visibility.js";
import { todoWriteTool } from "./todo.js";
import { createHostReload, type HostReloadPort } from "./reload.js";
import type { WaitForDecision } from "./types.js";

export { FILE_NOT_OBSERVED, FILE_STALE_VERSION } from "./file-observation.js";
export type { FileObservationHooks, FileTouch } from "./file-observation.js";
export {
  LOOP_HYGIENE_EXTENSION_NAME,
  LOOP_HYGIENE_MAX_SESSIONS,
  LOOP_HYGIENE_PREVIEW_CHARS,
  LOOP_HYGIENE_THRESHOLDS,
  LoopHygiene,
  canonicalToolArguments,
  withRepeatCallObservation,
} from "./loop-hygiene.js";
export type { LoopHygieneHooks, LoopHygieneOptions, RepeatCall } from "./loop-hygiene.js";

/**
 * The host tool surface this phase can really run: `todo_write`, `present`, `working_directory`,
 * `create_worktree`, the
 * workspace's `list_files`/`glob_files`/`grep_files`, the read-only `lsp` navigation tool
 * when the host passes its seam, the always-installed read-only `web_fetch` tool, the
 * waiting-decision tools
 * (`ask_user_question`, `exit_plan_mode`) and their permission gate, plan mode's guidance
 * on the write-class tools, the 12,500-token/24 KB artifact boundary with `read_tool_output`, the
 * background-job roster, Code Mode's host-side `codemode` tool, and — when the host
 * passes its subagent service — the six delegation and control tools (`subagent`,
 * `subagent_fork`, `send_message`, `interrupt_agent`, `list_agents`, `wait_agent`), when the host
 * passes a terminal service with a registered backend — the six `terminal_*` tools and
 * their `tool-pty` guidance section — the read-only `skill` loader, the gated
 * `skill_manage` authoring tool when the skills seam is writable — and, only under the
 * `selfdev` supervisor, the `reload_host` tool with its `afterTools` restart hook.
 *
 * Each extension is separate because the host installs them into one registry and
 * the default agent selection is every installed extension. The boundary,
 * job-tracking, structured-details and secret-path extensions carry `wraps`; a
 * `wrapTool` target is resolved by name at agent resolution, so a name the host
 * did not install is simply skipped. Code Mode's scripts call the conversation's
 * tools as nested calls, and a nested call resolves the wrapped callable surface, so
 * the permission, secret-path and result-boundary wraps apply to it too.
 *
 * The factory also returns the surface's `close()`: the host calls it before
 * `harness.close()` so the process-owned work this surface started — the background
 * commands behind the job roster, the persistent terminals it composed, and Code Mode's
 * worker-backed QuickJS sandbox — is stopped instead of outliving the process.
 *
 * **The boundary extension must stay last in the returned array.** Wraps are
 * applied in extension order with the last wrap outermost
 * (`pi-durable/dist/harness/agent.js`'s `resolveAgent`), so last is what lets the
 * boundary see — and bound — every result the other wrappers compose: the job
 * promotion handoff (whose hint must survive head retention) and the structured
 * details `withStructuredDetails` promotes from a shell's structured output. The
 * loop-hygiene extension sits next-to-last, the command floor immediately inside it,
 * and the execution-mode policy inside that: every preset and every future bypass
 * passes through the floor before the permission gate can park an approval. The loop
 * check's copy is per-call evidence, not a prompt section: it is admitted only when a
 * call actually repeats.
 *
 * The package composes the surface but owns no provider and no storage: `openHost`
 * constructs the job registry, the decision broker and the plan-mode state, and
 * passes the app's Chord helpers in. That is why the options carry `copyJson`,
 * `hold` and `waitForDecision`: a host package does not import Chord.
 */
export interface HostToolsOptions {
  /** The host-local directory artifacts spill under. Never inside the session workspace. */
  readonly artifactDir: string;
  /**
   * The host's live settings reader (`settings.json`, owned by the app). Supplied,
   * the shell tools take their default timeout and output window from `shell`, the
   * tool-result boundary takes its byte/token ceilings and retained head/tail from
   * `toolResults`, and a session with no `da.permission` document uses
   * `general.defaultPermission`; the getter is read at resolution and again on every
   * call, so a Settings save lands without a restart. Omitted: Pi's own shell
   * behavior, the boundary's defaults and `auto`.
   */
  readonly hostSettings?: () => HostSettings;
  /** Pi's text-token estimator, supplied by the host so this package has no pi-ai dependency edge. */
  readonly estimateTokens?: (text: string) => number;
  /**
   * The fallback wait before a foreground command is promoted to a background job,
   * in milliseconds, used only when the call has no effective timeout (the shell
   * policy sets none and the model asked for none). A call with a timeout is promoted
   * at that timeout instead. Defaults to the reference's own 30 s shell wait.
   */
  readonly foregroundWaitMs?: number;
  /**
   * Called after a command registers, is promoted, or settles, and after a background
   * terminal send (`pty-send`) registers or settles. The host passes the presentation's
   * per-session refresh so the session's watched view frame is the only path a live job
   * row appears or a settled one disappears through: the page never polls the roster.
   */
  readonly onJobsChanged?: (sessionId: string) => void;
  /**
   * The host's waiting-decision broker. The approval gate and the two interrupt
   * tools (`ask_user_question`, `exit_plan_mode`) are installed only when it is given:
   * a host with no way to resolve a wait must not offer a tool that parks one.
   */
  readonly decisions?: InteractionBroker;
  /**
   * The one registry `openHost` constructed. The installer does not construct a
   * second one: command tracking and the model tools share this instance, and the
   * host's presentation reads it too.
   */
  readonly jobs: JobRegistry;
  /**
   * The host's plan-mode state, from `@durable-agents/host-plan`. The plan-mode gate
   * receives this interface, not the whole `Host`; the installer does not construct
   * a provider or read the plan documents itself.
   */
  readonly plan: PlanMode;
  /**
   * The host's goal state, from `@durable-agents/host-goal`. Given, this package installs
   * the three goal tools (`get_goal`, `create_goal`, `update_goal`) and their guidance
   * section; the installer constructs no provider and reads no goal document itself.
   * Omitted, the host has no goal capability and the tools are absent.
   */
  readonly goal?: Goal;
  /**
   * The host's scheduler, from \`@durable-agents/host-schedule\`. Given, this package installs
   * the four schedule tools (\`schedule_create\`, \`schedule_list\`, \`schedule_view\`,
   * \`schedule_edit\`) and their guidance section; the installer constructs no provider and
   * reads no schedule document itself. Omitted, the host has no scheduler and the tools are absent.
   */
  readonly schedule?: ScheduleService;
  /**
   * The host's own reload seam. Supplied only when the host runs under the `selfdev`
   * supervisor (`apps/backend/src/selfdev.ts`): this package installs `reload_host`,
   * which validates through the seam and, from the round's `afterTools` hook, asks the
   * app to restart. Omitted — every `pnpm dev` and `pnpm start` host — the tool is not
   * offered, because a host with no supervisor would exit and never come back.
   */
  readonly reload?: HostReloadPort;
  /**
   * The host's skill capability, from `@durable-agents/host-skills`. Installed only
   * when given: a host with no discovery must not advertise a `skill` loader whose
   * source is absent. A seam that also carries `write` installs `skill_manage` (the
   * authoring tool); a read-only seam installs only the loader. The catalog context is
   * `host-session`'s, not this package's; the installer does not construct a provider.
   */
  readonly skills?: Skills;
  /**
   * The host's LSP capability seam, from `@durable-agents/host-lsp` (`createLspService()` plus
   * registered providers). Installed only when given: a host with no language-server backend must
   * not advertise a tool whose every query would fail LSP_UNAVAILABLE. The installer does not
   * construct the seam or a provider.
   */
  readonly lsp?: LspService;
  /**
   * The host's subagent capability, from `@durable-agents/host-subagent`. Given, this
   * package installs the six model-facing delegation and control tools (`subagent`,
   * `subagent_fork`, `send_message`, `interrupt_agent`, `list_agents`, `wait_agent`); omitted, a
   * model cannot start a child. The installer constructs neither the manager nor an
   * activation: the host owns session creation, notice delivery and interruption.
   */
  readonly subagents?: Subagents;
  /**
   * The host's declarative agent-definition registry, from
   * `@durable-agents/host-agent-definitions`. Given, the spawn tool (`subagent`) gains one
   * optional `agent` id: the definition's body is prepended to the task and the child
   * starts under the read-only child tool policy. Omitted, a spawn has no definition id
   * and `subagent_fork` never has one. The installer constructs no registry and reads no
   * definition file itself.
   */
  readonly agentDefinitions?: AgentDefinitions;
  /**
   * The host's terminal capability, from `@durable-agents/host-terminal`. Given **and**
   * holding a registered backend, this package installs the six model-facing terminal tools
   * (`terminal_open`, `terminal_send`, `terminal_read`, `terminal_signal`,
   * `terminal_list`, `terminal_close`), their `tool-pty` guidance section, the
   * permission gate and plan-mode hold on the four tools that execute or control a process,
   * and the working-directory follow on `terminal_open`. Omitted — or given with no backend,
   * as on Windows — no terminal tool is advertised, because every call would fail
   * `NO_BACKEND` (the LSP/skills install rule). The installer constructs neither the
   * service nor a backend: `openHost` composes both.
   */
  readonly terminals?: TerminalSessionService;
  /**
   * Whether a conversation id — the numeric id as its decimal string — is a subagent
   * session. The permission gate uses it to refuse an `ask` approval with a fixed-scope
   * reason instead of parking a wait no reader can answer, because a child's permission
   * scope is fixed when it is delegated. Omitted, every session asks normally.
   */
  readonly isSubagent?: (conversationId: string) => boolean;
  /**
   * The sandbox policy seam, from `@durable-agents/host-sandbox` and the host settings.
   * Given, this package installs the sandbox extension: `bash`/`powershell` gain the
   * two escalation arguments (only when a decision broker can resolve the ask), run
   * through `api.env.sandboxScope(policy)`, and carry their settled denial and
   * runner-failure facts; `write`/`edit` are refused under `read-only`; and the live
   * mode (plus the session root under `workspace-write`) reaches the model as one
   * runtime context. Omitted, this host has no sandbox policy and the tool surface is
   * exactly what earlier hosts installed.
   */
  readonly sandbox?: {
    /** The live deployment default mode (`settings.sandbox.defaultMode`), read per call. */
    readonly defaultMode: () => SandboxMode;
    /** The live standing extra writable roots (`settings.sandbox.additionalWritableRoots`). */
    readonly additionalWritableRoots: () => readonly string[];
  };
  /**
   * The one host-owned prompt-contribution registry `openHost` constructed. This package
   * registers its own contributions into it (the tool-guidance sections) and
   * returns the registry's Pi carrier among the extensions, so the host installs it like
   * any other extension. The host also registers its runtime contexts and installs the
   * required-context guard: one registry per host, never a module-level one.
   */
  readonly prompt: PromptRegistry;
  /**
   * Called after a successful `read`/`write`/`edit` with the internal conversation id
   * string and the canonical path. It is the host's prompt/instructions refresh trigger
   * (a touched `AGENTS.md` and the touched file's directory become model-visible at the
   * next admission). Awaited, so the host can admit context before the tool result
   * commits; a throwing or rejecting callback is reported through `onFileTouchedError`
   * and never fails the tool.
   */
  readonly onFileTouched?: (sessionId: string, path: string) => void | Promise<void>;
  /**
   * Reports a failed `onFileTouched`; the host passes its harness `onReport` (or logs).
   * Optional: with no reporter the failure is swallowed so the tool result still commits.
   */
  readonly onFileTouchedError?: (error: unknown, touch: FileTouch) => void;
  /**
   * Called when the same tool is called with identical arguments at the third, fifth and
   * eighth consecutive call. The host admits the returned text as one sourced-context
   * entry; awaited, but a throwing or rejecting callback is reported through
   * `onRepeatCallError` and never fails the tool.
   */
  readonly onRepeatCall?: (repeat: RepeatCall) => void | Promise<void>;
  /**
   * Reports a failed `onRepeatCall`. Optional: with no reporter the failure is swallowed
   * so the tool result still commits.
   */
  readonly onRepeatCallError?: (error: unknown, repeat: RepeatCall) => void;
  /**
   * Sync mirror the permission-preset context reads. The host primes it from
   * `da.permission` before assembly. Omitted: the factory keeps a private mirror
   * that stays on the default until a caller sets it.
   */
  readonly permissionMirror?: PermissionPresetMirror;
  /** Admits the working-directory change notice. A throw is reported and does not fail the tool. */
  readonly onDirectoryChanged?: (change: DirectoryChange) => void | Promise<void>;
  /** Reports a notice-admission failure. Optional. */
  readonly onReport?: (error: unknown) => void;
  /**
   * The app's Chord `copyJson`, supplied by `openHost`. The package does not import
   * Chord; the app passes the same function the tools called before the move, so a
   * job handoff's and a page's `details` are the same bytes.
   */
  readonly copyJson: CopyJson;
  /**
   * The app's host-owned detach: `withCancel(BACKGROUND_CONTEXT)`. A promoted command
   * must outlive the tool call, whose own context is cancelled when `execute()`
   * returns, so the app owns the context helper and this package only calls it.
   */
  readonly hold: () => JobHold;
  /**
   * The app's Chord `awaitWithContext` wrapper. A waiting tool parks on the broker
   * and awaits its plain promise; the app owns the cancellation helper, so this
   * package never imports Chord.
   */
  readonly waitForDecision: WaitForDecision;
  /**
   * The host's bounded-memory capability: the store writer and, optionally, the prompt
   * record's admission. Passed only when the host owns memory; the `memory` tool is
   * installed from it.
   */
  readonly memory?: MemoryToolSeam;
}

/**
 * The tools that may overlap another call in one step. Pi's round-level lever is a
 * tool's `executionMode: "sequential"`: any one call that declares it makes the whole
 * step sequential, so marking every other tool exclusive is what makes the parallel
 * setting fail closed. The judgment lives in `classification.ts` with every other
 * family: adding a read-only tool means giving it an `include` reason there; a new
 * mutating, executing, cwd-changing, decision-parking or durable-document tool needs
 * no entry and is exclusive by default. `get_goal` is listed even though it declares
 * its own `sequential` mode today: the wrapper preserves a declared mode, and the
 * entry records the judgment that it is read-only.
 */
export const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = classifiedAs("readOnly");

/** The one extension that makes an omitted execution mode mean exclusive. */
export const EXECUTION_MODE_EXTENSION_NAME = "execution-mode-policy";

/**
 * Mark one tool exclusive unless it is allowlisted read-only or already declares a mode.
 * A declared mode wins: a wrapper that made its tool sequential (the file observation and
 * job tracking wraps) is not weakened back to overlap, and a read-only tool that declares
 * its own mode keeps it.
 */
export function withExclusiveExecutionMode(tool: ToolRegistration): ToolRegistration {
  if (tool.executionMode !== undefined) return tool;
  if (READ_ONLY_TOOL_NAMES.has(tool.name)) return tool;
  return { ...tool, executionMode: "sequential" };
}

/**
 * The content tools the secret-path policy gates. `bash` is deliberately absent:
 * a command string cannot be filtered reliably, so the shell stays the accepted
 * residual while the file tools get the same refusal `present` has. The membership is
 * in `classification.ts`.
 */
const SECRET_GATED_TOOL_NAMES: ReadonlySet<string> = classifiedAs("secretGated");

/** The policy families the factory derives its name lists from, resolved once. */
const BOUNDED_TOOL_NAMES = classifiedAs("bounded");
const SANITIZED_TOOL_NAMES = classifiedAs("sanitized");
const MUTATING_TOOL_NAMES = classifiedAs("mutating");
const FENCED_TOOL_NAMES = classifiedAs("fenced");
const DIRECTORY_FOLLOWED_TOOL_NAMES = classifiedAs("directoryFollowed");

/**
 * The exact tool set a read-only child may call. A declarative agent definition starts
 * its child under this allowlist; everything else the factory composes is removed. The
 * names are the four read-only file tools and nothing else: a content read and the three
 * path-only workspace searches.
 */
export const READ_ONLY_CHILD_TOOL_NAMES: ReadonlySet<string> = new Set([
  "read",
  "list_files",
  "glob_files",
  "grep_files",
]);

/**
 * The tools an orchestrator child adds to the read-only surface: the artifact pager, the
 * two write tools and the five delegation tools. The orchestrator arm is the read-only
 * removal set minus these names, so every other composed tool stays removed by the same
 * complement and a tool composed later is removed unless it is named here.
 */
const ORCHESTRATOR_ADDED_TOOL_NAMES: ReadonlySet<string> = new Set([
  "read_tool_output",
  "write",
  "edit",
  "subagent",
  "wait_agent",
  "list_agents",
  "send_message",
  "interrupt_agent",
]);

/** Code Mode's QuickJS heap ceiling: pi-durable's README example for a host sandbox. */
const CODEMODE_MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

function commandTools(): readonly ToolRegistration[] {
  const installed: readonly ToolRegistration[] = createCodingTools().tools ?? [];
  return installed.filter((tool) => COMMAND_TOOL_NAMES.includes(tool.name));
}

/**
 * Promotes each shell tool's own `structuredOutput` into its committed `details`
 * (`withStructuredDetails`). It is one of the extensions `createHostTools()` already
 * returns, installed before the boundary so the promoted details are bounded too;
 * the standalone export is for a host that wants it alone.
 * @public
 */
export function createStructuredDetailsExtension(): Extension {
  return defineExtension({
    name: "structured-tool-details",
    wraps: commandTools().map((tool) => wrapTool(tool, withStructuredDetails)),
  });
}

/** The installed tool surface and the teardown the host calls before closing the harness. */
export interface HostTools {
  /** The extensions to install into the harness registry, in wrap order (boundary last). */
  readonly extensions: Extension[];
  /**
   * The one artifact store the result boundary, the search tools, `read_tool_output` and
   * the session-reference spill share. The composition root is the only consumer: it
   * hands this store to the session lifecycle's reference-spill port, so a saved full
   * snapshot resolves for the session that cited it.
   */
  readonly artifactStore: ArtifactStore;
  /**
   * Stop the surface's process-owned work: cancels every live job so its host-owned
   * context aborts and the command's process tree stops, joins the terminal service's
   * idempotent disposal (the app's own close step may run first; either order settles
   * the same disposal), then closes Code Mode's worker-backed sandbox (a closed sandbox
   * resumes its script on the next process). A failing terminal close is reported through
   * `onReport`, never rethrown. Idempotent, safe when nothing ever started, and never throws.
   */
  close(): Promise<void>;
  /**
   * The registrations a new delegated child excludes from composition and both direct
   * and script access: waiting-decision tools (a child has no human reader) and goal tools (a
   * goal belongs to the top-level session that owns the round driver). The app passes
   * them to the child agent's creation as `removeTools`; this package owns the
   * registrations and the host owns the child.
   */
  readonly childExcludedTools: readonly ToolRegistration[];
  /**
   * The policy-derived tool removals a child can be created under. `readOnly` is every
   * tool this factory composes (Pi's coding tools and every extension's tools, Code Mode
   * included) except the host's read-only child allowlist; the app merges it into a
   * definition-started child's `removeTools`. Tool removal, not process isolation: the
   * child still runs with the session's sandbox, permission preset, model and cwd.
   */
  readonly childToolPolicies: ChildToolPolicies;
  /** The mirror the permission-preset context reads. The host primes it before assembly. */
  readonly permissionMirror: PermissionPresetMirror;
  /**
   * The one loop detector this surface installed. The host hands it to
   * `HostConversationContext` as the structural reset port, so a reader admission clears
   * the same chains the wrap counts.
   */
  readonly loopHygiene: LoopHygiene;
}

/** The policy-derived tool removals a delegated child can be created under. */
export interface ChildToolPolicies {
  /** Every composed registration, deduplicated by name, in composition order. */
  readonly composed: readonly ToolRegistration[];
  /** Every composed tool outside the read-only child allowlist. */
  readonly readOnly: readonly ToolRegistration[];
  /** The read-only removal set minus {@link ORCHESTRATOR_ADDED_TOOL_NAMES}. */
  readonly orchestrator: readonly ToolRegistration[];
}

/**
 * The permission gate wraps the mutating tools only when the host can resolve the
 * approval wait. It sits before the boundary extension so the boundary stays last
 * (outermost); a refusal is a few words, so it needs no bounding of its own.
 *
 * `defaultPreset` is the host's live `general.defaultPermission` reader. Omitted,
 * the gate keeps `auto` as the absent-document preset. `isSubagent` is the host's
 * child-session predicate: an `ask` on a child is refused instead of parked.
 */
function permissionExtensions(
  decisions: InteractionBroker | undefined,
  mutatingTools: readonly ToolRegistration[],
  waitForDecision: WaitForDecision,
  defaultPreset: (() => PermissionPresetKey) | undefined,
  isSubagent: ((conversationId: string) => boolean) | undefined,
): Extension[] {
  if (decisions === undefined) return [];
  const gate: InteractionBroker = decisions;
  return [
    defineExtension({
      name: "permission-gate",
      wraps: mutatingTools.map((tool) =>
        wrapTool(tool, (target) =>
          withPermissionGate(target, gate, waitForDecision, defaultPreset, isSubagent),
        ),
      ),
    }),
  ];
}

export function createHostTools(options: HostToolsOptions): HostTools {
  const copyJson = options.copyJson;
  const prompt = options.prompt;
  // The terminal tools and their guidance exist only when the host composed a service **and** it
  // has a registered backend: on a platform with no PTY backend, six tools whose every call fails
  // NO_BACKEND must not be advertised (the LSP/skills install rule). The service is constructed by
  // `openHost`; this package builds only the registrations over it.
  const terminals = options.terminals;
  const terminalTools: readonly ToolRegistration[] =
    terminals === undefined || terminals.listBackends().length === 0
      ? []
      : createTerminalTools({
          terminals,
          jobs: options.jobs,
          ...(options.onJobsChanged === undefined ? {} : { onJobsChanged: options.onJobsChanged }),
          ...(options.hostSettings === undefined ? {} : { hostSettings: options.hostSettings }),
        });
  // The registry is the host's one ordered-contribution owner. This package contributes the
  // tool-guidance sections (prompt-guidance.ts) conditional on the request offering the tool:
  // each entry is always registered and its text provider renders empty when the tool is absent,
  // so a per-session tool selection changes the section without re-registering it. This must run
  // before the carrier below is created: the carrier's Pi section list is fixed at creation.
  registerToolGuidance(prompt);
  if (terminalTools.length > 0) registerTerminalGuidance(prompt);
  if (options.goal !== undefined) registerGoalGuidance(prompt);
  if (options.schedule !== undefined) registerScheduleGuidance(prompt);
  // The sandbox policy is session context, not a system-prompt section: it names the
  // live mode and the session root. Registered before the carrier below, whose Pi
  // section list is fixed at creation.
  const sandbox = options.sandbox;
  if (sandbox !== undefined) registerSandboxPolicyContext(prompt, sandbox.defaultMode);
  const fileObservationHooks = {
    ...(options.onFileTouched === undefined ? {} : { onFileTouched: options.onFileTouched }),
    ...(options.onFileTouchedError === undefined
      ? {}
      : { onFileTouchedError: options.onFileTouchedError }),
  };
  const store = createArtifactStore({ root: options.artifactDir });
  // The workspace searches save a capped result's complete formatted text through the
  // same store the boundary spills to, so a result over its cap is no longer the only copy.
  const searchTools = createSearchTools({
    store,
    effectiveDirectory: effectiveDirectoryForCall,
  });
  const jobs = options.jobs;
  // The two live readers the settings-aware wraps install below. Each resolves the
  // host's getter per read, so a Settings save lands without rebuilding the surface:
  // the shell limits at tool resolution and per call, the default permission per gate
  // call. With no reader the wraps keep Pi's shell behavior and `auto`.
  const hostSettings = options.hostSettings;
  const shellLimits = hostSettings === undefined ? undefined : () => hostSettings().shell;
  const toolResultLimits =
    hostSettings === undefined ? undefined : () => hostSettings().toolResults;
  const jobWaitLimits = hostSettings === undefined ? undefined : () => hostSettings().jobs;
  const defaultPermission =
    hostSettings === undefined ? undefined : () => hostSettings().general.defaultPermission;
  const permissionMirror = options.permissionMirror ?? new PermissionPresetMirror();
  registerPermissionPresetContext(prompt, permissionMirror, defaultPermission ?? (() => "auto"));
  const observedFiles = new Map<
    string,
    Map<
      string,
      | { readonly kind: "absent" }
      | { readonly kind: "file"; readonly size: number; readonly mtimeMs: number }
    >
  >();
  // One loop detector for the whole surface: the wrap counts with it and the host hands
  // the same instance to the conversation context as the structural reset port.
  const loopHygiene = new LoopHygiene();
  // Code Mode's producer is host-side: model-written JavaScript in a QuickJS VM on a
  // worker thread, deterministic and replay-safe across restarts. It is always
  // offered — this host has no Code Mode toggle — and its scripts reach the
  // conversation's tools only as nested calls, which resolve the wrapped callable
  // surface (permission, secret-path, plan-mode and boundary wraps).
  const codemodeSandbox = new CodemodeSandbox({ memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES });
  const codemode = createCodemodeExtension({ sandbox: codemodeSandbox });
  const codingTools: readonly ToolRegistration[] = createCodingTools().tools ?? [];
  const goalTools = options.goal === undefined ? [] : createGoalTools(options.goal);
  // A schedule is host-owned and outlives its creating session, like a goal: creation and
  // edits are model tools, and the page only lists, runs and deletes.
  const scheduleTools = options.schedule === undefined ? [] : createScheduleTools(options.schedule);
  // The loader is read-only, so no gate wraps it; only the boundary bounds its body.
  const skillTool = options.skills === undefined ? undefined : createSkillTool(options.skills);
  // Authoring is installed only over a writable library: a host whose Skills seam is
  // read-only must not advertise a write tool. The tool joins the permission gate
  // (`mutating` in classification.ts) and is excluded from a delegated child below.
  const skillWriter = options.skills?.write;
  const skillManageTool =
    skillWriter === undefined ? undefined : createSkillManageTool(skillWriter);
  // Bounded memory: installed only when the host owns a memory capability. The tool
  // joins the permission gate (`mutating` in classification.ts) and is excluded from a
  // delegated child below.
  const memoryTool = options.memory === undefined ? undefined : createMemoryTool(options.memory);
  const reload =
    options.reload === undefined ? undefined : createHostReload(options.reload, options.onReport);
  const workingDirectoryTool = createWorkingDirectoryTool({
    ...(options.onDirectoryChanged === undefined ? {} : { onChanged: options.onDirectoryChanged }),
    ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
  });
  const createWorktree = createWorktreeTool({
    primitive: { createGitWorktree, countPoolCheckouts },
    ...(options.onDirectoryChanged === undefined ? {} : { onChanged: options.onDirectoryChanged }),
    ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
  });
  const commands = codingTools.filter((tool) => COMMAND_TOOL_NAMES.includes(tool.name));
  const secretGated = codingTools.filter((tool) => SECRET_GATED_TOOL_NAMES.has(tool.name));
  // The permission gate's set: the coding tools plus the terminal tools that execute or control a
  // process. Upstream's tool-terminal declares no approval at all, so this is a deliberate local
  // strengthening of the second exec path. The membership, and the reason for each tool, is the
  // `mutating` family in `classification.ts` — one review point for every gate in this file.
  const mutatingTools: readonly ToolRegistration[] = [
    createWorktree,
    ...codingTools,
    ...terminalTools,
    ...(skillManageTool === undefined ? [] : [skillManageTool]),
    ...(memoryTool === undefined ? [] : [memoryTool]),
    // Creating or editing a schedule writes a host-owned task the host fires on its own;
    // under `ask` the gate parks that write for an approval like any other mutation.
    ...scheduleTools,
  ].filter((tool) => MUTATING_TOOL_NAMES.has(tool.name));
  // The file tools the sandbox fence refuses under `read-only`; the path jail stays the
  // standing boundary under every mode (full access widens the shell only).
  const fencedFiles = codingTools.filter((tool) => FENCED_TOOL_NAMES.has(tool.name));

  const readToolOutput = createReadToolOutput(store, copyJson);
  const jobKill = createJobKill(jobs, copyJson);
  const jobTools = [
    createJobList(jobs, copyJson),
    createJobOutput(jobs, copyJson, jobWaitLimits),
    jobKill,
  ];
  const decisions = options.decisions;
  // The delegation and control tools, installed only when the host passes its manager.
  // Both local providers are continuable, so one composition offers the pair; the
  // control tools share the same service. This package constructs neither the manager
  // nor a child: the host owns both.
  const subagents = options.subagents;
  const delegationTools: readonly ToolRegistration[] =
    subagents === undefined
      ? []
      : [
          createSubagentTool(
            subagents,
            "spawn",
            options.agentDefinitions === undefined
              ? {}
              : { agentDefinitions: options.agentDefinitions },
          ),
          createSubagentTool(subagents, "fork"),
        ];
  const controlTools = subagents === undefined ? undefined : createSubagentControlTools(subagents);
  const subagentTools: readonly ToolRegistration[] =
    controlTools === undefined
      ? delegationTools
      : [
          ...delegationTools,
          controlTools.sendMessage,
          controlTools.interruptAgent,
          controlTools.listAgents,
          controlTools.waitAgent,
        ];
  // `cd` moves the directory a call's relative reads, new shells and delegated children
  // resolve against: a `cwd` a child inherits is this call's effective directory, not
  // the workspace root. A terminal starts in the call's effective directory too, so `cd`
  // moves where a new terminal starts just as it moves a new shell's cwd.
  const directoryFollowed: readonly ToolRegistration[] = [
    ...codingTools,
    ...delegationTools,
    ...terminalTools,
  ].filter((tool) => DIRECTORY_FOLLOWED_TOOL_NAMES.has(tool.name));
  // The reviewed exit is offered in every top-level session: plan mode is guidance, so
  // the catalog does not change with the mode, and a call while it is off fails in the
  // tool. A delegated child still excludes it below (a child has no human reader).
  const exitPlanMode =
    decisions === undefined
      ? undefined
      : createExitPlanModeTool(decisions, options.waitForDecision, options.plan);
  const askUserQuestion =
    decisions === undefined
      ? undefined
      : createAskUserQuestionTool(decisions, options.waitForDecision);
  const waitTools: readonly ToolRegistration[] =
    askUserQuestion === undefined || exitPlanMode === undefined
      ? []
      : [askUserQuestion, exitPlanMode];
  // The registrations the app removes from a delegated child's agent: no human reads a
  // child's question or plan review, and a goal belongs to the session owning the round
  // driver. The plan tool stays out of a child permanently; a top-level session offers it.
  const childExcludedTools: readonly ToolRegistration[] = [
    createWorktree,
    ...(askUserQuestion === undefined ? [] : [askUserQuestion]),
    ...(exitPlanMode === undefined ? [] : [exitPlanMode]),
    ...goalTools,
    // A child must not schedule host work its parent's reader never asked for.
    ...scheduleTools,
    // A child must not restart the host its parent is running on.
    ...(reload === undefined ? [] : [reload.tool]),
    // A child must not author or edit the skills its parent and the reader share.
    ...(skillManageTool === undefined ? [] : [skillManageTool]),
    // A child must not read or change its parent's bounded memory stores.
    ...(memoryTool === undefined ? [] : [memoryTool]),
  ];
  // The lsp tool is read-only as well (upstream registers it read-only): no permission gate,
  // just the boundary around its rendered text.
  const lspTool = options.lsp === undefined ? undefined : createLspTool(options.lsp);
  // Web access is one always-installed read-only tool: the host has no provider setting and
  // the decision chose Node's global fetch. Its transport enforces the D6 destination policy;
  // the result boundary bounds the converted Markdown like any other large result.
  const webFetchTool = createWebFetchTool();

  // Every tool whose result can exceed the inline cap. The candidate list is every
  // registration this factory may install; the `bounded` family decides, so a tool that
  // gains a bound is one verdict in `classification.ts`, not a second hand-kept list.
  // `read` and `read_tool_output` are deliberately out: each already has its own window,
  // and re-bounding would replace it. Both are still cleaned by the sanitize-only wrap
  // below, because their text reaches the model and the journal like any other.
  const boundedCandidates: readonly ToolRegistration[] = [
    ...codingTools,
    ...jobTools,
    ...(skillTool === undefined ? [] : [skillTool]),
    ...(skillManageTool === undefined ? [] : [skillManageTool]),
    ...(memoryTool === undefined ? [] : [memoryTool]),
    ...(reload === undefined ? [] : [reload.tool]),
    todoWriteTool,
    presentTool,
    ...waitTools,
    searchTools.listFiles,
    searchTools.globFiles,
    searchTools.grepFiles,
    ...(lspTool === undefined ? [] : [lspTool]),
    webFetchTool,
    ...terminalTools,
    ...goalTools,
    ...scheduleTools,
    ...subagentTools,
    ...(codemode.tools ?? []),
    workingDirectoryTool,
  ];
  const bounded = boundedCandidates.filter((tool) => BOUNDED_TOOL_NAMES.has(tool.name));
  // The half the boundary deliberately does not bound: a whole-file read and one artifact
  // page. Each still gets the invisible-character strip before its text is committed.
  const sanitizedOnly = [...codingTools, readToolOutput].filter(
    (tool) => SANITIZED_TOOL_NAMES.has(tool.name) && !BOUNDED_TOOL_NAMES.has(tool.name),
  );

  // The boundary is returned last on purpose: the last wrap applied is the
  // outermost (`resolveAgent` applies each selected extension's wraps in order),
  // so it bounds the composed result — including a job promotion handoff and the
  // `details` `withStructuredDetails` adds — and its spill marker replaces text
  // the harness's own tail retention would otherwise cut the head off.
  const extensions = [
    defineExtension({
      name: "job-controls",
      tools: jobTools,
      wraps: commands.map((tool) =>
        wrapTool(tool, (target) =>
          withJobTracking(target, jobs, {
            hold: options.hold,
            copyJson,
            ...(options.foregroundWaitMs === undefined
              ? {}
              : { foregroundWaitMs: options.foregroundWaitMs }),
            ...(options.onJobsChanged === undefined
              ? {}
              : { onJobsChanged: options.onJobsChanged }),
          }),
        ),
      ),
    }),
    // Pi's shell tools keep a fixed output window and have no default timeout; this
    // host's Settings own both. It wraps after job-controls, so the timeout injected
    // here is the call's effective timeout: job tracking consumes it as the promotion
    // deadline (it never reaches the command), and the `outputLimits` tail is the window
    // the tool itself retains. Before the boundary, which stays last.
    ...(shellLimits === undefined
      ? []
      : [
          defineExtension({
            name: "shell-limits",
            wraps: commands.map((tool) =>
              wrapTool(tool, (target) => withShellLimits(target, shellLimits)),
            ),
          }),
        ]),
    defineExtension({
      name: "host-session-tools",
      tools: [todoWriteTool, presentTool],
    }),
    ...(skillTool === undefined
      ? []
      : [defineExtension({ name: "skill-tool", tools: [skillTool] })]),
    // The authoring writer, installed only over a writable library. It is in the
    // permission gate's mutating set and in `childExcludedTools`; the boundary bounds
    // its result like every other tool's.
    ...(skillManageTool === undefined
      ? []
      : [defineExtension({ name: "skill-manage-tool", tools: [skillManageTool] })]),
    // The bounded memory writer, installed only when the host owns a memory
    // capability. It is in the permission gate's mutating set and in
    // `childExcludedTools`; the boundary bounds its result like every other tool's.
    ...(memoryTool === undefined
      ? []
      : [defineExtension({ name: "memory-tool", tools: [memoryTool] })]),
    defineExtension({
      name: "workspace-read-tools",
      tools: [searchTools.listFiles, searchTools.globFiles, searchTools.grepFiles],
    }),
    // The LSP consumer, installed only when the host passes its seam. Read-only: it is not in the
    // permission gate or the plan-mode write hold; the tool-result boundary bounds it (below).
    ...(lspTool === undefined ? [] : [defineExtension({ name: "lsp-tool", tools: [lspTool] })]),
    // The web fetch consumer is always offered: it has no host-side provider to detect, and its
    // transport owns the destination policy. Read-only, so no gate or plan-mode hold.
    defineExtension({ name: "web-fetch-tool", tools: [webFetchTool] }),
    // The terminal consumer, installed only when the host's service has a registered backend. The
    // four mutating tools join the permission gate and the plan-mode hold (lists above); the
    // read-only two are bounded by the tool-result boundary only.
    ...(terminalTools.length === 0
      ? []
      : [defineExtension({ name: "terminal-tools", tools: terminalTools })]),
    // The delegation and control tools, installed only when the host passes its manager. The
    // delegation tools also join the working-directory follow and the plan-mode hold below;
    // `list_agents` and `wait_agent` are bounded by the result boundary; the table has
    // `list_agents` read-only and `wait_agent` merely writing nothing (it blocks).
    ...(subagentTools.length === 0
      ? []
      : [defineExtension({ name: "subagent-tools", tools: subagentTools })]),
    // One untagged Pi section per registered prompt contribution (upstream section order lives
    // in the registry, not in the extension array). It sits where the substitute workspace
    // section extension sat: after the read tools, before the skill catalog and Code Mode.
    createPromptExtension(prompt),
    // Code Mode's `codemode` tool and its prompt section. Its scripts are model-facing
    // JavaScript, not the reference client's `execute_typescript`; the feature note
    // records that deviation. No wraps of its own: the nested calls carry the gates.
    codemode,
    // The Run Code row's title: the pinned open `{ code }` schema gains a required
    // `description` and loses its grammar declaration, which cannot coexist with a second
    // required field. `codemode-description.ts` owns the field and the reasoning.
    defineExtension({
      name: "codemode-description",
      wraps: (codemode.tools ?? [])
        .filter((tool) => tool.name === CODEMODE_TOOL_NAME)
        .map((tool) => wrapTool(tool, withCodeModeDescription)),
    }),
    // Pi owns the SDK contents; requests without a direct Code Mode offer hide the section.
    defineExtension({
      name: "codemode-visibility",
      wraps: [wrapSection("codemode", withCodeModeVisibility)],
    }),
    ...(waitTools.length === 0
      ? []
      : [defineExtension({ name: "waiting-decision-tools", tools: waitTools })]),
    defineExtension({ name: "working-directory", tools: [workingDirectoryTool] }),
    defineExtension({ name: "create-worktree", tools: [createWorktree] }),
    // The goal tools, installed only when the host passes its goal state. They write the
    // `da.goal` document through the provider; no result can exceed the boundary.
    ...(goalTools.length === 0 ? [] : [defineExtension({ name: "goal-tools", tools: goalTools })]),
    // The schedule tools, installed only when the host passes its scheduler. They write the
    // \`da.schedule\` document through the service; the list and view results ride the boundary.
    ...(scheduleTools.length === 0
      ? []
      : [defineExtension({ name: "schedule-tools", tools: scheduleTools })]),
    // The selfdev reload tool and its round-end restart hook, installed only with the app's
    // supervisor seam. The tool result is bounded like every other; the hook is process-local.
    ...(reload === undefined ? [] : [reload.extension]),
    createStructuredDetailsExtension(),
    // The read envelope and its safety checks sit inside the observation wrap below (array order is
    // inner to outer), so file observation sees a refused read's typed error and records no touch
    // and no read observation. Only `read` is wrapped; before the boundary, which must stay last.
    defineExtension({
      name: "read-details",
      wraps: codingTools
        .filter((tool) => tool.name === "read")
        .map((tool) => wrapTool(tool, withReadDetails)),
    }),
    // A simple shell read is the fact the `read` tool records: the session has seen this
    // version of the file, and the host's instruction reconciler sees the touch. It sits
    // inside the sandbox fence (installed below), so a refused command records nothing, and
    // outside the shell's own wrappers, so a rewrite that changes the command is already
    // settled before this reads it.
    defineExtension({
      name: "shell-observation-policy",
      wraps: commands
        .filter((tool) => tool.name === "bash")
        .map((tool) =>
          wrapTool(tool, (target) =>
            withShellObservation(target, observedFiles, fileObservationHooks),
          ),
        ),
    }),
    defineExtension({
      name: "file-observation-policy",
      wraps: codingTools
        .filter((tool) => ["read", "write", "edit"].includes(tool.name))
        .map((tool) =>
          wrapTool(tool, (target) =>
            withFileErrorCodes(withFileObservation(target, observedFiles, fileObservationHooks)),
          ),
        ),
    }),
    // Outside the observed-file bookkeeping and inside the sandbox fence: a secret path is refused
    // as a secret for read, write and edit before the read-before-write gate can answer with a
    // file-gate code instead, while a read-only sandbox still refuses first.
    defineExtension({
      name: "secret-path-policy",
      wraps: secretGated.map((tool) => wrapTool(tool, withSecretPathRefusal)),
    }),
    // The sandbox extension sits outside the observed-file bookkeeping (a read-only
    // refusal never records a touch) and inside the permission gate (a read-only preset
    // refuses before any escalation ask). It is the shell's confinement seam and the
    // file tools' read-only fence.
    ...(sandbox === undefined
      ? []
      : [
          defineExtension({
            name: "sandbox-policy",
            wraps: [
              ...commands.map((tool) =>
                wrapTool(tool, (target) =>
                  withShellSandbox(target, {
                    defaultMode: sandbox.defaultMode,
                    additionalWritableRoots: sandbox.additionalWritableRoots,
                    waitForDecision: options.waitForDecision,
                    ...(decisions === undefined ? {} : { decisions }),
                    ...(options.isSubagent === undefined ? {} : { isSubagent: options.isSubagent }),
                  }),
                ),
              ),
              ...fencedFiles.map((tool) =>
                wrapTool(tool, (target) => withFileSandboxFence(target, sandbox.defaultMode)),
              ),
            ],
          }),
        ]),
    ...permissionExtensions(
      decisions,
      mutatingTools,
      options.waitForDecision,
      defaultPermission,
      options.isSubagent,
    ),
    // A cd is not a write and holds nothing back: it sets this call's env cwd before
    // the tool resolves a relative path or starts a shell. Before the boundary.
    defineExtension({
      name: "working-directory-follow",
      wraps: directoryFollowed.map((tool) => wrapTool(tool, withEffectiveDirectory)),
    }),
    defineExtension({
      name: "codemode-results",
      wraps: [...boundedCandidates, createWorktree]
        .filter(
          (tool) => !BOUNDED_TOOL_NAMES.has(tool.name) && !SANITIZED_TOOL_NAMES.has(tool.name),
        )
        .map((tool) =>
          wrapTool(
            tool,
            tool.name === "codemode" ? withCodeModeResults : withNestedResultObservation,
          ),
        ),
    }),
    defineExtension({
      name: "tool-result-boundary",
      tools: [readToolOutput],
      wraps: [
        ...bounded.map((tool) =>
          wrapTool(tool, (target) =>
            withNestedResultObservation(
              withBoundedResults(target, store, options.estimateTokens, toolResultLimits),
            ),
          ),
        ),
        ...sanitizedOnly.map((tool) =>
          wrapTool(tool, (target) => withNestedResultObservation(withSanitizedText(target))),
        ),
      ],
    }),
  ];
  // The command floor: the few command classes no preset may run. It is inserted after the
  // permission gate, inside the loop-hygiene extension and immediately inside the boundary,
  // so it is outermost among the policy wraps — `auto`, `read-only`, `ask` and any later
  // bypass all pass through it, and only the loop check and the boundary (which must bound
  // the refusal it returns) sit outside.
  const commandFloor = defineExtension({
    name: COMMAND_FLOOR_EXTENSION_NAME,
    wraps: commands.map((tool) => wrapTool(tool, withCommandFloor)),
  });
  // The fail-closed execution policy: one wrap per tool name the factory or the
  // composition root installs. Pi resolves wraps by name against the composed surface, so
  // it covers this factory's extensions — including Pi's `codemode` — and the coding tools
  // `createCodingTools()` installs outside this extension list. It sits inside the command
  // floor, and inside the boundary, which must stay last, and it preserves a mode an
  // earlier wrapper declared.
  const coveredTools = new Map<string, ToolRegistration>();
  for (const extension of extensions) {
    for (const tool of extension.tools ?? []) coveredTools.set(tool.name, tool);
  }
  for (const tool of codingTools) coveredTools.set(tool.name, tool);
  // The loop check counts every completed call of the composed surface. It is inserted
  // outermost among the policy wraps, inside the boundary, so a gate, floor or sandbox
  // refusal is still an observed call. A hook failure is reported and never reaches the
  // tool result.
  const loopHygieneExtension = defineExtension({
    name: LOOP_HYGIENE_EXTENSION_NAME,
    wraps: [...coveredTools.values()].map((tool) =>
      wrapTool(tool, (target) =>
        withRepeatCallObservation(target, loopHygiene, {
          ...(options.onRepeatCall === undefined ? {} : { onRepeatCall: options.onRepeatCall }),
          ...(options.onRepeatCallError === undefined
            ? {}
            : { onRepeatCallError: options.onRepeatCallError }),
        }),
      ),
    ),
  });
  extensions.splice(
    extensions.length - 1,
    0,
    defineExtension({
      name: EXECUTION_MODE_EXTENSION_NAME,
      wraps: [...coveredTools.values()].map((tool) => wrapTool(tool, withExclusiveExecutionMode)),
    }),
    commandFloor,
    loopHygieneExtension,
  );
  // The exact read-only child surface: a definition-started reviewer keeps only these
  // four tools. The removals are the complement of this allowlist over the composed
  // surface — Pi's coding tools plus every returned extension's tools, so Code Mode is
  // covered — rather than a hand-kept deny list, so a tool added later is removed by
  // default and the policy fails closed.
  const composedTools: readonly ToolRegistration[] = [
    ...codingTools,
    ...extensions.flatMap((extension) => extension.tools ?? []),
  ];
  const readOnlyChildTools = composedTools.filter(
    (tool) => !READ_ONLY_CHILD_TOOL_NAMES.has(tool.name),
  );
  const childToolPolicies: ChildToolPolicies = {
    composed: composedTools,
    readOnly: readOnlyChildTools,
    orchestrator: readOnlyChildTools.filter(
      (tool) => !ORCHESTRATOR_ADDED_TOOL_NAMES.has(tool.name),
    ),
  };
  return {
    extensions,
    artifactStore: store,
    childExcludedTools,
    childToolPolicies,
    permissionMirror,
    loopHygiene,
    close: async () => {
      await jobs.close();
      // The terminal service's own close is idempotent and returns its one disposal
      // promise, so the app's close step (which also unregisters the backend) and this
      // join settle the same disposal whichever runs first. A failing PTY close is
      // reported, never rethrown: close() is total, and the host's close step catches.
      try {
        await terminals?.close();
      } catch (error) {
        try {
          options.onReport?.(error);
        } catch {
          // A reporter that throws must not fail host teardown either.
        }
      }
      // Aborts in-flight scripts. Closing the sandbox is not an outcome: pi-durable
      // resumes a script from its journal on the next process.
      await codemodeSandbox.close();
    },
  };
}

/**
 * The wiring contract for `apps/backend/src/host.ts`: the factory, the wrap
 * extension it installs, and the document readers the host needs (a `da.*`
 * document is not mounted in `ConversationView.docs`, so the host reads it through
 * these — the same non-creating read `readWorkspaceLabel` uses). The tokens are
 * exported for any later direct read of the same documents.
 */
export { readPresented } from "./present.js";
export { readTodos } from "./todo.js";
export { readPlanReview, resolveStalePlanReview } from "./exit-plan-mode.js";
/** @public The document token behind `readPlanReview`, for a later direct read. */
export { PlanReviewDoc } from "./exit-plan-mode.js";
/** @public The document token behind `readPresented`, for a later direct read. */
export { PresentedDoc, resetPresented } from "./present.js";
/** @public The document token behind `readTodos`, for a later direct read. */
export { TodosDoc, resetTodos } from "./todo.js";

/**
 * The permission model shared by the tool gate and host checkout admission.
 * `da.permission` has one owner here; public Host permission methods read it here too.
 */
export {
  InvalidPermissionError,
  MUTATING_TOOL_NAMES,
  PERMISSION_PRESET_VIEWS,
  PERMISSION_REFUSAL_CODE,
  PermissionDoc,
  approvalSummary,
  permissionViewOf,
  readPermission,
  readSessionMutation,
  sessionMutationPermission,
  requirePermissionPreset,
  writePermission,
} from "./permission.js";
export type {
  PermissionState,
  SessionMutationDecision,
  SessionMutationPermission,
} from "./permission.js";
export type { ToolContext, WaitForDecision } from "./types.js";

/**
 * The pieces the app's real-harness suites construct directly. They stay exported so
 * a suite drives the same surface the host installs instead of reaching into this
 * package's modules; the suites themselves stay in `apps/backend/src/tools/` because
 * they need Chord and the app's scripted model provider, which a host package does
 * not import.
 * @public
 */
export {
  createArtifactStore,
  DEFAULT_ARTIFACT_RETENTION_DAYS,
  sweepArtifactStore,
} from "./artifact-store.js";
export type { ArtifactRef, ArtifactStore } from "./artifact-store.js";
export { withBoundedResults } from "./bound-results.js";

/**
 * The command floor, the classification table and the result-text cleaning: exported for
 * the app's real-harness suites, so a suite drives the same judgments the host installs.
 * @public
 */
export {
  COMMAND_FLOOR_CLASSES,
  COMMAND_FLOOR_CODE,
  COMMAND_FLOOR_EXTENSION_NAME,
  COMMAND_TOOL_NAMES,
  commandFloorMessage,
  floorRefusal,
  withCommandFloor,
} from "./command-floor.js";
export type { CommandFloorClass, CommandFloorRefusal } from "./command-floor.js";
export {
  PLATFORM_ONLY_TOOLS,
  TOOL_CLASSIFICATIONS,
  TOOL_FAMILIES,
  classifiedAs,
  unclassified,
} from "./classification.js";
export type { ToolFamily, ToolVerdict } from "./classification.js";
export { KEY_VALUE_EXCEPTIONS, KNOWN_SECRET_VALUES, maskSecret, redactSecrets } from "./redact.js";
export { stripInvisibleText } from "./result-text.js";
export { ARTIFACT_READ_MAX_BYTES, TOOL_RESULT_INLINE_MAX_BYTES } from "./constants.js";
export {
  READ_IMAGE_MODEL_UNSUPPORTED,
  READ_INVALID_ARGUMENT,
  READ_LIMIT,
  READ_NOT_FOUND,
  READ_NOT_TEXT,
  displayLineCount,
  withReadDetails,
} from "./read-details.js";
export { PRESENT_MAX_FILES, presentTool } from "./present.js";
/**
 * The selfdev reload surface: the tool factory, its name and the app seam. The app
 * supplies the seam only under its supervisor and owns the compiler and the process.
 * @public
 */
export {
  createHostReload,
  RELOAD_HOST_TOOL_NAME,
  type HostReload,
  type HostReloadPort,
  type HostReloadValidation,
} from "./reload.js";
export { SECRET_PATH_REFUSAL, isSecretEnvPath } from "./secret-path.js";
export { withShellLimits } from "./shell-limits.js";

/**
 * The sandbox seam's pieces, exported for the app's real-harness suites: the shared
 * approval sequence, the shell and file wrappers, the runtime context registration and
 * its rendered text, and the runner-failure marker. The suites drive the same wraps the
 * host installs instead of reaching into this package's modules.
 * @public
 */
export {
  requestApproval,
  type ApprovalOutcome,
  type ApprovalRequest,
} from "./approval-sequence.js";
export { withFileSandboxFence } from "./sandbox-fence.js";
export {
  registerSandboxPolicyContext,
  SANDBOX_POLICY_CONTEXT_NAME,
  sandboxPolicyText,
} from "./sandbox-policy-context.js";
export {
  PERMISSION_NOTICE_FORM,
  PERMISSION_NOTICE_KEY,
  PERMISSION_NOTICE_PRODUCER,
  PERMISSION_NOTICE_SOURCE,
  PERMISSION_PRESET_CONTEXT_NAME,
  PermissionPresetMirror,
  permissionPresetText,
  permissionSwitchNotice,
  registerPermissionPresetContext,
} from "./permission-preset-context.js";
export {
  WORKING_DIRECTORY_NOTICE_FORM,
  WORKING_DIRECTORY_NOTICE_KEY,
  WORKING_DIRECTORY_NOTICE_PRODUCER,
  WORKING_DIRECTORY_NOTICE_SOURCE,
  WorkingDirectoryDoc,
  createWorkingDirectoryTool,
  directoryChangeNotice,
  directoryRecoveryNotice,
  readWorkingDirectory,
  writeWorkingDirectory,
} from "./working-directory.js";
export {
  SANDBOX_DESCRIPTION_SENTENCE,
  sandboxRunnerFailureMarker,
  withShellSandbox,
  type ShellSandboxOptions,
} from "./sandbox-shell.js";

/**
 * The `lsp` tool's pure surface, exported for the app's real-harness suites: the ported
 * formatting helpers, caps, coordinate conversion and canonical result types, plus the tool
 * factory itself. The suite drives the same registration the host installs instead of reaching
 * into this package's modules (see the export block above).
 * @public
 */
export {
  DEFAULT_MAX_DIAGNOSTICS,
  DEFAULT_MAX_LOCATIONS,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_SYMBOLS,
  formatDiagnostics,
  formatHover,
  formatLocations,
  formatSymbols,
  LSP_ARG_REFUSALS,
  LSP_OPERATIONS,
  parseLspArgs,
  renderUri,
} from "./lsp-render.js";
export type { LspToolArgs, LspToolInput } from "./lsp-render.js";
export { createLspTool, DEFAULT_LSP_TOOL_TIMEOUT_MS } from "./lsp-tool.js";
export type {
  LspToolDetails,
  LspToolDiagnosticDetails,
  LspToolFailureDetails,
  LspToolHoverDetails,
  LspToolLocationDetails,
  LspToolOptions,
  LspToolPositionDetails,
  LspToolRangeDetails,
  LspToolResultDetails,
  LspToolSymbolDetails,
  LspToolUncodedFailureDetails,
} from "./lsp-tool.js";
export { LSP_GUIDANCE } from "./prompt-guidance.js";

/**
 * The `web_fetch` surface, exported for the app's real-harness suites and any later
 * consumer: the tool factory and its caps, the canonical details types, the pure
 * URL/address/content policy, and the model-facing notice and guidance.
 * @public
 */
export {
  createWebFetchTool,
  DEFAULT_WEB_FETCH_MAX_OUTPUT_CHARS,
  DEFAULT_WEB_FETCH_MAX_REDIRECTS,
  DEFAULT_WEB_FETCH_MAX_RESPONSE_BYTES,
  DEFAULT_WEB_FETCH_TIMEOUT_MS,
  EXTERNAL_WEB_CONTENT_NOTICE,
} from "./web-fetch.js";
export type {
  WebFetchDetails,
  WebFetchFailedDetails,
  WebFetchFetchedDetails,
  WebFetchOptions,
} from "./web-fetch.js";
export {
  assertPublicDestination,
  classifyContentType,
  decoderForCharset,
  defaultWebFetchResolver,
  fetchHostname,
  isBlockedAddress,
  isBlockedHostname,
  parseFetchUrl,
  WebFetchError,
  WEB_FETCH_BLOCKED_HOSTNAMES,
  WEB_FETCH_MAX_URL_LENGTH,
} from "./web-fetch-policy.js";
export type {
  WebFetchContentKind,
  WebFetchFailureCode,
  WebFetchResolver,
} from "./web-fetch-policy.js";
export { WEB_FETCH_GUIDANCE } from "./prompt-guidance.js";

/**
 * The terminal tools' surface, exported for the app's real-harness suites and the client facts: the
 * canonical `details` shapes the six tools commit, the structured failure type, the result-cap
 * constants, the tool names and the tool factory itself. The suite drives the same registrations the
 * host installs instead of reaching into this package's modules.
 * @public
 */
export {
  DEFAULT_MAX_RESULT_BYTES,
  MIN_MAX_RESULT_BYTES,
  TERMINAL_ABORTED,
  TERMINAL_INVALID_ARGUMENT,
  TERMINAL_MUTATING_TOOL_NAMES,
  TERMINAL_TOOL_NAMES,
  TERMINAL_WORKSPACE_REQUIRED,
  createTerminalTools,
} from "./terminal.js";
export type {
  TerminalToolFailure,
  TerminalToolFailureCode,
  TerminalToolFailureDetails,
  TerminalToolUncodedFailureDetails,
  TerminalToolsOptions,
} from "./terminal.js";
export type { TerminalBackgroundSendDetails } from "./terminal-render.js";
export { TERMINAL_WAIT_REASONS } from "./terminal-render.js";
export type {
  TerminalCloseDetails,
  TerminalReadDetails,
  TerminalSendDetails,
  TerminalSessionDetails,
  TerminalSessionStatusDetails,
  TerminalSignalDetails,
  TerminalSpawnDetails,
} from "./terminal-render.js";
export { TERMINAL_GUIDANCE } from "./prompt-guidance.js";
