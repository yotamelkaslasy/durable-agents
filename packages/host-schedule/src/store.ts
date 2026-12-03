import { defineDoc, type JsonObject } from "@earendil-works/pi-durable";

import { nextOccurrence, validateStoredTiming } from "./timing.js";
import {
  SCHEDULE_DELIVERIES_MAX,
  SCHEDULE_KINDS,
  SCHEDULE_MIN_EVERY_SECONDS,
  SCHEDULE_PROMPT_MAX,
  SCHEDULE_STATUSES,
  SCHEDULE_TITLE_MAX,
  ScheduleError,
  type ScheduleDelivery,
  type ScheduleKind,
  type ScheduleRecord,
  type ScheduleStatus,
  type ScheduleTarget,
  type ScheduleTask,
} from "./types.js";
import { canonicalTimeZone, parseInstant } from "./zone.js";

/**
 * The durable task store: one session-scoped `da.schedule` document.
 *
 * A session-scoped document is a host-global singleton (docs/architecture.md): there is no
 * conversation owner, no history and no fork semantics. The document is the one home of every
 * scheduled task; one commit writes the whole value, so a partially written task is never
 * visible. The reducers are pure, a no-op answers with the same state object, and every
 * invariant is stated once in `assertScheduleDocument`.
 */

/** The document's kind. One module owns it and is its only writer. */
export const SCHEDULE_DOC_KIND = "da.schedule";

/** The document's version. A shape change is a migration, never a silent reinterpretation. */
export const SCHEDULE_DOC_VERSION = 2;

/** Original accepted browser request identity, retained even after task deletion. */
export type ScheduleCreationIdentity = {
  requestId: string;
  payloadHash: string;
  taskId: string;
};

/** The one durable value: every task this host holds, in creation order. */
export type ScheduleDocument = {
  tasks: ScheduleTask[];
  creations: ScheduleCreationIdentity[];
};

/** The document token. `initial` is the empty schedule an absent document reads as. */
export const ScheduleDoc = defineDoc<ScheduleDocument>({
  kind: SCHEDULE_DOC_KIND,
  version: SCHEDULE_DOC_VERSION,
  checkpointWhen: () => false,
  scope: "session",
  initial: () => ({ tasks: [], creations: [] }),
  migrate: (value: JsonObject, fromVersion: number): ScheduleDocument => {
    if (fromVersion !== 1) {
      throw new ScheduleCorruptionError(`no migration from version ${String(fromVersion)}`);
    }
    const decoded = decodeScheduleDocument({ ...value, creations: [] });
    if (decoded.problem !== undefined) throw new ScheduleCorruptionError(decoded.problem);
    assertScheduleDocument({ tasks: decoded.tasks, creations: [] });
    // Validation must not normalize away any legacy task fields.
    return { tasks: value["tasks"] as ScheduleTask[], creations: [] };
  },
});

/** A document value this host cannot load or write; diagnostics never authorize partial state. */
export class ScheduleCorruptionError extends ScheduleError {
  constructor(detail: string) {
    super(`${SCHEDULE_DOC_KIND} document is corrupt: ${detail}`, "SCHEDULE_CORRUPT_STATE");
    this.name = "ScheduleCorruptionError";
  }
}

/** Boundary diagnostics: readable rows plus the first refused field, never a partial-load grant. */
export interface DecodedScheduleDocument {
  readonly tasks: ScheduleTask[];
  readonly creations: ScheduleCreationIdentity[];
  /** A diagnostic when any row is unreadable; the provider refuses the entire load. */
  readonly problem: string | undefined;
}

/**
 * Decode the durable boundary without throwing, retaining readable rows for diagnostics.
 * The provider must reject any `problem`; it never operates on this partial result. Only an
 * absent document is an empty schedule, not a damaged or future stored value.
 */
export function decodeScheduleDocument(value: unknown): DecodedScheduleDocument {
  if (value === undefined) return { tasks: [], creations: [], problem: undefined };
  if (value === null) return { tasks: [], creations: [], problem: "the value is null" };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { tasks: [], creations: [], problem: "the value is not a { tasks } object" };
  }
  const tasks = (value as { tasks?: unknown }).tasks;
  if (!Array.isArray(tasks)) {
    return { tasks: [], creations: [], problem: "the value has no tasks array" };
  }
  const decoded: ScheduleTask[] = [];
  const ids = new Set<string>();
  let unreadable = 0;
  let firstProblem: string | undefined;
  for (const [index, entry] of tasks.entries()) {
    const task = decodeScheduleTask(entry);
    if (task === null || ids.has(task.id)) {
      unreadable += 1;
      firstProblem ??=
        task === null
          ? `tasks[${index}] has an unreadable task shape`
          : `tasks[${index}].id repeats ${JSON.stringify(task.id)}`;
      continue;
    }
    ids.add(task.id);
    decoded.push(task);
  }
  const identities = decodeCreations((value as { creations?: unknown }).creations);
  return {
    tasks: decoded,
    creations: identities.creations,
    problem:
      (unreadable === 0
        ? undefined
        : `${unreadable} task(s) could not be read: ${firstProblem ?? "tasks array"}`) ??
      identities.problem,
  };
}

/** Validate retained identities independently of live tasks: missing tasks are tombstones. */
function decodeCreations(value: unknown): {
  creations: ScheduleCreationIdentity[];
  problem: string | undefined;
} {
  const creations: ScheduleCreationIdentity[] = [];
  if (!Array.isArray(value)) return { creations, problem: "the value has no creations array" };
  const requests = new Set<string>();
  const tasks = new Set<string>();
  for (const [index, entry] of value.entries()) {
    const field = `creations[${index}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { creations, problem: `${field} has an unreadable identity shape` };
    }
    const row = entry as Record<string, unknown>;
    const { requestId, payloadHash, taskId } = row;
    if (
      typeof requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ) {
      return { creations, problem: `${field}.requestId is not a UUID` };
    }
    if (typeof payloadHash !== "string" || !/^[0-9a-f]{64}$/.test(payloadHash)) {
      return { creations, problem: `${field}.payloadHash is not a SHA-256 digest` };
    }
    if (!isNonEmptyString(taskId)) return { creations, problem: `${field}.taskId is empty` };
    if (Object.keys(row).some((key) => !["requestId", "payloadHash", "taskId"].includes(key))) {
      return { creations, problem: `${field} has an unexpected field` };
    }
    if (requests.has(requestId)) return { creations, problem: `${field}.requestId repeats` };
    if (tasks.has(taskId)) return { creations, problem: `${field}.taskId repeats` };
    requests.add(requestId);
    tasks.add(taskId);
    creations.push({ requestId, payloadHash, taskId });
  }
  return { creations, problem: undefined };
}

/** Accept a task and its original creation identity in one whole-document mutation. */
export function addCreationTask(
  state: ScheduleDocument,
  task: ScheduleTask,
  creation: ScheduleCreationIdentity,
): ScheduleDocument {
  if (creation.taskId !== task.id)
    throw new ScheduleCorruptionError("creation.taskId does not match task.id");
  const next = {
    ...state,
    tasks: [...state.tasks, task],
    creations: [...state.creations, creation],
  };
  assertScheduleDocument(next);
  return next;
}

/** The invariant in one function: a value this host would never write is refused loudly. */
export function assertScheduleDocument(state: ScheduleDocument): void {
  if (!Array.isArray(state.tasks)) {
    throw new ScheduleCorruptionError("the tasks field is not an array");
  }
  const identities = decodeCreations(state.creations);
  if (identities.problem !== undefined) throw new ScheduleCorruptionError(identities.problem);
  const ids = new Set<string>();
  for (const [index, task] of state.tasks.entries()) {
    const decoded = decodeScheduleTask(task);
    if (decoded === null)
      throw new ScheduleCorruptionError(`task ${index} has an unreadable shape`);
    if (ids.has(decoded.id)) throw new ScheduleCorruptionError(`task id "${decoded.id}" repeats`);
    try {
      validateStoredTiming(decoded.record);
    } catch (error) {
      throw new ScheduleCorruptionError(
        `task ${index} (${decoded.id}) timing: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    ids.add(decoded.id);
  }
}

/** Append one task. Ids are minted by the provider, which owns uniqueness. */
export function addTask(state: ScheduleDocument, task: ScheduleTask): ScheduleDocument {
  return { ...state, tasks: [...state.tasks, task] };
}

/** Replace one task by id. A missing id is a programming error, not a no-op. */
export function editTask(state: ScheduleDocument, task: ScheduleTask): ScheduleDocument {
  const index = state.tasks.findIndex((current) => current.id === task.id);
  if (index === -1) throw new ScheduleCorruptionError(`task "${task.id}" is not in the document`);
  const tasks = [...state.tasks];
  tasks[index] = task;
  return { ...state, tasks };
}

/** Remove one task by id; an unknown id writes nothing. */
export function removeTask(state: ScheduleDocument, id: string): ScheduleDocument {
  const tasks = state.tasks.filter((task) => task.id !== id);
  return tasks.length === state.tasks.length ? state : { ...state, tasks };
}

/** The next occurrence of one record after `occurrenceAt`, or the same record when it ended. */
function advancedRecord(
  record: ScheduleRecord,
  occurrenceAt: string,
): { readonly record: ScheduleRecord; readonly status: ScheduleStatus } {
  const next = nextOccurrence(record, Date.parse(occurrenceAt));
  if (next === undefined) return { record, status: "ended" };
  return { record: { ...record, scheduledAt: next }, status: "active" };
}

/**
 * Record one delivery receipt on the task (bounded to the newest receipts). An automatic
 * delivery advances the record to its next occurrence, or ends the task when none is left; a
 * manual run records the receipt and leaves the committed occurrence alone.
 */
export function recordDelivery(
  state: ScheduleDocument,
  id: string,
  delivery: ScheduleDelivery,
  advance = true,
): ScheduleDocument {
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index === -1) return state;
  const current = state.tasks[index];
  if (current === undefined) return state;
  const deliveries = [...current.deliveries, delivery].slice(-SCHEDULE_DELIVERIES_MAX);
  const deliveredAt = Date.parse(delivery.deliveredAt);
  const next = advance ? advancedRecord(current.record, delivery.occurrenceAt) : undefined;
  // A new_once target is reserved once: its first delivery collapses it to that session.
  const target =
    current.target.kind === "new_once"
      ? ({ kind: "session", sessionId: delivery.sessionId } as const)
      : current.target;
  const tasks = [...state.tasks];
  tasks[index] = {
    ...current,
    target,
    record: next === undefined ? current.record : next.record,
    status: current.status !== "active" || next === undefined ? current.status : next.status,
    lastDelivery: delivery,
    deliveries,
    updatedAt: Math.max(
      current.updatedAt + 1,
      Number.isFinite(deliveredAt) ? deliveredAt : current.updatedAt + 1,
    ),
  };
  return { ...state, tasks };
}

/**
 * Advance one task's committed occurrence and state without recording a delivery: the
 * coalescing rule skips an occurrence, so there is no receipt to append.
 */
export function advanceTask(
  state: ScheduleDocument,
  id: string,
  occurrenceAt: string,
): ScheduleDocument {
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index === -1) return state;
  const current = state.tasks[index];
  if (current === undefined) return state;
  const next = advancedRecord(current.record, occurrenceAt);
  const tasks = [...state.tasks];
  tasks[index] = {
    ...current,
    record: next.record,
    status: current.status === "active" ? next.status : current.status,
    updatedAt: Math.max(current.updatedAt + 1, Date.parse(next.record.scheduledAt)),
  };
  return { ...state, tasks };
}

/** End one task: its target is gone (archived, or no longer a session), so it never fires again. */
export function endTask(state: ScheduleDocument, id: string): ScheduleDocument {
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index === -1) return state;
  const current = state.tasks[index];
  if (current === undefined || current.status === "ended") return state;
  const tasks = [...state.tasks];
  tasks[index] = { ...current, status: "ended", updatedAt: current.updatedAt + 1 };
  return { ...state, tasks };
}

/** How a session's disappearance reaches its tasks: archive ends them, hard delete removes them. */
export type PruneMode = "archive" | "delete";

/** The session a task delivers into, or undefined for a task that creates sessions. */
export function targetSessionOf(target: ScheduleTarget): string | undefined {
  switch (target.kind) {
    case "session":
      return target.sessionId;
    case "new_once":
      return target.sessionId;
    case "new":
      return undefined;
    default:
      return assertNever(target);
  }
}

/**
 * Prune one session's tasks: archive ends the active ones (a paused task stays paused), and a
 * hard delete removes them. Rows for other sessions are untouched.
 */
export function pruneSession(
  state: ScheduleDocument,
  sessionId: string,
  mode: PruneMode,
): ScheduleDocument {
  let changed = false;
  const next: ScheduleTask[] = [];
  for (const task of state.tasks) {
    if (targetSessionOf(task.target) !== sessionId) {
      next.push(task);
      continue;
    }
    if (mode === "delete") {
      changed = true;
      continue;
    }
    if (task.status !== "active") {
      next.push(task);
      continue;
    }
    changed = true;
    next.push({ ...task, status: "ended", updatedAt: task.updatedAt + 1 });
  }
  return changed ? { ...state, tasks: next } : state;
}

function isStatus(value: unknown): value is ScheduleStatus {
  return typeof value === "string" && (SCHEDULE_STATUSES as readonly string[]).includes(value);
}

function isKind(value: unknown): value is ScheduleKind {
  return typeof value === "string" && (SCHEDULE_KINDS as readonly string[]).includes(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBoundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}

/** Whether a value is one canonical four-digit-year instant. */
function isInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    parseInstant(value, "scheduledAt");
    return true;
  } catch {
    return false;
  }
}

function isZone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    canonicalTimeZone(value, "timeZone");
    return true;
  } catch {
    return false;
  }
}

function decodeIntegers(value: unknown, minimum: number, maximum: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<number>();
  for (const entry of value) {
    if (!Number.isSafeInteger(entry) || entry < minimum || entry > maximum) return null;
    seen.add(entry);
  }
  return [...seen].sort((left, right) => left - right);
}

/** One record, or null for a shape this version cannot read. */
export function decodeScheduleRecord(value: unknown): ScheduleRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const kind = record["kind"];
  if (!isKind(kind)) return null;
  const title = record["title"];
  const prompt = record["prompt"];
  const scheduledAt = record["scheduledAt"];
  if (!isBoundedText(title, SCHEDULE_TITLE_MAX)) return null;
  if (!isBoundedText(prompt, SCHEDULE_PROMPT_MAX)) return null;
  if (!isInstant(scheduledAt)) return null;
  switch (kind) {
    case "at":
      return { kind, title, prompt, scheduledAt };
    case "after": {
      const afterSeconds = record["afterSeconds"];
      if (!Number.isSafeInteger(afterSeconds) || (afterSeconds as number) < 1) return null;
      return { kind, title, prompt, afterSeconds: afterSeconds as number, scheduledAt };
    }
    case "every": {
      const everySeconds = record["everySeconds"];
      if (
        !Number.isSafeInteger(everySeconds) ||
        (everySeconds as number) < SCHEDULE_MIN_EVERY_SECONDS
      ) {
        return null;
      }
      return { kind, title, prompt, everySeconds: everySeconds as number, scheduledAt };
    }
    case "daily": {
      const time = record["time"];
      const timeZone = record["timeZone"];
      if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
      if (!isZone(timeZone)) return null;
      return { kind, title, prompt, time, timeZone, scheduledAt };
    }
    case "weekly": {
      const time = record["time"];
      const timeZone = record["timeZone"];
      if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
      if (!isZone(timeZone)) return null;
      const weekdays = decodeIntegers(record["weekdays"], 1, 7);
      if (weekdays === null || weekdays.length === 0) return null;
      return { kind, title, prompt, time, timeZone, weekdays, scheduledAt };
    }
    case "cron": {
      const expression = record["expression"];
      const timeZone = record["timeZone"];
      if (!isNonEmptyString(expression) || !isZone(timeZone)) return null;
      return { kind, title, prompt, expression, timeZone, scheduledAt };
    }
    case "rrule": {
      const rrule = record["rrule"];
      if (!isNonEmptyString(rrule)) return null;
      return { kind, title, prompt, rrule, scheduledAt };
    }
    default:
      return assertNever(kind);
  }
}

function assertNever(value: never): never {
  throw new TypeError(`unexpected schedule variant: ${String(value)}`);
}

/** One target, or null for a shape this version cannot read. */
export function decodeScheduleTarget(value: unknown): ScheduleTarget | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const target = value as Record<string, unknown>;
  switch (target["kind"]) {
    case "session": {
      const sessionId = target["sessionId"];
      return isNonEmptyString(sessionId) ? { kind: "session", sessionId } : null;
    }
    case "new_once": {
      const workspaceId = target["workspaceId"];
      const sessionId = target["sessionId"];
      if (!isNonEmptyString(workspaceId)) return null;
      if (sessionId === undefined) return { kind: "new_once", workspaceId };
      return isNonEmptyString(sessionId) ? { kind: "new_once", workspaceId, sessionId } : null;
    }
    case "new": {
      const workspaceId = target["workspaceId"];
      return isNonEmptyString(workspaceId) ? { kind: "new", workspaceId } : null;
    }
    default:
      return null;
  }
}

function decodeDelivery(value: unknown): ScheduleDelivery | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const delivery = value as Record<string, unknown>;
  const { occurrenceAt, deliveredAt, messageId, sessionId, admitted } = delivery;
  if (!isInstant(occurrenceAt) || !isInstant(deliveredAt)) return null;
  if (typeof messageId !== "string" || typeof sessionId !== "string") return null;
  if (admitted !== "placed" && admitted !== "queued" && admitted !== "already-admitted")
    return null;
  return { occurrenceAt, deliveredAt, messageId, sessionId, admitted };
}

/** One task, or null for a shape this version cannot read. */
export function decodeScheduleTask(value: unknown): ScheduleTask | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const task = value as Record<string, unknown>;
  const id = task["id"];
  if (!isNonEmptyString(id)) return null;
  const record = decodeScheduleRecord(task["record"]);
  if (record === null) return null;
  const target = decodeScheduleTarget(task["target"]);
  if (target === null) return null;
  const status = task["status"];
  if (!isStatus(status)) return null;
  const createdAt = task["createdAt"];
  const updatedAt = task["updatedAt"];
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  const rawDeliveries = task["deliveries"];
  if (rawDeliveries !== undefined && !Array.isArray(rawDeliveries)) return null;
  const deliveries: ScheduleDelivery[] = [];
  for (const entry of rawDeliveries ?? []) {
    const delivery = decodeDelivery(entry);
    if (delivery === null) return null;
    deliveries.push(delivery);
  }
  if (deliveries.length > SCHEDULE_DELIVERIES_MAX) return null;
  const newest = deliveries.at(-1);
  const lastDelivery =
    task["lastDelivery"] === undefined ? newest : decodeDelivery(task["lastDelivery"]);
  if (lastDelivery === null) return null;
  if (
    newest !== undefined &&
    lastDelivery !== undefined &&
    newest.messageId !== lastDelivery.messageId
  ) {
    return null;
  }
  return {
    id,
    record,
    target,
    status,
    ...(lastDelivery === undefined ? {} : { lastDelivery }),
    deliveries,
    createdAt,
    updatedAt,
  };
}
