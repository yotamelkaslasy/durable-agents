import { cn } from "../lib/cn.ts";
import {
  IconCheckCircleMedium,
  IconTerminalRegular,
  IconWarningMedium,
} from "@durable-agents/ui-primitives";

import { ChatAccordion } from "./chat-accordion.tsx";
import styles from "./chat-code-mode-events.module.css";

/**
 * Code Mode's live activity rows, ported from
 * `apps/web/src/features/ai/ui/chat-code-mode-events.tsx:1-96`.
 *
 * **Adapted producer.** The reference derives its `CodeModeEvent[]` from its client-side
 * TypeScript runner's stream and remembers it in a Zustand store, so a remount does not
 * lose it (`stores/chat-code-mode-activity-store`). This host runs Code Mode on the host
 * (pi-durable's QuickJS `codemode` tool) and publishes the live nested calls as
 * `SessionView.codeModeActivity`; `codeModeEventsFromActivity` adapts those facts to this
 * component's rows, which the chat page passes in. Only the host-fed call/result/error rows
 * are carried: the reference's console and execution markers have no producer here and are
 * not modeled. The store seam is not ported: the host removes the live slots when the call
 * settles, and the committed tool row keeps the calls in its details. At zero events the
 * component renders nothing — the reference's own empty branch.
 */

/** One Code Mode activity event, as the host-fed adaptation models it. */
export type CodeModeEvent = {
  readonly type:
    | "code_mode:external_call"
    | "code_mode:external_result"
    | "code_mode:external_error";
  readonly message: string;
};

const EVENT_ICON = {
  "code_mode:external_call": IconTerminalRegular,
  "code_mode:external_result": IconCheckCircleMedium,
  "code_mode:external_error": IconWarningMedium,
} as const;

const EVENT_TONE = {
  "code_mode:external_call": styles.neutral,
  "code_mode:external_result": styles.success,
  "code_mode:external_error": styles.error,
} as const;

const EVENT_KIND = {
  "code_mode:external_call": "Call",
  "code_mode:external_result": "Result",
  "code_mode:external_error": "Error",
} as const;

/** The header's state word: the last event's kind, or null for the empty run. */
function runState(events: readonly CodeModeEvent[]): CodeModeEvent["type"] | null {
  return events[events.length - 1]?.type ?? null;
}

export function ChatCodeModeEvents({ events }: { readonly events: readonly CodeModeEvent[] }) {
  const state = runState(events);
  if (state === null) return null;

  return (
    <section className={styles.root} aria-label="Code Mode activity">
      <ChatAccordion
        icon={<IconTerminalRegular />}
        trigger={
          <>
            <span className={styles.kind}>Code Mode</span>
            <span className={styles.sep} aria-hidden="true" />
            <span className={styles.summary}>
              {events.length === 1 ? "1 step" : `${events.length} steps`}
            </span>
            <span className={styles.sep} aria-hidden="true" />
            <span className={styles.state}>{EVENT_KIND[state]}</span>
          </>
        }
        contentClassName={styles.body}
      >
        <ol className={styles.list} aria-live="polite" aria-relevant="additions text">
          {events.map((event, index) => {
            const Icon = EVENT_ICON[event.type];
            return (
              <li key={`${event.type}-${index}`} className={styles.event}>
                <span className={styles.eventGlyph} aria-hidden="true">
                  <Icon />
                </span>
                <span className={styles.eventKind}>{EVENT_KIND[event.type]}</span>
                <span className={styles.eventSep} aria-hidden="true" />
                <span className={cn(styles.eventText, EVENT_TONE[event.type])}>
                  {event.message}
                </span>
              </li>
            );
          })}
        </ol>
      </ChatAccordion>
    </section>
  );
}
