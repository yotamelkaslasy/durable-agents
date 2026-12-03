import { randomUUID } from "node:crypto";
import { ScheduleOperationQueue } from "./operations.js";

import type {
  ScheduleTaskView,
  ScheduleCreateInput,
  ScheduleCreationLookupInput,
  ScheduleCreationResult,
  ScheduleCreationLookupResult,
} from "@durable-agents/contracts";
import { creationFingerprint } from "./creation-identity.js";
import type { Session } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

import {
  addTask,
  addCreationTask,
  advanceTask as advanceDocumentTask,
  assertScheduleDocument,
  decodeScheduleDocument,
  editTask,
  endTask as endDocumentTask,
  pruneSession as pruneDocument,
  recordDelivery as recordDocumentDelivery,
  removeTask,
  SCHEDULE_DOC_KIND,
  ScheduleDoc,
  ScheduleCorruptionError,
  type PruneMode,
  type ScheduleDocument,
} from "./store.js";
import { nextOccurrence, recordOf, timingOf, validateTiming } from "./timing.js";
import {
  ScheduleError,
  SCHEDULE_TITLE_MAX,
  SCHEDULE_PROMPT_MAX,
  type ScheduleCreateRequest,
  type ScheduleDelivery,
  type ScheduleEditRequest,
  type ScheduleRecord,
  type ScheduleStatus,
  type ScheduleTarget,
  type ScheduleTask,
  type ScheduleTransition,
} from "./types.js";

/**
 * The schedule service: the `da.schedule` document over the host's harness, one
 * read-modify-write commit per mutation, and the runtime handle the host's composition root
 * attaches.
 *
 * Reads never create the document (`snapshot` is non-creating). Every accepted mutation is one
 * whole-document commit, so no partially written task is ever visible. Mutations are serialized
 * because two edits to one task must not interleave their read-modify-writes.
 */

/** The invocation context pi-durable's document methods take. */
export type ScheduleContext = Parameters<ExecutionEnv["exists"]>[1];

/** The harness surface the store writes through: a session-scoped document routes to the root. */
export type ScheduleSource = Session;

/** What the provider is constructed with before the harness exists. */
export interface ScheduleProviderOptions {
  /** The host clock; the tests inject one. */
  readonly now?: () => number;
  /** Shared with runtime delivery and Workspace lifecycle operations. */
  readonly operations?: ScheduleOperationQueue;
  /** The host's failure channel. Reporting must never undo a committed mutation. */
  readonly report?: (error: unknown) => void;
}

/**
 * The runtime seam the provider owns. Production attaches `ScheduleRuntime`; a suite attaches
 * a double. `runNow` delivers the committed occurrence without consuming it.
 */
export interface ScheduleRuntimePort {
  requestDrive(): void;
  runNow(taskId: string): Promise<ScheduleTask | void>;
  dispose(): Promise<void>;
}

/** The capability interface the tools, the wire binder and the archive path call. */
export interface ScheduleService {
  /** Binds the opened harness; the host composes the provider before the harness exists. */
  bind(harness: ScheduleSource, context: ScheduleContext): void;
  open(): Promise<void>;
  list(): ScheduleTaskView[];
  view(id: string): ScheduleTaskView;
  create(request: ScheduleCreateRequest, signal?: AbortSignal): Promise<ScheduleTaskView>;
  createIdempotent(
    input: ScheduleCreateInput,
    signal?: AbortSignal,
  ): Promise<ScheduleCreationResult>;
  lookupCreation(
    input: ScheduleCreationLookupInput,
    signal?: AbortSignal,
  ): Promise<ScheduleCreationLookupResult>;
  edit(id: string, request: ScheduleEditRequest, signal?: AbortSignal): Promise<ScheduleTaskView>;
  remove(id: string): Promise<void>;
  runNow(id: string): Promise<ScheduleTaskView>;
  /** Ends (or removes) the tasks targeting one archived or deleted session. */
  pruneSession(sessionId: string, mode?: PruneMode): Promise<void>;
  /** A hint that the schedule document may have changed; not a state read. */
  subscribe(listener: () => void): () => void;
  /** The committed tasks, oldest first; the runtime reads them to plan its timer. */
  tasks(): readonly ScheduleTask[];
  /** One task by id; the runtime reads it before a delivery. */
  task(id: string): ScheduleTask | undefined;
  /** Records one delivery receipt, advancing the record unless the run was manual. */
  recordDelivery(taskId: string, delivery: ScheduleDelivery, advance?: boolean): Promise<void>;
  /** Advances the committed occurrence without a receipt: the coalescing skip's one write. */
  advanceTask(taskId: string, occurrenceAt: string): Promise<void>;
  /** Ends a task whose target is gone; the runtime calls it on a terminal refusal. */
  endTask(taskId: string): Promise<void>;
  attachRuntime(runtime: ScheduleRuntimePort): void;
  drive(): void;
  dispose(): Promise<void>;
}

/** Inner writes: callers already hold `operations`; these never re-enter that lane. */
export interface ScheduleInOperation {
  hasPersistentState(): boolean;
  tasks(): readonly ScheduleTask[];
  recordDelivery(taskId: string, delivery: ScheduleDelivery, advance?: boolean): Promise<void>;
  advanceTask(taskId: string, occurrenceAt: string): Promise<void>;
  endTask(taskId: string): Promise<void>;
  pruneSession(sessionId: string, mode?: PruneMode): Promise<void>;
  reserveSession(taskId: string, sessionId: string): Promise<void>;
}

/** One mutation's answer: the next document and the value the caller receives. */
interface Mutation<R> {
  readonly state: ScheduleDocument;
  readonly result: R;
}

export class ScheduleProvider implements ScheduleService {
  #harness: ScheduleSource | undefined;
  #context: ScheduleContext | undefined;
  readonly #now: () => number;
  readonly #report: ((error: unknown) => void) | undefined;
  #runtime: ScheduleRuntimePort | undefined;
  #state: ScheduleDocument | undefined;
  #opened = false;
  #closing = false;
  readonly operations: ScheduleOperationQueue;
  #validateTarget: ((target: ScheduleTarget) => Promise<void>) | undefined;
  readonly inOperation: ScheduleInOperation = {
    hasPersistentState: () => {
      const state = this.#requireOpen();
      return state.tasks.length > 0 || state.creations.length > 0;
    },
    tasks: () => this.tasks(),
    recordDelivery: (id, delivery, advance) => this.#recordDelivery(id, delivery, advance),
    advanceTask: (id, at) => this.#advanceTask(id, at),
    endTask: (id) => this.#endTask(id),
    pruneSession: (id, mode) => this.#pruneSession(id, mode),
    reserveSession: (id, sessionId) => this.#reserveSession(id, sessionId),
  };
  #queue: Promise<unknown> = Promise.resolve();
  /** The page's change hint: every committed document write notifies once. */
  readonly #listeners = new Set<() => void>();

  constructor(options: ScheduleProviderOptions = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#report = options.report;
    this.operations = options.operations ?? new ScheduleOperationQueue();
  }

  /** Bound before resume, over the host's durable identity and Workspace registry. */
  setTargetValidator(validate: (target: ScheduleTarget) => Promise<void>): void {
    this.#validateTarget = validate;
  }

  #safeReport(error: unknown): void {
    try {
      this.#report?.(error);
    } catch {
      /* A reporter cannot undo a committed fact. */
    }
  }

  #operate<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.#closing)
      return Promise.reject(
        new ScheduleError("the schedule provider is closing", "SCHEDULE_INVALID_STATE"),
      );
    const run = async () => {
      if (this.#closing)
        throw new ScheduleError("the schedule provider is closing", "SCHEDULE_INVALID_STATE");
      return work();
    };
    return this.operations.run(run, signal);
  }

  /** Bind the opened harness. The provider is composed before the harness exists, like the goal provider. */
  bind(harness: ScheduleSource, context: ScheduleContext): void {
    this.#harness = harness;
    this.#context = context;
  }

  #source(): ScheduleSource {
    if (this.#harness === undefined) {
      throw new ScheduleError(
        "the schedule provider is not bound to a harness",
        "SCHEDULE_INVALID_STATE",
      );
    }
    return this.#harness;
  }

  #sourceContext(): ScheduleContext {
    if (this.#context === undefined) {
      throw new ScheduleError(
        "the schedule provider is not bound to a harness context",
        "SCHEDULE_INVALID_STATE",
      );
    }
    return this.#context;
  }

  /** Read without creating; corrupt persisted state refuses host open before resume. */
  async open(): Promise<void> {
    return this.#enqueue(async () => {
      const stored: unknown = await this.#source().snapshot(ScheduleDoc, this.#sourceContext());
      const decoded = decodeScheduleDocument(stored);
      if (decoded.problem !== undefined) {
        throw new ScheduleCorruptionError(decoded.problem);
      }
      const state = { tasks: decoded.tasks, creations: decoded.creations };
      assertScheduleDocument(state);
      this.#state = state;
      this.#opened = true;
    });
  }

  attachRuntime(runtime: ScheduleRuntimePort): void {
    this.#runtime = runtime;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Tells every listener a write landed. A throwing listener is reported, never fatal. */
  #notify(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error: unknown) {
        this.#safeReport(error);
      }
    }
  }

  list(): ScheduleTaskView[] {
    return this.#requireOpen().tasks.map((task) => this.viewOf(task));
  }

  view(id: string): ScheduleTaskView {
    const task = this.#requireOpen().tasks.find((candidate) => candidate.id === id);
    if (task === undefined) throw notFound(id);
    return this.viewOf(task);
  }

  tasks(): readonly ScheduleTask[] {
    return this.#requireOpen().tasks.map(cloneTask);
  }

  task(id: string): ScheduleTask | undefined {
    const found = this.#requireOpen().tasks.find((candidate) => candidate.id === id);
    return found === undefined ? undefined : cloneTask(found);
  }

  create(request: ScheduleCreateRequest, signal?: AbortSignal): Promise<ScheduleTaskView> {
    return this.#operate(() => this.#create(request), signal);
  }

  lookupCreation(
    input: ScheduleCreationLookupInput,
    signal?: AbortSignal,
  ): Promise<ScheduleCreationLookupResult> {
    return this.#operate(async () => this.#lookupCreation(input.requestId), signal);
  }

  #lookupCreation(requestId: string): ScheduleCreationLookupResult {
    const identity = this.#requireOpen().creations.find((entry) => entry.requestId === requestId);
    if (identity === undefined) return { kind: "not_found", requestId };
    const task = this.task(identity.taskId);
    return task === undefined
      ? { kind: "deleted", requestId, taskId: identity.taskId }
      : { kind: "found", requestId, taskId: identity.taskId, task: this.viewOf(task) };
  }

  createIdempotent(
    input: ScheduleCreateInput,
    signal?: AbortSignal,
  ): Promise<ScheduleCreationResult> {
    return this.#operate(async () => {
      const payloadHash = creationFingerprint(input);
      const identity = this.#requireOpen().creations.find(
        (entry) => entry.requestId === input.requestId,
      );
      if (identity !== undefined) {
        if (identity.payloadHash !== payloadHash)
          throw new ScheduleError(
            "schedule requestId " +
              input.requestId +
              " was already accepted with different creation fields",
            "SCHEDULE_CREATION_CONFLICT",
          );
        const result = this.#lookupCreation(input.requestId);
        if (result.kind === "not_found") throw new Error("accepted schedule identity disappeared");
        return result;
      }
      const task = await this.#create(input, { requestId: input.requestId, payloadHash });
      return { kind: "found", requestId: input.requestId, taskId: task.id, task };
    }, signal);
  }

  async #create(
    request: ScheduleCreateRequest,
    creation?: { requestId: string; payloadHash: string },
  ): Promise<ScheduleTaskView> {
    await this.#validateTarget?.(request.target);
    const now = this.#now();
    const record = recordOf(
      requireText(request.title, "title", SCHEDULE_TITLE_MAX),
      requireText(request.prompt, "prompt", SCHEDULE_PROMPT_MAX),
      validateTiming(request.timing, now),
    );
    const task: ScheduleTask = {
      id: randomUUID(),
      record,
      target: requireTarget(cloneTarget(request.target)),
      status: "active",
      deliveries: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.#mutate((state) => ({
      state:
        creation === undefined
          ? addTask(state, task)
          : addCreationTask(state, task, { ...creation, taskId: task.id }),
      result: undefined,
    }));
    this.#rearm();
    return this.view(task.id);
  }

  edit(id: string, request: ScheduleEditRequest, signal?: AbortSignal): Promise<ScheduleTaskView> {
    return this.#operate(() => this.#edit(id, request), signal);
  }

  async #edit(id: string, request: ScheduleEditRequest): Promise<ScheduleTaskView> {
    const existing = this.task(id);
    if (existing === undefined) throw notFound(id);
    if (request.transition === "resume" || request.timing !== undefined)
      await this.#validateTarget?.(existing.target);
    const now = this.#now();
    let view: ScheduleTaskView | undefined;
    await this.#mutate((state) => {
      const current = state.tasks.find((task) => task.id === id);
      if (current === undefined) throw notFound(id);
      const next = this.#edited(current, request, now);
      view = this.viewOf(next);
      if (next === current) return { state, result: undefined };
      return { state: editTask(state, next), result: undefined };
    });
    if (view === undefined) throw notFound(id);
    this.#rearm();
    return view;
  }

  remove(id: string): Promise<void> {
    return this.#operate(() => this.#remove(id));
  }

  async #remove(id: string): Promise<void> {
    await this.#mutate((state) => {
      if (!state.tasks.some((task) => task.id === id)) throw notFound(id);
      return { state: removeTask(state, id), result: undefined };
    });
    this.#rearm();
  }

  async runNow(id: string): Promise<ScheduleTaskView> {
    const task = this.task(id);
    if (task === undefined) throw notFound(id);
    if (task.status !== "active") {
      throw new ScheduleError(
        `schedule task ${JSON.stringify(id)} is ${task.status}; only an active task can run now`,
        "SCHEDULE_INVALID_STATE",
      );
    }
    if (this.#runtime === undefined) {
      throw new ScheduleError(
        "the schedule provider has no runtime attached",
        "SCHEDULE_INVALID_STATE",
      );
    }
    const delivered = await this.#runtime.runNow(id);
    return delivered === undefined ? this.view(id) : this.viewOf(delivered);
  }

  pruneSession(sessionId: string, mode: PruneMode = "archive"): Promise<void> {
    return this.#operate(() => this.#pruneSession(sessionId, mode));
  }

  async #pruneSession(sessionId: string, mode: PruneMode = "archive"): Promise<void> {
    await this.#mutate((state) => ({
      state: pruneDocument(state, sessionId, mode),
      result: undefined,
    }));
    this.#rearm();
  }

  recordDelivery(taskId: string, delivery: ScheduleDelivery, advance = true): Promise<void> {
    return this.#operate(() => this.#recordDelivery(taskId, delivery, advance));
  }

  async #recordDelivery(taskId: string, delivery: ScheduleDelivery, advance = true): Promise<void> {
    await this.#mutate((state) => ({
      state: recordDocumentDelivery(state, taskId, delivery, advance),
      result: undefined,
    }));
  }

  advanceTask(taskId: string, occurrenceAt: string): Promise<void> {
    return this.#operate(() => this.#advanceTask(taskId, occurrenceAt));
  }

  async #advanceTask(taskId: string, occurrenceAt: string): Promise<void> {
    await this.#mutate((state) => ({
      state: advanceDocumentTask(state, taskId, occurrenceAt),
      result: undefined,
    }));
  }

  endTask(taskId: string): Promise<void> {
    return this.#operate(() => this.#endTask(taskId));
  }

  async #endTask(taskId: string): Promise<void> {
    await this.#mutate((state) => ({ state: endDocumentTask(state, taskId), result: undefined }));
  }

  async #reserveSession(taskId: string, sessionId: string): Promise<void> {
    await this.#mutate((state) => {
      const task = state.tasks.find((entry) => entry.id === taskId);
      if (task === undefined) throw notFound(taskId);
      if (task.target.kind !== "new_once" || task.target.sessionId !== undefined)
        return { state, result: undefined };
      return {
        state: editTask(state, {
          ...task,
          target: { ...task.target, sessionId },
          updatedAt: Math.max(this.#now(), task.updatedAt + 1),
        }),
        result: undefined,
      };
    });
  }

  drive(): void {
    if (!this.#closing) this.#runtime?.requestDrive();
  }

  /** A management mutation changes what is due: re-arm one timer from the new document. */
  #rearm(): void {
    this.#runtime?.requestDrive();
  }

  async dispose(): Promise<void> {
    this.#closing = true;
    await this.#runtime?.dispose();
    await this.operations.drain();
    await this.#queue;
    this.#listeners.clear();
  }

  /** The view one task projects to the page. */
  viewOf(task: ScheduleTask): ScheduleTaskView {
    const record = cloneRecord(task.record);
    return {
      id: task.id,
      title: record.title,
      prompt: record.prompt,
      record: timingOf(record),
      target: cloneTarget(task.target),
      status: task.status,
      ...(task.status === "active" ? { nextScheduledAt: record.scheduledAt } : {}),
      ...(task.lastDelivery === undefined ? {} : { lastDelivery: { ...task.lastDelivery } }),
      deliveries: task.deliveries.map((delivery) => ({ ...delivery })),
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }

  /** One edit's next task; identity when the request changes nothing. */
  #edited(current: ScheduleTask, request: ScheduleEditRequest, now: number): ScheduleTask {
    let record: ScheduleRecord = current.record;
    let status: ScheduleStatus = current.status;
    let changed = false;
    if (request.title !== undefined) {
      record = { ...record, title: requireText(request.title, "title", SCHEDULE_TITLE_MAX) };
      changed = true;
    }
    if (request.prompt !== undefined) {
      record = { ...record, prompt: requireText(request.prompt, "prompt", SCHEDULE_PROMPT_MAX) };
      changed = true;
    }
    if (request.timing !== undefined) {
      record = recordOf(record.title, record.prompt, validateTiming(request.timing, now));
      status = "active";
      changed = true;
    }
    if (request.transition !== undefined) {
      status = this.#transition(current, status, request.transition);
      changed = true;
    }
    if (!changed) return current;
    const task: ScheduleTask = {
      ...current,
      record,
      status,
      updatedAt: Math.max(now, current.updatedAt + 1),
    };
    // A resumed one-shot whose only occurrence already passed has nothing left to fire.
    if (request.transition === "resume" && status === "active") {
      const rearmed = rearm(record, now);
      if (rearmed === undefined) return { ...task, status: "ended" };
      if (rearmed !== record) return { ...task, record: rearmed };
    }
    return task;
  }

  #transition(
    current: ScheduleTask,
    status: ScheduleStatus,
    transition: ScheduleTransition,
  ): ScheduleStatus {
    switch (transition) {
      case "pause": {
        if (status === "ended") {
          throw new ScheduleError(
            `schedule task ${JSON.stringify(current.id)} has ended; it cannot be paused`,
            "SCHEDULE_INVALID_STATE",
          );
        }
        return "paused";
      }
      case "resume": {
        if (status === "ended") {
          throw new ScheduleError(
            `schedule task ${JSON.stringify(current.id)} has ended; set a new timing to run it again`,
            "SCHEDULE_INVALID_STATE",
          );
        }
        return "active";
      }
      case "end": {
        if (status === "ended") return status;
        return "ended";
      }
      default:
        return assertNever(transition);
    }
  }

  async #mutate<R>(change: (state: ScheduleDocument) => Mutation<R>): Promise<R> {
    return this.#enqueue(async () => {
      const opened = this.#requireOpen();
      const probe = change(opened);
      if (probe.state === opened) return probe.result;
      assertScheduleDocument(probe.state);
      let written: ScheduleDocument | undefined;
      let result: R = probe.result;
      try {
        await this.#source().commit(async (tx) => {
          const draft = await tx.doc(ScheduleDoc);
          const stored = detachDocument(draft);
          const outcome = change(stored);
          if (outcome.state === stored) return;
          assertScheduleDocument(outcome.state);
          writeDraft(draft, outcome.state);
          written = outcome.state;
          result = outcome.result;
        }, this.#sourceContext());
      } catch (error: unknown) {
        if (error instanceof ScheduleError || error instanceof ScheduleCorruptionError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        throw new ScheduleError(
          `could not persist the ${SCHEDULE_DOC_KIND} document: ${message}`,
          "SCHEDULE_PERSIST_FAILED",
        );
      }
      if (written !== undefined) {
        this.#state = detachDocument(written);
        this.#notify();
      }
      return result;
    });
  }

  #requireOpen(): ScheduleDocument {
    if (!this.#opened || this.#state === undefined) {
      throw new ScheduleError("the schedule provider is not open", "SCHEDULE_INVALID_STATE");
    }
    return this.#state;
  }

  #enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(work, work);
    this.#queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled schedule transition: ${String(value)}`);
}

function notFound(id: string): ScheduleError {
  return new ScheduleError(
    `schedule task ${JSON.stringify(id)} was not found`,
    "SCHEDULE_NOT_FOUND",
  );
}

function requireText(value: string, field: string, maximum: number): string {
  const text = value.trim();
  if (text.length === 0 || text.length > maximum)
    throw new ScheduleError(
      `schedule ${field} must contain 1..${maximum} characters after trimming`,
      "SCHEDULE_INVALID_STATE",
    );
  return text;
}

/** One target a caller asked for, validated: an empty id names no referent. */
function requireTarget(target: ScheduleTarget): ScheduleTarget {
  switch (target.kind) {
    case "session":
      if (target.sessionId.trim().length === 0) {
        throw new ScheduleError("a session target needs a session id", "SCHEDULE_INVALID_TARGET");
      }
      return target;
    case "new_once":
      if (target.workspaceId.trim().length === 0) {
        throw new ScheduleError(
          "a new_once target needs a workspace id",
          "SCHEDULE_INVALID_TARGET",
        );
      }
      if (target.sessionId !== undefined && target.sessionId.trim().length === 0) {
        throw new ScheduleError(
          "a new_once target's reserved session id must be non-empty",
          "SCHEDULE_INVALID_TARGET",
        );
      }
      return target;
    case "new":
      if (target.workspaceId.trim().length === 0) {
        throw new ScheduleError("a new target needs a workspace id", "SCHEDULE_INVALID_TARGET");
      }
      return target;
    default:
      return assertNever(target);
  }
}

/** The first future occurrence of one record at or after `now`, or undefined when it ended. */
function rearm(record: ScheduleRecord, now: number): ScheduleRecord | undefined {
  if (Date.parse(record.scheduledAt) > now) return record;
  const next = nextOccurrence(record, now);
  if (next === undefined) return undefined;
  return { ...record, scheduledAt: next };
}

/** A detached copy of the whole document value. */
function detachDocument(source: Readonly<ScheduleDocument>): ScheduleDocument {
  return {
    tasks: source.tasks.map(cloneTask),
    creations: source.creations.map((entry) => ({ ...entry })),
  };
}

/** A detached copy of one task. */
function cloneTask(task: ScheduleTask): ScheduleTask {
  return {
    id: task.id,
    record: cloneRecord(task.record),
    target: cloneTarget(task.target),
    status: task.status,
    ...(task.lastDelivery === undefined ? {} : { lastDelivery: { ...task.lastDelivery } }),
    deliveries: task.deliveries.map((delivery) => ({ ...delivery })),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function cloneRecord(record: ScheduleRecord): ScheduleRecord {
  switch (record.kind) {
    case "weekly":
      return { ...record, weekdays: [...record.weekdays] };
    case "at":
    case "after":
    case "every":
    case "daily":
    case "cron":
    case "rrule":
      return { ...record };
    default:
      return assertNever(record);
  }
}

function cloneTarget(target: ScheduleTarget): ScheduleTarget {
  switch (target.kind) {
    case "session":
      return { kind: "session", sessionId: target.sessionId };
    case "new_once":
      return target.sessionId === undefined
        ? { kind: "new_once", workspaceId: target.workspaceId }
        : { kind: "new_once", workspaceId: target.workspaceId, sessionId: target.sessionId };
    case "new":
      return { kind: "new", workspaceId: target.workspaceId };
    default:
      return assertNever(target);
  }
}

/** Writes one detached document into a transaction's draft. */
function writeDraft(draft: ScheduleDocument, state: ScheduleDocument): void {
  draft.tasks = state.tasks.map(cloneTask);
  draft.creations = state.creations.map((entry) => ({ ...entry }));
}
