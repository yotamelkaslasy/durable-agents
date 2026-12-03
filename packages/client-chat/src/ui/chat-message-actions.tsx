import { formatMessageClock } from "@durable-agents/client-transcript";
import { ChatBranchButton } from "./chat-branch-button.tsx";
import { ChatCopyButton } from "./chat-copy-button.tsx";
import styles from "./chat-message-actions.module.css";

export type ChatMessageActionsProps = {
  /**
   * The user message's own recorded submission time, in epoch milliseconds. Absent on a
   * session whose submissions predate the durable record; the row then draws its Copy
   * and no clock, never a zero.
   */
  time?: number | undefined;
  /** The local "now" from `useCalendarDay`: it picks the clock's day/year cut. */
  now: number;
  /** The message text Copy writes verbatim. Empty draws no Copy. */
  copyText: string;
  /** Branches the session through this message. Absent draws no Branch control. */
  onBranch?: (() => void) | undefined;
};

/**
 * The action row under one user bubble, ported from upstream's `MessageIconActions` with
 * `clock="start"` (`packages/client/ui-chat/src/client/chat/MessageIconActions.tsx:77-113`):
 * the absolute local clock is the row's **first child** and Copy follows it
 * (`chat/MessageItem.tsx:197-211`).
 *
 * The hover/focus reveal of earlier rows is the owning transcript row's
 * (`MessageIconActions.module.css:42-61` owns that opacity rule in upstream, on the row that
 * contains the actions). This component always lays the row out and paints it; the
 * parent sheet hides it through `data-chat-user-actions`, so no reveal state lives here.
 */
export function ChatMessageActions({ time, now, copyText, onBranch }: ChatMessageActionsProps) {
  // No slot has content: reserve no row for a message with no clock, no text to copy and
  // no branch action. A lone slot still draws, so an attachment-only message keeps its clock.
  if (time === undefined && copyText.length === 0 && onBranch === undefined) return null;

  return (
    <div className={styles.actions} data-chat-user-actions="">
      {time === undefined ? null : (
        <span className={styles.clock} data-message-clock="">
          {formatMessageClock(time, now)}
        </span>
      )}
      <span className={styles.copyWrapper}>
        <ChatCopyButton text={copyText} />
      </span>
      {onBranch === undefined ? null : (
        <ChatBranchButton
          label="Branch from this message"
          hint="Branch from here"
          onBranch={onBranch}
        />
      )}
    </div>
  );
}
