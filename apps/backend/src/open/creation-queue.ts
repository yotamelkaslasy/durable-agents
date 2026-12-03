/**
 * The creation contexts the store consumes. The store mints each session's UUID in
 * the harness's `conversationCreated` hook, which runs inside the creating commit
 * before that commit reaches storage; the hook needs the workspace, so the host
 * queues one entry per ownerless top-level creation — the root at open, then each
 * serialized `createSession`.
 */
export interface PendingCreation {
  readonly cwd: string;
  consumed: boolean;
}

export class CreationQueue {
  readonly #pending: PendingCreation[] = [];

  /** Queue one creation context and return the handle its caller may withdraw. */
  queue(cwd: string): PendingCreation {
    const pending: PendingCreation = { cwd, consumed: false };
    this.#pending.push(pending);
    return pending;
  }

  /** The next ownerless top-level creation's context, in creation order. */
  take(): PendingCreation | undefined {
    return this.#pending.shift();
  }

  /** Withdraw a context whose creation failed before the hook consumed it. */
  withdraw(pending: PendingCreation): void {
    const index = this.#pending.indexOf(pending);
    if (index >= 0) this.#pending.splice(index, 1);
  }
}
