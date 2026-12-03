/** One host operation lane. Cancellation withdraws waiting work, never an accepted commit. */
export class ScheduleOperationQueue {
  #tail: Promise<void> = Promise.resolve();

  run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted === true) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      let cancelled = false;
      const abort = () => {
        cancelled = true;
        reject(signal?.reason);
      };
      signal?.addEventListener("abort", abort, { once: true });
      const queued = this.#tail.then(async () => {
        signal?.removeEventListener("abort", abort);
        if (cancelled || signal?.aborted === true) {
          reject(signal?.reason);
          return;
        }
        try {
          resolve(await work());
        } catch (error) {
          reject(error);
        }
      });
      this.#tail = queued.then(
        () => undefined,
        () => undefined,
      );
    });
  }

  /** Includes accepted callbacks even when a waiting caller already cancelled. */
  async drain(): Promise<void> {
    for (;;) {
      const tail = this.#tail;
      await tail;
      if (tail === this.#tail) return;
    }
  }
}
