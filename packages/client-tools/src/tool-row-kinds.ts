import {
  IconDeliverDocRegular,
  IconFolderOpenRegular,
  type DiffBlockHunk,
} from "@durable-agents/ui-primitives";
import type {
  PlanReviewStatus,
  TodoItemView,
  TodoStatus,
  ToolRowState,
} from "@durable-agents/contracts";
import { asRecord } from "./record.js";
import type { FileToolView } from "./file-tool-view.js";

/**
 * The reference's tool-kind tables, ported from
 * `apps/web/src/features/ai/ui/tool-row-kinds.ts:1-210`.
 *
 * Two host-side differences are marked inline: the read family carries this host's names
 * beside the reference's, and the todo plan is the contract's `TodoItemView` rather than a
 * tool-local `TodoItem` (same shape: `content` + `status`).
 */

/**
 * The read family's one table: both names are built from this list by a single caller, so
 * the read row and the search row cannot drift into two chromes
 * (`tool-row-kinds.ts:11-22`). This host's `read` is pi-durable's read tool; `list_files`
 * and `glob_files` are kept as the reference named them, because area 5 adds the host's
 * listing tools under those names.
 */
const READ_FAMILY = [
  { name: "read", label: "Read File", icon: IconDeliverDocRegular },
  { name: "read_file", label: "Read File", icon: IconDeliverDocRegular },
  { name: "list_files", label: "List Files", icon: IconFolderOpenRegular },
] as const;

export type ReadFamilyEntry = (typeof READ_FAMILY)[number];

export function readFamilyConfigs(
  describe: (input: unknown) => string,
): Record<
  string,
  { label: string; icon: ReadFamilyEntry["icon"]; describe: (input: unknown) => string }
> {
  return Object.fromEntries(
    READ_FAMILY.map((entry) => [entry.name, { label: entry.label, icon: entry.icon, describe }]),
  );
}

/**
 * The image fact a read card states when the result carried an image instead of lines. The
 * bytes are not here: the committed details record a media type, a decoded size and, when the
 * host could read the header, the pixel size; a preview needs the bytes served (decision D8).
 */
export type ReadImageCard = {
  readonly mimeType: string | null;
  readonly bytes: number | null;
  readonly width: number | null;
  readonly height: number | null;
};

export type ReadCardModel = {
  readonly firstLineNumber: number;
  readonly lineCount: number;
  readonly windowLabel: string | null;
  /**
   * The image fact when the read produced an image instead of lines; null for a text window.
   * An image result has no lines, so its counts are zero and its window note stays silent.
   */
  readonly image: ReadImageCard | null;
};

/**
 * The read card's metadata. The window note follows upstream's `ReadBlock`: a read is a window when
 * its returned lines are fewer than the file's total (`ReadBlock.tsx:112`), and the toolbar
 * status then says `labels.window(lines.length, totalLines)` — "Showing {shown} of {total}
 * lines" (`:131`). Without the host's `details.totalLines` the truncation record is the only
 * window fact, so the note keeps its truncation wording. The first line is the view's own
 * (`tool-row-kinds.ts:26-37`), which the call's `offset` already put on it.
 *
 * An image read has no lines to number: the model reports the image fact instead, which the
 * row states as an image result rather than drawing an empty file body.
 */
export function readCardModel(
  view: Extract<FileToolView, { kind: "read" }> | Extract<FileToolView, { kind: "image" }>,
): ReadCardModel {
  if (view.kind === "image") {
    return {
      firstLineNumber: 1,
      lineCount: 0,
      windowLabel: null,
      image: {
        mimeType: view.mimeType ?? null,
        bytes: view.bytes ?? null,
        width: view.width ?? null,
        height: view.height ?? null,
      },
    };
  }
  const lineCount = view.lines.length;
  const totalLines = view.totalLines;
  return {
    firstLineNumber: view.firstLineNumber,
    lineCount,
    windowLabel:
      totalLines !== undefined && lineCount < totalLines
        ? `Showing ${lineCount} of ${totalLines} lines.`
        : view.truncated
          ? `Showing the first ${lineCount} lines.`
          : null,
    image: null,
  };
}

/**
 * The image card's facts line: the media type, the pixel size and the decoded size the host
 * committed, in upstream's own units (`row.imageSize`: `{width}x{height}px, {bytes} bytes`,
 * `ui-conversation/src/client/locales.ts:714`), ending with this host's no-downscale absence
 * (R2). A part the host did not commit is left out rather than filled in — a dimension the host
 * did not record is never guessed — and with no committed part the line is null, so the card
 * states only the honest preview note.
 */
export function imageCardMeta(image: ReadImageCard): string | null {
  const parts: string[] = [];
  if (image.mimeType !== null) parts.push(image.mimeType);
  if (image.width !== null && image.height !== null) parts.push(`${image.width}x${image.height}px`);
  if (image.bytes !== null) parts.push(`${image.bytes} bytes`);
  // The absence rides the facts line, never a second paragraph; with no committed part there is
  // no line to carry it.
  return parts.length === 0 ? null : [...parts, "not downscaled"].join(" · ");
}

type SearchShown = {
  readonly shown: number;
  readonly total: number;
  readonly unit: "paths" | "matches";
  readonly files: number;
};

function matchesShown(view: Extract<FileToolView, { kind: "matches" }>): number {
  return view.groups.reduce((count, group) => count + group.matches.length, 0);
}

function searchShown(view: FileToolView | null | undefined): SearchShown | null {
  if (view?.kind === "paths")
    return { shown: view.paths.length, total: view.total, unit: "paths", files: 0 };
  if (view?.kind === "matches") {
    return {
      shown: matchesShown(view),
      total: view.total,
      unit: "matches",
      files: view.groups.length,
    };
  }
  return null;
}

/** The card's own count line: the complete reading, or how much of it the cap kept. */
export function searchCardMeta(view: Extract<FileToolView, { kind: "paths" | "matches" }>): string {
  if (view.kind === "paths") {
    if (view.truncated) return `Showing the first ${view.paths.length} of ${view.total} paths`;
    return `${view.total} ${view.total === 1 ? "path" : "paths"}`;
  }
  const files = view.groups.length;
  if (view.truncated) return `Showing the first ${matchesShown(view)} of ${view.total} matches`;
  return `${view.total} ${view.total === 1 ? "match" : "matches"} in ${files} ${files === 1 ? "file" : "files"}`;
}

/**
 * The capped-result recovery locator, composed from the recorded counts alone — never from
 * a source the result does not carry (`tool-row-kinds.ts:62-74`).
 */
export function searchRecovery(view: FileToolView | null | undefined): string | null {
  if (view?.kind !== "paths" && view?.kind !== "matches") return null;
  if (!view.truncated) return null;
  const shape = searchShown(view);
  if (shape === null) return null;
  const noun = shape.unit === "paths" ? "paths" : "matches";
  return `Showing the first ${shape.shown} of ${shape.total} ${noun}. Narrow the pattern or the path to see the rest.`;
}

/**
 * A preparing write's decoded input size, read off the pending arguments because the result
 * does not exist yet. Bytes are counted, not characters (`tool-row-kinds.ts:76-87`).
 */
export function decodedSizeCue(input: unknown): string | null {
  const record = asRecord(input);
  const raw = record?.content ?? record?.newText;
  if (typeof raw !== "string" || raw.length === 0) return null;
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes < 1024) return `${bytes} B`;
  return `~${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type TodoBaseline =
  | {
      readonly kind: "compared";
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly changed: readonly string[];
    }
  | { readonly kind: "none" };

export type TodoRowModel = {
  readonly done: number;
  readonly total: number;
  readonly activeContent: string | null;
  readonly suffix: string | null;
  readonly summaryText: string;
  readonly baseline: TodoBaseline;
  readonly items: readonly TodoItemView[];
};

function todoItemsFromInput(input: unknown): TodoItemView[] | null {
  const raw = asRecord(input)?.todos;
  if (!Array.isArray(raw)) return null;
  const items: TodoItemView[] = [];
  for (const entry of raw) {
    const item = asRecord(entry);
    const content = typeof item?.content === "string" ? item.content : null;
    const status = item?.status;
    if (
      content === null ||
      (status !== "pending" && status !== "in_progress" && status !== "completed")
    )
      return null;
    items.push({ content, status });
  }
  return items;
}

function statusOf(todos: readonly TodoItemView[] | null, content: string): TodoStatus | null {
  return todos?.find((todo) => todo.content === content)?.status ?? null;
}

function todoBaseline(
  previous: readonly TodoItemView[] | null,
  current: readonly TodoItemView[],
): TodoBaseline {
  if (previous === null) return { kind: "none" };
  const added = current
    .filter((todo) => statusOf(previous, todo.content) === null)
    .map((todo) => todo.content);
  const changed = current
    .filter((todo) => {
      const before = statusOf(previous, todo.content);
      return before !== null && before !== todo.status;
    })
    .map((todo) => todo.content);
  const removed = previous
    .filter((todo) => statusOf(current, todo.content) === null)
    .map((todo) => todo.content);
  return { kind: "compared", added, removed, changed };
}

export function todoRowModel(input: unknown, previousInput: unknown): TodoRowModel | null {
  const items = todoItemsFromInput(input);
  if (items === null) return null;
  const active = items.filter((todo) => todo.status === "in_progress");
  return {
    done: items.filter((todo) => todo.status === "completed").length,
    total: items.length,
    activeContent: active[0]?.content ?? null,
    suffix: active.length > 1 ? `+${active.length - 1}` : null,
    summaryText: `${items.filter((todo) => todo.status === "completed").length}/${items.length}${active[0] ? ` · ${active[0].content}` : ""}`,
    baseline: todoBaseline(todoItemsFromInput(previousInput), items),
    items,
  };
}

type AskPair = {
  readonly id: string;
  readonly question: string;
  readonly answers: readonly string[];
  readonly skipped: boolean;
  readonly answered: boolean;
  readonly selected: readonly string[];
  readonly custom: string | null;
  readonly detail: string | null;
  readonly header: string | null;
  readonly multiple: boolean;
  readonly options: readonly { readonly label: string; readonly description: string | null }[];
};

export type AskTranscriptModel = {
  readonly verdict: "answered" | "skipped" | "unanswered";
  readonly pairs: readonly AskPair[];
  readonly error: string | null;
};

/** The settled ask row's material, joined by question id against the recorded result. */
export function askTranscriptModel(input: unknown, output: unknown): AskTranscriptModel | null {
  const questions = asRecord(input)?.questions;
  if (!Array.isArray(questions)) return null;
  const answers = asRecord(output)?.answers;
  const byId = new Map<string, { selected: string[]; custom: string | null }>();
  if (Array.isArray(answers)) {
    for (const entry of answers) {
      const answer = asRecord(entry);
      const id = typeof answer?.id === "string" ? answer.id : null;
      if (id === null) continue;
      const selected = Array.isArray(answer?.selected)
        ? answer.selected.filter((value): value is string => typeof value === "string")
        : [];
      const custom =
        typeof answer?.custom === "string" && answer.custom.length > 0 ? answer.custom : null;
      byId.set(id, { selected, custom });
    }
  }
  const pairs: AskPair[] = [];
  for (const entry of questions) {
    const question = asRecord(entry);
    const id = typeof question?.id === "string" ? question.id : null;
    const text = typeof question?.question === "string" ? question.question : null;
    if (id === null || text === null) continue;
    const answer = byId.get(id);
    pairs.push({
      id,
      question: text,
      answers:
        answer === undefined
          ? []
          : [...answer.selected, ...(answer.custom === null ? [] : [answer.custom])],
      skipped: answer !== undefined && answer.selected.length === 0 && answer.custom === null,
      answered: answer !== undefined,
      selected: answer?.selected ?? [],
      custom: answer?.custom ?? null,
      detail: typeof question?.detail === "string" ? question.detail : null,
      header: typeof question?.header === "string" ? question.header : null,
      multiple: question?.multi_select === true,
      options: Array.isArray(question?.options)
        ? question.options.flatMap((entry) => {
            const option = asRecord(entry);
            return typeof option?.label === "string"
              ? [
                  {
                    label: option.label,
                    description: typeof option.description === "string" ? option.description : null,
                  },
                ]
              : [];
          })
        : [],
    });
  }
  if (pairs.length === 0) return null;
  const error = asRecord(output)?.error;
  const errorText = typeof error === "string" ? error : null;
  const verdict =
    errorText !== null || pairs.some((pair) => !pair.answered)
      ? "unanswered"
      : pairs.every((pair) => pair.skipped)
        ? "skipped"
        : "answered";
  return { verdict, pairs, error: errorText };
}

/**
 * The host tool that submits a plan for review. It names the one row whose body is the
 * plan card. `propose_plan` is the retired name: transcripts committed before the
 * rename still carry it, so the row check goes through `isPlanTool`.
 */
export const PLAN_TOOL_NAME = "exit_plan_mode";

/** The plan tool's retired name. A committed row from an older session still uses it. */
export const LEGACY_PLAN_TOOL_NAME = "propose_plan";

/** Whether a tool name is the plan review tool, current or retired. */
export function isPlanTool(toolName: string): boolean {
  return toolName === PLAN_TOOL_NAME || toolName === LEGACY_PLAN_TOOL_NAME;
}

export type PlanSections = {
  readonly scope: string;
  readonly verification: string;
  readonly exclusions: string;
  /**
   * True when at least one of the three reference labels was found on its own line. A
   * plan without them is not sectioned; it renders as the markdown the model wrote.
   */
  readonly labelled: boolean;
};

const PLAN_LABEL = /^(scope|verification|exclusions)\s*:\s*(.*)$/iu;

/**
 * The reference's optional section labels, ported from `tools/plan-mode-defs.ts:49-81`:
 * a line that starts with `Scope:`, `Verification:` or `Exclusions:` opens that section,
 * and the non-empty lines under it continue it until a blank line. Prose outside a
 * section is not part of any of the three.
 */
export function planSections(plan: string): PlanSections {
  let scope = "";
  let verification = "";
  let exclusions = "";
  let current: "scope" | "verification" | "exclusions" | null = null;
  for (const line of plan.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      current = null;
      continue;
    }
    const match = PLAN_LABEL.exec(trimmed);
    if (match !== null) {
      const key = (match[1] ?? "").toLowerCase() as "scope" | "verification" | "exclusions";
      const rest = (match[2] ?? "").trim();
      if (key === "scope") scope = rest;
      else if (key === "verification") verification = rest;
      else exclusions = rest;
      current = key;
      continue;
    }
    if (current === null) continue;
    if (current === "scope") scope = scope === "" ? trimmed : `${scope}\n${trimmed}`;
    else if (current === "verification")
      verification = verification === "" ? trimmed : `${verification}\n${trimmed}`;
    else exclusions = exclusions === "" ? trimmed : `${exclusions}\n${trimmed}`;
  }
  return {
    scope: scope.trim(),
    verification: verification.trim(),
    exclusions: exclusions.trim(),
    labelled: scope.trim() !== "" || verification.trim() !== "" || exclusions.trim() !== "",
  };
}

export type PlanCardModel = {
  /** The recorded proposal's markdown, exactly the `plan` argument the model sent. */
  readonly plan: string;
  /** Pending until the call resolves; the result's own recorded status after that. */
  readonly decision: PlanReviewStatus;
  /** The reader's recorded words on a rejection, when the result carries them. */
  readonly feedback: string | null;
  readonly sections: PlanSections;
};

/** The plan argument, or null when the arguments are not this tool's own document. */
function planTextOf(input: unknown): string | null {
  const plan = asRecord(input)?.plan;
  if (typeof plan !== "string" || plan.trim() === "") return null;
  return plan;
}

/**
 * The decision the call's committed result carries: the host's own `{ id, status,
 * feedback? }`, never a page-derived outcome. Null when the result is missing or is not
 * this shape, which keeps the caller's raw In/Out text in place.
 */
function planDecisionOf(
  resolved: unknown,
): { readonly decision: "approved" | "rejected"; readonly feedback: string | null } | null {
  const record = asRecord(resolved);
  if (record === undefined) return null;
  const status = record.status;
  if (status !== "approved" && status !== "rejected") return null;
  const feedback =
    typeof record.feedback === "string" && record.feedback.trim() !== ""
      ? record.feedback.trim()
      : null;
  return { decision: status, feedback };
}

/**
 * The plan card's material, from the call's own two halves: the `{ plan }` argument and
 * the committed `{ id, status, feedback? }` details. A call with no result yet is pending
 * **only while it is still running** — a stopped call has no decision to record and keeps
 * the row's raw text. A decoded decision always wins, including on a failed row: a denied
 * or discussed review is a host failure result whose card is the recorded proposal with
 * the reader's words, so the failure text never replaces the plan. A result the card cannot
 * decode yields null so the In/Out vocabulary states it instead of a guessed card.
 */
export function planCardModel(
  input: unknown,
  resolved: unknown,
  rowState: ToolRowState,
): PlanCardModel | null {
  const plan = planTextOf(input);
  if (plan === null) return null;
  const sections = planSections(plan);
  const decided = planDecisionOf(resolved);
  if (decided !== null) {
    return { plan, decision: decided.decision, feedback: decided.feedback, sections };
  }
  if (rowState === "error") return null;
  if (resolved !== undefined) return null;
  if (rowState !== "preparing" && rowState !== "running") return null;
  return { plan, decision: "pending", feedback: null, sections };
}

function withoutTrailingBlank(lines: readonly string[]): string[] {
  return lines.at(-1) === "" ? lines.slice(0, -1) : [...lines];
}

/**
 * A unified diff as `DiffBlock` hunks. A pending write's diff carries no `@@` header, so the
 * file header becomes the one hunk's header and every remaining line its body
 * (`tool-row-kinds.ts:186-210`).
 */
export function diffToHunks(diff: string): DiffBlockHunk[] {
  const lines = diff.split("\n");
  const marks: number[] = [];
  lines.forEach((line, index) => {
    if (line.startsWith("@@")) marks.push(index);
  });
  if (marks.length === 0) {
    const last = lines.findIndex((line) => line.startsWith("+++"));
    const cut = last === -1 ? 0 : last + 1;
    const header = lines.slice(0, cut).join("\n");
    return [
      {
        header: header.length > 0 ? header : "Diff",
        lines: withoutTrailingBlank(lines.slice(cut)),
      },
    ];
  }
  return marks.map((start, index) => {
    const end = index + 1 < marks.length ? (marks[index + 1] as number) : lines.length;
    return {
      header: lines[start] ?? "@@",
      lines: withoutTrailingBlank(lines.slice(start + 1, end)),
    };
  });
}
