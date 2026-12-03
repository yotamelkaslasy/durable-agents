type FeedKind = "open" | "frame" | "refresh";
type FeedOutcome = "published" | "aborted" | "superseded";
export type FeedStage =
  | "bound-root"
  | "submission"
  | "remember"
  | "watch"
  | "active-context"
  | "observations"
  | "transcript"
  | "git-facts"
  | "git-refresh"
  | "status-repair"
  | "presenter";
export type FeedOperation =
  | "rememberGitFacts"
  | "rememberTitle"
  | "rememberCommands"
  | "rememberTodos"
  | "rememberPresented"
  | "rememberStatus"
  | "rememberPermission"
  | "rememberPlanMode"
  | "rememberGoal"
  | "rememberPlanReview"
  | "rememberMessageTimes"
  | "rememberTurnTimes"
  | "rememberRequestTimings"
  | "rememberRequestOptions"
  | "rememberRequestRetries";
type FeedInvalidReason =
  | "overflow"
  | "active-at-seal"
  | "late-start"
  | "late-finish"
  | "invalid-duration";

interface FeedMetadata {
  readonly highestEntryId: number | null;
  readonly entries: number | null;
  readonly windowTurns: number | null;
}
interface FeedMeasurement extends FeedMetadata {
  readonly attemptId: number;
  readonly kind: FeedKind;
  readonly sessionId: string;
  readonly startedMs: number;
  readonly endedMs: number;
  readonly readyMs: number | null;
  readonly elapsedMs: number | null;
  readonly unattributedMs: number | null;
  readonly outcome: FeedOutcome;
  readonly stages: Readonly<Partial<Record<FeedStage, number>>>;
  readonly failedStage: FeedStage | null;
  readonly failedOperation: FeedOperation | null;
  readonly rememberCompleted: number;
}
export interface FeedAttempt {
  stage<T>(name: FeedStage, run: () => Promise<T>): Promise<T>;
  stageSync<T>(name: FeedStage, run: () => T): T;
  operation<T>(name: FeedOperation, run: () => Promise<T>): Promise<T>;
  finish(outcome: FeedOutcome, metadata: FeedMetadata): void;
}
export interface FeedMeasurementSnapshot {
  readonly records: readonly FeedMeasurement[];
  readonly started: number;
  readonly finished: number;
  readonly active: number;
  readonly maxActive: number;
  readonly unrecorded: number;
  readonly overflow: boolean;
  readonly sealed: boolean;
  readonly invalidReasons: readonly FeedInvalidReason[];
}
export interface FeedMeasurements {
  start(kind: FeedKind, sessionId: string): FeedAttempt | undefined;
  snapshot(): FeedMeasurementSnapshot;
  seal(): FeedMeasurementSnapshot;
}

/** Caller-owned bounded memory only: no files, timers, disposers or host-close work. */
export function createFeedMeasurements({
  limit = 4096,
  clock = () => performance.now(),
}: { limit?: number; clock?: () => number } = {}): FeedMeasurements {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError("feedMeasurements.limit must be a nonnegative safe integer");
  }
  const records: FeedMeasurement[] = [];
  const invalidReasons = new Set<FeedInvalidReason>();
  let started = 0;
  let finished = 0;
  let maxActive = 0;
  let unrecorded = 0;
  let sealed = false;
  function duration(value: number): number {
    if (!Number.isFinite(value) || value < -0.001) invalidReasons.add("invalid-duration");
    return value;
  }
  const snapshot = (): FeedMeasurementSnapshot => ({
    records: records.map((record) => ({ ...record, stages: { ...record.stages } })),
    started,
    finished,
    active: started - finished,
    maxActive,
    unrecorded,
    overflow: invalidReasons.has("overflow"),
    sealed,
    invalidReasons: [...invalidReasons],
  });
  return {
    start(kind, sessionId) {
      if (sealed) {
        invalidReasons.add("late-start");
        unrecorded += 1;
        return undefined;
      }
      if (started >= limit) {
        invalidReasons.add("overflow");
        unrecorded += 1;
        return undefined;
      }
      const attemptId = ++started;
      maxActive = Math.max(maxActive, started - finished);
      const startedMs = clock();
      let readyMs: number | null = null;
      let terminal = false;
      let failedStage: FeedStage | null = null;
      let failedOperation: FeedOperation | null = null;
      let rememberCompleted = 0;
      const stages: Partial<Record<FeedStage, number>> = {};
      const completeStage = (name: FeedStage, start: number, end: number): void => {
        if (sealed) invalidReasons.add("late-finish");
        stages[name] = (stages[name] ?? 0) + duration(end - start);
      };
      return {
        async stage(name, run) {
          const start = clock();
          try {
            return await run();
          } catch (error) {
            failedStage = name;
            throw error;
          } finally {
            completeStage(name, start, clock());
          }
        },
        stageSync(name, run) {
          const start = clock();
          try {
            const result = run();
            const end = clock();
            if (name === "presenter") readyMs = end;
            completeStage(name, start, end);
            return result;
          } catch (error) {
            failedStage = name;
            completeStage(name, start, clock());
            throw error;
          }
        },
        async operation(name, run) {
          try {
            const result = await run();
            rememberCompleted += 1;
            return result;
          } catch (error) {
            failedOperation = name;
            throw error;
          } finally {
            if (sealed) invalidReasons.add("late-finish");
          }
        },
        finish(outcome, metadata) {
          if (terminal) return;
          terminal = true;
          if (sealed) invalidReasons.add("late-finish");
          const endedMs = clock();
          duration(endedMs - startedMs);
          const elapsedMs = readyMs === null ? null : duration(readyMs - startedMs);
          const unattributedMs =
            elapsedMs === null
              ? null
              : duration(elapsedMs - Object.values(stages).reduce((sum, value) => sum + value, 0));
          finished += 1;
          records.push({
            attemptId,
            kind,
            sessionId,
            startedMs,
            endedMs,
            readyMs,
            elapsedMs,
            unattributedMs,
            outcome,
            stages: { ...stages },
            failedStage,
            failedOperation,
            rememberCompleted,
            ...metadata,
          });
        },
      };
    },
    snapshot,
    seal() {
      if (!sealed) {
        sealed = true;
        if (started !== finished) invalidReasons.add("active-at-seal");
      }
      return snapshot();
    },
  };
}
