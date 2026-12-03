import { copyJson, type JsonValue } from "@earendil-works/chord/json";
import { diffRevisions } from "@earendil-works/chord/delta";
import type { FollowAttach } from "@earendil-works/chord";
import type { SessionView } from "@durable-agents/contracts";
import { invalidSessionError } from "./errors.js";
import type { GatewayHost } from "./port.js";

/**
 * One followed source: the initial value, then a re-read whenever the host says the facts
 * may have changed. There is no polling timer: every session-list change either writes the
 * state in the method that caused it or raises `watchSessionsChanged` (the host re-publishes
 * after a generated title), so a hint is the only read trigger after the initial one.
 *
 * The watcher is registered before the opening read, so a mutation between the read and the
 * watch is not lost: a hint raised while opening is in flight forces exactly one more read,
 * and `openFeed` resolves only after that follow-up completes. Reads are serialized — at
 * most one is in flight — and hints raised during a read coalesce into one follow-up read
 * after it completes, so an older completion can never publish after a newer one. `stop()`
 * releases the watcher, clears the listeners, and suppresses every completion still in
 * flight. A failed opening read rejects here and releases the watcher. A failed re-read is
 * reported once and the last value stays on the wire: a storage error ends the harness, so
 * retrying would only repeat the same failure; the next successful read re-arms reporting.
 */
export async function openFeed<T>(
  label: string,
  read: () => Promise<T>,
  watch: (changed: () => void) => (() => void) | Promise<() => void>,
): Promise<Feed<T>> {
  const listeners = new Set<(value: T) => void>();
  let latest!: T;
  let stopped = false;
  let opening = true;
  let failureReported = false;
  let rerun = false;
  let inFlight: Promise<void> | undefined;
  const emit = (value: T) => {
    latest = value;
    for (const subscriber of listeners) subscriber(value);
  };
  const pump = async (): Promise<void> => {
    do {
      rerun = false;
      let value: T;
      try {
        value = await read();
      } catch (error: unknown) {
        if (stopped) return;
        // Only the opening read rejects the caller; later failures keep the last value.
        if (opening) {
          opening = false;
          throw error;
        }
        if (!failureReported) {
          failureReported = true;
          console.error(`[durable-agents] ${label} read failed; keeping the last value`, error);
        }
        continue;
      }
      opening = false;
      if (stopped) return;
      failureReported = false;
      emit(value);
    } while (rerun && !stopped);
  };
  const start = (): Promise<void> => {
    if (inFlight !== undefined) return inFlight;
    const running = pump();
    inFlight = running;
    // A hint can land between the pump's last check and this reaction; restart then, so a
    // completed pump never leaves a coalesced hint unserved.
    void running.then(
      () => {
        if (inFlight !== running) return;
        inFlight = undefined;
        if (rerun && !stopped) void start();
      },
      () => {
        if (inFlight === running) inFlight = undefined;
      },
    );
    return running;
  };
  const refresh = () => {
    if (stopped) return;
    rerun = true;
    void start();
  };
  // Acquisition may itself cross the controller's registered invocation boundary. If the
  // generation closes while it is pending, release the late watcher instead of publishing it.
  const registration = watch(refresh);
  const release = registration instanceof Promise ? await registration : registration;
  if (stopped) release();
  try {
    // The watch is live before the opening read: awaiting the whole pump drains a hint
    // raised during opening into a follow-up read before the caller receives the feed.
    await (inFlight ?? start());
  } catch (error: unknown) {
    stopped = true;
    listeners.clear();
    release();
    throw error;
  }
  return {
    subscribe(subscriber) {
      if (stopped) return () => {};
      listeners.add(subscriber);
      subscriber(latest);
      return () => listeners.delete(subscriber);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      release();
      listeners.clear();
      rerun = false;
    },
  };
}

/** One session's presented view: the current frame, then each committed update. */
export async function openViewFeed(runtime: GatewayHost, id: string): Promise<Feed<SessionView>> {
  const listeners = new Set<(view: SessionView) => void>();
  let latest: SessionView | undefined;
  let stopWatch = () => {};
  let stopped = false;
  try {
    stopWatch = await runtime.watchSession(id, (view) => {
      latest = view;
      for (const subscriber of listeners) subscriber(view);
    });
  } catch (error) {
    invalidSessionError(error);
  }
  return {
    subscribe(subscriber) {
      listeners.add(subscriber);
      if (latest !== undefined) subscriber(latest);
      return () => listeners.delete(subscriber);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      stopWatch();
      listeners.clear();
    },
  };
}

export interface Feed<T> {
  subscribe(listener: (value: T) => void): () => void;
  stop(): void;
}

/**
 * Adapt an external feed to Chord v2's `self.follow`: the initial value and a detach, then
 * one call per change carrying the delta ops since the previous value. Chord owns the
 * watchability; this module owns the external subscription.
 *
 * `copy` rebuilds the value at the seam so the wire never aliases a host object, and every
 * frame's JSON copy is taken once here: the ops are diffed on that owned copy while the
 * followed value stays the typed view the factory passes on. A root replacement is the
 * fallback the delta tracker produces when nothing narrower survives; Chord applies either
 * form identically.
 */
export function followFeed<R, T>(options: {
  readonly label: string;
  readonly open: () => Promise<Feed<R>>;
  readonly copy: (value: R) => T;
  /** Seal invalidates the Chord attempt, rather than retaining a stale live value. */
  readonly onFailure?: (fail: (error: Error) => void) => (disposeError?: unknown) => void;
}): FollowAttach<T> {
  return async (observer, ctx) => {
    let feed: Feed<R> | undefined;
    let detach = () => {};
    let stopped = false;
    let opening = true;
    let failure: Error | undefined;
    let disposalError: unknown;
    let releaseFailure: ((error?: unknown) => void) | undefined;
    // Register before opening the external watcher. A seal during an awaited open retains
    // this attachment in the drain until that opening attempt settles and is disposed.
    const stop = () => {
      if (stopped) return;
      stopped = true;
      try {
        detach();
      } catch (error) {
        disposalError ??= error;
      }
      try {
        feed?.stop();
      } catch (error) {
        disposalError ??= error;
      }
      if (!opening) releaseFailure?.(disposalError);
    };
    releaseFailure = options.onFailure?.((error) => {
      if (stopped) return;
      failure = error;
      try {
        observer.end({ kind: "failed", error });
      } catch (endError) {
        disposalError ??= endError;
      } finally {
        stop();
      }
    });
    try {
      if (stopped) throw failure ?? new Error(`${options.label} stopped before opening`);
      const opened = await options.open();
      feed = opened;
      if (stopped) {
        // The source completed after invalidation: dispose it without publishing a value.
        try {
          opened.stop();
        } catch (error) {
          disposalError ??= error;
          throw error;
        }
        throw failure ?? new Error(`${options.label} stopped during opening`);
      }
      let first: T | undefined;
      let previous: JsonValue | undefined;
      detach = opened.subscribe((value) => {
        if (stopped) return;
        const next = options.copy(value);
        const json = copyJson(next, { omitUndefinedProperties: true });
        const openingValue = previous === undefined;
        const ops = previous === undefined ? [] : diffRevisions(previous, json);
        previous = json;
        if (openingValue) {
          first = next;
          return;
        }
        observer.advance({ kind: "value", value: next, ops, retired: false }, ctx);
      });
      if (first === undefined) throw new Error(`${options.label} feed produced no opening value`);
      opening = false;
      if (stopped) {
        releaseFailure?.(disposalError);
        throw failure ?? new Error(`${options.label} stopped during opening`);
      }
      return { value: first, detach: stop };
    } catch (error) {
      opening = false;
      if (stopped) releaseFailure?.(disposalError);
      else stop();
      throw error;
    }
  };
}
