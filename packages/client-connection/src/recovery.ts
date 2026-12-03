/**
 * Browser connection recovery. The timing is upstream's default
 * (`packages/client/connection/src/recovery-config.ts`, `connection.ts` `backoffDelay`):
 * caps 500ms, 1s, 2s, 4s, 8s, then 10s, and each wait is 50–100% of that cap.
 * One physical link is usable as soon as process-owned HostHealth is granted; an
 * unavailable runtime is not a transport failure and never enters this backoff. Runtime
 * generations are UUIDs observed by the client on that same socket, not these local
 * attempt tickets. Neither Recover nor a failed mutation is replayed by this owner.
 *
 * Carrier loss keeps the existing backoff; contract_mismatch and forbidden remain
 * terminal. Only a page reload clears those protocol/authorization refusals.
 */

const RECOVERY_BACKOFF_BASE_MS = 500;
const RECOVERY_BACKOFF_FACTOR = 2;
const RECOVERY_BACKOFF_MAX_MS = 10_000;

/**
 * The protocol and business refusals no retry can fix: Chord v2's terminal codes for a
 * client. `contract_mismatch` means the host serves another contract version or
 * fingerprint; `forbidden` means the host will not authorize this page. Everything else
 * (a dropped socket, a host that is not up, a not-yet-served type) is retryable.
 */
export const TERMINAL_CONNECTION_CODES = ["contract_mismatch", "forbidden"] as const;

export type TerminalConnectionCode = (typeof TERMINAL_CONNECTION_CODES)[number];

/** One terminal refusal, as the shell states it: the reader reloads the page. */
export interface ConnectionFailure {
  readonly code: TerminalConnectionCode;
  readonly message: string;
}

export type ConnectionPhase = "connected" | "reconnecting" | "disconnected" | "failed";

export type RecoveryTiming = {
  readonly baseMs: number;
  readonly factor: number;
  readonly maxMs: number;
};

const DEFAULT_RECOVERY_TIMING: RecoveryTiming = {
  baseMs: RECOVERY_BACKOFF_BASE_MS,
  factor: RECOVERY_BACKOFF_FACTOR,
  maxMs: RECOVERY_BACKOFF_MAX_MS,
};

/** The cap for retry `attempt` (1-based). Attempt 1 is the 500ms tier. */
export function backoffCap(
  attempt: number,
  timing: RecoveryTiming = DEFAULT_RECOVERY_TIMING,
): number {
  const tier = Math.max(0, attempt - 1);
  return Math.min(timing.maxMs, timing.baseMs * timing.factor ** tier);
}

/**
 * 50–100% of the cap. `random` returns a value in `[0, 1)`, as `Math.random` does.
 * A `0` wait is the low half of the cap, never an immediate retry.
 */
export function backoffDelay(
  attempt: number,
  random: () => number = Math.random,
  timing: RecoveryTiming = DEFAULT_RECOVERY_TIMING,
): number {
  const cap = backoffCap(attempt, timing);
  return cap / 2 + random() * (cap / 2);
}

/** A granted link the recovery owner can drop and hear die. */
export interface RecoverableLink {
  close(): void;
  onLost(listener: (error?: unknown) => void): () => void;
}

export interface RecoveringLink<T extends RecoverableLink> {
  phase(): ConnectionPhase;
  /** Why the connection is terminal, or null while it is not. */
  failure(): ConnectionFailure | null;
  current(): T | null;
  subscribe(
    listener: (phase: ConnectionPhase, link: T | null, failure: ConnectionFailure | null) => void,
  ): () => void;
  /**
   * Browser online/offline. Offline suspends automatic retries. A link that is
   * already granted stays until its socket drops: a localhost socket does not
   * die because the browser reported `offline`.
   */
  setOnline(online: boolean): void;
  /** Begin the first attempt. A second call does nothing. */
  start(): void;
  /**
   * Drop the current link, reset the sequence, and open again immediately. A terminal
   * failure is not retried: the page's own code must be reloaded to match the host.
   */
  reconnect(): void;
  /** Stop retries and close the current link. */
  close(): void;
}

export function createRecoveringLink<T extends RecoverableLink>(options: {
  open: () => Promise<T>;
  /**
   * The terminal reading of a failed attempt, or undefined for a retryable one. The
   * transport owns the classification (which Chord codes are terminal); a harness that
   * omits it retries every failure, as before.
   */
  describeFailure?: (error: unknown) => ConnectionFailure | undefined;
  timing?: RecoveryTiming;
  random?: () => number;
  schedule?: (ms: number, run: () => void) => () => void;
}): RecoveringLink<T> {
  const timing = options.timing ?? DEFAULT_RECOVERY_TIMING;
  const random = options.random ?? Math.random;
  const schedule =
    options.schedule ??
    ((ms, run) => {
      const id = setTimeout(run, ms);
      return () => clearTimeout(id);
    });
  const describeFailure = options.describeFailure;

  let phase: ConnectionPhase = "reconnecting";
  let failure: ConnectionFailure | null = null;
  let current: T | null = null;
  let online = true;
  let started = false;
  let stopped = false;
  let attempt = 0;
  // Physical connection attempt ticket, never the host's runtime generation UUID.
  let generation = 0;
  let cancelDelay: (() => void) | null = null;
  const listeners = new Set<
    (phase: ConnectionPhase, link: T | null, failure: ConnectionFailure | null) => void
  >();

  const notify = () => {
    for (const listener of listeners) listener(phase, current, failure);
  };

  const clearDelay = () => {
    cancelDelay?.();
    cancelDelay = null;
  };

  /** Latch a terminal refusal: no retry, no reconnect control, reload only. */
  const failTerminal = (next: ConnectionFailure) => {
    clearDelay();
    generation += 1;
    current?.close();
    current = null;
    failure = next;
    phase = "failed";
    notify();
  };

  const openNow = () => {
    const ticket = ++generation;
    phase = "reconnecting";
    notify();
    void options.open().then(
      (link) => {
        if (ticket !== generation || stopped) {
          link.close();
          return;
        }
        current = link;
        failure = null;
        phase = "connected";
        attempt = 0;
        notify();
        link.onLost((error) => {
          if (current !== link || ticket !== generation || stopped) return;
          const terminal = describeFailure?.(error);
          if (terminal !== undefined) {
            failTerminal(terminal);
            return;
          }
          current = null;
          link.close();
          scheduleRetry(false);
        });
      },
      (error: unknown) => {
        if (ticket !== generation || stopped) return;
        const terminal = describeFailure?.(error);
        if (terminal !== undefined) {
          failTerminal(terminal);
          return;
        }
        scheduleRetry(false);
      },
    );
  };

  const scheduleRetry = (immediate: boolean) => {
    clearDelay();
    if (stopped || phase === "failed") return;
    if (!online && !immediate) {
      phase = "disconnected";
      notify();
      return;
    }
    if (immediate) {
      attempt = 0;
      openNow();
      return;
    }
    attempt += 1;
    phase = "reconnecting";
    notify();
    const wait = backoffDelay(attempt, random, timing);
    cancelDelay = schedule(wait, () => {
      cancelDelay = null;
      if (stopped) return;
      if (!online) {
        phase = "disconnected";
        notify();
        return;
      }
      openNow();
    });
  };

  return {
    phase: () => phase,
    failure: () => failure,
    current: () => current,
    subscribe(listener) {
      listeners.add(listener);
      listener(phase, current, failure);
      return () => {
        listeners.delete(listener);
      };
    },
    setOnline(next) {
      if (online === next) return;
      online = next;
      if (stopped || !started || current !== null || phase === "failed") return;
      if (next) {
        attempt = 0;
        scheduleRetry(false);
        return;
      }
      clearDelay();
      generation += 1;
      phase = "disconnected";
      notify();
    },
    start() {
      if (started || stopped) return;
      started = true;
      if (!online) {
        phase = "disconnected";
        notify();
        return;
      }
      openNow();
    },
    reconnect() {
      if (stopped || !started || phase === "failed") return;
      clearDelay();
      generation += 1;
      current?.close();
      current = null;
      scheduleRetry(true);
    },
    close() {
      if (stopped) return;
      stopped = true;
      clearDelay();
      generation += 1;
      current?.close();
      current = null;
    },
  };
}
