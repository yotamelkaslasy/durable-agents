import type { ScheduleTaskView } from "@durable-agents/contracts";

/**
 * The rail's schedule facts: which sessions a scheduled task targets, and what the row
 * marker and the hover card say about those tasks.
 *
 * The schedule is host-global (`da.schedule`); no task records the session that created
 * it, so this module never claims ownership. The target is the one link: `session` names
 * a session, and a `new_once` target carries a reserved session id between its first
 * delivery's session creation and the receipt that collapses the target to `session`.
 * A `new` target, and a `new_once` target before its first delivery, belongs to no row.
 */

/** The session a task delivers into, or undefined for a task that creates sessions. */
export function targetSessionIdOf(task: ScheduleTaskView): string | undefined {
  const target = task.target;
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
 * Index every task by the session it targets, in the host list's creation order. A
 * session with no target task is absent rather than an empty entry.
 */
export function indexSchedulesBySession(
  tasks: readonly ScheduleTaskView[],
): ReadonlyMap<string, readonly ScheduleTaskView[]> {
  const bySession = new Map<string, ScheduleTaskView[]>();
  for (const task of tasks) {
    const sessionId = targetSessionIdOf(task);
    if (sessionId === undefined) continue;
    const list = bySession.get(sessionId);
    if (list === undefined) bySession.set(sessionId, [task]);
    else list.push(task);
  }
  return bySession;
}

/** The row marker's state: live work exists, and paused is the quieter of the two. */
export type ScheduleMarkerState = "active" | "paused";

/** What the row marker says: a live task is active, else paused, else no marker. */
export function scheduleMarkerState(
  tasks: readonly ScheduleTaskView[],
): ScheduleMarkerState | undefined {
  if (tasks.some((task) => task.status === "active")) return "active";
  if (tasks.some((task) => task.status === "paused")) return "paused";
  return undefined;
}

/** The tasks the row marker counts: ended rows stay in the card only. */
export function liveScheduleCount(tasks: readonly ScheduleTaskView[]): number {
  let count = 0;
  for (const task of tasks) if (task.status !== "ended") count += 1;
  return count;
}

function statusPhrase(count: number, status: "active" | "paused"): string {
  return `${String(count)} ${status} schedule${count === 1 ? "" : "s"}`;
}

/**
 * The marker's accessible name. It states every live task, so colour or a count is
 * never the only fact: `1 active schedule, 2 paused schedules`.
 */
export function scheduleMarkerLabel(tasks: readonly ScheduleTaskView[]): string | undefined {
  const active = tasks.filter((task) => task.status === "active").length;
  const paused = tasks.filter((task) => task.status === "paused").length;
  if (active === 0 && paused === 0) return undefined;
  const parts: string[] = [];
  if (active > 0) parts.push(statusPhrase(active, "active"));
  if (paused > 0) parts.push(statusPhrase(paused, "paused"));
  return parts.join(", ");
}

const CARD_STATUS_RANK = { active: 0, paused: 1, ended: 2 } as const;

/**
 * The card's order: live work first (active, then paused), ended rows last, each
 * partition keeping the host list's creation order.
 */
export function scheduleCardOrder(tasks: readonly ScheduleTaskView[]): readonly ScheduleTaskView[] {
  return [...tasks].sort(
    (left, right) => CARD_STATUS_RANK[left.status] - CARD_STATUS_RANK[right.status],
  );
}

function assertNever(value: never): never {
  throw new TypeError(`unexpected schedule target: ${String(value)}`);
}
