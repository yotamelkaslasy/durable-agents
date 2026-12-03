import type { TodoStatus } from "@durable-agents/contracts";
import type { StateDotState } from "@durable-agents/ui-primitives";

/**
 * The todo list's status vocabulary. The transcript's todo card and the composer's
 * To-do's panel read the same label and mark per status, so the two surfaces cannot
 * describe one item differently.
 */
export const TODO_STATUS_LABEL: Record<TodoStatus, string> = {
  pending: "Pending",
  in_progress: "In progress",
  completed: "Completed",
};

export const TODO_STATUS_DOT: Record<TodoStatus, StateDotState> = {
  pending: "idle",
  in_progress: "ongoing",
  completed: "done",
};
