/**
 * The six model-facing persistent-terminal tools over the Wave 2 seam.
 *
 * Ported from upstream `packages/experimental/tool-terminal/src/index.ts:159-408`.
 * The full deviation list covers the changes to this surface:
 * - Owner = `String(api.conversationId)` (D2=A), the decimal session key the job/notice/disposal
 *   paths already carry — not upstream's exact `Agent` object.
 * - Background sends are `pty-send` jobs, declared only when the host passes its job registry.
 *   Upstream registers a `JobOutputSource` and lets its registry pump it (`tool-terminal/src/background.ts`);
 *   this host's registry is a push ring, so the producer owns a bounded, unref'd pump over
 *   `consumeOutput()` and flushes once more at settlement (the recorded producer-owns-the-pump
 *   deviation).
 * - Result caps are rendering-only. `details` (and `structuredOutput`) carry the canonical
 *   uncapped value; the model text is the ported renderer bounded by the live
 *   `options.hostSettings().terminal.maxResultBytes`.
 * - Failures are structured results, never a bare throw for a seam refusal (the lsp-tool
 *   precedent): a `TerminalError` keeps its stable code, a job admission refusal keeps its
 *   `JobError` code, and the tool's own boundary refusals add TERMINAL_INVALID_ARGUMENT /
 *   TERMINAL_ABORTED / TERMINAL_WORKSPACE_REQUIRED.
 * - The terminal's spawn-time confinement is the Wave 2 backend's; no tool here carries a
 *   sandbox argument (a terminal is a second exec path, the recorded D2=A deviation).
 */

import { resolve } from "node:path";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import type { HostSettings } from "@durable-agents/contracts";
import { JobError, type JobErrorCode, type JobRegistry } from "@durable-agents/host-jobs";
import {
  TERMINAL_SIGNALS,
  TerminalError,
  terminalSessionId,
  type TerminalErrorCode,
  type TerminalSendOperation,
  type TerminalSendResult,
  type TerminalSessionService,
  type TerminalSignal,
} from "@durable-agents/host-terminal";
import { Type } from "typebox";
import { classifiedAs } from "./classification.js";
import { textOutput, type TextOutput } from "./text-output.js";
import type { JsonValue } from "./types.js";
import {
  TERMINAL_WAIT_REASONS,
  boundTerminalText,
  canonicalSend,
  canonicalSession,
  canonicalSpawn,
  renderBackgroundSend,
  renderList,
  renderRead,
  renderSend,
  renderSendRead,
  renderSpawn,
  sendJobDetail,
  type TerminalBackgroundSendDetails,
  type TerminalCloseDetails,
  type TerminalReadDetails,
  type TerminalSendDetails,
  type TerminalSessionDetails,
  type TerminalSignalDetails,
  type TerminalSpawnDetails,
} from "./terminal-render.js";

/** Default cap for one complete model-facing terminal result. Upstream index.ts:41. */
export const DEFAULT_MAX_RESULT_BYTES = 256 * 1024;

/** Smallest cap that preserves registry-issued PTY ids in creation acknowledgements. Upstream index.ts:43. */
export const MIN_MAX_RESULT_BYTES = 64;

/** The job kind one background terminal send registers (upstream's `JobKindMap`). */
const PTY_SEND_JOB_KIND = "pty-send";

/**
 * Upstream's background-mode sentence appended to `terminal_send`'s description
 * (`tool-terminal/src/index.ts:204-205`).
 */
const BACKGROUND_SEND_SUFFIX = " Background mode returns a job id for job_output/job_kill.";

/**
 * How often a live background send copies its consumed output into the job ring. Upstream's registry
 * pumps a registered source at its own `pumpPollMs` (150 ms default); this host's producer pushes
 * on a tighter interval, which bounds live-output lag without ever holding the process open (the
 * timer is unref'd and cleared at settlement).
 */
const PTY_SEND_PUMP_INTERVAL_MS = 50;

/** The six tool names, in upstream's registration order. */
export const TERMINAL_TOOL_NAMES: readonly string[] = [
  "terminal_open",
  "terminal_send",
  "terminal_read",
  "terminal_signal",
  "terminal_close",
  "terminal_list",
];

/**
 * The four terminal tools that execute or control a process: they join the permission gate and
 * the plan-mode hold. `terminal_read` and `terminal_list` are read-only. The membership and each
 * tool's reason live in `classification.ts` (`terminalMutating`).
 */
export const TERMINAL_MUTATING_TOOL_NAMES: ReadonlySet<string> = classifiedAs("terminalMutating");

/** The tool's own boundary refusals, added to the seam's stable `TerminalError` codes. */
export const TERMINAL_INVALID_ARGUMENT = "TERMINAL_INVALID_ARGUMENT";
/** The caller's cancellation ended the operation (upstream's `terminal send aborted`). */
export const TERMINAL_ABORTED = "TERMINAL_ABORTED";
/** `terminal_open` was called with no effective session cwd to start in. */
export const TERMINAL_WORKSPACE_REQUIRED = "TERMINAL_WORKSPACE_REQUIRED";

/**
 * Every stable code a terminal tool result can carry: the seam's, the job registry's admission
 * refusals, and this boundary's own.
 */
export type TerminalToolFailureCode =
  | TerminalErrorCode
  | JobErrorCode
  | typeof TERMINAL_INVALID_ARGUMENT
  | typeof TERMINAL_ABORTED
  | typeof TERMINAL_WORKSPACE_REQUIRED;

/** A coded terminal tool failure: the stable code the client routes on, plus its message. */
export type TerminalToolFailureDetails = {
  readonly code: TerminalToolFailureCode;
  readonly error: string;
};

/** An unexpected terminal tool failure: reported by its own message (the lsp-tool precedent). */
export type TerminalToolUncodedFailureDetails = {
  readonly error: string;
};

/** What every terminal tool's `details` carries on a failure. */
export type TerminalToolFailure = TerminalToolFailureDetails | TerminalToolUncodedFailureDetails;

/** The job handle one background send registers; the type is the registry's own return. */
type PtySendJob = ReturnType<JobRegistry["register"]>;

/** The terminal tools' options: the host's one service, its job registry and the live settings. */
export interface TerminalToolsOptions {
  /** The host's owner-scoped PTY service; the host installs the tools only when it has a backend. */
  readonly terminals: TerminalSessionService;
  /**
   * The host's background-job registry. Given, `terminal_send` declares `run_in_background` and
   * starts a `pty-send` job; omitted, the argument is undeclared and a forced one is refused.
   */
  readonly jobs?: JobRegistry;
  /**
   * Called after a background send registers or settles. The host re-presents the session view:
   * the roster is host state and the page never polls, so a watched frame is the only path a live
   * row appears or a settled one disappears through. A throwing listener never fails the send.
   */
  readonly onJobsChanged?: (sessionId: string) => void;
  /**
   * The host's live settings reader. Given, every call renders under
   * `terminal.maxResultBytes`; the getter is read per call, so a Settings save lands without a
   * restart. Omitted, {@link maxResultBytes} (or upstream's default) applies.
   */
  readonly hostSettings?: () => HostSettings;
  /**
   * Complete model-facing result cap in UTF-8 bytes when no settings reader is given
   * (default 256 KiB, minimum 64).
   */
  readonly maxResultBytes?: number;
}

interface Success<TDetails extends JsonValue> {
  readonly output: TextOutput;
  readonly structuredOutput: TDetails;
  readonly details: TDetails;
}

interface Failure {
  readonly output: TextOutput;
  readonly isError: true;
  readonly details: TerminalToolFailure;
}

type TerminalOpenDetails = TerminalSpawnDetails | TerminalToolFailure;
type TerminalSendToolDetails =
  | TerminalSendDetails
  | TerminalBackgroundSendDetails
  | TerminalToolFailure;
type TerminalReadToolDetails = TerminalReadDetails | TerminalToolFailure;
type TerminalSignalToolDetails = TerminalSignalDetails | TerminalToolFailure;
type TerminalListToolDetails = TerminalSessionDetails[] | TerminalToolFailure;
type TerminalCloseToolDetails = TerminalCloseDetails | TerminalToolFailure;

const sessionSnapshotProperties = {
  sessionId: Type.String(),
  name: Type.Optional(Type.String()),
  type: Type.String(),
  pid: Type.Optional(Type.Integer()),
};

const sessionStatusSchema = Type.Union([
  Type.Object({ kind: Type.Literal("running") }),
  Type.Object({
    kind: Type.Literal("exited"),
    exitCode: Type.Union([Type.Integer(), Type.Null()]),
    signal: Type.Union([Type.String(), Type.Null()]),
  }),
]);

const sessionSnapshotSchema = Type.Object({
  ...sessionSnapshotProperties,
  status: sessionStatusSchema,
});

const spawnOutputSchema = Type.Object({
  ...sessionSnapshotProperties,
  status: sessionStatusSchema,
  motd: Type.String(),
});

/** Upstream's background arm of the `terminal_send` result union (`index.ts:111-118`). */
const backgroundSendOutputSchema = Type.Object({
  kind: Type.Literal("background"),
  jobId: Type.String(),
});

/** `terminal_send`'s result: a settled foreground send or the background job's id. */
const sendOutputSchema = Type.Union([
  backgroundSendOutputSchema,
  Type.Object({
    kind: Type.Literal("foreground"),
    viewport: Type.String(),
    waitReason: Type.Enum([...TERMINAL_WAIT_REASONS]),
    sessionStatus: sessionStatusSchema,
    truncated: Type.Boolean(),
  }),
]);

const readOutputSchema = Type.Object({
  text: Type.String(),
  totalLines: Type.Integer(),
  lineBegin: Type.Integer(),
  lineEnd: Type.Integer(),
  truncated: Type.Boolean(),
});

const signalOutputSchema = Type.Object({
  delivered: Type.Literal(true),
  targetPgid: Type.Integer(),
});

const listOutputSchema = Type.Array(sessionSnapshotSchema);

const closeOutputSchema = Type.Object({
  sessionId: Type.String(),
  outcome: Type.Union([Type.Literal("closed"), Type.Literal("already-closing")]),
});

const terminalOpenParameters = Type.Object({
  type: Type.String({ description: 'Registered terminal backend type, usually "shell".' }),
  name: Type.Optional(
    Type.String({ description: 'Optional owner-local display name such as "main" or "gdb".' }),
  ),
  cwd: Type.Optional(
    Type.String({
      description:
        "Initial working directory, relative to the Session current directory when not absolute.",
    }),
  ),
});

const terminalSendParameters = Type.Object({
  sessionId: Type.String({
    description: "Terminal session id returned by terminal_open or terminal_list.",
  }),
  text: Type.String({ description: "UTF-8 text to write to the terminal." }),
  submit: Type.Optional(
    Type.Boolean({
      description:
        "Submit Enter after text (default true). Set false for control characters or incomplete REPL input.",
    }),
  ),
});

/** Upstream's background field, appended only when a job registry can honour it (`index.ts:210-212`). */
const terminalSendBackgroundParameter = Type.Optional(
  Type.Boolean({
    description: "Return a job id immediately; collect with job_output or stop with job_kill.",
  }),
);

const terminalReadParameters = Type.Object({
  sessionId: Type.String({ description: "Terminal session id." }),
  offset: Type.Optional(Type.Number({ description: "Newest-relative line offset (default 0)." })),
  count: Type.Optional(
    Type.Number({ description: "Requested line count (default 500; backend caps apply)." }),
  ),
});

const terminalSignalParameters = Type.Object({
  sessionId: Type.String({ description: "Terminal session id." }),
  // `Type.Enum` emits the schema's `enum` keyword; `Type.Unsafe` is the one wrapper pi-schema's
  // `Static` (Pi 1.5.0's tool-argument typing) types exactly, so `signal` resolves to the union
  // instead of `unknown`.
  signal: Type.Unsafe<TerminalSignal>(
    Type.Enum([...TERMINAL_SIGNALS], {
      description: "Signal to deliver. Shell-targeted SIGKILL is rejected; use terminal_close.",
    }),
  ),
});

const terminalCloseParameters = Type.Object({
  sessionId: Type.String({ description: "Terminal session id." }),
});

const terminalListParameters = Type.Object({});

/** The message of an unexpected throw; a non-Error is stringified so the model still reads it. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A cancellation. The caller's own abort is the direct reading; an abort-shaped rejection the tool
 * did not initiate (the harness or the seam cancelling the operation) is the only other faithful
 * reading, so it maps to TERMINAL_ABORTED rather than the uncoded failure arm.
 */
function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted === true) return true;
  return error instanceof Error && error.name === "AbortError";
}

function codedFailure(code: TerminalToolFailureCode, message: string, maxBytes: number): Failure {
  return {
    output: textOutput(boundTerminalText(`${code}: ${message}`, maxBytes)),
    isError: true,
    details: { code, error: message },
  };
}

/** Map one thrown failure: the seam's typed codes, then cancellation, then the message alone. */
function failureOf(error: unknown, signal: AbortSignal | undefined, maxBytes: number): Failure {
  if (error instanceof TerminalError) {
    return codedFailure(error.code, error.message, maxBytes);
  }
  if (isAbort(error, signal)) {
    return codedFailure(TERMINAL_ABORTED, "terminal operation aborted", maxBytes);
  }
  const message = messageOf(error);
  return {
    output: textOutput(boundTerminalText(message, maxBytes)),
    isError: true,
    details: { error: message },
  };
}

function success<TDetails extends JsonValue>(
  details: TDetails,
  text: string,
  maxBytes: number,
): Success<TDetails> {
  return {
    output: textOutput(boundTerminalText(text, maxBytes)),
    structuredOutput: details,
    details,
  };
}

/**
 * Whether the call asked for a background send. The schema declares the argument only when the
 * host passed a job registry, so a direct (nested/programmatic) caller can always send it; this is
 * the boundary that refuses it when no registry exists (upstream's disabled branch).
 */
function requestedBackground(args: object): boolean {
  // The cast only names the argument the schema may omit.
  return (args as { readonly run_in_background?: unknown }).run_in_background === true;
}

/**
 * Build the six terminal tool registrations over the host's service. The host installs them
 * only when the service has a registered backend, so the surface never advertises a tool whose
 * every call fails `NO_BACKEND`.
 * @param options - the host's terminal service, its job registry and the live result cap.
 * @returns The six registrations in upstream's order.
 */
export function createTerminalTools(options: TerminalToolsOptions): readonly ToolRegistration[] {
  const terminals = options.terminals;
  const jobs = options.jobs;
  const settingsReader = options.hostSettings;
  const fixedMaxResultBytes = options.maxResultBytes;
  // A fixed cap is the caller's contract and still fails at construction; a live settings reader
  // supersedes it, because its section is validated at the settings boundary and read per call.
  if (settingsReader === undefined && fixedMaxResultBytes !== undefined) {
    if (!Number.isSafeInteger(fixedMaxResultBytes) || fixedMaxResultBytes < MIN_MAX_RESULT_BYTES) {
      throw new Error(
        `terminal tools: maxResultBytes must be a safe integer of at least ${MIN_MAX_RESULT_BYTES}`,
      );
    }
  }
  /**
   * The complete-result cap for one call: the live `terminal.maxResultBytes` when a reader is
   * given, else the factory's fixed value, else upstream's default. The settings document owns the
   * 64..1,000,000 range; this floor is the boundary's own, so an acknowledgement keeps a
   * registry-issued id readable whatever the reader returns.
   */
  const cap = (): number => {
    const configured =
      settingsReader === undefined ? fixedMaxResultBytes : settingsReader().terminal.maxResultBytes;
    if (configured === undefined) return DEFAULT_MAX_RESULT_BYTES;
    return Number.isSafeInteger(configured)
      ? Math.max(configured, MIN_MAX_RESULT_BYTES)
      : DEFAULT_MAX_RESULT_BYTES;
  };
  const backgroundEnabled = jobs !== undefined;
  const owner = (api: { readonly conversationId: unknown }): string => String(api.conversationId);
  // A registry change is a host fact the watched view carries; the page polls nothing, so ask
  // the host to re-present. A listener throwing is not the send's outcome.
  const notifyJobs = (sessionId: string): void => {
    try {
      options.onJobsChanged?.(sessionId);
    } catch {
      // Presentation is best-effort; the send still runs and settles.
    }
  };

  /**
   * Start one background send as a `pty-send` job and return its id at once. The job's ring is
   * filled by a bounded pump over the operation's consuming reader, flushed once more before the
   * settlement so no tail is lost; a kill request reaches the live operation through `onKill`
   * (the backend's cancel sends SIGINT) and the settlement is then `killed`.
   */
  function startBackgroundSend(
    registry: JobRegistry,
    args: { readonly sessionId: string; readonly text: string; readonly submit?: boolean },
    api: { readonly conversationId: unknown },
    maxBytes: number,
  ): Success<TerminalBackgroundSendDetails> | Failure {
    const sessionId = owner(api);
    let job: PtySendJob;
    try {
      job = registry.register({
        sessionId,
        kind: PTY_SEND_JOB_KIND,
        label: `${args.sessionId}: ${args.text || "(input)"}`,
        origin: "background",
      });
    } catch (error) {
      // Admission is the one expected refusal here (the session's live-job cap). It is the
      // model's own error result, not a throw out of execute: the retry is named.
      if (error instanceof JobError) return codedFailure(error.code, error.message, maxBytes);
      return failureOf(error, undefined, maxBytes);
    }
    const changed = (): void => notifyJobs(sessionId);
    // A kill that lands between the registration and `startSend` has no operation to cancel yet;
    // the registry records the request, and the check after the start replays it.
    let operation: TerminalSendOperation | undefined;
    job.onKill(() => {
      operation?.cancel();
    });
    changed();
    try {
      operation = terminals.startSend(sessionId, terminalSessionId(args.sessionId), {
        text: args.text,
        submit: args.submit ?? true,
      });
    } catch (error) {
      // The producer rejected its own start: it reported no terminal outcome, so the durable
      // record must not claim one (the shell wrapper's throw path records the same fact).
      registry.settle(job.id, "failed", messageOf(error), null, undefined, {
        producerReported: false,
      });
      changed();
      return failureOf(error, undefined, maxBytes);
    }
    if (job.killRequested) operation.cancel();

    /** Move everything the operation has produced since the last read into the job ring. */
    const flush = (): void => {
      if (operation === undefined) return;
      try {
        const chunk = renderSendRead(operation.consumeOutput());
        if (chunk.length === 0) return;
        registry.appendOutput(job.id, chunk, sessionId);
      } catch {
        // The producer must never fault the timer; a chunk the ring refuses after a
        // settlement is already accounted for by that settlement.
      }
    };
    const pump = setInterval(flush, PTY_SEND_PUMP_INTERVAL_MS);
    pump.unref();
    void operation.done.then(
      (result: TerminalSendResult) => {
        clearInterval(pump);
        // The settlement is the last chance to drain the operation's output.
        flush();
        // The operation fulfilled with a terminal result, so the producer did report an
        // outcome even when a stop was requested: the settlement status says killed while
        // the registry derives the cause from the recorded kill source.
        registry.settle(
          job.id,
          job.killRequested ? "killed" : "completed",
          sendJobDetail(result),
          null,
          undefined,
          { producerReported: true },
        );
        changed();
      },
      (error: unknown) => {
        clearInterval(pump);
        flush();
        // A rejection is the producer failing to report a terminal outcome.
        registry.settle(job.id, "failed", messageOf(error), null, undefined, {
          producerReported: false,
        });
        changed();
      },
    );
    const details: TerminalBackgroundSendDetails = { kind: "background", jobId: job.id };
    return success(details, renderBackgroundSend(job.id), maxBytes);
  }

  const open = defineTool<typeof terminalOpenParameters, TerminalOpenDetails>({
    name: "terminal_open",
    description:
      "Create a persistent, owner-isolated terminal session from a registered backend type. Use this for shell or REPL state that must survive across tool calls.",
    parameters: terminalOpenParameters,
    structuredOutputSchema: spawnOutputSchema,
    async execute(args, api, context) {
      const maxBytes = cap();
      const cwd = api.env?.cwd;
      if (cwd === undefined) {
        return codedFailure(
          TERMINAL_WORKSPACE_REQUIRED,
          "the terminal_open tool requires the call's workspace cwd (env.cwd)",
          maxBytes,
        );
      }
      if (args.type.length === 0) {
        return codedFailure(TERMINAL_INVALID_ARGUMENT, "type must be a non-empty string", maxBytes);
      }
      if (args.name !== undefined && args.name.length === 0) {
        return codedFailure(TERMINAL_INVALID_ARGUMENT, "name must be a non-empty string", maxBytes);
      }
      try {
        const spawned = await terminals.spawn(
          owner(api),
          {
            type: args.type,
            ...(args.name === undefined ? {} : { name: args.name }),
            cwd: args.cwd === undefined ? cwd : resolve(cwd, args.cwd),
          },
          context.abortSignal,
        );
        const details = canonicalSpawn(spawned);
        return success(details, renderSpawn(details, maxBytes), maxBytes);
      } catch (error) {
        return failureOf(error, context.abortSignal, maxBytes);
      }
    },
  });

  const sendParameters = backgroundEnabled
    ? Type.Object({
        ...terminalSendParameters.properties,
        run_in_background: terminalSendBackgroundParameter,
      })
    : terminalSendParameters;
  const send = defineTool<typeof sendParameters, TerminalSendToolDetails>({
    name: "terminal_send",
    description:
      "Send text to a persistent terminal. By default Enter is submitted and the call waits for a prompt, stdin wait, output silence, timeout, or session exit." +
      (backgroundEnabled ? BACKGROUND_SEND_SUFFIX : ""),
    parameters: sendParameters,
    structuredOutputSchema: sendOutputSchema,
    async execute(args, api, context) {
      const maxBytes = cap();
      const background = requestedBackground(args);
      if (background) {
        if (jobs === undefined) {
          return codedFailure(
            TERMINAL_INVALID_ARGUMENT,
            "background terminal sends are disabled in this release; use a foreground send",
            maxBytes,
          );
        }
        if (args.sessionId.length === 0) {
          return codedFailure(
            TERMINAL_INVALID_ARGUMENT,
            "sessionId must be a non-empty string",
            maxBytes,
          );
        }
        return startBackgroundSend(jobs, args, api, maxBytes);
      }
      if (args.sessionId.length === 0) {
        return codedFailure(
          TERMINAL_INVALID_ARGUMENT,
          "sessionId must be a non-empty string",
          maxBytes,
        );
      }
      const signal = context.abortSignal;
      try {
        const operation = terminals.startSend(owner(api), terminalSessionId(args.sessionId), {
          text: args.text,
          submit: args.submit ?? true,
          ...(signal === undefined ? {} : { signal }),
        });
        const result = await operation.done;
        if (signal?.aborted === true) {
          return codedFailure(TERMINAL_ABORTED, "terminal send aborted", maxBytes);
        }
        const details = canonicalSend(result);
        return success(details, renderSend(details, maxBytes), maxBytes);
      } catch (error) {
        return failureOf(error, signal, maxBytes);
      }
    },
  });

  const read = defineTool<typeof terminalReadParameters, TerminalReadToolDetails>({
    name: "terminal_read",
    description:
      "Read a bounded page of retained output from a persistent terminal without sending input.",
    parameters: terminalReadParameters,
    structuredOutputSchema: readOutputSchema,
    execute(args, api) {
      const maxBytes = cap();
      if (args.sessionId.length === 0) {
        return Promise.resolve(
          codedFailure(TERMINAL_INVALID_ARGUMENT, "sessionId must be a non-empty string", maxBytes),
        );
      }
      // The seam reports same-process misuse with a plain Error; the tool boundary is where a
      // model-supplied bound becomes a typed refusal (root rule: validate at real boundaries).
      if (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0)) {
        return Promise.resolve(
          codedFailure(
            TERMINAL_INVALID_ARGUMENT,
            "offset must be a non-negative safe integer",
            maxBytes,
          ),
        );
      }
      if (args.count !== undefined && (!Number.isSafeInteger(args.count) || args.count <= 0)) {
        return Promise.resolve(
          codedFailure(
            TERMINAL_INVALID_ARGUMENT,
            "count must be a positive safe integer",
            maxBytes,
          ),
        );
      }
      try {
        const page = terminals.read(owner(api), terminalSessionId(args.sessionId), {
          ...(args.offset === undefined ? {} : { offset: args.offset }),
          ...(args.count === undefined ? {} : { count: args.count }),
        });
        const details: TerminalReadDetails = {
          text: page.text,
          totalLines: page.totalLines,
          lineBegin: page.lineBegin,
          lineEnd: page.lineEnd,
          truncated: page.truncated,
        };
        return Promise.resolve(success(details, renderRead(details, maxBytes), maxBytes));
      } catch (error) {
        return Promise.resolve(failureOf(error, undefined, maxBytes));
      }
    },
  });

  const signal = defineTool<typeof terminalSignalParameters, TerminalSignalToolDetails>({
    name: "terminal_signal",
    description:
      "Send an allowed signal to the current foreground process group of a persistent terminal.",
    parameters: terminalSignalParameters,
    structuredOutputSchema: signalOutputSchema,
    async execute(args, api) {
      const maxBytes = cap();
      if (args.sessionId.length === 0) {
        return codedFailure(
          TERMINAL_INVALID_ARGUMENT,
          "sessionId must be a non-empty string",
          maxBytes,
        );
      }
      try {
        const delivered = await terminals.signal(
          owner(api),
          terminalSessionId(args.sessionId),
          args.signal,
        );
        const details: TerminalSignalDetails = {
          delivered: true,
          targetPgid: delivered.targetPgid,
        };
        return success(
          details,
          `delivered ${args.signal} to foreground process group ${details.targetPgid}`,
          maxBytes,
        );
      } catch (error) {
        return failureOf(error, undefined, maxBytes);
      }
    },
  });

  const close = defineTool<typeof terminalCloseParameters, TerminalCloseToolDetails>({
    name: "terminal_close",
    description:
      "Close one persistent terminal and wait until its captured owned process tree is gone.",
    parameters: terminalCloseParameters,
    structuredOutputSchema: closeOutputSchema,
    async execute(args, api) {
      const maxBytes = cap();
      if (args.sessionId.length === 0) {
        return codedFailure(
          TERMINAL_INVALID_ARGUMENT,
          "sessionId must be a non-empty string",
          maxBytes,
        );
      }
      try {
        const closed = await terminals.kill(owner(api), terminalSessionId(args.sessionId));
        const details: TerminalCloseDetails = {
          sessionId: args.sessionId,
          outcome: closed ? "closed" : "already-closing",
        };
        return success(
          details,
          closed
            ? `closed terminal session ${details.sessionId}`
            : `terminal session ${details.sessionId} was already closing`,
          maxBytes,
        );
      } catch (error) {
        return failureOf(error, undefined, maxBytes);
      }
    },
  });

  const list = defineTool<typeof terminalListParameters, TerminalListToolDetails>({
    name: "terminal_list",
    description: "List persistent terminal sessions owned by the current agent.",
    parameters: terminalListParameters,
    structuredOutputSchema: listOutputSchema,
    execute(_args, api) {
      const maxBytes = cap();
      // Same typed boundary as the other five: a backend whose status() throws settles as a
      // structured failure result rather than a bare throw out of the tool.
      try {
        const details = terminals.list(owner(api)).map(canonicalSession);
        return Promise.resolve(success(details, renderList(details, maxBytes), maxBytes));
      } catch (error) {
        return Promise.resolve(failureOf(error, undefined, maxBytes));
      }
    },
  });

  return [open, send, read, signal, close, list];
}
