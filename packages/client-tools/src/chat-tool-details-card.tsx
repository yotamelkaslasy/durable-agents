import { cn, MarkdownText, StateDot, type MarkdownLabels } from "@durable-agents/ui-primitives";
import type { TodoItemView } from "@durable-agents/contracts";
import { TODO_STATUS_DOT, TODO_STATUS_LABEL } from "./todo-status.js";
import type {
  DetailBody,
  DetailCardModel,
  DetailField,
  DetailItem,
  DetailTone,
} from "./tool-row-details.js";
import styles from "./chat-tool-details-card.module.css";

/**
 * The recorded-entity card, ported from
 * `apps/web/src/features/ai/ui/chat-tool-details-card.tsx:1-43` with one host change:
 * the todo list renders as the composer's To-do's checklist (state marks and the item's
 * own words) instead of the `[x]`/`[~]`/`[ ]` lines the reference carried.
 *
 * One vocabulary for the job and terminal result fields, the todo list, the settled
 * question, and the entity lists a schedule, a delivery or a skill batch records. The card
 * renders the model it is handed; it derives nothing, so a decoder that could not read its
 * payload leaves the caller with the raw In/Out text instead.
 */

const TONE_CLASS: Record<DetailTone, string | undefined> = {
  neutral: styles.badgeNeutral,
  business: styles.badgeBusiness,
  success: styles.badgeSuccess,
  warning: styles.badgeWarning,
  error: styles.badgeError,
};

/** The card's Markdown chrome: the same copy the transcript's own Markdown uses. */
const MARKDOWN_LABELS: MarkdownLabels = {
  code: {
    copyLabel: "Copy",
    copiedLabel: "Copied",
    toolbarLabels: { codeLabel: "Code", wrapLabel: "Wrap lines", unwrapLabel: "No wrap" },
  },
  footnotes: "Footnotes",
};

/**
 * The todo list's checklist: one status mark per item and the item's own words. It is
 * the same vocabulary as the composer's To-do's panel (`ChatPlanPanel`), so the two
 * surfaces read as one list rather than as a card of `[x]` lines.
 */
function TodoChecklist({ todos }: { readonly todos: readonly TodoItemView[] }) {
  if (todos.length === 0) return <p className={styles.note}>No todos.</p>;
  return (
    <ol className={styles.todos} data-todo-list="">
      {todos.map((todo, index) => (
        <li
          key={`${index}:${todo.content}`}
          className={styles.todoItem}
          data-todo-item=""
          data-status={todo.status}
        >
          <span
            className={styles.todoMarker}
            role="img"
            aria-label={TODO_STATUS_LABEL[todo.status]}
          >
            <StateDot state={TODO_STATUS_DOT[todo.status]} />
          </span>
          <span
            className={cn(styles.todoContent, todo.status === "completed" && styles.todoCompleted)}
          >
            {todo.content}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Badge({ badge }: { readonly badge: NonNullable<DetailCardModel["badge"]> }) {
  return (
    <span className={cn(styles.badge, TONE_CLASS[badge.tone])} data-tone={badge.tone}>
      {badge.label}
    </span>
  );
}

function Fields({ fields }: { readonly fields: readonly DetailField[] }) {
  if (fields.length === 0) return null;
  return (
    <dl className={styles.fields}>
      {fields.map((field, index) => (
        <div key={`${field.label}:${index}`} className={styles.fieldRow}>
          <dt className={styles.fieldLabel}>{field.label}</dt>
          <dd className={cn(styles.fieldValue, field.code && styles.fieldCode)}>{field.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Lines({ lines }: { readonly lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className={styles.lines}>
      {lines.map((line, index) => (
        <span key={index} className={styles.line} data-tool-detail-line="">
          {line}
        </span>
      ))}
    </div>
  );
}

/**
 * A recorded long body. Markdown is for prose the host recorded as text (a fetched page,
 * a subagent's task); plain text keeps its whitespace and scrolls instead of stretching the
 * transcript. Neither arm prints JSON: a structured result is fields above.
 */
function Body({ body }: { readonly body: DetailBody }) {
  if (body.kind === "markdown") {
    return (
      <div className={styles.markdown} data-tool-detail-markdown="">
        <MarkdownText text={body.text} labels={MARKDOWN_LABELS} />
      </div>
    );
  }
  return (
    <pre
      className={styles.bodyText}
      data-tool-detail-text=""
      {...(body.lang === undefined ? {} : { "data-lang": body.lang })}
    >
      {body.text}
    </pre>
  );
}

function Item({ item }: { readonly item: DetailItem }) {
  return (
    <li className={styles.item} data-tool-detail-item="">
      {item.title === undefined && item.badge === undefined ? null : (
        <div className={styles.itemHead}>
          {item.title === undefined ? null : <span className={styles.itemTitle}>{item.title}</span>}
          {item.badge === undefined ? null : <Badge badge={item.badge} />}
        </div>
      )}
      {item.subtitle === undefined ? null : <p className={styles.subtitle}>{item.subtitle}</p>}
      <Fields fields={item.fields} />
      <Lines lines={item.lines ?? []} />
      {item.body === undefined ? null : <Body body={item.body} />}
      {item.note === undefined ? null : <p className={styles.note}>{item.note}</p>}
    </li>
  );
}

export function ChatToolDetailsCard({ model }: { readonly model: DetailCardModel }) {
  return (
    <div className={styles.card} data-tool-details="">
      <div className={styles.head}>
        <span className={styles.title}>{model.title}</span>
        {model.badge ? <Badge badge={model.badge} /> : null}
      </div>
      {model.subtitle ? <p className={styles.subtitle}>{model.subtitle}</p> : null}
      <Fields fields={model.fields} />
      {model.todos !== undefined ? <TodoChecklist todos={model.todos} /> : null}
      <Lines lines={model.lines ?? []} />
      {model.body === undefined ? null : <Body body={model.body} />}
      {model.items === undefined ? null : (
        <ul className={styles.items} data-tool-detail-items="">
          {model.items.map((item, index) => (
            <Item key={`${item.title ?? "item"}:${index}`} item={item} />
          ))}
        </ul>
      )}
      {model.note ? <p className={styles.note}>{model.note}</p> : null}
    </div>
  );
}
