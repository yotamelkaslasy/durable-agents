import type { ScheduleTaskView, SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";
import { groupSchedules } from "../ai/ui/schedule-list-model.ts";
import { targetSessionIdOf } from "../ai/ui/session-schedule-facts.ts";
/** Display only committed timing facts; the host computes all occurrences. */
export function scheduleTimingLabel(record: ScheduleTaskView["record"]): string {
  switch (record.kind) {
    case "at":
      return "Once at " + record.scheduledAt;
    case "after":
      return "Delay " + String(record.afterSeconds) + " seconds · " + record.scheduledAt;
    case "every":
      return "Every " + String(record.everySeconds) + " seconds · Anchor " + record.scheduledAt;
    case "daily":
      return "Daily at " + record.time + " · " + record.timeZone;
    case "weekly":
      return (
        "Weekly on " +
        record.weekdays
          .map(
            (day) =>
              ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][
                day - 1
              ],
          )
          .join(", ") +
        " at " +
        record.time +
        " · " +
        record.timeZone
      );
    case "cron":
      return "Cron " + record.expression + " · " + record.timeZone;
    case "rrule":
      return "RRULE " + record.rrule;
    default:
      return assertNever(record);
  }
}
function assertNever(value: never): never {
  throw new TypeError("Unexpected schedule timing: " + String(value));
}
export type ScheduleFilter = "all" | ScheduleTaskView["status"];
export function scheduleTarget(
  task: ScheduleTaskView,
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceRowView[],
  directoryCurrent: boolean,
) {
  const sessionId = targetSessionIdOf(task);
  const label = groupSchedules([task], sessions, workspaces)[0]!.label;
  const available = directoryCurrent
    ? sessionId === undefined
      ? workspaces.some(
          (row) => task.target.kind !== "session" && row.workspaceId === task.target.workspaceId,
        )
      : sessions.some((row) => row.id === sessionId)
    : undefined;
  return { label, available, sessionId };
}
export function catalogSchedules(
  tasks: readonly ScheduleTaskView[],
  query: string,
  status: ScheduleFilter,
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceRowView[],
): readonly ScheduleTaskView[] {
  const needle = query.trim().toLocaleLowerCase();
  return tasks
    .filter(
      (task) =>
        (status === "all" || task.status === status) &&
        [
          task.id,
          task.title,
          task.prompt,
          scheduleTarget(task, sessions, workspaces, false).label,
          targetSessionIdOf(task),
          task.target.kind === "session" ? task.target.sessionId : task.target.workspaceId,
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(needle),
    )
    .sort((a, b) => {
      const rank = (task: ScheduleTaskView) =>
        task.status === "active"
          ? task.nextScheduledAt === undefined
            ? 1
            : 0
          : task.status === "paused"
            ? 2
            : 3;
      const group = rank(a) - rank(b);
      if (group !== 0) return group;
      if (
        a.status === "active" &&
        b.status === "active" &&
        a.nextScheduledAt !== undefined &&
        b.nextScheduledAt !== undefined
      ) {
        const occurrence = Date.parse(a.nextScheduledAt) - Date.parse(b.nextScheduledAt);
        if (occurrence !== 0) return occurrence;
      }
      return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}
