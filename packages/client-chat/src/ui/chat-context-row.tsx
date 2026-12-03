import type { SourcedContextView } from "@durable-agents/contracts";
import { formatMessageClock, sourcedContextProvenance } from "@durable-agents/client-transcript";
import { IconDownloadRegular, IconMessageRegular } from "@durable-agents/ui-primitives";

import { ChatAccordion } from "./chat-accordion.tsx";
import styles from "./chat-context-row.module.css";

/** Upstream `message.contextInjection`: the role a sourced model-facing record plays. */
const CONTEXT_INJECTION = "Context injection";

/** The distinct role a user-invoked skill plays; its name is the source fact beside it. */
const SKILL_INVOCATION = "Skill invocation";

/**
 * The reader-facing words for the sources this host records. The row keeps the
 * reference's `Context injection · <source>` shape instead of collapsing the
 * source into the role title, so the two facts stay independently readable.
 */
const CONTEXT_LABELS: Record<string, string> = {
  "agent-instructions": "Agent instructions",
  "runtime-context": "Runtime context",
  "skill-catalog": "Skill catalog",
  "session-reference": "Recalled sessions",
  "loop-hygiene": "Loop check",
  time: "Time reading",
  skill: "Skill",
};

/** The role title over the source label. A skill names its invocation instead. */
function contextTitle(skillName: string | undefined): string {
  return skillName === undefined || skillName === "" ? CONTEXT_INJECTION : SKILL_INVOCATION;
}

/**
 * The record's source label, beside the role title. A user-invoked skill's own
 * name is the fact worth reading; an unnamed record falls back to its declared form,
 * and then to no label at all rather than inventing a source.
 */
function contextLabel(
  context: SourcedContextView | undefined,
  skillName: string | undefined,
): string | undefined {
  if (skillName !== undefined && skillName !== "") return skillName;
  const source = context?.source;
  if (source !== undefined && source !== "") return CONTEXT_LABELS[source] ?? source;
  const form = context?.form;
  return form === undefined || form === "" ? undefined : form;
}

/** The reference's own context glyph; a session recall carries the recall mark. */
function contextIcon(source: string | undefined) {
  return source === "session-reference" ? <IconMessageRegular /> : <IconDownloadRegular />;
}

export type ChatContextRowProps = {
  /** The presenter's sourced context. Absent on a hand-written record, which stays opaque. */
  readonly context?: SourcedContextView | undefined;
  /** The invoked skill's name, when this row presents a `da.skill-invocation` entry. */
  readonly skillName?: string | undefined;
  /** The model-facing body the row discloses. */
  readonly text: string;
  /** The calendar-day seat that picks the clock's day/year cut (`useCalendarDay`). */
  readonly now: number;
};

/**
 * One sourced context record as the reference's quiet flow row: agent instructions,
 * the runtime snapshot, a session recall, a time reading or a user-invoked skill.
 * Upstream draws every logged non-user message as a context node with its durable
 * source, producer and form (`packages/client/ui-chat/src/client/chat/ContextInjectionRow.tsx`);
 * this host has no context node kind, so the row is drawn in the reader's flow: a
 * submission's batch follows the user bubble it prepared, while a row admitted during
 * a run keeps its own stream position.
 *
 * The row is the transcript's shared 24px disclosure (`ChatAccordion`): a leading
 * context glyph that becomes a chevron on hover or open, then `Context injection ·
 * <source> · <one-line account>`, with the record's own clock trailing. The body is
 * the reference's indented code-block window: the writer's provenance detail first,
 * then the model-facing text. A record no source can name stays attributable through
 * its raw source label rather than disappearing.
 */
export function ChatContextRow({ context, skillName, text, now }: ChatContextRowProps) {
  const title = contextTitle(skillName);
  const label = contextLabel(context, skillName);
  const timestamp = context?.timestamp;
  const provenance = context === undefined ? null : sourcedContextProvenance(context);
  return (
    <section
      className={styles.root}
      data-chat-context=""
      {...(context?.source === undefined ? {} : { "data-chat-context-source": context.source })}
      {...(context?.form === undefined ? {} : { "data-chat-context-form": context.form })}
    >
      <ChatAccordion
        icon={contextIcon(context?.source)}
        trigger={
          <>
            <span className={styles.title}>{title}</span>
            {label === undefined ? null : (
              <>
                {" "}
                <span className={styles.sep} aria-hidden="true" />{" "}
                <span className={styles.label}>{label}</span>
              </>
            )}
            {provenance === null ? null : (
              <>
                {" "}
                <span className={styles.sep} aria-hidden="true" />{" "}
                <span
                  className={styles.summary}
                  title={provenance.preview}
                  data-chat-context-summary=""
                >
                  {provenance.preview}
                </span>
              </>
            )}
            {timestamp === undefined ? null : (
              <>
                {" "}
                <time className={styles.time} dateTime={new Date(timestamp).toISOString()}>
                  {formatMessageClock(timestamp, now)}
                </time>
              </>
            )}
          </>
        }
      >
        <div className={styles.frame} data-chat-context-body="">
          {provenance?.detail === undefined ? null : (
            <p className={styles.provenance} data-chat-context-provenance="">
              {provenance.detail}
            </p>
          )}
          <p className={styles.content}>{text}</p>
        </div>
      </ChatAccordion>
    </section>
  );
}
