import type { ToolCallView } from "@durable-agents/contracts";

import { asRecord } from "./record.js";
import { firstLine } from "./tool-row-state.js";

/**
 * The dedicated Skill tool row's model, ported from upstream's
 * `packages/client/ui-skill/src/client/SkillRow.tsx:9-73` onto this host's tool contract.
 *
 * **The structural seam.** Upstream derives its four-value row state from a durable call slice
 * (`StartedToolCallViewProps['block']`): unsettled -> running, `error.code === 'interrupted'`
 * -> stopped, `isError` -> error, else ok. Here the state is already a host fact —
 * `ToolCallView.rowState` — so this module reads it instead of reconstructing it, and adds
 * the two presentation facts the host records separately: a `cancelled` outcome and an
 * `interrupted` diagnostic both read as the stopped state. The reference's `skillName`,
 * `resultText` and `firstLine` derivations are ported unchanged; only their inputs moved
 * from the call/result slices to this contract's `input`/`output`/`diagnostics`.
 *
 * The copy is upstream's `ui-skill` English dictionary (`locales.ts:22-31`), inlined because
 * this repo carries no i18n layer (plan §7, named deviation 9). "Loading skill" is the
 * reference's running sentence; like the reference it is visually hidden.
 */

/** The wire name of the model-invoked skill loader (upstream `tool.call.toolview` key). */
export const SKILL_TOOL_NAME = "skill";

/** The collapsed row's kind copy (upstream `row.title`). */
export const SKILL_ROW_TITLE = "Skill";

/**
 * The preparing sentence (upstream `row.preparing`). The reference shimmers it as a title
 * beside its own hidden copy; this repo has no shimmer primitive, so the sentence itself
 * is the visible title of a preparing row.
 */
export const SKILL_ROW_PREPARING = "Preparing to load a skill";

/** Visually hidden failure announcement (upstream `row.failed`). */
export const SKILL_LOAD_FAILED = "Skill load failed";

/** The expanded body's section label and header (upstream `row.instructions`). */
export const SKILL_INSTRUCTIONS_LABEL = "Instructions";

/** Visually hidden running announcement (upstream `row.running`). */
const SKILL_LOADING = "Loading skill";

/** The stopped row's summary (upstream `row.stopped`). */
const SKILL_LOAD_STOPPED = "Skill load stopped";

/** The four states the row draws, named as upstream names them. */
type SkillRowState = "preparing" | "running" | "ok" | "error" | "stopped";

/** Compact, replay-stable view model for the dedicated row. */
interface SkillRowModel {
  /** The exact skill name the call asked for, or the first line fallback upstream uses. */
  readonly name: string;
  /** The recorded instructions (the `<skill_content>` result text); null when none was recorded. */
  readonly output: string | null;
  readonly state: SkillRowState;
  /** The collapsed row's trailing sentence: the name, the stopped copy, or the failure's first line. */
  readonly summary: string;
  /** Whether a disclosure body exists; the reference's `output !== null` rule. */
  readonly expandable: boolean;
  /** Visually hidden state copy for the running and failed states; null when the row needs none. */
  readonly announcement: string | null;
  readonly isError: boolean;
}

/** First physical line, upstream's own `firstLine`: a streaming JSON prefix keeps its first line. */
function firstPhysicalLine(text: string): string {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/**
 * Skill names are the only call argument the compact row presents (upstream `skillName`):
 * the JSON `name`, its first physical line, else the first line of the raw arguments,
 * else the call id. Streaming can expose a truncated JSON prefix, which is still more
 * useful than an unrelated catalog lookup.
 */
function skillName(input: string, callId: string): string {
  try {
    const parsed: unknown = JSON.parse(input);
    const record = asRecord(parsed);
    const name = record?.name;
    if (typeof name === "string" && name !== "") return firstPhysicalLine(name);
  } catch {
    // Not JSON yet: the raw first line is the honest fallback below.
  }
  return input === "" ? callId : firstPhysicalLine(input);
}

/** The result's recorded error sentence: the host's diagnostic first, then the result text. */
function errorSentence(tool: SkillRowInput): string | null {
  const diagnostic = tool.diagnostics?.find((entry) => entry.severity === "error");
  const message = diagnostic === undefined ? "" : diagnostic.message.trim();
  if (message.length > 0) return message;
  return typeof tool.output === "string" && tool.output.length > 0 ? tool.output : null;
}

/** The row's state from the host's two facts; upstream's interrupted case reads as stopped. */
function skillRowState(tool: SkillRowInput): SkillRowState {
  const interrupted =
    tool.outcome === "cancelled" ||
    tool.diagnostics?.some((entry) => entry.code === "interrupted") === true;
  if (tool.rowState === "stopped" || interrupted) return "stopped";
  switch (tool.rowState) {
    case "preparing":
      return "preparing";
    case "running":
      return "running";
    case "error":
      return "error";
    default:
      return "ok";
  }
}

/** The call facts the row reads: one committed `ToolCallView` or a test fixture shaped like one. */
type SkillRowInput = Pick<
  ToolCallView,
  "id" | "input" | "output" | "rowState" | "outcome" | "diagnostics"
>;

/**
 * Derive the dedicated Skill row's view model from one tool call.
 * @param tool - the committed call as the transcript receives it.
 * @returns the collapsed summary, the recorded instructions, and the state copy.
 */
export function skillRowModel(tool: SkillRowInput): SkillRowModel {
  const name = skillName(tool.input, tool.id);
  const state = skillRowState(tool);
  const recorded = typeof tool.output === "string" && tool.output.length > 0 ? tool.output : null;
  const failure = state === "error" ? errorSentence(tool) : null;
  const output = recorded ?? (state === "error" ? failure : null);
  const summary =
    state === "preparing"
      ? SKILL_ROW_PREPARING
      : state === "stopped"
        ? SKILL_LOAD_STOPPED
        : failure !== null
          ? (firstLine(failure) ?? name)
          : name;
  return {
    name,
    output,
    state,
    summary,
    expandable: output !== null,
    announcement:
      state === "running" ? SKILL_LOADING : state === "error" ? SKILL_LOAD_FAILED : null,
    isError: state === "error",
  };
}
