import {
  defineDoc,
  defineTool,
  type ConversationId,
  type Harness,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  TODO_MAX_CONTENT_CHARS,
  TODO_MAX_ITEMS,
  type TodoItemView,
  type TodoStatus,
} from "@durable-agents/contracts";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";
import type { ToolContext } from "./types.js";

/**
 * `todo_write`: the model's standing task list for one session. Every call sends
 * the COMPLETE list and replaces the previous one; the durable half is the
 * `da.todos` conversation document, following `@durable-agents/host-workspace`
 * `workspace.ts`'s `defineDoc` pattern.
 *
 * `needsApproval` is not a thing on pi-durable: this tool is not gated.
 */

/** The document's own payload: a mutable JSON shape, so a draft can be written. */
type TodosState = { todos: { content: string; status: TodoStatus }[] };

/**
 * Latest-only conversation document. A fork copies the current list.
 * @public Exported so the host can read the plan the `todo_write` tool writes.
 */
export const TodosDoc = defineDoc<TodosState>({
  kind: "da.todos",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ todos: [] }),
});

/**
 * The one writer of a fork reset: a child starts with an empty list instead of
 * inheriting the parent's live checklist. The owner of `da.todos` remains this module.
 */
export async function resetTodos(
  runtime: Awaited<ReturnType<typeof Harness.open>>,
  id: ConversationId,
  context: ToolContext,
): Promise<void> {
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(TodosDoc, id);
    draft.todos = [];
  }, context);
}

/**
 * The contract's own vocabulary, as a tuple of literals: `Type.Union` over a
 * `.map` widens a literal union to one non-singleton literal, so each member is
 * spelled out and `satisfies` keeps the tuple bound to `TodoStatus`.
 */
const TODO_STATUS_LITERALS = [
  "pending",
  "in_progress",
  "completed",
] as const satisfies readonly TodoStatus[];

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/**
 * The reference's tolerant decode: a row that is not the stored shape is no plan,
 * never a throw. A document is written by this tool and read by the host, so a
 * malformed value can only come from an older or hand-edited incarnation.
 */
function todoItemsFromStored(stored: Readonly<TodosState>): TodoItemView[] | undefined {
  const raw: unknown = stored.todos;
  if (!Array.isArray(raw)) return undefined;
  const todos: TodoItemView[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const { content, status } = entry as { content?: unknown; status?: unknown };
    if (typeof content !== "string" || typeof status !== "string") return undefined;
    if (!(TODO_STATUS_LITERALS as readonly string[]).includes(status)) return undefined;
    todos.push({ content, status: status as TodoStatus });
  }
  return todos;
}

/**
 * The stored list, or undefined when the document has not been written or its value
 * is not the stored shape. An empty written list returns `[]`; the page's plan panel
 * renders its absent state for both, because a plan with no items is not a plan.
 */
export async function readTodos(
  harness: Runtime,
  id: ConversationId,
  context: ToolContext,
): Promise<TodoItemView[] | undefined> {
  const value = await harness.snapshot(TodosDoc, id, context);
  if (value === undefined) return undefined;
  return todoItemsFromStored(value);
}

/** A type alias, not an interface: pi-durable's `JsonValue` is an index signature. */
type TodoCounts = {
  readonly pending: number;
  readonly inProgress: number;
  readonly completed: number;
};

const EMPTY_COUNTS: TodoCounts = { pending: 0, inProgress: 0, completed: 0 };

function countTodos(todos: readonly TodoItemView[]): TodoCounts {
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  for (const todo of todos) {
    if (todo.status === "pending") pending += 1;
    else if (todo.status === "in_progress") inProgress += 1;
    else completed += 1;
  }
  return { pending, inProgress, completed };
}

/** The reference's own success sentence. */
function todoSummary(counts: TodoCounts): string {
  return `Updated todo list: ${counts.pending} pending, ${counts.inProgress} in progress, ${counts.completed} completed.`;
}

type TodoListValidation = { ok: true; todos: TodoItemView[] } | { ok: false; error: string };

/**
 * The reference's normalization: each `content` is trimmed, a whitespace-only
 * item and a duplicate each stop the whole call with the reference's own words.
 * The stored list is left untouched because nothing is written on this path.
 */
function normalizeTodoList(
  raw: readonly { readonly content: string; readonly status: TodoStatus }[],
): TodoListValidation {
  const todos: TodoItemView[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const content = item.content.trim();
    if (content.length === 0) {
      return {
        ok: false,
        error: "invalid todo: `content` must be a non-empty string; the list was not updated",
      };
    }
    if (seen.has(content)) {
      return {
        ok: false,
        error: `invalid todos: duplicate content ${JSON.stringify(content)}; the list was not updated`,
      };
    }
    seen.add(content);
    todos.push({ content, status: item.status });
  }
  return { ok: true, todos };
}

const SAVE_FAILED = "The todo list could not be saved; it will not survive a reload";

const todoItemSchema = Type.Object({
  content: Type.String({
    minLength: 1,
    maxLength: TODO_MAX_CONTENT_CHARS,
    description: "What the task is — a short imperative line.",
  }),
  status: Type.Union(
    [
      Type.Literal(TODO_STATUS_LITERALS[0]),
      Type.Literal(TODO_STATUS_LITERALS[1]),
      Type.Literal(TODO_STATUS_LITERALS[2]),
    ],
    { description: "pending (not started) | in_progress (now) | completed (done)." },
  ),
});

const todoWriteSchema = Type.Object({
  todos: Type.Array(todoItemSchema, {
    maxItems: TODO_MAX_ITEMS,
    description: "The COMPLETE task list, replacing any previous list.",
  }),
});

const todoCountsSchema = Type.Object({
  pending: Type.Integer(),
  inProgress: Type.Integer(),
  completed: Type.Integer(),
});

/** The canonical value programs receive: exactly the `details` shape of a saved list. */
const todoWriteOutputSchema = Type.Object({
  todos: Type.Array(todoItemSchema),
  counts: todoCountsSchema,
  summary: Type.String(),
});

const TODO_WRITE_DESCRIPTION =
  "Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. " +
  "Add one todo per concrete step before you start. While work remains, keep the todos being worked on `in_progress` — " +
  "several when work runs in parallel. Mark each todo `completed` as soon as it is done. " +
  "Every call sends the COMPLETE list and replaces the previous one; on a validation error the stored list is unchanged.";

export const todoWriteTool: ToolRegistration<typeof todoWriteSchema> = defineTool({
  name: "todo_write",
  description: TODO_WRITE_DESCRIPTION,
  parameters: todoWriteSchema,
  structuredOutputSchema: todoWriteOutputSchema,
  executionMode: "sequential",
  async execute(args, api, context) {
    const normalized = normalizeTodoList(args.todos);
    if (!normalized.ok) {
      return {
        output: textOutput(normalized.error),
        isError: true,
        details: { todos: [], counts: EMPTY_COUNTS, summary: "", error: normalized.error },
      };
    }
    const counts = countTodos(normalized.todos);
    const stored: TodosState["todos"] = normalized.todos.map((todo) => ({
      content: todo.content,
      status: todo.status,
    }));
    try {
      await api.commit(async (tx) => {
        const draft = await tx.doc(TodosDoc, api.conversationId);
        draft.todos = stored;
      }, context);
    } catch {
      return {
        output: textOutput(SAVE_FAILED),
        isError: true,
        details: { todos: stored, counts, summary: "", error: SAVE_FAILED },
      };
    }
    const summary = todoSummary(counts);
    const details = { todos: stored, counts, summary };
    return { output: textOutput(summary), structuredOutput: details, details };
  },
});
