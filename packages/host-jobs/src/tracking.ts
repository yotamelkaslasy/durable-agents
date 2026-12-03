import type {
  ToolDiagnostic,
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type, type TSchema } from "typebox";
import {
  objectSchema,
  objectSchemaParts,
  JOB_WAIT_TIMEOUT_MAX_MS,
  type JobOrigin,
} from "@durable-agents/contracts";
import { JobError, type CopyJson, type JobHandle } from "./definition.js";
import type { JobRegistry } from "./registry.js";
import { textOutput } from "./text.js";

/** One label for a command: the model's own description, else the command line, else the tool name. */
function labelFor(toolName: string, args: unknown): string {
  if (typeof args === "object" && args !== null) {
    const record = args as Record<string, unknown>;
    const description = record["description"];
    if (typeof description === "string" && description.trim().length > 0) return description.trim();
    const command = record["command"];
    if (typeof command === "string" && command.trim().length > 0) return command.trim();
  }
  return toolName;
}

/** Stock shell producers do not park; this package owns that exceptional boundary. */
function isToolPark(result: ToolExecutionResult | ToolPark): result is ToolPark {
  return result.kind === "sleep" || result.kind === "wait";
}

/** The diagnostic a failed command recorded, for the job's terminal detail. */
function failureDetail(result: ToolExecutionResult): string | undefined {
  const diagnostics = result.diagnostics ?? [];
  const first = diagnostics.find((diagnostic) => diagnostic.severity === "error") ?? diagnostics[0];
  return first?.message;
}

/** A tool's structured output as a record, or undefined when it carries no object there. */
function structuredRecord(result: ToolExecutionResult): Record<string, unknown> | undefined {
  const structured = result.structuredOutput;
  if (typeof structured !== "object" || structured === null || Array.isArray(structured)) {
    return undefined;
  }
  return structured as Record<string, unknown>;
}

/**
 * The job's terminal detail, from the tool's own computed result: the shell tools
 * report an exit code in `structuredOutput`, and a failure adds a diagnostic.
 */
function settleDetail(result: ToolExecutionResult): string | undefined {
  const exitCode = structuredRecord(result)?.["exitCode"];
  if (typeof exitCode === "number") {
    const sentence = `Command exited with code ${exitCode}`;
    const diagnostic = failureDetail(result);
    if (diagnostic === undefined) return sentence;
    // The shell tool's own diagnostic already names the code; do not say it twice.
    return diagnostic.includes(sentence) ? diagnostic : `${sentence} · ${diagnostic}`;
  }
  return failureDetail(result);
}

/** The exit code a shell result reports, if its structured output carries one. */
function settleExitCode(result: ToolExecutionResult): number | null {
  const exitCode = structuredRecord(result)?.["exitCode"];
  return typeof exitCode === "number" ? exitCode : null;
}

/**
 * The complete-output spill file a settled result reports. Pi's shell tools spill
 * output past their retention window and name the file in
 * `structuredOutput.fullOutputPath`; the result is foreign data, so the shape is
 * checked rather than trusted.
 */
function settledFullOutputPath(result: ToolExecutionResult): string | undefined {
  const path = structuredRecord(result)?.["fullOutputPath"];
  return typeof path === "string" ? path : undefined;
}

/**
 * The spill file a thrown execution error reports. Pi rethrows the `ExecutionError`
 * of an aborted command with the same `spillPath`, so the coordinate also survives a
 * command that produced no structured output. The error is a boundary value, so its
 * shape is checked.
 */
function thrownFullOutputPath(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const path = (error as { readonly spillPath?: unknown }).spillPath;
  return typeof path === "string" ? path : undefined;
}

/** A thrown boundary value's text, for the job record and the model channel. */
function thrownMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Pi's timeout throw, and only it: a plain `Error("Command timed out after <N> seconds")`
 * (`pi-durable/dist/tools/bash.js:75-76`) with no code and no spill coordinate. The text
 * is the only fact the boundary leaves, so its shape is checked rather than trusted; the
 * model text is reused unchanged. A user Stop throws "Command aborted" and every other
 * throw keeps today's rethrow, so no abort becomes a timeout.
 */
const PI_TIMEOUT_MESSAGE = /^Command timed out after \S+ seconds$/;

function timeoutMessage(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  return PI_TIMEOUT_MESSAGE.test(error.message) ? error.message : undefined;
}

/** The message prefix of Pi's `full_output` info diagnostic; nothing else is parsed. */
const FULL_OUTPUT_MESSAGE_PREFIX = "Full output: ";

/**
 * The spill file Pi announces on its `full_output` info diagnostic while the command
 * runs, before it returns or throws. This is the only channel that survives the
 * timeout branch, where Pi wraps the error and drops its `spillPath`.
 */
function diagnosticFullOutputPath(diagnostic: ToolDiagnostic): string | undefined {
  if (diagnostic.code !== "full_output") return undefined;
  if (!diagnostic.message.startsWith(FULL_OUTPUT_MESSAGE_PREFIX)) return undefined;
  return diagnostic.message.slice(FULL_OUTPUT_MESSAGE_PREFIX.length);
}

function chunkText(chunk: string | Uint8Array): string {
  return typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
}

/**
 * The shell call's canonical value: upstream's discriminated result
 * (`packages/shell/tool-bash/src/index.ts:395-469` at the pin), restricted to the facts
 * this host truly has. TypeBox composes the union as `anyOf`; every arm's `kind` is a
 * `const` discriminant, so the arms are mutually exclusive exactly as the reference's
 * `oneOf` is.
 *
 * Named deviations (decision D-W1-2): Pi's combined `output`, `truncated`,
 * `fullOutputPath` and its numeric-or-null `exitCode` stay on the foreground arm, so a
 * program that read the old flat fields keeps working. Absent and named:
 * `signal`/`aborted`/`stopped`, a `stdout`/`stderr` split, and `sandbox` inside the
 * value (the sandbox wrapper adds those facts to `details.sandbox`). `timeoutMs` is
 * optional because this host may set no default timeout.
 */
const SHELL_OUTPUT_SCHEMA = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("background"),
      cwd: Type.String({ description: "The working directory the command runs in" }),
      jobId: Type.String({ description: "The job id to read or stop the command with" }),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("promoted"),
      cwd: Type.String({ description: "The working directory the command runs in" }),
      jobId: Type.String({ description: "The job id to read or stop the command with" }),
      output: Type.String({ description: "The output so far, as the model sees it" }),
      truncated: Type.Boolean({ description: "Whether earlier output was dropped" }),
      fullOutputPath: Type.Optional(
        Type.String({ description: "File with the complete output, when it was spilled" }),
      ),
      timeoutMs: Type.Optional(
        Type.Number({ description: "The effective timeout in milliseconds, when one applied" }),
      ),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("foreground"),
      cwd: Type.String({ description: "The working directory the command ran in" }),
      exitCode: Type.Union([Type.Number(), Type.Null()], {
        description: "The exit code; null when a timeout left none",
      }),
      output: Type.String({ description: "The output so far, as the model sees it" }),
      truncated: Type.Boolean({ description: "Whether earlier output was dropped" }),
      fullOutputPath: Type.Optional(
        Type.String({ description: "File with the complete output, when it was spilled" }),
      ),
      timeoutMs: Type.Optional(
        Type.Number({ description: "The effective timeout in milliseconds, when one applied" }),
      ),
      timedOut: Type.Boolean({ description: "Whether the command was killed at its timeout" }),
    },
    { additionalProperties: false },
  ),
]);

/** The facts of one settled foreground command, before the `kind` discriminant. */
interface ForegroundFacts {
  readonly cwd: string;
  readonly exitCode: number | null;
  readonly output: string;
  readonly truncated: boolean;
  readonly fullOutputPath?: string;
  readonly timeoutMs?: number;
  readonly timedOut: boolean;
}

/** The canonical foreground arm, from the facts the call actually has. */
function foregroundValue(
  facts: ForegroundFacts,
): NonNullable<ToolExecutionResult["structuredOutput"]> {
  return {
    kind: "foreground",
    cwd: facts.cwd,
    exitCode: facts.exitCode,
    output: facts.output,
    truncated: facts.truncated,
    ...(facts.fullOutputPath === undefined ? {} : { fullOutputPath: facts.fullOutputPath }),
    ...(facts.timeoutMs === undefined ? {} : { timeoutMs: facts.timeoutMs }),
    timedOut: facts.timedOut,
  };
}

/** The promoted/background arm a hand-off carries, from the facts the registry has now. */
function handoffValue(input: {
  readonly promoted: boolean;
  readonly cwd: string;
  readonly jobId: string;
  readonly output: string;
  readonly truncated: boolean;
  readonly fullOutputPath?: string;
  readonly timeoutMs?: number;
}): NonNullable<ToolExecutionResult["structuredOutput"]> {
  if (!input.promoted) return { kind: "background", cwd: input.cwd, jobId: input.jobId };
  return {
    kind: "promoted",
    cwd: input.cwd,
    jobId: input.jobId,
    output: input.output,
    truncated: input.truncated,
    ...(input.fullOutputPath === undefined ? {} : { fullOutputPath: input.fullOutputPath }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  };
}

/**
 * The effective timeout in milliseconds, when the call had one. Job tracking sits inside
 * the shell-limits wrapper, so `timeout` has already been defaulted and clamped; it is in
 * seconds because Pi's shell schema is (`pi-durable/dist/tools/bash.js:8-11`).
 */
function effectiveTimeoutMs(input: { readonly timeout?: unknown }): number | undefined {
  return typeof input.timeout === "number" ? input.timeout * 1000 : undefined;
}

/**
 * The wait a foreground call arms before it hands the command off: the call's own
 * effective deadline (`timeout`, already defaulted and clamped by the shell-limits
 * wrapper), else the configured fallback. The command itself runs with no deadline, so
 * this timer is the only thing that ends the wait. It is clamped to the longest timer
 * Node accepts because an arbitrary model value must never wrap to an immediate fire.
 */
function promotionWaitMs(timeoutMs: number | undefined, fallbackMs: number): number {
  if (timeoutMs === undefined) return fallbackMs;
  return Math.max(1, Math.min(timeoutMs, JOB_WAIT_TIMEOUT_MAX_MS));
}

/**
 * Upstream's shell `description` field, first in the schema and required
 * (`packages/shell/tool-bash/src/index.ts:368-378`). Property order is the model's
 * presentation order, so this field is declared before the tool's own parameters.
 */
const DESCRIPTION_FIELD = Type.String({
  description:
    "Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). " +
    'Examples: "ls" → "List files in current directory"; "git status" → "Show working tree status"; ' +
    '"npm install" → "Install package dependencies".',
});

/**
 * Upstream's timeout copy (`packages/shell/tool-bash/src/index.ts:382-384` at the pin),
 * adapted to Pi's seconds-only field: on this host the deadline is the call's promotion
 * point, so the command is handed off to the background instead of being killed.
 */
const TIMEOUT_FIELD_DESCRIPTION =
  "Timeout in seconds. The executor applies its configured default and cap; " +
  "on expiry the command moves to the background as a job instead of being killed.";

/**
 * The same declared field with a new `description`, and nothing else changed. TypeBox
 * keeps a field's kind and its optional marker as non-enumerable own properties, so a
 * plain spread would drop both and silently make the field required; copying the property
 * descriptors and replacing only `description` keeps Pi's declared shape byte for byte.
 */
function describedField(field: TSchema, description: string): TSchema {
  const described = Object.create(
    Object.getPrototypeOf(field) as object,
    Object.getOwnPropertyDescriptors(field),
  ) as TSchema;
  Object.defineProperty(described, "description", {
    value: description,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return described;
}

/** The background switch added to each command tool. */
const JOB_CONTROL_FIELDS = {
  run_in_background: Type.Optional(
    Type.Boolean({
      description:
        "Run in the background and return the job id immediately (collect with job_output, stop with job_kill). No wait applies; a long foreground call is promoted to the background instead of being killed.",
    }),
  ),
};

/**
 * The command schema with the host's fields on it. A plain object is rebuilt so
 * `description` comes first; the object is otherwise an intersection, which is the
 * only shape that can add keys without owning the order.
 */
function withCommandParameters(parameters: TSchema): TSchema {
  const parts = objectSchemaParts(parameters);
  if (parts !== undefined) {
    const timeout = parts.properties["timeout"];
    return objectSchema(
      {
        description: DESCRIPTION_FIELD,
        ...parts.properties,
        // Pi's own timeout is the call's promotion deadline here; only its description
        // changes, so the field's declared shape and optionality stay Pi's.
        ...(timeout === undefined
          ? {}
          : { timeout: describedField(timeout, TIMEOUT_FIELD_DESCRIPTION) }),
        ...JOB_CONTROL_FIELDS,
      },
      // `description` stays first and required; every field the tool declared required
      // stays required across either builder (TypeBox or Pi's plain JSON Schema).
      ["description", ...parts.required.filter((name) => name !== "description")],
    );
  }
  return Type.Intersect([
    Type.Object({ description: DESCRIPTION_FIELD }),
    parameters,
    Type.Object(JOB_CONTROL_FIELDS),
  ]);
}

type ToolContext = Parameters<ToolRegistration["execute"]>[2];

/**
 * A host-owned detach. The app passes Chord's `withCancel(BACKGROUND_CONTEXT)`.
 * The package does not import Chord.
 */
export interface JobHold {
  readonly context: ToolContext;
  cancel(reason?: unknown): void;
}

export interface JobTrackingOptions {
  /**
   * How long a foreground command with no effective timeout is awaited before it is
   * promoted, in milliseconds. A call whose arguments carry a `timeout` (the
   * shell-limits wrapper defaults and clamps one) waits that long instead. Defaults to
   * the reference's own 30 s shell wait.
   */
  readonly foregroundWaitMs?: number;
  /**
   * Called after a command registers, is promoted, or settles. The host uses it to
   * re-present the session view: the roster is host state and the page never polls,
   * so a watched frame is the only path by which a live row appears or a settled
   * one disappears. A throwing listener never fails a command.
   */
  readonly onJobsChanged?: (sessionId: string) => void;
  /**
   * Host-owned context for a command that must outlive the tool call. The app
   * passes Chord's `withCancel(BACKGROUND_CONTEXT)`.
   */
  readonly hold: () => JobHold;
  /** Chord's `copyJson`, so a handoff's `details` are the same bytes as before. */
  readonly copyJson: CopyJson;
}

const DEFAULT_FOREGROUND_WAIT_MS = 30_000;

/** The reference's two hand-off sentences, word for word. */
function promotedHint(jobId: string, waitMs: number): string {
  return (
    `[still running after ${waitMs}ms; moved to background job ${jobId}] ` +
    `The command keeps running. Read newer output with job_output (id ${jobId}), stop it with job_kill, and list this session's jobs with job_list. ` +
    "You are told once, at your next turn."
  );
}

function backgroundHint(jobId: string): string {
  return (
    `Started background job ${jobId}. No tool deadline applies. ` +
    `Read its output with job_output (id ${jobId}), stop it with job_kill, and list this session's jobs with job_list. ` +
    "You are told once, at your next turn."
  );
}

/** A timer that does not hold the process open, and can be cleared when the call settles first. */
function waitFor(ms: number): {
  readonly promise: Promise<"promoted">;
  readonly cancel: () => void;
} {
  let timer: NodeJS.Timeout | undefined;
  const promise = new Promise<"promoted">((resolve) => {
    timer = setTimeout(() => resolve("promoted"), ms);
    timer.unref();
  });
  return {
    promise,
    cancel: () => {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

/**
 * The promotion hand-off: the job keeps running and the call settles now with the
 * job id and one consuming read of the output so far.
 *
 * The details keep their hand-off shape (the page's job roster reads it); the value a
 * program receives is the canonical `promoted`/`background` arm. The call's `cwd` is
 * guaranteed: `execute` refuses a call with no execution environment before any command
 * starts, so a hand-off can always state the arm the declared union requires.
 */
function jobHandoff(input: {
  readonly job: JobHandle;
  readonly read: { readonly text: string; readonly lossy: boolean; readonly offset: number };
  readonly promoted: boolean;
  readonly cwd: string;
  readonly timeoutMs: number | undefined;
  readonly hint: string;
  readonly copyJson: CopyJson;
}): ToolExecutionResult {
  const { job, read, promoted, cwd, timeoutMs, hint, copyJson } = input;
  const header = read.text.length === 0 ? hint : `${hint}\n\n${read.text}`;
  // SAFETY: the app passes Chord's copyJson, which returns JsonValue. This package
  // does not import Chord, so the callback is typed as unknown. The call is the
  // same one the handoff made before the move.
  const details = copyJson(
    {
      jobId: job.id,
      status: "running",
      output: read.text,
      lossy: read.lossy,
      offset: read.offset,
      exitCode: null,
      kind: job.kind,
      label: job.label,
      durationMs: job.durationMs(Date.now()),
      hint,
    },
    { omitUndefinedProperties: true },
  ) as NonNullable<ToolExecutionResult["details"]>;
  return {
    output: textOutput(header),
    structuredOutput: handoffValue({
      promoted,
      cwd,
      jobId: job.id,
      output: read.text,
      truncated: read.lossy,
      ...(job.fullOutputPath === undefined ? {} : { fullOutputPath: job.fullOutputPath }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }),
    details,
  };
}

/**
 * Wrap one command tool so each call is a registered job. `run_in_background: true`
 * starts a job and returns at once, and a foreground call that outlives its wait is
 * **promoted, never killed**. A foreground call that settles while the call waits is
 * removed at settlement. Background and promoted rows are retained.
 *
 * The command runs on a context this host owns (`options.hold()`, Chord's
 * `withCancel(BACKGROUND_CONTEXT)` at the app), because the tool call's own context
 * is cancelled when `execute()` returns — which is exactly what a promoted command
 * must survive. While the call is still live, an abort of the call's own context
 * (a user Stop) still kills the command, so a Stop is not weakened before promotion;
 * after the call settles, a late abort is ignored and any late write to the settled
 * call is swallowed while the job's ring keeps filling for `job_output`.
 *
 * The wrapper is total: a throw settles the job and rethrows the tool's own error. The
 * one exception is Pi's timeout throw, which becomes the declared error result carrying
 * `timedOut: true`; every other throw (a user Stop included) still rethrows.
 *
 * The job's kind is the tool's own name (`bash`, `powershell`): the registration is
 * the one place that fact exists, so a call site cannot get it wrong.
 */
export function withJobTracking(
  tool: ToolRegistration,
  registry: JobRegistry,
  options: JobTrackingOptions,
): ToolRegistration {
  const waitMs = options.foregroundWaitMs ?? DEFAULT_FOREGROUND_WAIT_MS;
  return {
    ...tool,
    parameters: withCommandParameters(tool.parameters),
    structuredOutputSchema: SHELL_OUTPUT_SCHEMA,
    executionMode: "sequential",
    async execute(args, api, context: ToolContext) {
      const input = args as {
        readonly command?: unknown;
        readonly timeout?: unknown;
        readonly run_in_background?: unknown;
        readonly description?: unknown;
      };
      const sessionId = String(api.conversationId);
      // The execution environment this call ran on, and the effective timeout its
      // arguments carry: the sandbox wrapper passes the scoped env, and the shell-limits
      // wrapper has already defaulted and clamped `timeout` before this wrapper sees it.
      const envCwd = api.env?.cwd;
      const timeoutMs = effectiveTimeoutMs(input);
      // The deadline this call waits before handing the command off: the shell-limits
      // wrapper has already defaulted and clamped `timeout`, so a call without one (no
      // configured default) falls back to the configured foreground wait.
      const promotionMs = promotionWaitMs(timeoutMs, waitMs);
      // A registry change is a host fact the watched view carries; the page polls nothing,
      // so ask the host to re-present. A listener throwing is not the command's outcome.
      const changed = () => {
        try {
          options.onJobsChanged?.(sessionId);
        } catch {
          // Presentation is best-effort; the command still runs and settles.
        }
      };
      const origin: JobOrigin = input.run_in_background === true ? "background" : "foreground";
      let job: JobHandle;
      try {
        job = registry.register({
          sessionId,
          kind: tool.name,
          label: labelFor(tool.name, input),
          origin,
        });
      } catch (error) {
        // Admission is the one expected refusal here (the session's live-job cap). It is
        // the model's own error result, not a throw out of execute: the retry is named.
        if (error instanceof JobError) {
          return {
            output: textOutput(error.message),
            isError: true as const,
            details: { error: error.message, code: error.code },
          };
        }
        throw error;
      }
      changed();
      // The declared value requires the working directory the call ran in, and this host
      // always supplies an execution environment (a sandbox-composed shell refuses a
      // command with none before this wrapper runs). Without one, returning Pi's flat
      // value — or no value — would hand pi-durable a result its own declared schema
      // rejects after execute; fail loud and located instead, and settle the job first
      // (the wrapper's contract: a throw settles the job and rethrows).
      if (envCwd === undefined) {
        const message = `${tool.name}: the call has no execution environment, so the shell value has no cwd`;
        // The producer never ran, so it reported no terminal outcome of its own.
        registry.settle(job.id, "failed", message, null, undefined, { producerReported: false });
        changed();
        throw new Error(message);
      }
      const cwd = envCwd;

      const held = options.hold();
      job.onKill((reason) => held.cancel(reason));

      let live = true;
      const callAbort = context.abortSignal;
      const onCallAbort = () => {
        if (live) held.cancel(callAbort?.reason);
      };
      callAbort?.addEventListener("abort", onCallAbort, { once: true });
      const release = () => {
        live = false;
        callAbort?.removeEventListener("abort", onCallAbort);
      };

      const capturingApi: ToolExecutionApi = {
        ...api,
        output: (chunk, skipped) => {
          // The ring is host-owned and filled through the producer append surface.
          // A settled job's stream has ended, so a late chunk is dropped (the
          // registry refuses to splice it into a closed window) instead of throwing.
          if (!job.terminal) registry.appendOutput(job.id, chunkText(chunk), sessionId);
          if (!live) return;
          try {
            api.output(chunk, skipped);
          } catch {
            release();
          }
        },
        // A settled call refuses these; the job's own ring answers instead, so the
        // command's completion path never faults on a call that already settled.
        retainedOutput: () =>
          live
            ? api.retainedOutput()
            : { text: job.retainedText(), truncated: job.droppedBytes() > 0 },
        diagnostic: (diagnostic) => {
          // Pi names the complete-output spill file on its `full_output` diagnostic
          // while the command runs, before it returns or throws. Record it before the
          // liveness check: a diagnostic that arrives after the call settled is the
          // timeout branch, exactly the job a read needs the coordinate for.
          const path = diagnosticFullOutputPath(diagnostic);
          if (path !== undefined) job.setFullOutputPath(path);
          if (!live) return;
          try {
            api.diagnostic(diagnostic);
          } catch {
            release();
          }
        },
      };

      // Only the inner tool's own arguments are forwarded: the fields this wrapper
      // adds are the host's, not the shell tool's. `timeout` is consumed here as the
      // call's promotion deadline, so Pi's shell runs the command with no deadline of
      // its own — the deadline hands the command off, it never kills it.
      const innerArgs: Record<string, unknown> = { ...input };
      delete innerArgs["run_in_background"];
      delete innerArgs["description"];
      delete innerArgs["timeout"];

      const running = (async (): Promise<ToolExecutionResult> => {
        try {
          // Called on the tool itself, so an implementation that uses `this` keeps it.
          const result = await tool.execute(innerArgs as never, capturingApi, held.context);
          if (isToolPark(result)) {
            // Job tracking is not a suspendable executor. Cancel only our held local
            // context; an arbitrary producer cancel hook needs a fresh API and an
            // ownership contract, not the invocation API saved across a handoff.
            const error = new JobError(
              `${tool.name}/execute: parked shell producers are unsupported`,
              "JOB_TOOL_PARK_UNSUPPORTED",
            );
            held.cancel(error);
            throw error;
          }
          release();
          registry.settle(
            job.id,
            result.isError === true ? "failed" : "completed",
            settleDetail(result),
            settleExitCode(result),
            settledFullOutputPath(result),
            // The producer fulfilled its own completion with a terminal outcome, so the
            // durable record says it reported — whatever the terminal status is.
            { cause: "producer", producerReported: true },
          );
          changed();
          // The settled call's value is the canonical foreground arm, so a program sees
          // `kind`, `cwd` and `timedOut` beside the facts it already read. A tool that
          // returns no structured value is pi-durable's own contract violation to report;
          // this wrapper invents no value the tool did not compute.
          const record = structuredRecord(result);
          if (record === undefined) return result;
          return {
            ...result,
            structuredOutput: foregroundValue({
              cwd,
              exitCode: typeof record["exitCode"] === "number" ? record["exitCode"] : null,
              output: typeof record["output"] === "string" ? record["output"] : "",
              truncated: record["truncated"] === true,
              ...(typeof record["fullOutputPath"] === "string"
                ? { fullOutputPath: record["fullOutputPath"] }
                : {}),
              ...(timeoutMs === undefined ? {} : { timeoutMs }),
              timedOut: false,
            }),
          };
        } catch (error) {
          // Pi's timeout is the one throw with a declared value: it arrives as a plain
          // `Error` after the `full_output` diagnostic, so this is where the timeout
          // fact is recovered. The retained window is read while the call is still live
          // (capturingApi delegates to the call's own api until `release`) and before the
          // settlement trims the ring, so `truncated` states what the model's window lost.
          const timedOut = timeoutMessage(error);
          const retained = timedOut === undefined ? undefined : capturingApi.retainedOutput();
          release();
          registry.settle(
            job.id,
            job.killRequested ? "killed" : "failed",
            thrownMessage(error),
            null,
            thrownFullOutputPath(error),
            // A throw is the producer rejecting its own completion: it reported no
            // terminal outcome. The cause stays the registry's derivation, so a command
            // stopped by a kill records `kill` and a teardown records `teardown`.
            { producerReported: false },
          );
          changed();
          if (timedOut !== undefined && retained !== undefined) {
            // The model channel stays exactly what Pi's own throw produced before this
            // conversion: the result states no `output`, so pi-durable fills it from the
            // retained window, and the declared `timeout` diagnostic renders below it as
            // the harness's own `tool_error` diagnostic did. Pi builds that generic
            // diagnostic itself when it settles a throw (`dist/harness/tool.js:332-337`),
            // after this wrapper returns; the declared one is its equivalent — same
            // severity and message, the timeout code instead of the generic one — so Pi's
            // text reaches the model once, and any diagnostic the tool itself reported
            // (the `full_output` info) still rides the result. The job is already settled
            // above, before this return.
            return {
              isError: true,
              structuredOutput: foregroundValue({
                cwd,
                exitCode: null,
                output: retained.text,
                truncated: retained.truncated,
                ...(job.fullOutputPath === undefined ? {} : { fullOutputPath: job.fullOutputPath }),
                ...(timeoutMs === undefined ? {} : { timeoutMs }),
                timedOut: true,
              }),
              diagnostics: [{ severity: "error", code: "timeout", message: timedOut }],
            };
          }
          // Every other throw — a user Stop, a spawn failure, a bug — keeps today's
          // behaviour: the job settles and the call rethrows.
          throw error;
        }
      })();

      const handoff = async (promoted: boolean, hint: string): Promise<ToolExecutionResult> => {
        // The call is over: stop forwarding to it (its own context aborts next, and a
        // late write to a settled call would throw), while the ring keeps filling.
        release();
        // Nobody awaits the detached command; a late rejection is the job's, not the call's.
        void running.catch(() => {});
        // A foreground call that outlived its wait is promoted before the handoff reads
        // it, so its row is retained at settlement and the view states the new origin.
        // The command may still settle in this window: the settle removed a foreground
        // row, so there is no id to hand off — the call's own result is the answer.
        if (promoted) {
          if (registry.promote(job.id) === undefined) return running;
          changed();
        }
        return jobHandoff({
          job,
          read: registry.read(job.id, sessionId),
          promoted,
          cwd,
          timeoutMs,
          hint,
          copyJson: options.copyJson,
        });
      };

      if (input.run_in_background === true) return await handoff(false, backgroundHint(job.id));

      const timer = waitFor(promotionMs);
      try {
        const outcome = await Promise.race([
          running.then((value) => ({ kind: "settled" as const, value })),
          timer.promise,
        ]);
        // The hint states the deadline the call actually waited: the effective timeout
        // when the call had one, else the configured fallback.
        return outcome === "promoted"
          ? await handoff(true, promotedHint(job.id, promotionMs))
          : outcome.value;
      } finally {
        timer.cancel();
      }
    },
  };
}
