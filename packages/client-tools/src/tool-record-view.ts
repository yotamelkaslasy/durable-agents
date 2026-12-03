import type { ToolRowState } from "@durable-agents/contracts";
import { asRecord } from "./record.js";
import {
  controlDetails,
  type DetailCardModel,
  type DetailField,
  type DetailItem,
  type DetailTone,
} from "./tool-row-details.js";

/**
 * The decoded record cards for the tools whose result has no file, shell, terminal, Code
 * Mode or activity card: a delivery declaration, a delegation, the working directory, the
 * goal, the schedule family, a web fetch, a skill batch, the artifact pager and the host
 * reload — plus the deliberately generic structured card for a tool this build does not
 * know yet.
 *
 * **The no-JSON rule.** Every decoder takes both halves of the committed call (arguments
 * and result) and returns a designed card, or `null` only for a tool that another body
 * owner already renders. A row never reaches the generic In/Out pretty-JSON path for a
 * tool named here. A payload the decoder cannot read becomes a named absent state, never
 * an invented field.
 */

/** One call's raw halves, exactly as the transcript row holds them. */
export type ToolRecordView = {
  readonly name: string;
  /** Parsed arguments, when they parse as a JSON object. */
  readonly input: unknown;
  /** The committed result text, used where the result is prose (a fetched page). */
  readonly output?: string | undefined;
  /** The committed structured details (or `details ?? parsed(output)`). */
  readonly resolved: unknown;
  readonly rowState: ToolRowState;
  readonly isFailed: boolean;
  readonly failureMessage?: string | null | undefined;
};

/**
 * The tools another body owner draws: the file cards, the shell card, the Code Mode body,
 * the todo/question/plan cards, the LSP and terminal cards, and the activity receipts
 * (`toolActivityView`). A name outside this set and outside the decoders below gets the
 * generic structured card rather than raw JSON.
 */
const BODY_OWNED_TOOLS: ReadonlySet<string> = new Set([
  "read",
  "read_file",
  "list_files",
  "glob_files",
  "grep_files",
  "git_status",
  "git_diff",
  "write",
  "write_file",
  "edit",
  "edit_file",
  "bash",
  "shell_run",
  "codemode",
  "execute_typescript",
  "todo_write",
  "ask_user_question",
  "exit_plan_mode",
  "propose_plan",
  "lsp",
  "skill",
  "memory",
  "send_message",
  "wait_agent",
  "job_output",
  "terminal_open",
  "terminal_send",
  "terminal_read",
  "terminal_signal",
  "terminal_close",
  "terminal_list",
]);

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function basename(path: string): string {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at === -1 ? path : path.slice(at + 1);
}

/** The state badge a card carries when the result has no receipt of its own. */
function stateBadge(view: ToolRecordView): NonNullable<DetailCardModel["badge"]> {
  if (view.isFailed) return { label: "Failed", tone: "error" };
  if (view.rowState === "stopped") return { label: "Stopped", tone: "neutral" };
  if (view.rowState === "preparing" || view.rowState === "running")
    return { label: "In progress", tone: "business" };
  return { label: "Completed", tone: "success" };
}

function noteFor(view: ToolRecordView, fallback?: string): string | undefined {
  return text(view.failureMessage) ?? fallback;
}

function field(label: string, value: string, code = false): DetailField {
  return code ? { label, value, code: true } : { label, value };
}

/** A recorded clock: the browser's own locale and zone, never a fabricated ISO label. */
function instant(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return value;
  }
}

function bytes(value: unknown): string | undefined {
  const size = count(value);
  return size === undefined ? undefined : `${size.toLocaleString("en-US")} bytes`;
}

/** A stored duration in the smallest whole unit that still reads as the same interval. */
function duration(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function weekdays(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const labels: string[] = [];
  for (const day of value) {
    if (typeof day !== "number" || !Number.isInteger(day)) return undefined;
    const label = WEEKDAYS[day - 1];
    if (label === undefined) return undefined;
    labels.push(label);
  }
  return labels.join(", ");
}

/** The timing's own one-line statement, from the tool value's discriminated record. */
function timingLabel(record: Record<string, unknown> | undefined): string | undefined {
  if (record === undefined) return undefined;
  const at = instant(record.scheduledAt);
  switch (record.kind) {
    case "at":
      return at === undefined ? "Once" : `Once · ${at}`;
    case "after": {
      const seconds = count(record.afterSeconds);
      return seconds === undefined ? "Once" : `Once, ${duration(seconds)} after creation`;
    }
    case "every": {
      const seconds = count(record.everySeconds);
      return seconds === undefined ? "Recurring" : `Every ${duration(seconds)}`;
    }
    case "daily": {
      const time = text(record.time);
      const zone = text(record.timeZone);
      return time === undefined
        ? "Daily"
        : `Daily at ${time}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "weekly": {
      const time = text(record.time);
      const zone = text(record.timeZone);
      const days = weekdays(record.weekdays);
      return time === undefined || days === undefined
        ? "Weekly"
        : `Weekly on ${days} at ${time}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "cron": {
      const expression = text(record.expression);
      const zone = text(record.timeZone);
      return expression === undefined
        ? "Custom repeat"
        : `Cron ${expression}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "rrule": {
      const rule = text(record.rrule);
      const line = rule?.split("\n").find((part) => part.startsWith("RRULE:"));
      return line === undefined ? "Custom rule" : line.slice("RRULE:".length);
    }
    default:
      return undefined;
  }
}

/** The argument timing (snake_case) has the same kinds as the recorded value. */
function timingArgsLabel(timing: unknown): string | undefined {
  const record = asRecord(timing);
  if (record === undefined) return undefined;
  const at = instant(record.at);
  switch (record.kind) {
    case "at":
      return at === undefined ? "Once" : `Once · ${at}`;
    case "after": {
      const seconds = count(record.after_seconds);
      return seconds === undefined ? "Once" : `Once, ${duration(seconds)} after creation`;
    }
    case "every": {
      const seconds = count(record.every_seconds);
      return seconds === undefined ? "Recurring" : `Every ${duration(seconds)}`;
    }
    case "daily": {
      const time = text(record.time);
      const zone = text(record.time_zone);
      return time === undefined
        ? "Daily"
        : `Daily at ${time}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "weekly": {
      const time = text(record.time);
      const zone = text(record.time_zone);
      const days = weekdays(record.weekdays);
      return time === undefined || days === undefined
        ? "Weekly"
        : `Weekly on ${days} at ${time}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "cron": {
      const expression = text(record.expression);
      const zone = text(record.time_zone);
      return expression === undefined
        ? "Custom repeat"
        : `Cron ${expression}${zone === undefined ? "" : ` (${zone})`}`;
    }
    case "rrule": {
      const rule = text(record.rrule);
      const line = rule?.split("\n").find((part) => part.startsWith("RRULE:"));
      return line === undefined ? "Custom rule" : line.slice("RRULE:".length);
    }
    default:
      return undefined;
  }
}

function targetLabel(target: unknown): string | undefined {
  const record = asRecord(target);
  if (record === undefined) return undefined;
  const sessionId = text(record.sessionId) ?? text(record.session_id);
  const workspaceId = text(record.workspaceId) ?? text(record.workspace_id);
  switch (record.kind) {
    case "session":
      return sessionId === undefined ? "This session" : `Session ${sessionId}`;
    case "new_once":
      return workspaceId === undefined ? "One new session" : `One new session in ${workspaceId}`;
    case "new":
      return workspaceId === undefined
        ? "A new session per delivery"
        : `A new session in ${workspaceId}`;
    default:
      return undefined;
  }
}

const STATUS_TONES: Readonly<Record<string, DetailTone>> = {
  active: "success",
  paused: "warning",
  ended: "neutral",
  scheduled: "success",
  overdue: "warning",
};

const PHASE_TONES: Readonly<Record<string, DetailTone>> = {
  active: "success",
  paused: "warning",
  blocked: "error",
  complete: "success",
};

const ACTION_TONES: Readonly<Record<string, DetailTone>> = {
  create: "success",
  patch: "business",
  write_file: "success",
  remove_file: "warning",
  delete: "warning",
};

// ── present ────────────────────────────────────────────────────────────────────────────

type PresentedFile = { readonly path: string; readonly description?: string | undefined };

function presentedFiles(value: unknown): PresentedFile[] | null {
  const record = asRecord(value);
  const raw = record?.files;
  if (!Array.isArray(raw)) return null;
  const files: PresentedFile[] = [];
  for (const entry of raw) {
    const file = asRecord(entry);
    if (file === undefined) return null;
    const path = text(file.path);
    if (path === undefined) return null;
    const description = file.description;
    if (description !== undefined && typeof description !== "string") return null;
    files.push(description === undefined ? { path } : { path, description });
  }
  return files;
}

function presentCard(view: ToolRecordView): DetailCardModel {
  // The result's declaration wins when it recorded files; a pending or refused call has
  // an empty result declaration, so its arguments are the only honest source.
  const declared = presentedFiles(view.resolved);
  const files =
    declared !== null && declared.length > 0 ? declared : (presentedFiles(view.input) ?? []);
  if (files.length === 0) {
    return {
      title: "Deliverables",
      badge: stateBadge(view),
      fields: [],
      note: noteFor(view, "No deliverable files were recorded for this call."),
    };
  }
  const items: DetailItem[] = files.map((file) => {
    const description = file.description?.trim();
    return {
      title: basename(file.path),
      subtitle: file.path,
      fields: [],
      ...(description === undefined || description === "" ? {} : { note: description }),
    };
  });
  const running = view.rowState === "preparing" || view.rowState === "running";
  return {
    title: "Deliverables",
    subtitle: files.length === 1 ? "1 file declared" : `${files.length} files declared`,
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : running
        ? { label: "Declaring", tone: "business" }
        : { label: "Delivered", tone: "success" },
    fields: [],
    items,
  };
}

// ── subagents ─────────────────────────────────────────────────────────────────────────

function subagentArgs(input: unknown): {
  readonly description?: string | undefined;
  readonly name?: string | undefined;
  readonly prompt?: string | undefined;
  readonly cwd?: string | undefined;
} {
  const args = asRecord(input);
  return {
    description: text(args?.description),
    name: text(args?.name),
    prompt: typeof args?.prompt === "string" && args.prompt.trim() !== "" ? args.prompt : undefined,
    cwd: text(args?.cwd),
  };
}

function subagentCard(view: ToolRecordView): DetailCardModel {
  const args = subagentArgs(view.input);
  const activation = asRecord(view.resolved);
  const childName = text(activation?.name) ?? args.name;
  const childId = text(activation?.subagentId);
  const forked = view.name === "subagent_fork";
  const fields: DetailField[] = [];
  if (childName !== undefined) fields.push(field("Agent", childName));
  if (childId !== undefined) fields.push(field("Agent id", childId, true));
  if (args.cwd !== undefined) fields.push(field("Working directory", args.cwd, true));
  if (view.isFailed) {
    const code = text(asRecord(view.resolved)?.code);
    if (code !== undefined) fields.push(field("Error code", code, true));
  }
  const title = args.description ?? childName ?? (forked ? "Forked subagent" : "Subagent");
  const subtitle = view.isFailed
    ? `The ${forked ? "forked " : ""}subagent did not start.`
    : childName === undefined
      ? forked
        ? "Starting a forked subagent."
        : "Starting a subagent."
      : `Started ${forked ? "forked " : ""}subagent ${childName}.`;
  return {
    title,
    subtitle,
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : view.rowState === "preparing" || view.rowState === "running"
        ? { label: "Starting", tone: "business" }
        : { label: "Started", tone: "success" },
    fields,
    ...(args.prompt === undefined
      ? {}
      : { body: { kind: "markdown" as const, text: args.prompt } }),
    note: noteFor(
      view,
      view.isFailed
        ? undefined
        : "It keeps working after this row settles; wait_agent reads its result.",
    ),
  };
}

// ── working directory ────────────────────────────────────────────────────────────────

function workingDirectoryCard(view: ToolRecordView): DetailCardModel {
  const args = asRecord(view.input);
  const requested = text(args?.cd);
  const details = asRecord(view.resolved);
  const cwd = text(details?.cwd) ?? (view.isFailed ? undefined : text(view.output));
  const fields: DetailField[] = [];
  if (cwd !== undefined) fields.push(field("Path", cwd, true));
  if (requested !== undefined) fields.push(field("Requested", requested, true));
  const changed = requested !== undefined && cwd !== undefined && !view.isFailed;
  return {
    title: "Working directory",
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : cwd === undefined
        ? { label: "Resolving", tone: "business" }
        : changed
          ? { label: "Changed", tone: "success" }
          : { label: "Current", tone: "neutral" },
    fields,
    note: noteFor(
      view,
      cwd === undefined
        ? "The effective directory was not recorded for this call."
        : changed
          ? "New shells and relative reads use this directory."
          : "No change was requested; this is the current directory.",
    ),
  };
}

// ── goals ────────────────────────────────────────────────────────────────────────────

function goalFields(goal: Record<string, unknown>, activation: string | undefined): DetailField[] {
  const fields: DetailField[] = [];
  const phase = text(goal.phase);
  if (phase !== undefined) fields.push(field("Phase", phase));
  if (activation !== undefined) fields.push(field("Activation", activation));
  const rounds = count(goal.roundsStarted);
  const maxRounds = count(goal.maxGoalRounds);
  if (rounds !== undefined && maxRounds !== undefined)
    fields.push(field("Rounds", `${rounds} / ${maxRounds}`));
  const gate = goal.gate;
  if (typeof gate === "string" && gate !== "") fields.push(field("Gate", gate, true));
  const revision = count(goal.revision);
  if (revision !== undefined) fields.push(field("Revision", String(revision)));
  const id = text(goal.id);
  if (id !== undefined) fields.push(field("Goal id", id, true));
  const blocked = asRecord(goal.blockedReason);
  if (blocked !== undefined) {
    const message = text(blocked.message);
    const code = text(blocked.code);
    if (message !== undefined) fields.push(field("Blocked", message));
    if (code !== undefined) fields.push(field("Blocked code", code, true));
  }
  return fields;
}

function goalArgsFields(view: ToolRecordView): DetailField[] {
  const args = asRecord(view.input);
  if (args === undefined) return [];
  const fields: DetailField[] = [];
  const action = text(args.action);
  if (action !== undefined) fields.push(field("Action", action));
  const objective = text(args.objective);
  if (objective !== undefined) fields.push(field("Objective", objective));
  const maxRounds = count(args.max_goal_rounds);
  if (maxRounds !== undefined) fields.push(field("Round cap", String(maxRounds)));
  if (typeof args.gate === "string")
    fields.push(field("Gate", args.gate === "" ? "None" : args.gate, true));
  const goalId = text(args.goal_id);
  if (goalId !== undefined) fields.push(field("Goal id", goalId, true));
  const revision = count(args.revision);
  if (revision !== undefined) fields.push(field("Revision", String(revision)));
  const blockedReason = text(args.blocked_reason);
  if (blockedReason !== undefined) fields.push(field("Blocked reason", blockedReason));
  return fields;
}

function goalCard(view: ToolRecordView): DetailCardModel {
  const result = asRecord(view.resolved);
  const goal = asRecord(result?.goal);
  if (goal !== undefined) {
    const phase = text(goal.phase);
    const activation = text(result?.activation);
    const objective = text(goal.objective);
    return {
      title: "Goal",
      ...(objective === undefined ? {} : { subtitle: objective }),
      badge:
        phase === undefined
          ? stateBadge(view)
          : {
              label: activation === "disarmed" && phase === "active" ? "active · disarmed" : phase,
              tone: PHASE_TONES[phase] ?? "neutral",
            },
      fields: goalFields(goal, activation),
      note:
        activation === "disarmed" && phase === "active"
          ? "A resumed or forked active goal is disarmed until update_goal action resume re-arms it."
          : undefined,
    };
  }
  if (result !== undefined && result.goal === null) {
    return {
      title: "No goal",
      badge: { label: "Empty", tone: "neutral" },
      fields: [],
      note: "This session has no goal record. create_goal starts one from a direct human request.",
    };
  }
  const running = view.rowState === "preparing" || view.rowState === "running";
  return {
    title: "Goal",
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : running
        ? { label: "Loading", tone: "business" }
        : { label: "No record", tone: "neutral" },
    fields: goalArgsFields(view),
    note: noteFor(
      view,
      running ? "The goal record is still loading." : "No goal record was returned for this call.",
    ),
  };
}

// ── schedule ─────────────────────────────────────────────────────────────────────────

function scheduleItem(task: Record<string, unknown>, withPrompt: boolean): DetailItem {
  const title = text(task.title) ?? text(task.id) ?? "Scheduled task";
  const status = text(task.status);
  const record = asRecord(task.record);
  const fields: DetailField[] = [];
  const next = instant(task.nextScheduledAt);
  if (next !== undefined) fields.push(field("Next run", next));
  const timing = timingLabel(record);
  if (timing !== undefined) fields.push(field("Timing", timing));
  const target = targetLabel(task.target);
  if (target !== undefined) fields.push(field("Target", target));
  const last = instant(asRecord(task.lastDelivery)?.deliveredAt ?? task.lastDeliveryAt);
  if (last !== undefined) fields.push(field("Last delivery", last));
  const id = text(task.id);
  if (id !== undefined) fields.push(field("Task id", id, true));
  const prompt = withPrompt ? text(task.prompt) : undefined;
  const deliveries = Array.isArray(task.deliveries) ? task.deliveries : [];
  const deliveryLines: string[] = [];
  if (withPrompt) {
    for (const entry of deliveries) {
      const delivery = asRecord(entry);
      if (delivery === undefined) continue;
      const when = instant(delivery.deliveredAt);
      const sessionId = text(delivery.sessionId);
      const admitted = text(delivery.admitted);
      const line = [when, sessionId === undefined ? undefined : `→ ${sessionId}`, admitted]
        .filter((part): part is string => part !== undefined)
        .join(" · ");
      if (line !== "") deliveryLines.push(line);
    }
  }
  return {
    title,
    ...(status === undefined
      ? {}
      : { badge: { label: status, tone: STATUS_TONES[status] ?? "neutral" } }),
    fields,
    ...(withPrompt && deliveries.length > 0
      ? {
          lines: [
            `${deliveries.length} delivery receipt${deliveries.length === 1 ? "" : "s"}`,
            ...deliveryLines,
          ],
        }
      : {}),
    ...(prompt === undefined ? {} : { body: { kind: "markdown" as const, text: prompt } }),
  };
}

function schedulePendingArgs(view: ToolRecordView): DetailItem | null {
  const args = asRecord(view.input);
  if (args === undefined) return null;
  const title = text(args.title);
  const timing = timingArgsLabel(args.timing);
  const target = targetLabel(args.target);
  const prompt = typeof args.prompt === "string" && args.prompt !== "" ? args.prompt : undefined;
  const fields: DetailField[] = [];
  if (timing !== undefined) fields.push(field("Timing", timing));
  if (target !== undefined) fields.push(field("Target", target));
  const id = text(args.id);
  if (id !== undefined) fields.push(field("Task id", id, true));
  if (title === undefined && fields.length === 0) return null;
  return {
    title: title ?? "Scheduled task",
    fields,
    ...(prompt === undefined ? {} : { body: { kind: "markdown" as const, text: prompt } }),
  };
}

function scheduleCard(view: ToolRecordView): DetailCardModel {
  const result = asRecord(view.resolved);
  if (view.name === "schedule_list") {
    const tasks = result?.tasks;
    if (Array.isArray(tasks)) {
      const total = count(result?.total) ?? tasks.length;
      const truncated = result?.truncated === true;
      const items: DetailItem[] = [];
      for (const entry of tasks) {
        const task = asRecord(entry);
        if (task !== undefined) items.push(scheduleItem(task, false));
      }
      return {
        title: "Scheduled tasks",
        subtitle: tasks.length === 1 ? "1 task" : `${total} tasks`,
        badge: truncated
          ? { label: "Truncated", tone: "warning" }
          : { label: "Active list", tone: "neutral" },
        fields: [],
        ...(items.length === 0 ? {} : { items }),
        note:
          items.length === 0
            ? "No scheduled tasks in this host."
            : truncated
              ? "The list stopped at its cap; read one task with schedule_view for the rest."
              : undefined,
      };
    }
    return {
      title: "Scheduled tasks",
      badge: stateBadge(view),
      fields: [],
      note: noteFor(
        view,
        view.rowState === "preparing" || view.rowState === "running"
          ? "Reading the schedule…"
          : "The schedule list was not recorded for this call.",
      ),
    };
  }
  const task = asRecord(result?.task);
  if (task !== undefined) {
    const status = text(task.status);
    return {
      title: "Scheduled task",
      badge: { label: status ?? "recorded", tone: STATUS_TONES[status ?? ""] ?? "neutral" },
      fields: [],
      items: [scheduleItem(task, true)],
    };
  }
  const preview = schedulePendingArgs(view);
  return {
    title: view.name === "schedule_edit" ? "Edit schedule" : "Scheduled task",
    badge: stateBadge(view),
    fields: [],
    ...(preview === null ? {} : { items: [preview] }),
    note: noteFor(
      view,
      view.rowState === "preparing" || view.rowState === "running"
        ? "Submitting the schedule change…"
        : "No scheduled task was returned for this call.",
    ),
  };
}

// ── web fetch ────────────────────────────────────────────────────────────────────────

function fetchedBody(output: string | undefined, url: string | undefined): string | undefined {
  if (output === undefined) return undefined;
  const body = output.trimStart();
  if (body === "") return undefined;
  const breakAt = body.indexOf("\n");
  const head = breakAt === -1 ? body : body.slice(0, breakAt);
  if (head.startsWith("Fetched ") && (url === undefined || head.includes(url))) {
    return body.slice(breakAt + 1).trimStart();
  }
  return body;
}

function webFetchCard(view: ToolRecordView): DetailCardModel {
  const details = asRecord(view.resolved);
  const args = asRecord(view.input);
  const url = text(details?.url) ?? text(args?.url);
  const status = count(details?.statusCode);
  const truncated = details?.truncated === true;
  const fields: DetailField[] = [];
  if (url !== undefined) fields.push(field("URL", url, true));
  if (status !== undefined) fields.push(field("Status", `HTTP ${status}`));
  if (view.isFailed) {
    const code = text(details?.code);
    if (code !== undefined) fields.push(field("Error code", code, true));
  }
  const body = view.isFailed || status === undefined ? undefined : fetchedBody(view.output, url);
  const tone: DetailTone =
    status === undefined
      ? "neutral"
      : status >= 500
        ? "error"
        : status >= 400
          ? "warning"
          : status >= 300
            ? "neutral"
            : "success";
  return {
    title: view.isFailed ? "Web fetch" : "Fetched page",
    ...(url === undefined ? {} : { subtitle: url }),
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : status === undefined
        ? stateBadge(view)
        : { label: `HTTP ${status}`, tone },
    fields,
    ...(body === undefined ? {} : { body: { kind: "markdown" as const, text: body } }),
    note: noteFor(
      view,
      truncated
        ? "The host capped the response at its output limit; the page is incomplete."
        : view.rowState === "preparing" || view.rowState === "running"
          ? "Fetching the page…"
          : undefined,
    ),
  };
}

// ── skill_manage ─────────────────────────────────────────────────────────────────────

type SkillOperation = {
  readonly action: string;
  readonly name: string;
  readonly path?: string | undefined;
  readonly source?: string | undefined;
};

function skillOperations(value: unknown): SkillOperation[] | null {
  const record = asRecord(value);
  const raw = record?.operations;
  if (!Array.isArray(raw)) return null;
  const operations: SkillOperation[] = [];
  for (const entry of raw) {
    const operation = asRecord(entry);
    if (operation === undefined) return null;
    const action = text(operation.action);
    const name = text(operation.name);
    if (action === undefined || name === undefined) return null;
    const path = text(operation.path) ?? text(operation.filePath);
    const source = text(operation.source);
    operations.push({
      action,
      name,
      ...(path === undefined ? {} : { path }),
      ...(source === undefined ? {} : { source }),
    });
  }
  return operations;
}

function skillManageCard(view: ToolRecordView): DetailCardModel {
  const operations = skillOperations(view.resolved) ?? skillOperations(view.input) ?? [];
  const items: DetailItem[] = operations.map((operation) => ({
    title: operation.name,
    badge: { label: operation.action, tone: ACTION_TONES[operation.action] ?? "neutral" },
    fields: [
      ...(operation.path === undefined ? [] : [field("Path", operation.path, true)]),
      ...(operation.source === undefined ? [] : [field("Source", operation.source)]),
    ],
  }));
  return {
    title: "Skills",
    subtitle:
      operations.length === 0
        ? undefined
        : operations.length === 1
          ? "1 operation applied"
          : `${operations.length} operations applied`,
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : view.rowState === "preparing" || view.rowState === "running"
        ? { label: "In progress", tone: "business" }
        : operations.length === 0
          ? { label: "No operations", tone: "neutral" }
          : { label: "Updated", tone: "success" },
    fields: [],
    items,
    note: noteFor(
      view,
      operations.length === 0 ? "No skill operations were recorded for this call." : undefined,
    ),
  };
}

// ── read_tool_output ────────────────────────────────────────────────────────────────

function provenanceFields(value: unknown): DetailField[] {
  const provenance = asRecord(value);
  if (provenance === undefined) return [];
  const fields: DetailField[] = [];
  const toolName = text(provenance.toolName);
  if (toolName !== undefined) fields.push(field("Source tool", toolName));
  const callId = text(provenance.callId);
  if (callId !== undefined) fields.push(field("Source call", callId, true));
  const size = bytes(provenance.bytes);
  if (size !== undefined) fields.push(field("Source size", size));
  const digest = text(provenance.sha256);
  if (digest !== undefined) fields.push(field("Digest", digest, true));
  return fields;
}

function readToolOutputCard(view: ToolRecordView): DetailCardModel {
  const args = asRecord(view.input);
  const details = asRecord(view.resolved);
  const artifactId = text(args?.artifactId);
  const query = text(details?.query) ?? text(args?.query);
  const provenance = provenanceFields(details?.provenance);
  if (query !== undefined) {
    const matches = Array.isArray(details?.matches) ? details.matches : [];
    const lines: string[] = [];
    for (const entry of matches) {
      const match = asRecord(entry);
      if (match === undefined) continue;
      const line = count(match.line);
      const body = text(match.text) ?? "";
      if (line !== undefined) lines.push(`${line}: ${body}`);
    }
    const matchCount = count(details?.matchCount) ?? matches.length;
    return {
      title: "Tool output search",
      badge: view.isFailed
        ? { label: "Failed", tone: "error" }
        : { label: `${matchCount} match${matchCount === 1 ? "" : "es"}`, tone: "business" },
      fields: [
        field("Query", query, true),
        ...(artifactId === undefined ? [] : [field("Artifact", artifactId, true)]),
        ...(bytes(details?.totalBytes) === undefined
          ? []
          : [field("Artifact size", bytes(details?.totalBytes) ?? "")]),
        ...provenance,
      ],
      ...(lines.length === 0 ? {} : { lines }),
      note: noteFor(
        view,
        details?.truncated === true
          ? "More matching lines exist than this search returned; raise maxMatches or narrow the query."
          : lines.length === 0
            ? "No matching lines."
            : undefined,
      ),
    };
  }
  const content = typeof details?.content === "string" ? details.content : undefined;
  if (content !== undefined) {
    const start = count(details?.startBytes);
    const end = count(details?.endBytes);
    const total = count(details?.totalBytes);
    const truncated = details?.truncated === true;
    return {
      title: "Tool output",
      badge: truncated
        ? { label: "Partial window", tone: "warning" }
        : { label: "Complete window", tone: "success" },
      fields: [
        ...(artifactId === undefined ? [] : [field("Artifact", artifactId, true)]),
        ...(start === undefined || end === undefined || total === undefined
          ? []
          : [
              field(
                "Window",
                `${start.toLocaleString("en-US")}–${end.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} bytes`,
              ),
            ]),
        ...provenance,
      ],
      ...(content === "" ? {} : { body: { kind: "text" as const, text: content } }),
      note: noteFor(
        view,
        truncated ? "More of the artifact remains; read the next window or search it." : undefined,
      ),
    };
  }
  return {
    title: "Tool output",
    badge: stateBadge(view),
    fields: artifactId === undefined ? [] : [field("Artifact", artifactId, true)],
    note: noteFor(
      view,
      view.rowState === "preparing" || view.rowState === "running"
        ? "Reading the artifact…"
        : "No artifact page was recorded for this call.",
    ),
  };
}

// ── reload_host ─────────────────────────────────────────────────────────────────────

function reloadHostCard(view: ToolRecordView): DetailCardModel {
  const running = view.rowState === "preparing" || view.rowState === "running";
  return {
    title: "Host reload",
    badge: view.isFailed
      ? { label: "Failed", tone: "error" }
      : running
        ? { label: "Validating", tone: "business" }
        : { label: "Validated", tone: "success" },
    fields: [],
    note: noteFor(
      view,
      running
        ? "Running the backend typecheck gate…"
        : "The host restarts after this tool round commits and this conversation resumes on the new code.",
    ),
  };
}

// ── the generic structured fallback ─────────────────────────────────────────────────

function valueField(label: string, value: unknown): DetailField {
  if (typeof value === "string") {
    return value.includes("\n") || value.length > 96
      ? field(label, value, true)
      : field(label, value);
  }
  if (value === null) return field(label, "None");
  if (typeof value === "number" || typeof value === "boolean") return field(label, String(value));
  if (Array.isArray(value) && value.length === 0) return field(label, "Empty list");
  try {
    return field(label, JSON.stringify(value, null, 2) ?? "[unserializable value]", true);
  } catch {
    return field(label, "[unserializable value]");
  }
}

function objectFields(value: Record<string, unknown>): DetailField[] {
  return Object.entries(value).map(([key, entry]) => valueField(key, entry));
}

/**
 * A designed card for any JSON value the In/Out path would otherwise print as raw JSON:
 * an object becomes labelled fields, an array its items, and a scalar its own text. The
 * caller passes an already-parsed value; it never sees a string of JSON here.
 */
export function structuredValueCard(title: string, value: unknown): DetailCardModel {
  const record = asRecord(value);
  if (record !== undefined) return { title, fields: objectFields(record) };
  if (Array.isArray(value)) {
    if (value.every((entry) => typeof entry !== "object" || entry === null)) {
      return {
        title,
        fields: [],
        lines: value.map((entry) => (entry === null ? "None" : String(entry))),
      };
    }
    return { title, fields: [valueField("Items", value)] };
  }
  if (value === null || value === undefined)
    return { title, fields: [], note: "No value recorded." };
  if (typeof value === "string")
    return value === ""
      ? { title, fields: [], note: "No value recorded." }
      : { title, fields: [], body: { kind: "text", text: value } };
  if (typeof value === "number" || typeof value === "boolean")
    return { title, fields: [], body: { kind: "text", text: String(value) } };
  return { title, fields: [valueField("Value", value)] };
}

/**
 * The last-resort card for a tool this build has no decoder for. The arguments and the
 * result become labelled fields (nested values keep their JSON reading in a code cell), so
 * even an unknown producer reads as a card instead of a wall of raw JSON.
 */
function genericCard(view: ToolRecordView): DetailCardModel {
  const items: DetailItem[] = [];
  const args = asRecord(view.input);
  if (args !== undefined && Object.keys(args).length > 0) {
    items.push({ title: "Arguments", fields: objectFields(args) });
  }
  const result = asRecord(view.resolved);
  if (result !== undefined) {
    items.push({ title: "Result", fields: objectFields(result) });
  } else if (Array.isArray(view.resolved)) {
    items.push({
      title: "Result",
      fields: [valueField("Items", view.resolved)],
    });
  } else if (typeof view.resolved === "string" && view.resolved.trim() !== "") {
    items.push({
      title: "Result",
      fields: [],
      body: { kind: "text", text: view.resolved },
    });
  }
  return {
    title: view.name,
    badge: stateBadge(view),
    fields: [],
    ...(items.length === 0 ? {} : { items }),
    note: noteFor(
      view,
      items.length === 0
        ? view.rowState === "preparing" || view.rowState === "running"
          ? "Running…"
          : "No result was recorded for this call."
        : undefined,
    ),
  };
}

/**
 * The one card for a call whose body has no file/shell/terminal/Code Mode owner.
 *
 * @param view - the call's name, both raw halves and its host row state.
 * @returns the decoded card, or `null` when another body owner renders this tool.
 */
export function toolRecordDetails(view: ToolRecordView): DetailCardModel | null {
  switch (view.name) {
    case "present":
      return presentCard(view);
    case "subagent":
    case "subagent_fork":
      return subagentCard(view);
    case "working_directory":
      return workingDirectoryCard(view);
    case "get_goal":
    case "create_goal":
    case "update_goal":
      return goalCard(view);
    case "schedule_create":
    case "schedule_list":
    case "schedule_view":
    case "schedule_edit":
      return scheduleCard(view);
    case "web_fetch":
      return webFetchCard(view);
    case "skill_manage":
      return skillManageCard(view);
    case "read_tool_output":
      return readToolOutputCard(view);
    case "reload_host":
      return reloadHostCard(view);
    case "job_list":
    case "job_kill":
    case "list_agents":
    case "interrupt_agent": {
      const decoded = controlDetails(view.name, view.resolved);
      if (decoded !== null) return decoded;
      const running = view.rowState === "preparing" || view.rowState === "running";
      const label =
        view.name === "job_list"
          ? "Background jobs"
          : view.name === "job_kill"
            ? "Job stopped"
            : view.name === "list_agents"
              ? "Subagents"
              : "Interrupt";
      const args = asRecord(view.input);
      const argsFields: DetailField[] = [];
      for (const [key, value] of Object.entries(args ?? {})) {
        if (typeof value === "string" && value !== "") argsFields.push(field(key, value));
      }
      return {
        title: label,
        badge: stateBadge(view),
        fields: argsFields,
        // A legacy text-only receipt is still the recorded result; keep it rather than
        // dropping it to the absent-state sentence.
        ...(view.isFailed || view.output === undefined || view.output.trim() === ""
          ? {}
          : { body: { kind: "text" as const, text: view.output } }),
        note: noteFor(
          view,
          running ? "Running…" : "No recorded receipt was returned for this call.",
        ),
      };
    }
    default:
      if (BODY_OWNED_TOOLS.has(view.name)) return null;
      return genericCard(view);
  }
}
