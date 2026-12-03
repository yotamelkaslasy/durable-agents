/**
 * The coalescing window applied to job-driven session re-presents, in milliseconds.
 *
 * Upstream's browser roster is its own stream, and that stream waits `observeFlushMs` after a
 * lifecycle wake before reading the whole visible set (`packages/api/job-controller/src/rows.ts:36-49`,
 * default 100 ms at `packages/api/job-controller/src/index.ts:28-29`). A burst
 * of register/promote/settle commits therefore lands as one whole-set frame.
 *
 * This host's roster rides the watched session view instead of a dedicated stream, so the
 * equivalent is at most one re-present per session per window. The window is frame-rate
 * coalescing only: the projection paints background/promoted rows, so a foreground command
 * never flashes the header control, and a background job's row is not held back until it is
 * 100 ms old.
 */
export const DEFAULT_ROSTER_REFRESH_WINDOW_MS = 100;

/** Coalesces one session's refresh requests into one refresh after the window. */
interface RefreshCoalescer {
  /**
   * Request one re-present of `sessionId`. Only the first request in a window arms the
   * timer; later requests ride it. A request made after the timer fired starts a new window.
   */
  schedule(sessionId: string): void;
  /**
   * Drop every pending refresh without running it. Host close calls this: a pending
   * re-present is cosmetic, and a closing host must not present again.
   */
  dispose(): void;
}

interface RefreshCoalescerOptions {
  /** The re-present path, called at most once per session per window. */
  readonly refresh: (sessionId: string) => void;
  /** The window; defaults to upstream's 100 ms roster flush. */
  readonly windowMs?: number;
}

/**
 * Create the host's job-roster refresh coalescer: one timer per session, unref'd so a
 * pending cosmetic refresh never holds the process open, and contained so a throwing
 * presenter cannot escape the timer.
 * @param options - the re-present path and the window.
 * @returns the coalescer; its `dispose` cancels every pending window.
 */
export function createRefreshCoalescer(options: RefreshCoalescerOptions): RefreshCoalescer {
  const windowMs = options.windowMs ?? DEFAULT_ROSTER_REFRESH_WINDOW_MS;
  const pending = new Map<string, NodeJS.Timeout>();
  const schedule = (sessionId: string): void => {
    // The window already covers this session: the pending refresh reads the registry at
    // fire time, so it states whatever the roster holds then.
    if (pending.has(sessionId)) return;
    const timer = setTimeout(() => {
      pending.delete(sessionId);
      try {
        options.refresh(sessionId);
      } catch {
        // Presentation is best-effort: a failed re-present leaves the previous frame in
        // place, and the next lifecycle change asks again.
      }
    }, windowMs);
    timer.unref();
    pending.set(sessionId, timer);
  };
  const dispose = (): void => {
    for (const timer of pending.values()) clearTimeout(timer);
    pending.clear();
  };
  return { schedule, dispose };
}
