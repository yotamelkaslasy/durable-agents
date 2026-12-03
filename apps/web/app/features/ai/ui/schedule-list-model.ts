import type { ScheduleTaskView, SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";

/** A target-labelled group, in the host list's first-seen order. No occurrence is computed here. */
export interface ScheduleTargetGroup {
  readonly key: string;
  readonly label: string;
  readonly tasks: ScheduleTaskView[];
}

export function groupSchedules(
  tasks: readonly ScheduleTaskView[],
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceRowView[],
): readonly ScheduleTargetGroup[] {
  const sessionNames = new Map(
    sessions.map((session) => [session.id, session.title?.trim() || session.id]),
  );
  const workspaceNames = new Map(
    workspaces.map((workspace) => [
      workspace.workspaceId,
      workspace.title.trim() || workspace.workspaceId,
    ]),
  );
  const groups = new Map<string, ScheduleTargetGroup>();
  for (const task of tasks) {
    const target = task.target;
    let key: string;
    let label: string;
    switch (target.kind) {
      case "session":
        key = `session:${target.sessionId}`;
        label = `Session: ${sessionNames.get(target.sessionId) ?? target.sessionId}`;
        break;
      case "new":
        key = `new:${target.workspaceId}`;
        label = `New session each run · ${workspaceNames.get(target.workspaceId) ?? target.workspaceId}`;
        break;
      case "new_once":
        key = `new_once:${target.workspaceId}:${target.sessionId ?? task.id}`;
        label =
          target.sessionId === undefined
            ? `New session once · ${workspaceNames.get(target.workspaceId) ?? target.workspaceId}`
            : `Created session: ${sessionNames.get(target.sessionId) ?? target.sessionId} · ${workspaceNames.get(target.workspaceId) ?? target.workspaceId}`;
        break;
      default:
        return assertNever(target);
    }
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { key, label, tasks: [task] });
    else group.tasks.push(task);
  }
  return [...groups.values()];
}

/** A committed instant in the reader's zone, never a recomputed schedule occurrence. */
function instantLabel(instant: string): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function scheduleStateLabel(task: ScheduleTaskView): string {
  switch (task.status) {
    case "active":
      return task.nextScheduledAt === undefined
        ? "No further run"
        : `Next ${instantLabel(task.nextScheduledAt)}`;
    case "paused":
      return "Paused";
    case "ended":
      return "Ended";
    default:
      return assertNever(task.status);
  }
}

export function scheduleDeliveryLabel(task: ScheduleTaskView): string {
  const delivery = task.lastDelivery;
  if (delivery === undefined) return "Not delivered yet";
  const when = instantLabel(delivery.deliveredAt);
  switch (delivery.admitted) {
    case "placed":
      return `Last delivery ${when} · Placed`;
    case "queued":
      return `Last delivery ${when} · Queued`;
    case "already-admitted":
      return `Last delivery ${when} · Already admitted`;
    default:
      return assertNever(delivery.admitted);
  }
}

function assertNever(value: never): never {
  throw new Error(`unhandled schedule view: ${String(value)}`);
}
