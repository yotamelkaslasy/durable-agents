import { Type } from "typebox";

/** The model's standing task list for one session. `todo_write` replaces it whole. */
export const TODO_STATUSES = ["pending", "in_progress", "completed"] as const;

export type TodoStatus = (typeof TODO_STATUSES)[number];

/** One item of the session's plan. The host trims `content` before it stores it. */
export interface TodoItemView {
  readonly content: string;
  readonly status: TodoStatus;
}

/** At most this many items in one plan. The schema refuses a longer list. */
export const TODO_MAX_ITEMS = 30;

/** At most this many characters in one item's content. */
export const TODO_MAX_CONTENT_CHARS = 200;

const [todoPending, todoInProgress, todoCompleted] = TODO_STATUSES;

/** One item of the session's durable plan. */
export const TodoItemViewSchema = Type.Object({
  content: Type.String(),
  status: Type.Union([
    Type.Literal(todoPending),
    Type.Literal(todoInProgress),
    Type.Literal(todoCompleted),
  ]),
});
