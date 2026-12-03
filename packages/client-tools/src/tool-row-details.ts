import { normalizeTerminalOutput } from "@durable-agents/ui-primitives";
import type { TodoItemView } from "@durable-agents/contracts";
import { asRecord } from "./record.js";
import type { AskTranscriptModel, TodoRowModel } from "./tool-row-kinds.js";

/**
 * The reference's recorded-entity card vocabulary, ported from
 * `apps/web/src/features/ai/ui/tool-row-details.ts:1-240`, with the todo list carried as
 * its items rather than as `[x]` text lines: the card renders a checklist.
 *
 * The model vocabulary the recorded control kinds, the todo list, the settled question and the
 * terminal receipts render through (`ChatToolDetailsCard` draws it; `terminal-tool-view.ts`
 * builds the six `terminal_*` receipts from their committed `details`). A decoder that cannot
 * read its payload returns null and the caller keeps the raw In/Out text, so a malformed result
 * is stated, never guessed.
 */

export type DetailTone = "neutral" | "business" | "success" | "warning" | "error";

/** One labelled value on a card. `code` asks for the monospace, whitespace-preserving cell. */
export type DetailField = {
  readonly label: string;
  readonly value: string;
  readonly code?: boolean | undefined;
};

/**
 * A long recorded body: page Markdown when the result is prose (a fetched page or a
 * subagent's prompt), plain preformatted text otherwise. A body is never a raw JSON dump;
 * a structured result stays fields and items.
 */
export type DetailBody =
  | { readonly kind: "markdown"; readonly text: string }
  | { readonly kind: "text"; readonly text: string; readonly lang?: string | undefined };

/** One recorded entity inside a card: a delivered file, a schedule, a skill operation. */
export type DetailItem = {
  readonly title?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly badge?: { readonly label: string; readonly tone: DetailTone } | undefined;
  readonly fields: readonly DetailField[];
  readonly lines?: readonly string[] | undefined;
  readonly body?: DetailBody | undefined;
  readonly note?: string | undefined;
};

export type DetailCardModel = {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly badge?: { readonly label: string; readonly tone: DetailTone } | undefined;
  readonly fields: readonly DetailField[];
  /**
   * A todo list, rendered as the checklist rather than as its `[x]`/`[~]`/`[ ]` text
   * lines. Present only on the `todo_write` card; the other recorded entities keep `lines`.
   */
  readonly todos?: readonly TodoItemView[] | undefined;
  readonly lines?: readonly string[] | undefined;
  readonly body?: DetailBody | undefined;
  /**
   * A list of recorded entities (delivered files, scheduled tasks, skill operations).
   * Each item owns its own head, fields and body; the card title frames the list.
   */
  readonly items?: readonly DetailItem[] | undefined;
  readonly note?: string | undefined;
};

const JOB_TITLES: Record<string, string> = {
  job_list: "Background jobs",
  job_output: "Job output",
  job_kill: "Job stopped",
};

const JOB_STATUS_TONES: Record<string, DetailTone> = {
  running: "business",
  stopping: "warning",
  completed: "success",
  killed: "neutral",
  failed: "error",
};

const CONTROL_TOOL_NAMES = ["job_list", "job_output", "job_kill"] as const;

/**
 * The four subagent control tools this host registers. Their committed `details` are the
 * manager's own canonical values (`wait_agent`'s wait result, `list_agents`' entries,
 * `interrupt_agent`'s acceptance flag and `send_message`'s message id), so the cards read
 * facts and add no lifecycle state.
 */
const SUBAGENT_CONTROL_TOOL_NAMES = [
  "wait_agent",
  "list_agents",
  "interrupt_agent",
  "send_message",
] as const;

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function lineOf(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null).join(" · ");
}

function jobListCard(output: unknown): DetailCardModel | null {
  const jobs = asRecord(output)?.jobs;
  if (!Array.isArray(jobs)) return null;
  const lines: string[] = [];
  for (const entry of jobs) {
    const job = asRecord(entry);
    if (job === undefined) return null;
    lines.push(lineOf([text(job.id), text(job.status), text(job.label), text(job.progress)]));
  }
  return lines.length === 0
    ? {
        title: JOB_TITLES.job_list as string,
        fields: [],
        note: "No background jobs in this session.",
      }
    : { title: JOB_TITLES.job_list as string, fields: [], lines };
}

function jobCard(toolName: string, output: unknown): DetailCardModel | null {
  const job = asRecord(output);
  if (job === undefined) return null;
  const fields: DetailField[] = [];
  const id = text(job.id);
  const kind = text(job.kind);
  const label = text(job.label);
  const duration = num(job.durationMs);
  if (id !== null) fields.push({ label: "Job", value: id });
  if (kind !== null) fields.push({ label: "Kind", value: kind });
  if (label !== null) fields.push({ label: "Label", value: label });
  if (duration !== null)
    fields.push({ label: "Duration", value: `${Math.round(duration / 100) / 10}s` });
  const rawBody = text(job.text);
  const body = rawBody === null ? null : normalizeTerminalOutput(rawBody);
  const error = text(job.error);
  if (fields.length === 0 && body === null && error === null) return null;
  const status = text(job.status);
  return {
    title: JOB_TITLES[toolName] ?? "Job",
    ...(status !== null && JOB_STATUS_TONES[status] !== undefined
      ? { badge: { label: status, tone: JOB_STATUS_TONES[status] as DetailTone } }
      : {}),
    fields,
    ...(body !== null ? { lines: body.split("\n") } : {}),
    ...(job.lossy === true
      ? { note: "The oldest output bytes were dropped before this read." }
      : {}),
    ...(error !== null ? { note: error } : {}),
  };
}

/** One wait outcome's status word, title and tone. */
const WAIT_STATUS: Record<
  string,
  { readonly title: string; readonly badge: string; readonly tone: DetailTone }
> = {
  settled: { title: "Wait ended", badge: "settled", tone: "success" },
  timedOut: { title: "Wait timed out", badge: "timed out", tone: "warning" },
  unavailable: { title: "Wait unavailable", badge: "unavailable", tone: "neutral" },
};

/**
 * The `wait_agent` receipt: the child's status, label/id and stop reason, the closing
 * text when it settled, and a named timeout/unavailable state. The interrupt reason is a
 * field when the manager recorded one; nothing here is parsed from the notice text.
 */
function waitAgentCard(output: unknown): DetailCardModel | null {
  const waited = asRecord(output);
  if (waited === undefined) return null;
  const id = text(waited.id);
  const label = text(waited.label);
  const status = text(waited.status);
  if (id === null || label === null || status === null) return null;
  const state = WAIT_STATUS[status];
  if (state === undefined) return null;
  const fields: DetailField[] = [
    { label: "Agent", value: label },
    { label: "Agent id", value: id },
  ];
  const stopReason = text(waited.stopReason);
  if (stopReason !== null) fields.push({ label: "Stop reason", value: stopReason });
  const interruptReason = text(waited.interruptReason);
  if (interruptReason !== null) fields.push({ label: "Interrupt reason", value: interruptReason });
  const diagnostic = text(waited.diagnostic);
  if (diagnostic !== null) fields.push({ label: "Diagnostic", value: diagnostic });

  const rawBody = text(waited.output);
  const note =
    status === "timedOut"
      ? "Still running after the wait timeout; the wait did not cancel it."
      : status === "unavailable"
        ? "This child already settled and its result is no longer retained."
        : rawBody === null
          ? "It left no closing message."
          : null;
  return {
    title: state.title,
    badge: { label: state.badge, tone: state.tone },
    fields,
    ...(rawBody === null ? {} : { lines: rawBody.split("\n") }),
    ...(note === null ? {} : { note }),
  };
}

/**
 * The `list_agents` receipt: one line per recorded row, or the recorded empty list.
 *
 * The committed shape is the whole-tree row (`name`, `status`, `id`, `label`, optional
 * `detail`). An older committed row has only `label`/`status`/`id` (and sometimes
 * `parent`/`depth`); it keeps its readable line, with the label serving as the name.
 */
function listAgentsCard(output: unknown): DetailCardModel | null {
  if (!Array.isArray(output)) return null;
  const lines: string[] = [];
  for (const entry of output) {
    const row = asRecord(entry);
    if (row === undefined) return null;
    const label = text(row.label);
    const status = text(row.status);
    const id = text(row.id);
    const name = text(row.name) ?? label;
    if (name === null || status === null || id === null) return null;
    const detail = text(row.detail);
    lines.push(lineOf([name, status, id, label === null || label === name ? null : label, detail]));
  }
  return lines.length === 0
    ? { title: "Subagents", fields: [], note: "No subagents in this session." }
    : { title: "Subagents", fields: [], lines };
}

/** The `interrupt_agent` receipt: the manager's acceptance flag and no invented outcome. */
function interruptAgentCard(output: unknown): DetailCardModel | null {
  const result = asRecord(output);
  if (result === undefined || typeof result.accepted !== "boolean") return null;
  return result.accepted
    ? {
        title: "Interrupt requested",
        badge: { label: "accepted", tone: "success" },
        fields: [],
        note: "The call returns without waiting for the child to stop.",
      }
    : {
        title: "Interrupt refused",
        badge: { label: "refused", tone: "warning" },
        fields: [],
      };
}

/** The `send_message` receipt: the accepted message id. */
function sendMessageCard(output: unknown): DetailCardModel | null {
  const result = asRecord(output);
  if (result === undefined) return null;
  const messageId = text(result.messageId);
  if (messageId === null) return null;
  return { title: "Message delivered", fields: [{ label: "Message", value: messageId }] };
}

/** The recorded-entity card for this host's control names; null keeps the caller's raw In/Out text. */
export function controlDetails(toolName: string, output: unknown): DetailCardModel | null {
  // The six `terminal_*` names are the dedicated decoder's (`terminal-tool-view.ts`): this
  // vocabulary keeps the job records and the subagent control receipts, so there is one
  // terminal decoder rather than two.
  if ((SUBAGENT_CONTROL_TOOL_NAMES as readonly string[]).includes(toolName)) {
    switch (toolName) {
      case "wait_agent":
        return waitAgentCard(output);
      case "list_agents":
        return listAgentsCard(output);
      case "interrupt_agent":
        return interruptAgentCard(output);
      case "send_message":
        return sendMessageCard(output);
      default:
        return null;
    }
  }
  if (!(CONTROL_TOOL_NAMES as readonly string[]).includes(toolName)) return null;
  if (toolName === "job_list") return jobListCard(output);
  return jobCard(toolName, output);
}

function baselineNote(model: TodoRowModel): string {
  if (model.baseline.kind === "none") {
    return "No earlier plan in this transcript, so there is nothing to compare this write against.";
  }
  const { added, removed, changed } = model.baseline;
  if (added.length === 0 && removed.length === 0 && changed.length === 0)
    return "Unchanged since the previous write.";
  return lineOf([
    `Compared with the previous write: ${added.length} added, ${removed.length} removed, ${changed.length} re-statused.`,
    removed.length > 0 ? `Dropped: ${removed.join("; ")}` : null,
  ]);
}

export function todoDetailCard(model: TodoRowModel): DetailCardModel {
  return {
    title: `${model.done}/${model.total} done`,
    fields: [],
    todos: model.items,
    note: baselineNote(model),
  };
}

export function askDetailCard(model: AskTranscriptModel): DetailCardModel {
  return {
    title: model.verdict === "unanswered" ? "Not answered" : "Answered",
    fields: model.pairs.map((pair) => ({
      label: pair.question,
      value: pair.skipped ? "Skipped" : pair.answers.join(", "),
    })),
    ...(model.error !== null ? { note: model.error } : {}),
  };
}
