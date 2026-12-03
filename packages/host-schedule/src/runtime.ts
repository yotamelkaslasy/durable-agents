import type { ScheduleRuntimePort } from "./provider.js";
import { ScheduleOperationQueue } from "./operations.js";
import { resolveOccurrence } from "./timing.js";
import {
  MAX_TIMER_DELAY_MS,
  SCHEDULE_DELIVERY_FLOOR_MS,
  ScheduleError,
  type ScheduleAdmission,
  type ScheduleDelivery,
  type ScheduleTask,
} from "./types.js";
import { isoInstant } from "./zone.js";

/**
 * The runtime: one `setTimeout`, re-armed after every drive from the nearest due instant.
 *
 * There is no per-task timer and no polling loop. A drive reads the committed tasks, delivers
 * each due task once for the latest occurrence at or before now (latest-only catch-up), and
 * re-arms one unref'd timer for the nearest `max(nextScheduledAt, deliveryFloorEnd)`. The clock
 * and the timer are ports, so a suite drives time instead of awaiting an unref'd timer.
 *
 * Two rules keep reminders from stacking:
 *
 * - **Coalescing.** Before delivering, the runtime asks the target's inbox port whether an
 *   unconsumed delivery of this task is still queued; if one is, the occurrence is skipped and
 *   the record advances without a receipt.
 * - **The delivery floor.** Two deliveries of one task never land closer than
 *   `SCHEDULE_DELIVERY_FLOOR_MS`, measured from the last observed delivery instant, never an
 *   older scheduled occurrence.
 *
 * A failed drive is reported and retried after the floor; a task that stays due is never
 * abandoned, and a teardown waits for the delivery it accepted.
 */

/** The runtime's store seam: the committed tasks and the two writes a drive performs. */
export interface ScheduleRuntimeStore {
  /** The committed tasks, oldest first. */
  tasks(): readonly ScheduleTask[];
  recordDelivery(taskId: string, delivery: ScheduleDelivery, advance?: boolean): Promise<void>;
  advanceTask(taskId: string, occurrenceAt: string): Promise<void>;
  endTask(taskId: string): Promise<void>;
}

/**
 * A refusal that ends the task instead of retrying it: the target is archived or no longer
 * exists, so every later drive would refuse the same way.
 */
function isTerminalRefusal(error: unknown): boolean {
  return (
    error instanceof ScheduleError &&
    (error.code === "SCHEDULE_TARGET_ARCHIVED" ||
      error.code === "SCHEDULE_NOT_FOUND" ||
      error.code === "SCHEDULE_INVALID_TARGET")
  );
}

/** One delivery's acknowledgment, as the app's port reports it. */
export interface ScheduleDeliveryResult {
  readonly messageId: string;
  readonly sessionId: string;
  readonly admitted: ScheduleAdmission;
  readonly deliveredAt: string;
}

/**
 * The app's delivery port: the one place a scheduled prompt enters a session's inbox, plus the
 * inbox read the coalescing rule uses.
 */
export interface ScheduleDeliveryPort {
  /** Whether the target still holds an unconsumed delivery of this task. */
  hasUnconsumed(task: ScheduleTask): Promise<boolean>;
  /** Deliver one occurrence; the app owns the submission and the committed entry. */
  deliver(task: ScheduleTask, occurrenceAt: string): Promise<ScheduleDeliveryResult>;
}

/** One armed timer. Production returns a Node timer wrapper; a suite returns a double. */
export interface ScheduleTimer {
  /** Do not keep the process alive for this timer alone. */
  unref(): void;
  /** Cancel the timer. */
  cancel(): void;
}

/** The timer-arming port. */
export type ScheduleSetTimer = (run: () => void, delayMs: number) => ScheduleTimer;

/** The timer-clearing port. */
export type ScheduleClearTimer = (timer: ScheduleTimer) => void;

/** Everything the runtime is constructed with; the host supplies the production ports. */
export interface ScheduleRuntimeOptions {
  readonly store: ScheduleRuntimeStore;
  /** Shared host lane; store writes are explicit inner ports. */
  readonly operations?: ScheduleOperationQueue;
  readonly delivery: ScheduleDeliveryPort;
  /** The host clock; the tests inject one. */
  readonly now?: () => number;
  readonly setTimer?: ScheduleSetTimer;
  readonly clearTimer?: ScheduleClearTimer;
  /** The host's failure channel: a refused delivery is reported, never thrown into the host. */
  readonly report?: (error: unknown) => void;
}

function productionSetTimer(run: () => void, delayMs: number): ScheduleTimer {
  const handle = setTimeout(run, delayMs);
  return { unref: () => handle.unref(), cancel: () => clearTimeout(handle) };
}

function productionClearTimer(timer: ScheduleTimer): void {
  timer.cancel();
}

export class ScheduleRuntime implements ScheduleRuntimePort {
  readonly #store: ScheduleRuntimeStore;
  readonly #operations: ScheduleOperationQueue;
  readonly #delivery: ScheduleDeliveryPort;
  readonly #now: () => number;
  readonly #setTimer: ScheduleSetTimer;
  readonly #clearTimer: ScheduleClearTimer;
  readonly #report: ((error: unknown) => void) | undefined;
  #timer: ScheduleTimer | undefined;
  #requested = false;
  #running: Promise<void> | undefined;
  #stopping = false;
  #serial: Promise<unknown> = Promise.resolve();
  /** The retry instant of a task whose drive failed; the timer honours it like a due time. */
  readonly #retryAt = new Map<string, number>();

  constructor(options: ScheduleRuntimeOptions) {
    this.#store = options.store;
    this.#operations = options.operations ?? new ScheduleOperationQueue();
    this.#delivery = options.delivery;
    this.#now = options.now ?? (() => Date.now());
    this.#setTimer = options.setTimer ?? productionSetTimer;
    this.#clearTimer = options.clearTimer ?? productionClearTimer;
    this.#report = options.report;
  }

  /**
   * Ask for a drive. One drive runs at a time; a request that arrives during one collapses
   * into a single extra pass, and the armed timer is dropped so a stale wake-up cannot fire.
   */
  requestDrive(): void {
    if (this.#stopping) return;
    this.#requested = true;
    this.#disarm();
    if (this.#running !== undefined) return;
    const run = this.#enqueue(async () => {
      while (this.#requested && !this.#stopping) {
        this.#requested = false;
        await this.#drive();
      }
    });
    this.#running = run;
    void run
      .catch((error: unknown) => {
        this.#safeReport(error);
      })
      .finally(() => {
        this.#running = undefined;
        if (this.#requested && !this.#stopping) this.requestDrive();
      });
  }

  /**
   * Deliver the task's committed state now, without consuming its occurrence: a manual run is
   * an extra delivery, never a skipped one. The floor and an unconsumed inbox still refuse it.
   */
  async runNow(taskId: string): Promise<ScheduleTask> {
    return this.#enqueue(async () => {
      if (this.#stopping) {
        throw new ScheduleError("the schedule runtime is stopping", "SCHEDULE_INVALID_STATE");
      }
      const task = this.#store.tasks().find((candidate) => candidate.id === taskId);
      if (task === undefined) {
        throw new ScheduleError(
          `schedule task ${JSON.stringify(taskId)} was not found`,
          "SCHEDULE_NOT_FOUND",
        );
      }
      if (task.status !== "active")
        throw new ScheduleError(
          `schedule task ${JSON.stringify(taskId)} is ${task.status}`,
          "SCHEDULE_INVALID_STATE",
        );
      const now = this.#now();
      if (this.#floorEnd(task) > now) {
        throw new ScheduleError(
          "this task delivered less than a minute ago; wait for the delivery floor",
          "SCHEDULE_INVALID_STATE",
        );
      }
      if (await this.#delivery.hasUnconsumed(task)) {
        throw new ScheduleError(
          "the target still holds an unconsumed delivery of this task; wait for it to be read",
          "SCHEDULE_INVALID_STATE",
        );
      }
      const occurrenceAt = isoInstant(now);
      const result = await this.#delivery
        .deliver(task, occurrenceAt)
        .catch(async (error: unknown) => {
          if (isTerminalRefusal(error)) await this.#store.endTask(task.id);
          throw error;
        });
      await this.#store.recordDelivery(
        task.id,
        {
          occurrenceAt,
          deliveredAt: result.deliveredAt,
          messageId: result.messageId,
          sessionId: result.sessionId,
          admitted: result.admitted,
        },
        false,
      );
      if (!this.#stopping) this.#arm(this.#now());
      const delivered = this.#store.tasks().find((candidate) => candidate.id === taskId);
      if (delivered === undefined)
        throw new ScheduleError(
          `schedule task ${JSON.stringify(taskId)} disappeared during its delivery`,
          "SCHEDULE_NOT_FOUND",
        );
      return delivered;
    });
  }

  /** Wait until no drive or manual run is queued. The suite's deterministic join point. */
  async idle(): Promise<void> {
    for (;;) {
      const running = this.#running;
      if (running !== undefined) {
        await running.catch(() => undefined);
        continue;
      }
      await this.#serial.catch(() => undefined);
      if (this.#running === undefined) return;
    }
  }

  /** Stop the timer and settle the delivery the runtime already accepted. */
  async dispose(): Promise<void> {
    this.#stopping = true;
    this.#requested = false;
    this.#disarm();
    await this.#running?.catch(() => undefined);
    await this.#serial.catch(() => undefined);
  }

  async #drive(): Promise<void> {
    for (const task of this.#store.tasks()) {
      if (this.#stopping) break;
      if (task.status !== "active") {
        this.#retryAt.delete(task.id);
        continue;
      }
      const now = this.#now();
      if (
        (this.#retryAt.get(task.id) ?? Number.NEGATIVE_INFINITY) > now ||
        this.#floorEnd(task) > now
      )
        continue;
      try {
        const occurrence = resolveOccurrence(task.record, now);
        if (occurrence === undefined) continue;
        this.#retryAt.delete(task.id);
        if (await this.#delivery.hasUnconsumed(task)) {
          await this.#store.advanceTask(task.id, occurrence);
          continue;
        }
        const result = await this.#delivery.deliver(task, occurrence);
        await this.#store.recordDelivery(task.id, { occurrenceAt: occurrence, ...result });
      } catch (error: unknown) {
        this.#safeReport(error);
        if (isTerminalRefusal(error)) {
          try {
            await this.#store.endTask(task.id);
            continue;
          } catch (endError) {
            this.#safeReport(endError);
          }
        }
        this.#retryAt.set(task.id, this.#now() + SCHEDULE_DELIVERY_FLOOR_MS);
      }
    }
    if (!this.#stopping) this.#arm(this.#now());
  }

  /** Re-arm one timer from the nearest active task's next due instant. */
  #arm(now: number): void {
    this.#disarm();
    if (this.#stopping) return;
    let nearest: number | undefined;
    for (const task of this.#store.tasks()) {
      if (task.status !== "active") continue;
      const retry = this.#retryAt.get(task.id);
      const target = Math.max(
        retry ?? Number.NEGATIVE_INFINITY,
        Date.parse(task.record.scheduledAt),
        this.#floorEnd(task),
      );
      nearest = nearest === undefined ? target : Math.min(nearest, target);
    }
    if (nearest === undefined) return;
    const delay = Math.max(0, Math.min(nearest - now, MAX_TIMER_DELAY_MS));
    const timer = this.#setTimer(() => {
      this.#timer = undefined;
      this.requestDrive();
    }, delay);
    timer.unref();
    this.#timer = timer;
  }

  #disarm(): void {
    const timer = this.#timer;
    if (timer === undefined) return;
    this.#timer = undefined;
    this.#clearTimer(timer);
  }

  /**
   * The earliest next admission, measured from actual delivery/receipt observation. A late
   * delivery must not shorten the gap merely because its scheduled occurrence was old.
   */
  #floorEnd(task: ScheduleTask): number {
    const receipt = task.lastDelivery;
    if (receipt === undefined) return Number.NEGATIVE_INFINITY;
    return Date.parse(receipt.deliveredAt) + SCHEDULE_DELIVERY_FLOOR_MS;
  }

  #safeReport(error: unknown): void {
    try {
      this.#report?.(error);
    } catch {
      /* Reporting must not stop another task or disarm the timer. */
    }
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#operations.run(work);
    this.#serial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
