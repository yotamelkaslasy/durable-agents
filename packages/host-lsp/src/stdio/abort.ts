/**
 * Cancellation and deadline helpers shared by the local LSP provider's host-I/O, queue and
 * protocol phases. Ported from upstream packages/lsp/lsp-stdio/src/abort.ts; upstream's
 * Upstream timeout dependency (deadline, MAX_TIMER_DELAY_MS, timeout classification) is
 * inlined here because this package has no runtime dependencies and one capability does not need a
 * separate timeout package. A consumer timeout (e.g. AbortSignal.timeout) already carries an Error
 * reason, so abortError surfaces it verbatim.
 *
 * @module @durable-agents/host-lsp/stdio/abort
 */

/** Largest delay Node schedules without clamping it to one millisecond (upstream util/timeout/src/index.ts:25). */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** Internal deadline abort reason carrying the capability-owned code and the elapsed budget. */
export class LspTimeoutError extends Error {
  override readonly name = "LspTimeoutError";

  constructor(
    readonly code: string,
    readonly timeoutMs: number,
  ) {
    super(`${code} after ${timeoutMs}ms`);
  }
}

/** A deadline signal plus the cleanup that clears its timer (dispose-once). */
export interface Deadline {
  /** Aborts on upstream cancellation OR on timeout (the timeout carries an LspTimeoutError). */
  readonly signal: AbortSignal;
  /** Clear the timer. Safe to call once. */
  dispose(): void;
}

/**
 * Fuse upstream cancellation with a timeout (port of upstream timeout/src/index.ts:99-121). The signal
 * only notifies, so callers must stop their own work; the returned disposer clears the timer.
 * @param upstream - caller cancellation, if any, fused into the result.
 * @param timeoutMs - deadline in milliseconds; `<= 0` means "no timer".
 * @param code - capability-owned code stamped onto the timeout reason.
 * @returns the fused deadline.
 */
export function deadline(
  upstream: AbortSignal | undefined,
  timeoutMs: number,
  code: string,
): Deadline {
  if (timeoutMs <= 0) {
    return { signal: upstream ?? new AbortController().signal, dispose() {} };
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `deadline timeoutMs must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`,
    );
  }
  const timer = new AbortController();
  const id = setTimeout(() => {
    timer.abort(new LspTimeoutError(code, timeoutMs));
  }, timeoutMs);
  return {
    // AbortSignal.any adopts the reason of whichever source aborts first, so a race resolves to a
    // single cause: the timeout reason only wins when the deadline actually elapsed.
    signal: upstream !== undefined ? AbortSignal.any([upstream, timer.signal]) : timer.signal,
    dispose() {
      clearTimeout(id);
    },
  };
}

/**
 * Build the abort Error for a signal: the signal's own Error reason (a consumer timeout reason
 * included), else a generic aborted Error. Ported from upstream abort.ts:13-19 without the
 * TimeoutReason classifier, which no longer exists locally.
 * @param signal - the aborted signal whose reason to surface.
 * @returns the reason if it is an Error, else a stable generic aborted Error.
 */
export function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error) return reason;
  return new Error("LSP query aborted");
}

/**
 * Throw the signal's abort error when it has already fired (upstream abort.ts:25-27).
 * @param signal - the optional query cancellation signal.
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw abortError(signal);
}

/**
 * Await work while allowing a query signal to abandon its wait; the underlying work keeps its own
 * handlers and continues to its owner-defined quiescence boundary (upstream abort.ts:36-48).
 * @param work - the owned asynchronous work.
 * @param signal - optional query cancellation.
 * @returns the work result, or a rejection carrying the classified abort reason.
 */
export function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return work;
  if (signal.aborted) return Promise.reject(abortError(signal));
  let onAbort: (() => void) | undefined;
  const canceled = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      reject(abortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const normalized = work.catch((error: unknown) => {
    throw error instanceof Error ? error : new Error(String(error));
  });
  return Promise.race([normalized, canceled]).finally(() => {
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  });
}
