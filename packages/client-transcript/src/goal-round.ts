/**
 * The host's automatic goal round, as the committed prompt renders it.
 *
 * A round is committed as a `da.goal-round` entry and projects as the human `pi.user`
 * Turn it opened, so the client sees only the model-visible instruction text. This module
 * reads that one host-owned format back into the facts the Chat surface draws: the
 * objective, the round budget and the continuation instruction, plus the quality-gate
 * failure a failed round carries. Anything that is not exactly that format falls back to
 * the ordinary user bubble; a message is never guessed into a goal.
 */

/** One failed quality gate carried by a goal round's instruction. */
export interface GoalRoundGateFailure {
  /** The gate command as the round recorded it, decoded from its JSON string. */
  readonly command: string;
  /** The host's stable failure classification (`exit-code`, `runner-failed`, ...). */
  readonly code: string;
  /** The process exit code, when the runner observed one. */
  readonly exitCode?: number;
  /** The gate's own output, as the round carried it. */
  readonly output: string;
}

/** The facts one committed `<goal_round>` prompt carries. */
export interface GoalRoundModel {
  /** The objective the round carried, decoded from the prompt's JSON string. */
  readonly objective: string;
  /** The 1-based round number the host admitted. */
  readonly round: number;
  /** The goal's total admitted-round cap when the round was rendered. */
  readonly maxRounds: number;
  /** The model-facing continuation instruction, without the wrapper or gate block. */
  readonly instruction: string;
  /** Present when the round carries a failed quality gate. */
  readonly gateFailure?: GoalRoundGateFailure;
}

const ROUND_OPEN = "<goal_round>";
const ROUND_CLOSE = "</goal_round>";
const GATE_OPEN = "<gate_failure>";
const GATE_CLOSE = "</gate_failure>";
const GATE_OUTPUT_OPEN = "<gate_output>";
const GATE_OUTPUT_CLOSE = "</gate_output>";
const OBJECTIVE_PREFIX = "Objective: ";
const FAILURE_PREFIX = "Failure: ";
const EXIT_CODE_PREFIX = "Exit code: ";
const GATE_LEAD = "The goal's quality gate did not pass.";
/** The blank-line separator and opening fence before a round's gate block. */
const GATE_PROMPT_OPEN = "\n" + GATE_OPEN + "\n";

/** The round counter's line: `Round: 1/256`. */
const ROUND_LINE = /^Round: (\d+)\/(\d+)$/u;

/** A JSON string after `prefix`, or null when the line is not one. */
function jsonStringLine(line: string | undefined, prefix: string): string | null {
  if (line === undefined || !line.startsWith(prefix)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(prefix.length));
  } catch {
    return null;
  }
  return typeof parsed === "string" ? parsed : null;
}

/** A positive safe integer from `text`, or undefined. */
function positiveInteger(text: string): number | undefined {
  if (!/^\d+$/u.test(text)) return undefined;
  const value = Number.parseInt(text, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** The body between the round markers, or null when the markers do not bound it. */
function roundBody(text: string): string | null {
  const open = ROUND_OPEN + "\n";
  const close = "\n" + ROUND_CLOSE;
  if (!text.startsWith(open) || !text.endsWith(close)) return null;
  return text.slice(open.length, text.length - close.length);
}

/**
 * The gate failure in `block`, or null when the block is not exactly the host's format.
 * The block is the gate fence's inner text: the lead sentence, the command, the failure
 * code, an optional exit code, and the fenced output.
 */
function gateFailureOf(block: string): GoalRoundGateFailure | null {
  const lines = block.split("\n");
  if (lines[0] === undefined || !lines[0].startsWith(GATE_LEAD)) return null;
  const command = jsonStringLine(lines[1], "Command: ");
  const failureLine = lines[2];
  if (command === null || failureLine === undefined || !failureLine.startsWith(FAILURE_PREFIX)) {
    return null;
  }
  const code = failureLine.slice(FAILURE_PREFIX.length);
  if (code.length === 0) return null;
  let cursor = 3;
  let exitCode: number | undefined;
  const exitLine = lines[cursor];
  if (exitLine !== undefined && exitLine.startsWith(EXIT_CODE_PREFIX)) {
    const text = exitLine.slice(EXIT_CODE_PREFIX.length);
    if (!/^-?\d+$/u.test(text)) return null;
    const parsed = Number.parseInt(text, 10);
    if (!Number.isSafeInteger(parsed)) return null;
    exitCode = parsed;
    cursor += 1;
  }
  if (lines[cursor] !== GATE_OUTPUT_OPEN) return null;
  const outputClose = lines.indexOf(GATE_OUTPUT_CLOSE, cursor + 1);
  if (outputClose === -1) return null;
  return {
    command,
    code,
    ...(exitCode === undefined ? {} : { exitCode }),
    output: lines.slice(cursor + 1, outputClose).join("\n"),
  };
}

/**
 * Reads one committed goal-round instruction back into its display facts.
 *
 * The host renders the prompt verbatim (`renderGoalRoundPrompt` in `@durable-agents/host-goal`):
 * a `<goal_round>` fence, the JSON-string objective, the round counter, one blank line, the
 * continuation instruction, and an optional `<gate_failure>` block. A prompt that does not
 * hold that whole shape is an ordinary user message; the caller keeps its bubble.
 */
export function parseGoalRoundPrompt(text: string): GoalRoundModel | null {
  const body = roundBody(text);
  if (body === null) return null;
  const lines = body.split("\n");
  const objective = jsonStringLine(lines[0], OBJECTIVE_PREFIX);
  const counter = lines[1] === undefined ? null : ROUND_LINE.exec(lines[1]);
  if (objective === null || counter === null) return null;
  const round = positiveInteger(counter[1] ?? "");
  const maxRounds = positiveInteger(counter[2] ?? "");
  if (round === undefined || maxRounds === undefined || round > maxRounds) return null;
  if (lines[2] !== "") return null;
  const remainder = lines.slice(3).join("\n");
  const gateAt = remainder.indexOf(GATE_PROMPT_OPEN);
  const instruction = (gateAt === -1 ? remainder : remainder.slice(0, gateAt)).trim();
  if (instruction.length === 0) return null;
  if (gateAt === -1) return { objective, round, maxRounds, instruction };
  const gateBlock = remainder.slice(gateAt + GATE_PROMPT_OPEN.length);
  const close = "\n" + GATE_CLOSE;
  if (!gateBlock.endsWith(close)) return null;
  const gateFailure = gateFailureOf(gateBlock.slice(0, gateBlock.length - close.length));
  if (gateFailure === null) return null;
  return { objective, round, maxRounds, instruction, gateFailure };
}
