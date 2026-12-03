import type { ComponentType } from "react";
import type {
  CodeModeCallView,
  PresentedView,
  ToolCallView,
  ToolRowState,
} from "@durable-agents/contracts";
import { codeModeCallRowState, codeModeCallsOf } from "@durable-agents/contracts";
import {
  IconBranchRegular,
  IconChecklistRegular,
  IconClockRegular,
  IconCodeRegular,
  IconCompareSplitRegular,
  IconDatabaseRegular,
  IconDeliverDocRegular,
  IconEditRegular,
  IconFileSearchRegular,
  IconFolderOpenRegular,
  IconFolderSearchRegular,
  IconGaugeRegular,
  IconLayersRegular,
  IconMessageRegular,
  IconSearchRegular,
  IconSendRegular,
  IconSettingsRegular,
  IconStopMedium,
  IconTerminalRegular,
  IconWarningRegular,
  IconWrenchRegular,
  TextShimmer,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { asRecord } from "@durable-agents/client-tools";
import { ChatAccordion } from "./chat-accordion.tsx";
import { ChatToolCallShell } from "./chat-tool-call-shell.tsx";
import shimmerStyles from "./chat-row-shimmer.module.css";
import { ChatCopyButton } from "./chat-copy-button.tsx";
import { ChatExitCapsule, failedExitLabel } from "@durable-agents/client-tools";
import { ChatPlanCard } from "./chat-plan-card.tsx";
import { ChatTranscriptQuestionCard } from "./chat-question-card.tsx";
import { ChatToolActivityCard, toolActivityView } from "@durable-agents/client-tools";
import { ChatSkillRow } from "./chat-skill-row.tsx";
import { toolRecordDetails } from "@durable-agents/client-tools";
import { ToolCallBody } from "@durable-agents/client-tools";
import { ToolCallStatusAnnouncement } from "@durable-agents/client-tools";
import {
  descriptionFromArguments,
  fileToolView,
  pendingFileToolView,
  readImageFact,
  readLinesFact,
  type FileToolView,
} from "@durable-agents/client-tools";
import { shellOutputOf, useToolCallPresentation } from "../hooks/use-tool-call-presentation.ts";
import { formatToolArguments, formatToolOutput } from "@durable-agents/client-tools";
import {
  firstLine,
  isShellTool,
  toolResultCard,
  toolRowVariant,
  variantSummary,
} from "@durable-agents/client-tools";
import {
  askTranscriptModel,
  decodedSizeCue,
  isTerminalTool,
  LSP_TOOL_NAME,
  lspQuerySummary,
  lspRowModel,
  isPlanTool,
  planCardModel,
  readFamilyConfigs,
  SKILL_TOOL_NAME,
  TERMINAL_TOOL_NAMES,
  TERMINAL_TOOL_TITLES,
  terminalRowSummary,
  terminalToolView,
  todoRowModel,
  type TodoRowModel,
} from "@durable-agents/client-tools";
import {
  ChatToolDetailsCard,
  controlDetails,
  todoDetailCard,
  type DetailCardModel,
} from "@durable-agents/client-tools";
import lineStyles from "./chat-tool-row-line.module.css";
import styles from "./chat-tool-call-row.module.css";

/**
 * One tool-call row, ported from
 * `apps/web/src/features/ai/ui/chat-tool-call-row.tsx:1-429`.
 *
 * **The structural seam.** The reference derives the five-value row state on the page from a
 * TanStack-AI part (`toolRowState(part, parts)`). Here `ToolCallView.rowState` is a host fact,
 * so this row reads it, reaches the DOM with it as `data-tool-state`, and maps it to the
 * status dot's tone and label through `statusFor(rowState, outcome)`. The reference's
 * `toolResultCard`, the card-per-kind switch, the summary ladder, the suffix slot, the path
 * copy control and the error line are ported as they are.
 *
 * The reference's optional `approval` prop is **not** here: area 6 owns the approval card, and
 * its `ToolCallApprovalActions` is a real component this port leaves out deliberately, the way
 * `ChatTurnActions` keeps an unused optional `onBranch` (a residual whose reason the
 * tool-call-rows Agent Note records). A row therefore never force-opens itself.
 */

type ToolIcon = ComponentType<{ className?: string | undefined }>;

type ToolRowConfig = {
  readonly label: string;
  readonly icon: ToolIcon;
  readonly describe: (input: unknown) => string;
  readonly describeOutput?: (output: unknown) => string;
  /** The source shows the run-state mark on shell and code rows, not on file rows. */
  readonly statusMark?: boolean;
  readonly programFromArgs?: (input: unknown) => string | null;
};

const TOOL_ROW_MAP: Record<string, ToolRowConfig> = {
  // The read family is one assembly, so the two names cannot drift.
  ...readFamilyConfigs(describePath("path")),
  // Upstream presents the lsp call as a search-kind card (tool-lsp render.ts presentLspCall);
  // the collapsed row names the same query the expanded card's title carries.
  lsp: {
    label: "LSP",
    icon: IconFileSearchRegular,
    describe: (input) => lspQuerySummary(input) ?? "",
  },
  todo_write: {
    label: "Todo",
    icon: IconChecklistRegular,
    describe: () => "",
  },
  ask_user_question: {
    label: "Question",
    icon: IconMessageRegular,
    describe: () => "",
  },
  present: {
    label: "Deliverables",
    icon: IconDeliverDocRegular,
    describe: () => "",
    describeOutput: describePresentedFiles,
  },
  glob_files: {
    label: "Find Files",
    icon: IconFolderSearchRegular,
    describe: describePattern,
  },
  grep_files: {
    label: "Search Files",
    icon: IconFileSearchRegular,
    describe: describePattern,
  },
  git_status: {
    label: "Git Status",
    icon: IconBranchRegular,
    describe: () => "",
    describeOutput: gitStatusSummary,
  },
  git_diff: {
    label: "Git Diff",
    icon: IconCompareSplitRegular,
    describe: describePath("path"),
  },
  write: {
    label: "Write File",
    icon: IconEditRegular,
    describe: describePath("path"),
  },
  write_file: {
    label: "Write File",
    icon: IconEditRegular,
    describe: describePath("path"),
  },
  edit: {
    label: "Edit File",
    icon: IconEditRegular,
    describe: describePath("path"),
  },
  edit_file: {
    label: "Edit File",
    icon: IconEditRegular,
    describe: describePath("path"),
  },
  // This host's Code Mode producer: pi-durable's host-side `codemode` tool. The row
  // reads the script from the host's `code` argument and its title from the required
  // `description` the codemode-description wrap adds; the reference's client-only
  // `execute_typescript` tool has no producer here and gets no row config.
  codemode: {
    label: "Run Code",
    icon: IconCodeRegular,
    describe: (input) => firstLine(descriptionFromArguments(input)) ?? "",
    statusMark: true,
    programFromArgs: codeModeProgram,
  },
  // The subagent control rows: the collapsed row names the target (or the listing), and
  // the expanded body is the decoded receipt from the committed details.
  wait_agent: {
    label: "Wait for Agent",
    icon: IconClockRegular,
    describe: describeAgentId,
  },
  list_agents: {
    label: "List Agents",
    icon: IconLayersRegular,
    describe: () => "entire tree",
  },
  interrupt_agent: {
    label: "Interrupt Agent",
    icon: IconWarningRegular,
    describe: describeInterrupt,
  },
  send_message: {
    label: "Send Message",
    icon: IconSendRegular,
    describe: describeAgentId,
  },
  job_list: {
    label: "Jobs",
    icon: IconChecklistRegular,
    describe: () => "entire session",
    describeOutput: jobListSummary,
  },
  job_output: {
    label: "Job Output",
    icon: IconTerminalRegular,
    describe: (input) => {
      const id = parseInput(input)?.id;
      return typeof id === "string" ? id : "";
    },
  },
  job_kill: {
    label: "Stop Job",
    icon: IconStopMedium,
    describe: (input) => {
      const id = parseInput(input)?.id;
      return typeof id === "string" ? id : "";
    },
  },
  skill_manage: {
    label: "Skills",
    icon: IconWrenchRegular,
    describe: describeSkillOperations,
  },
  web_fetch: {
    label: "Web Fetch",
    icon: IconSearchRegular,
    describe: (input) => {
      const url = parseInput(input)?.url;
      return typeof url === "string" ? url : "";
    },
  },
  subagent: {
    label: "Subagent",
    icon: IconSendRegular,
    describe: describeSubagent,
  },
  subagent_fork: {
    label: "Forked Subagent",
    icon: IconBranchRegular,
    describe: describeSubagent,
  },
  exit_plan_mode: {
    label: "Plan",
    icon: IconDeliverDocRegular,
    describe: () => "",
  },
  // The retired plan tool name old sessions still carry; it routes to the same card.
  propose_plan: {
    label: "Plan",
    icon: IconDeliverDocRegular,
    describe: () => "",
  },
  create_worktree: {
    label: "Worktree",
    icon: IconBranchRegular,
    describe: (input) => {
      const args = parseInput(input);
      const name = args?.name;
      if (typeof name !== "string") return "";
      return `${name} from ${typeof args?.from === "string" ? args.from : "HEAD"}`;
    },
    describeOutput: (output) => {
      const result = parseInput(output);
      if (typeof result?.branch !== "string" || typeof result.baseCommit !== "string") return "";
      const pool =
        typeof result.poolCount === "number" ? ` · ${result.poolCount} checkouts in the pool` : "";
      return `${result.branch} at ${result.baseCommit.slice(0, 7)}${pool}`;
    },
  },
  working_directory: {
    label: "Working Directory",
    icon: IconFolderOpenRegular,
    describe: (input) => {
      const cd = parseInput(input)?.cd;
      return typeof cd === "string" ? cd : "";
    },
    describeOutput: (output) => {
      const cwd = parseInput(output)?.cwd;
      return typeof cwd === "string" ? cwd : "";
    },
  },
  get_goal: {
    label: "Goal",
    icon: IconGaugeRegular,
    describe: () => "current",
    describeOutput: goalSummary,
  },
  create_goal: {
    label: "Create Goal",
    icon: IconGaugeRegular,
    describe: (input) => firstText(parseInput(input)?.objective),
  },
  update_goal: {
    label: "Update Goal",
    icon: IconGaugeRegular,
    describe: (input) => {
      const args = parseInput(input);
      const action = firstText(args?.action);
      const id = firstText(args?.goal_id);
      return action === "" ? id : action === "edit" && id !== "" ? `edit · ${id}` : action;
    },
    describeOutput: goalSummary,
  },
  schedule_create: {
    label: "Schedule",
    icon: IconClockRegular,
    describe: (input) => firstText(parseInput(input)?.title),
  },
  schedule_list: {
    label: "Schedules",
    icon: IconClockRegular,
    describe: () => "all",
    describeOutput: scheduleListSummary,
  },
  schedule_view: {
    label: "Schedule",
    icon: IconClockRegular,
    describe: (input) => firstText(parseInput(input)?.id),
  },
  schedule_edit: {
    label: "Edit Schedule",
    icon: IconClockRegular,
    describe: (input) => firstText(parseInput(input)?.id),
  },
  reload_host: {
    label: "Reload Host",
    icon: IconSettingsRegular,
    describe: () => "",
  },
  read_tool_output: {
    label: "Read Tool Output",
    icon: IconFileSearchRegular,
    describe: (input) => firstText(parseInput(input)?.artifactId),
  },
  memory: {
    label: "Memory",
    icon: IconDatabaseRegular,
    describe: (input) => {
      const store = parseInput(input)?.store;
      return typeof store === "string" ? store : "";
    },
  },
  // The six terminal tools are upstream's own names and titles (`tool.title.*`); their collapsed
  // summary names the target session (or, for an open, the backend type). `terminal_send` has
  // no upstream title of its own (upstream leaves it on the generic row), so it reads "Terminal" here.
  ...terminalRowConfigs(),
};

/**
 * The six terminal rows from one table, so their labels and summaries cannot drift: the title
 * is upstream's (`TERMINAL_TOOL_TITLES`) and the summary is the decoder's own argument reader.
 */
function terminalRowConfigs(): Record<string, ToolRowConfig> {
  return Object.fromEntries(
    TERMINAL_TOOL_NAMES.map((name) => [
      name,
      {
        label: TERMINAL_TOOL_TITLES[name],
        icon: IconTerminalRegular,
        describe: (input: unknown) => terminalRowSummary(name, input) ?? "",
      },
    ]),
  );
}

const FALLBACK_TOOL: ToolRowConfig = {
  label: "Tool",
  icon: IconWrenchRegular,
  describe: () => "",
};

function parseInput(input: unknown): Record<string, unknown> | null {
  if (!input) return null;
  if (typeof input === "object" && !Array.isArray(input)) return input as Record<string, unknown>;
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // Not JSON: no structured arguments to describe.
    }
  }
  return null;
}

/** A control call's target: the argument the tool schema requires. */
function describeAgentId(input: unknown): string {
  const agentId = parseInput(input)?.["agent_id"];
  return typeof agentId === "string" ? agentId : "";
}

/** An interrupt names its target and, when given, the recorded reason. */
function describeInterrupt(input: unknown): string {
  const args = parseInput(input);
  const agentId = typeof args?.["agent_id"] === "string" ? args["agent_id"] : "";
  const reason = typeof args?.["reason"] === "string" ? args["reason"].trim() : "";
  return reason === "" ? agentId : `${agentId} · ${reason}`;
}

/** A trimmed string or the empty summary; never a raw non-string rendered as text. */
function firstText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A delegation names the model's own short description, falling back to its name or task. */
function describeSubagent(input: unknown): string {
  const args = parseInput(input);
  const description = firstText(args?.["description"]);
  if (description !== "") return description;
  const name = firstText(args?.["name"]);
  if (name !== "") return name;
  return firstText(args?.["prompt"]).split("\n")[0]?.trim() ?? "";
}

/** A skill batch names its one skill, or counts the batch. */
function describeSkillOperations(input: unknown): string {
  const operations = parseInput(input)?.operations;
  if (!Array.isArray(operations)) return "";
  const names = operations
    .map((operation) => firstText(parseInput(operation)?.["name"]))
    .filter((name) => name !== "");
  if (names.length === 0) return "";
  if (names.length === 1) return names[0] as string;
  return `${String(names.length)} operations`;
}

/** The job roster's count, and how many of those jobs still run. */
function jobListSummary(output: unknown): string {
  const jobs = parseInput(output)?.jobs;
  if (!Array.isArray(jobs)) return "";
  const running = jobs.filter(
    (job) =>
      parseInput(job)?.["status"] === "running" || parseInput(job)?.["status"] === "stopping",
  ).length;
  const noun = jobs.length === 1 ? "job" : "jobs";
  return running === 0
    ? `${String(jobs.length)} ${noun}`
    : `${String(jobs.length)} ${noun} · ${String(running)} running`;
}

/** The goal's objective, or the empty state's own word. */
function goalSummary(output: unknown): string {
  const goal = parseInput(parseInput(output)?.goal);
  return goal === null ? "none" : firstText(goal["objective"]);
}

/** The schedule list's real total, which can exceed the returned rows. */
function scheduleListSummary(output: unknown): string {
  const list = parseInput(output);
  const tasks = list?.["tasks"];
  if (!Array.isArray(tasks)) return "";
  const total = typeof list?.["total"] === "number" ? list["total"] : tasks.length;
  return `${String(total)} ${total === 1 ? "task" : "tasks"}`;
}

function describePath(key: string): (input: unknown) => string {
  return (input: unknown) => {
    const obj = parseInput(input);
    if (!obj) return "";
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value;
    return "";
  };
}

export function gitStatusSummary(output: unknown): string {
  const obj = parseInput(output);
  if (!obj) return "";
  const branch = typeof obj.branch === "string" ? obj.branch.trim() : "";
  const dirty = Array.isArray(obj.dirty)
    ? obj.dirty.filter(
        (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
      )
    : [];
  const dirtyTotal =
    typeof obj.dirtyTotal === "number" && obj.dirtyTotal >= 0 ? obj.dirtyTotal : null;
  const dirtyTruncated = obj.dirtyTruncated === true;
  const parts: string[] = [];
  if (branch) parts.push(branch);
  if (dirtyTruncated) parts.push(`${dirtyTotal ?? dirty.length}+ dirty files`);
  else if (dirty.length > 0) parts.push(`${dirty.length} dirty`);
  return parts.join(" · ");
}

function describePattern(input: unknown): string {
  const obj = parseInput(input);
  if (!obj) return "";
  const pattern = typeof obj.pattern === "string" ? obj.pattern.trim() : "";
  const path = typeof obj.path === "string" ? obj.path.trim() : "";
  if (pattern && path) return `${pattern} in ${path}`;
  return pattern || path;
}

/**
 * What a recorded `present` call delivered, read through the reference's own strict decoder:
 * `presentedFromStored` (`tools/present-defs.ts:89-103`) returns `null` when the payload is
 * not an object with a `files` array, or when **any** entry is malformed — a missing entry, a
 * non-string `path`, an empty `path`, or a non-string `description`. A partly-malformed
 * payload therefore describes nothing rather than describing the entries it could read, which
 * is what the reference does and what keeps the row's sentence honest.
 */
function describePresentedFiles(output: unknown): string {
  const stored = presentedFromStored(output);
  if (stored === null) return "";
  const files = stored.files;
  if (files.length === 0) return "";
  if (files.length > 1) return `${files.length} files`;
  const path = files[0]?.path ?? "";
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The contract's `PresentedView`, or null when the payload does not decode. */
function presentedFromStored(value: unknown): PresentedView | null {
  const record = asRecord(value);
  if (record === undefined) return null;
  const raw = record.files;
  if (!Array.isArray(raw)) return null;
  const files: Array<{ path: string; description?: string }> = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    if (item === undefined) return null;
    const path = item.path;
    const description = item.description;
    if (typeof path !== "string" || path === "") return null;
    if (description !== undefined && typeof description !== "string") return null;
    files.push(description === undefined ? { path } : { path, description });
  }
  return { files };
}

export function codeModeProgram(input: unknown): string | null {
  const obj = parseInput(input);
  // pi-durable's `codemode` tool puts the program in the arguments as `code`. The
  // reference's client-only `execute_typescript` tool (`typescriptCode`) has no
  // producer here, so there is no second key to read.
  const program = obj?.code;
  return typeof program === "string" && program.trim() ? program : null;
}

export function toolConfigForName(name: string): ToolRowConfig {
  return TOOL_ROW_MAP[name] ?? FALLBACK_TOOL;
}

/**
 * The nearest earlier `todo_write` in the session's tool list: the baseline the todo card
 * diffs against. `tools` is every call in the transcript, in order.
 *
 * The current call is found by id, not by reference: the list is derived per render, so two
 * rows of the same transcript do not share object identity. A call the list does not contain
 * (a row rendered on its own) scans the whole list, which is the honest reading — the whole
 * list *is* every call before it.
 */
function previousTodoInput(tools: readonly ToolCallView[], current: ToolCallView): unknown {
  const at = tools.findIndex((tool) => tool.id === current.id);
  const from = at === -1 ? tools.length - 1 : at - 1;
  for (let index = from; index >= 0; index -= 1) {
    const candidate = tools[index];
    if (candidate === undefined) continue;
    if (candidate === current) continue;
    if (candidate.name !== "todo_write") continue;
    return candidate.input;
  }
  return undefined;
}

/** The body's one card, chosen per kind; null leaves the In/Out text in place. */
function bodyDetails(toolName: string, resolved: unknown): DetailCardModel | null {
  return controlDetails(toolName, resolved);
}

export function diffStatOf(diff: string): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return added === 0 && removed === 0 ? null : { added, removed };
}

type RowBodyProps = {
  readonly isFailed: boolean;
  readonly rowState: ToolRowState;
  readonly argsRaw: unknown;
  /** The committed result's own structured details; terminal cards decode this alone. */
  readonly details: unknown;
  readonly resolved: unknown;
  readonly program: string | null;
  /** True when the row draws a subcall tree below its own disclosure. */
  readonly hasCalls: boolean;
  /** The committed result text. A script's own output, never its `details` envelope. */
  readonly resultText: string | undefined;
  readonly pendingChange: boolean;
  readonly failureMessage: string | null;
  readonly outView: FileToolView | null;
  readonly emptyText: string | undefined;
  readonly toolName: string;
  readonly todo: TodoRowModel | null;
};

/**
 * The calls a settled `codemode` script made, as DSH's subcall tree: the real tool rows of
 * their own kinds, in the order the script made them, always visible under the parent row
 * and not inside its disclosure — a parent's own body is the program and its output, while
 * the tree is the sequence of calls. The live strip above the composer draws the same calls
 * while the script runs (`chat-composer-stack.tsx`, from `pi.live.nestedTools`); this tree
 * takes over from the committed result's details, so a call is drawn once.
 *
 * New calls carry the host-observed output/details through the ordinary tool renderer.
 * Legacy calls without those facts state their absence; a recorded error is the output
 * fallback, never a result reconstructed from the script's prints.
 */
function CodeModeCallRows({
  parentCallId,
  calls,
}: {
  readonly parentCallId: string;
  readonly calls: readonly CodeModeCallView[];
}) {
  return (
    <ul className={styles.nestedCalls} aria-label="Tool calls">
      {calls.map((call) => (
        <li
          key={call.id}
          className={styles.nestedCall}
          data-codemode-call=""
          data-call-status={call.status}
        >
          <ChatToolRow
            tool={{
              id: `${parentCallId}/c${call.id}`,
              name: call.name,
              rowState: codeModeCallRowState(call.status),
              input: call.args,
              ...(call.output !== undefined
                ? { output: call.output }
                : call.error === undefined
                  ? {}
                  : { output: call.error }),
              ...(call.details === undefined ? {} : { details: call.details }),
              ...(call.durationMs === undefined ? {} : { durationMs: call.durationMs }),
            }}
            emptyText={
              call.output === undefined && call.details === undefined
                ? "Result not recorded"
                : "Completed — no output"
            }
            {...(call.durationMs === undefined
              ? {}
              : { summarySuffix: `${String(call.durationMs)} ms` })}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * The expanded body: the only place the row's arguments and result are formatted.
 * ChatAccordion mounts children only while open, so a collapsed row never reaches either
 * formatter.
 *
 * A decoded proposal or todo list is the card's own body, so it returns before the
 * In/Out formatters even run: the reference routes the plan tool away from its tool row
 * entirely (`chat-message-list.tsx:394-395`), and here the call's input/result are exactly
 * what the card reads. Every other name — and a proposal or todo list whose halves do not
 * decode — keeps the In/Out vocabulary unchanged.
 */
function RowBody({
  isFailed,
  rowState,
  argsRaw,
  details,
  resolved,
  program,
  hasCalls,
  resultText,
  pendingChange,
  failureMessage,
  outView,
  emptyText,
  toolName,
  todo,
}: RowBodyProps) {
  // The todo card is the whole body: the checklist is the call's content, so the arguments
  // JSON and the In/Out titles would only restate it. A failed call keeps the generic body,
  // where its recorded failure sentence is.
  if (todo !== null && !isFailed) return <ChatToolDetailsCard model={todoDetailCard(todo)} />;
  if (toolName === "ask_user_question") {
    const model = askTranscriptModel(argsRaw, resolved);
    if (model !== null)
      return (
        <ChatTranscriptQuestionCard
          model={model}
          rowState={rowState}
          failureMessage={failureMessage}
        />
      );
  }
  const activity = toolActivityView({
    name: toolName,
    input: argsRaw,
    resolved,
    rowState,
    failureMessage,
    emptyText,
  });
  if (activity !== null) return <ChatToolActivityCard model={activity} />;
  if (isPlanTool(toolName)) {
    const plan = planCardModel(argsRaw, resolved, rowState);
    if (plan !== null) return <ChatPlanCard model={plan} />;
  }
  // The ported upstream lsp presentCall card: its title and queried location while the call runs,
  // the committed locations or hover once it settles. A call whose halves do not decode
  // (an error result, a malformed details payload) keeps the In/Out vocabulary below.
  if (toolName === LSP_TOOL_NAME) {
    const lsp = lspRowModel({ input: argsRaw, details: resolved, rowState });
    if (lsp !== null) return <ToolCallBody isFailed={isFailed} lsp={lsp} />;
  }
  // The ported upstream terminal cards: the six names decode from their committed arguments and
  // `details` alone. A card view is the whole body; the failure view and an undecodable
  // payload keep the In/Out vocabulary below (and the row's own failure sentence).
  if (isTerminalTool(toolName)) {
    const terminalView = terminalToolView({
      name: toolName,
      input: argsRaw,
      details,
      rowState,
    });
    if (terminalView !== null && terminalView.kind !== "failure")
      return <ToolCallBody isFailed={isFailed} terminalView={terminalView} />;
  }
  // The decoded record cards cover every tool without a file, shell, terminal, Code Mode
  // or activity body: a delivery, a delegation, the cwd, the goal, the schedule family,
  // a fetch, a skill batch, the artifact pager and the reload — plus the designed generic
  // card for a name this build does not know. No In/Out JSON is left for those rows.
  const recordView = toolRecordDetails({
    name: toolName,
    input: argsRaw,
    output: resultText,
    resolved,
    rowState,
    isFailed,
    failureMessage,
  });
  if (recordView !== null) return <ChatToolDetailsCard model={recordView} />;
  // A file change's decoded diff is the body: it names the file and shows every changed
  // line, so the arguments — the same change as JSON — and the In/Out titles would only
  // restate it. A call that never produced a diff keeps the generic In/Out body.
  const diffOnly = isFileChangeTool(toolName) && outView?.kind === "diff";
  const inText = diffOnly ? undefined : formatToolArguments(argsRaw) || undefined;
  // A settled codemode result's details are the call list this body renders below, not the
  // script's output: draw the committed result text instead of the details envelope, and do
  // not let the generic object-result card claim the Out section for that envelope.
  const nestedCalls = toolName === "codemode" && hasCalls;
  const bodyOutView = nestedCalls ? null : outView;
  const scriptOutput =
    resultText !== undefined && resultText.trim() !== "" ? resultText : undefined;
  const outText = nestedCalls ? scriptOutput : formatToolOutput(resolved) || undefined;
  const bodyCard = bodyDetails(toolName, resolved);

  return (
    <ToolCallBody
      isFailed={isFailed}
      {...(program !== null
        ? { inCode: { code: program, lang: "ts" } }
        : pendingChange || diffOnly
          ? {}
          : { inText })}
      outView={bodyOutView}
      fileInput={argsRaw}
      fileToolName={toolName}
      outText={isFailed ? (failureMessage ?? undefined) : bodyOutView ? undefined : outText}
      emptyText={emptyText}
      details={bodyCard}
      {...(diffOnly ? { diffOnly: true } : {})}
    />
  );
}

type ChatToolCallRowProps = {
  readonly tool: ToolCallView;
  /**
   * Every tool call in the session transcript, in order. The reference's nearest-earlier
   * `todo_write` baseline lookup needs the whole list, not just this call's siblings.
   */
  readonly tools?: readonly ToolCallView[];
  readonly isLoading?: boolean;
  readonly persistKey?: string;
  /** Non-shrinking trailing fragment outside the summary's ellipsis. */
  readonly summarySuffix?: string | null | undefined;
  /**
   * The settled body's empty sentence, when the caller knows more than "no output" — a
   * legacy nested Code Mode call may have no recorded result, so its body says so.
   */
  readonly emptyText?: string | undefined;
};

/**
 * Route one call to its dedicated row by wire name; every other name keeps the generic row.
 * The `skill` route is this repo's stand-in for upstream's keyed `tool.call.toolview` dispatch
 * (upstream replaces the generic row with the registered keyed entry) without adding a plugin or
 * slot system here. The branch lives above every hook so neither component calls hooks
 * conditionally.
 * @param props - the committed call and the transcript row's optional seats.
 * @returns the dedicated skill row for `skill`, the generic row otherwise.
 */
export function ChatToolCallRow(props: ChatToolCallRowProps) {
  if (props.tool.name === SKILL_TOOL_NAME) {
    return (
      <ChatSkillRow
        tool={props.tool}
        {...(props.persistKey === undefined ? {} : { persistKey: props.persistKey })}
      />
    );
  }
  return <GenericToolCallRow {...props} />;
}

/**
 * The one routing rule for a call's row: the shell tools draw the Bash card, every other
 * name the generic/dedicated row. The message list and a `codemode` row's subcall tree both
 * call this, so a nested call is exactly the row it would be at the top level — DSH routes
 * its sub-calls through the same keyed dispatch (`ToolCallTree.tsx`).
 */
export function ChatToolRow(props: ChatToolCallRowProps) {
  if (isShellTool(props.tool.name)) {
    return (
      <ChatToolCallShell
        tool={props.tool}
        {...(props.persistKey === undefined ? {} : { persistKey: props.persistKey })}
        {...(props.emptyText === undefined ? {} : { emptyText: props.emptyText })}
      />
    );
  }
  return <ChatToolCallRow {...props} />;
}

function GenericToolCallRow({
  tool,
  tools = [],
  isLoading = false,
  persistKey,
  summarySuffix,
  emptyText,
}: ChatToolCallRowProps) {
  const { resolved, status, errorText, isFailed } = useToolCallPresentation(tool);
  const failed = isFailed;
  const config = toolConfigForName(tool.name);
  const unknownName = TOOL_ROW_MAP[tool.name] === undefined && tool.name.length > 0;
  const settledWithCue = tool.rowState === "error" || tool.rowState === "stopped";
  const Icon = config.icon;

  const argsRaw = parseInput(tool.input) ?? undefined;
  const toolName = tool.name;
  // `ToolCallView.input` is arguments JSON on both calls, so the baseline reads through the
  // same parser the current call does.
  const previousTodo = parseInput(previousTodoInput(tools, tool)) ?? undefined;
  const todo = toolName === "todo_write" ? todoRowModel(argsRaw, previousTodo) : null;
  const described = config.describe(argsRaw) || config.describeOutput?.(resolved) || "";
  const description =
    todo?.summaryText ?? (described || (unknownName ? (variantSummary(argsRaw) ?? "") : ""));
  // The terminal family draws the same settled-exit capsule from the same helper: a
  // settled send/open projects its session snapshot into `ShellOutput`, so a process
  // that exited non-zero gets the code even though the tool call itself succeeded. A
  // failed tool payload carries no session code, so it keeps no capsule.
  const exitLabel = isTerminalTool(toolName) ? failedExitLabel(shellOutputOf(tool)) : null;
  // A committed read's text is the result itself, not its `details`; every other name reads
  // `details ?? parsed(output)`. The read's options are its path and its window offset — both
  // from the arguments, where `read` keeps them — the truncation flag from
  // `details.truncation`, the file's line count from `details.totalLines`, the structured
  // window from `details.lines` (the host commits it beside them, and it wins over the result
  // text: the envelope is the model channel, not the card's source), and the image fact from
  // `details.image` (an image read has no text, so that fact is its whole result).
  const readSource = isReadTool(toolName) ? (tool.output ?? resolved) : resolved;
  const resolvedView = !isFailed
    ? fileToolView(
        toolName,
        readSource,
        isReadTool(toolName)
          ? {
              path: readPath(argsRaw),
              truncated: readTruncated(tool),
              offset: readOffset(argsRaw),
              totalLines: readTotalLines(tool),
              lines: readLinesFact(tool.details) ?? undefined,
              image: readImageFact(tool.details) ?? undefined,
            }
          : undefined,
      )
    : null;
  const pendingView =
    resolvedView === null && resolved === undefined ? pendingFileToolView(toolName, argsRaw) : null;
  const card = toolResultCard({
    toolName,
    failed,
    resolved,
    viewKind: resolvedView?.kind ?? null,
    pendingChange: pendingView !== null && pendingView.kind === "diff",
  });
  const outView =
    card === "diff" || card === "read" ? resolvedView : card === "pending" ? pendingView : null;
  const pendingChange = card === "pending";
  const program = config.programFromArgs?.(argsRaw) ?? null;
  // A settled Code Mode result records the calls its script made; the expanded body lists
  // them and the collapsed row counts them. An absent or malformed details is no call.
  const calls = toolName === "codemode" ? codeModeCallsOf(tool.details) : [];
  const callsCue =
    calls.length === 0 ? null : `${String(calls.length)} ${calls.length === 1 ? "call" : "calls"}`;
  const stat =
    outView?.kind === "diff" || outView?.kind === "git-diff" ? diffStatOf(outView.diff) : null;
  const statusMark = config.statusMark === true ? status : null;
  // A preparing mutation names its decoded input size; the todo row gives its parallel-active
  // +n. Either takes the one suffix slot.
  const preparingCue = card === "pending" ? decodedSizeCue(argsRaw) : null;
  const suffix = todo?.suffix ?? preparingCue ?? callsCue ?? summarySuffix ?? null;
  // The execution count reads after the row's label, so it carries the row's own separator;
  // the other suffixes attach to a decoded target and keep their bare form.
  const suffixSeparated = callsCue !== null && suffix === callsCue;
  // The path is copyable on every state, including a failure: a denied write is exactly
  // when the path is needed for the escalation retry. The copy is the row's accessory —
  // outside the toggle target — because interactive content nested inside a
  // `role="button"` row has no defined keyboard path.
  const pathControl = isPathTool(toolName);
  const pathAccessory =
    pathControl && description ? (
      <span className={styles.pathAccessory}>
        <ChatCopyButton label="Copy path" text={description} />
      </span>
    ) : undefined;

  return (
    <div
      className={cn(styles.row, failed && styles.rowFailed)}
      data-tool={toolName}
      data-state={status.tone}
      data-tool-state={tool.rowState}
      data-variant={toolRowVariant(toolName)}
    >
      <ChatAccordion
        {...(persistKey ? { persistKey } : {})}
        icon={<Icon />}
        accessory={pathAccessory}
        trigger={
          <TextShimmer
            active={status.tone === "pending"}
            className={shimmerStyles.wide}
            contentClassName={shimmerStyles.content}
          >
            <span className={styles.kind}>{unknownName ? toolName : config.label}</span>
            {description ? (
              <>
                <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
                <span
                  className={styles.target}
                  title={description}
                  {...(pathControl ? { "data-tool-path": "" } : {})}
                >
                  {description}
                </span>
              </>
            ) : null}
            {exitLabel === null ? null : <ChatExitCapsule label={exitLabel} />}
            {failed && errorText ? (
              <>
                <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
                {/* The trigger states the failure's first non-empty line; the full text stays
                    in the title and in the body's Out section. */}
                <span className={lineStyles.failureLine} title={errorText} data-tool-error-line="">
                  {firstLine(errorText)}
                </span>
              </>
            ) : null}
            {stat && !settledWithCue ? (
              <span className={styles.stat}>
                <span className={styles.statAdded}>+{stat.added}</span>{" "}
                <span className={styles.statRemoved}>-{stat.removed}</span>
              </span>
            ) : null}
            {suffixSeparated && !settledWithCue ? (
              <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
            ) : null}
            {suffix && !settledWithCue ? (
              <span className={styles.summarySuffix} data-tool-suffix="">
                {suffix}
              </span>
            ) : null}
            {statusMark?.tone === "neutral" ? (
              <>
                <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
                <span className={styles.state}>{statusMark.label}</span>
              </>
            ) : null}
          </TextShimmer>
        }
        contentClassName={cn(failed && styles.errorText)}
      >
        <RowBody
          isFailed={failed}
          rowState={tool.rowState}
          argsRaw={argsRaw}
          details={tool.details}
          resolved={resolved}
          program={program}
          hasCalls={calls.length > 0}
          resultText={tool.output}
          pendingChange={pendingChange}
          failureMessage={errorText}
          outView={outView}
          emptyText={
            status.tone === "pending" || isLoading
              ? "Running…"
              : tool.rowState === "stopped"
                ? "Stopped — no result recorded"
                : (emptyText ?? "Completed — no output")
          }
          toolName={toolName}
          todo={todo}
        />
      </ChatAccordion>
      {/* DSH's subcall tree: the calls stay readable while the parent's own body is closed,
          and each child is the real row for its kind, with its own disclosure. */}
      {calls.length > 0 ? <CodeModeCallRows parentCallId={tool.id} calls={calls} /> : null}
      <ToolCallStatusAnnouncement status={status} />
    </div>
  );
}

/** The read names, whose result text and truncation record live on two different fields. */
const READ_TOOLS = new Set(["read", "read_file"]);

function isReadTool(toolName: string): boolean {
  return READ_TOOLS.has(toolName);
}

/** The file-change names, whose result is the change itself: a unified diff of the file. */
const FILE_CHANGE_TOOLS = new Set(["write", "write_file", "edit", "edit_file"]);

function isFileChangeTool(toolName: string): boolean {
  return FILE_CHANGE_TOOLS.has(toolName);
}

/** `details.truncation` is pi-durable's truncation record; its presence is the only flag. */
function readTruncated(tool: ToolCallView): boolean {
  return asRecord(tool.details)?.truncation !== undefined;
}

/**
 * `details.totalLines` is the host's file line count, recorded beside that truncation record.
 * Only the field's type is decoded here; the view drops a value that is not a line count
 * (`file-tool-view.ts`), so the two readers cannot disagree.
 */
function readTotalLines(tool: ToolCallView): number | undefined {
  const totalLines = asRecord(tool.details)?.totalLines;
  return typeof totalLines === "number" ? totalLines : undefined;
}

/** A `read`'s target, which the card turns into a syntax language. It lives on the arguments. */
function readPath(args: unknown): string | undefined {
  const path = asRecord(args)?.path;
  return typeof path === "string" && path.length > 0 ? path : undefined;
}

/** A `read`'s window offset, which the card's gutter starts at. It lives on the arguments. */
function readOffset(args: unknown): number | undefined {
  const offset = asRecord(args)?.offset;
  return typeof offset === "number" && Number.isInteger(offset) && offset >= 1 ? offset : undefined;
}

/** The names whose description is a path, and therefore a copy control. */
const PATH_TOOLS = new Set([
  "read",
  "read_file",
  "list_files",
  "git_diff",
  "write",
  "write_file",
  "edit",
  "edit_file",
]);

function isPathTool(toolName: string): boolean {
  return PATH_TOOLS.has(toolName);
}
