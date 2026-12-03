/** An id the host's catalog does not contain. Thrown before `configure`. */
export class UnknownModelError extends Error {
  constructor(modelId: string) {
    super(`unknown model: ${modelId}`);
    this.name = "UnknownModelError";
  }
}

/** A level the current model does not support. Thrown before `configure`. */
export class UnsupportedThinkingLevelError extends Error {
  constructor(level: string) {
    super(`unsupported thinking level: ${level}`);
    this.name = "UnsupportedThinkingLevelError";
  }
}

/** An attachment the page should have refused. Thrown before anything is written. */
export class AttachmentLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentLimitError";
  }
}

/** An id no conversation owns. The gateway renders it as the host's own refusal. */
export class UnknownSessionError extends Error {
  constructor(id: string) {
    super(`unknown session ${id}`);
    this.name = "UnknownSessionError";
  }
}

/** A session id that is not the decimal string the wire carries. */
export class InvalidSessionIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSessionIdError";
  }
}

/** A rename the host refused; the page renders the message verbatim. */
export class TitleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TitleError";
  }
}

/**
 * A queue mutation naming an id no queued row of this conversation carries: the row was
 * placed, withdrawn or never admitted. The gateway renders it as the reference's own
 * `queue-item-not-found` reason.
 */
export class QueueItemNotFoundError extends Error {
  constructor(itemId: string) {
    super(`queued item "${itemId}" is no longer pending`);
    this.name = "QueueItemNotFoundError";
  }
}

/**
 * A continue on a conversation that is not idle. The harness refuses one before writing
 * anything (a continue never queues), so a second click after the run started, or a click
 * that raced a boundary, changes nothing; the gateway renders it as the page's own input.
 */
export class ConversationBusyError extends Error {
  constructor(conversationId: number) {
    super(`conversation ${conversationId} is busy: a continue needs an idle conversation`);
    this.name = "ConversationBusyError";
  }
}

/**
 * A steer with no live run to join. The reference refuses it before withdrawing anything,
 * so the row stays queued; the gateway renders it as the reference's `steer-unavailable`.
 */
export class SteerUnavailableError extends Error {
  constructor(itemId: string) {
    super(`queued item "${itemId}" cannot steer: no run is live`);
    this.name = "SteerUnavailableError";
  }
}

/** A submit that arrived while the session was selected for a hard delete. */
export class SessionDeletingError extends Error {
  constructor(conversationId: string) {
    super(`session conversation ${conversationId} is being deleted`);
    this.name = "SessionDeletingError";
  }
}

/** A fork on a session with no committed entry: there is no boundary to inherit. */
export class SessionEmptyError extends Error {
  constructor(sessionId: string) {
    super(`session ${sessionId} has no committed entry to fork from`);
    this.name = "SessionEmptyError";
  }
}

/** A fork or branch named an entry that is not a visible part of the session. */
export class SessionForkTargetError extends Error {
  constructor(sessionId: string, entryId: string) {
    super(`entry ${entryId} is not a visible entry of session ${sessionId}`);
    this.name = "SessionForkTargetError";
  }
}

/** A session-list cursor that is not one this host wrote. */
export class SessionCursorError extends Error {
  constructor(cursor: string) {
    super(`session-list cursor is not valid: ${cursor}`);
    this.name = "SessionCursorError";
  }
}

/** The composition root did not bind the storage administration the operation needs. */
export class SessionAdminUnavailableError extends Error {
  constructor(operation: string) {
    super(`the host did not bind session storage administration for ${operation}`);
    this.name = "SessionAdminUnavailableError";
  }
}

/** A recovered draft, checkpoint or verified notice disagrees with its durable record. */
export class StorageRecoveryCorruptError extends Error {
  readonly code = "STORAGE_RECOVERY_CORRUPT";
  readonly field: string;

  constructor(field: string) {
    super(`storage recovery record is corrupt at ${field}`);
    this.name = "StorageRecoveryCorruptError";
    this.field = field;
  }
}

/** A recovery warning lacks the expected committed done receipt and exact entry. */
export class RecoveryNoticeError extends Error {
  readonly code = "HOST_RECOVERY_DRAIN_FAILED";
  readonly phase = "notifying";
  readonly field: string;

  constructor(field: string) {
    super(`recovery notice verification failed at ${field}`);
    this.name = "RecoveryNoticeError";
    this.field = field;
  }
}

/** A stopped draft request cannot be served, with a stable refusal code and field. */
export class RecoveredInputError extends Error {
  readonly code:
    | "RECOVERED_INPUT_NOT_FOUND"
    | "RECOVERED_INPUT_NOT_ELIGIBLE"
    | "RECOVERED_INPUT_CURSOR_INVALID";
  readonly field: string;

  constructor(code: RecoveredInputError["code"], field: string) {
    super(`${code}: ${field}`);
    this.name = "RecoveredInputError";
    this.code = code;
    this.field = field;
  }
}

/** A storage hard delete failed for a reason the store did not type. */
export class SessionDeleteError extends Error {
  constructor(sessionId: string, cause?: unknown) {
    super(
      `could not hard-delete session ${sessionId}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "SessionDeleteError";
  }
}

/**
 * The store's refusal to hard-delete a session, as it crosses `SessionStorageAdmin`.
 * `host-session` does not import the storage backend, so the port names the shape it
 * expects and the store's own `SessionDeleteBlockedError` carries it: the stable code is
 * the contract, the message is the host's words.
 */
export interface SessionDeleteRefusal {
  readonly name: "SessionDeleteBlockedError";
  readonly code: "SESSION_DELETE_BLOCKED";
  readonly message: string;
}

/** Whether an error crossing the storage-admin port is the store's hard-delete refusal. */
export function isSessionDeleteRefusal(error: unknown): error is SessionDeleteRefusal & Error {
  return (
    error instanceof Error &&
    error.name === "SessionDeleteBlockedError" &&
    "code" in error &&
    error.code === "SESSION_DELETE_BLOCKED"
  );
}

/**
 * Turn a storage hard-delete failure into the host's failure. The store's reference
 * refusal already carries the code and the message the page needs, so it crosses
 * unchanged; every other failure stays the host/storage disagreement it is.
 */
export function sessionDeleteFailure(sessionId: string, error: unknown): Error {
  return isSessionDeleteRefusal(error) ? error : new SessionDeleteError(sessionId, error);
}
