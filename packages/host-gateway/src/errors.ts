import {
  BrowsePathError,
  SessionCheckoutError,
  UnknownWorkspaceError,
  UnknownWorkspaceSessionError,
  WorkspaceActiveSessionError,
  WorkspaceArchivedSessionPinError,
  WorkspacePathError,
  WorkspaceSessionMismatchError,
  WorkspaceUnboundError,
} from "@durable-agents/host-workspace";
import { UnknownDecisionError } from "@durable-agents/host-interaction";
import { LspError } from "@durable-agents/host-lsp";
import { ScheduleError } from "@durable-agents/host-schedule";
import { InvalidPermissionError } from "@durable-agents/host-tools";
import { JobError } from "@durable-agents/host-jobs";
import {
  ConversationBusyError,
  InvalidSessionIdError,
  QueueItemNotFoundError,
  RecoveredInputError,
  StorageRecoveryCorruptError,
  SessionCursorError,
  SessionDeletingError,
  isSessionDeleteRefusal,
  SessionEmptyError,
  SessionForkTargetError,
  SteerUnavailableError,
  TitleError,
  UnknownModelError,
  UnknownSessionError,
} from "@durable-agents/host-session";
import { ChordError, PluginError, invalid } from "@earendil-works/chord";

/** Transient activation and follow failure: a new ready generation may wake this attempt. */
export function runtimeUnavailable(): ChordError {
  return new ChordError({
    code: "unavailable",
    message: "the host runtime is unavailable",
    details: { reason: "HOST_RUNTIME_UNAVAILABLE" },
  });
}

/** A call bound to the previous generation must never reach the replacement host. */
export function runtimeStale(): ChordError {
  return new ChordError({
    code: "unavailable",
    message: "the host runtime generation is stale",
    details: { reason: "HOST_RUNTIME_STALE" },
  });
}

/**
 * A refusal the page acts on: an application code and the host's own words. Chord v2 keeps
 * only its own closed codes and reasons on the wire; a code this host defines travels as a
 * plugin error, whose code and message cross the link and which the consumer rethrows.
 */
function refusal(code: string, message: string): PluginError {
  return new PluginError(code, message);
}

/**
 * A host fault that is not the page's own mistake. It stays a Chord transport failure
 * (`unavailable`) so the page never reads a broken host as its own input; the stable
 * domain code rides in `details`, because v2's `unavailable` reasons are Chord's own.
 */
function hostFailure(code: string, message: string, cause: unknown): ChordError {
  return new ChordError({ code: "unavailable", message, details: { reason: code } }, { cause });
}

/** A refusal the page renders in the host's own words; anything else is a host bug. */
export async function withHostWords<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ScheduleError) {
      switch (error.code) {
        case "SCHEDULE_CREATION_CONFLICT":
        case "SCHEDULE_INVALID_TIMING":
        case "SCHEDULE_INVALID_TARGET":
        case "SCHEDULE_INVALID_STATE":
        case "SCHEDULE_NOT_FOUND":
        case "SCHEDULE_TARGET_ARCHIVED":
          throw refusal(error.code, error.message);
        case "SCHEDULE_DELIVERY_REFUSED":
        case "SCHEDULE_PERSIST_FAILED":
        case "SCHEDULE_CORRUPT_STATE":
        case "SCHEDULE_SEARCH_LIMIT":
          // A host failure is not a bad page argument. The stable domain code stays
          // identifiable in `details`, so a failed delivery is never read as a shape error.
          throw hostFailure(error.code, error.message, error);
        default:
          return assertNever(error.code);
      }
    }
    if (
      error instanceof WorkspacePathError ||
      error instanceof WorkspaceUnboundError ||
      error instanceof BrowsePathError ||
      error instanceof TitleError
    ) {
      throw invalid("args", error.message);
    }
    invalidSessionError(error);
  }
}

/**
 * The host's typed session refusals are the page's own input: an id no conversation owns
 * carries the `input` code, and a string that cannot be an id is `invalid/args`. Everything
 * else (a storage error or a failed session) stays a transport failure — the page must not
 * read a host fault as its own mistake.
 */
export function invalidSessionError(error: unknown): never {
  if (error instanceof RecoveredInputError) {
    switch (error.code) {
      case "RECOVERED_INPUT_NOT_FOUND":
      case "RECOVERED_INPUT_NOT_ELIGIBLE":
      case "RECOVERED_INPUT_CURSOR_INVALID":
        throw refusal(error.code, error.message);
      default:
        return assertNever(error.code);
    }
  }
  if (error instanceof StorageRecoveryCorruptError) {
    throw hostFailure(error.code, error.message, error);
  }
  if (error instanceof SessionCheckoutError) throw refusal(error.code, error.message);
  if (error instanceof UnknownSessionError) throw refusal("input", error.message);
  if (
    error instanceof UnknownWorkspaceError ||
    error instanceof UnknownWorkspaceSessionError ||
    error instanceof WorkspaceArchivedSessionPinError ||
    error instanceof WorkspaceSessionMismatchError
  ) {
    throw refusal("input", error.message);
  }
  if (error instanceof InvalidSessionIdError) throw invalid("args", error.message);
  // A list cursor, a fork cut and an empty fork are the page's own input, not a host
  // fault; a submit that lost a race with a hard delete is the same class of refusal.
  if (error instanceof SessionCursorError) throw invalid("args", error.message);
  if (error instanceof SessionForkTargetError) throw invalid("args", error.message);
  if (error instanceof SessionEmptyError) throw refusal("input", error.message);
  if (error instanceof SessionDeletingError) throw refusal("input", error.message);
  // A hard delete the store refused is not the page's mistake; the store's own words and
  // stable code cross unchanged, so the rail can show what blocks the delete.
  if (isSessionDeleteRefusal(error)) throw refusal(error.code, error.message);
  // A continue is admitted only by an idle conversation: the click raced a run that started
  // first, and nothing was written.
  if (error instanceof ConversationBusyError) throw refusal("input", error.message);
  // A settings write naming a model this host does not offer is the page's own input.
  if (error instanceof UnknownModelError) throw invalid("args", error.message);
  if (error instanceof WorkspaceActiveSessionError) {
    // The activity list cannot cross the refusal: the page reads it from `sessionActivity`
    // before it offers the stop-and-archive dialog, and this plugin code names the refusal
    // for the page's admission predicate, logs and tests.
    throw refusal("session-active", error.message);
  }
  // The LSP Settings surface's own input mistake: a workspace root this host cannot resolve.
  // A settings refusal carries the app's stable `settings_invalid` code in `details`; the
  // gateway cannot import the app class, so the code is the match. Every other LSP failure
  // stays a host fault.
  if (isSettingsInvalid(error)) throw refusal("input", error.message);
  if (error instanceof LspError && error.code === "LSP_INVALID_WORKSPACE") {
    throw refusal("input", error.message);
  }
  if (error instanceof UnknownDecisionError) throw refusal("input", error.message);
  if (error instanceof InvalidPermissionError) throw invalid("args", error.message);
  if (error instanceof JobError) throw refusal("input", error.message);
  // The queue reference's own refusal codes travel as plugin codes, so the page can act
  // on `queue-item-not-found` and `steer-unavailable` without a second vocabulary.
  if (error instanceof QueueItemNotFoundError) throw refusal("queue-item-not-found", error.message);
  if (error instanceof SteerUnavailableError) throw refusal("steer-unavailable", error.message);
  throw error;
}

function assertNever(value: never): never {
  throw new Error(`unhandled schedule error: ${String(value)}`);
}

/**
 * Whether a thrown value carries the settings store's stable `settings_invalid` code.
 * A structural check: the gateway cannot import the app's SettingsError class.
 */
function isSettingsInvalid(error: unknown): error is Error {
  if (!(error instanceof Error) || !("details" in error)) return false;
  const details = error.details;
  if (typeof details !== "object" || details === null || !("code" in details)) return false;
  return details.code === "settings_invalid";
}
