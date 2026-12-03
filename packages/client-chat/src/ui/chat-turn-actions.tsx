import type { TurnView } from "@durable-agents/contracts";
import { formatTurnClock } from "@durable-agents/client-transcript";
import { ChatBranchButton } from "./chat-branch-button.tsx";
import { ChatCopyButton } from "./chat-copy-button.tsx";
import { ChatTurnUsage } from "./chat-turn-usage.tsx";
import styles from "./chat-turn-actions.module.css";

/** The reference's footer composition: the turn's own clock only. */
function turnFooter(view: TurnView): string {
  const epoch = view.closedAt ?? view.openedAt;
  if (epoch === undefined) return "";
  return formatTurnClock(epoch);
}

export type ChatTurnActionsProps = {
  /** The durable turn's index, the row's own address. */
  turn: number;
  /**
   * The turn bracket the row reads its clock and its totals from. Absent means the turn
   * is role-derived and the host recorded no bracket: the row then draws no clock and no
   * usage pill, and the copy control — which needs no bracket — still renders.
   */
  view?: TurnView | undefined;
  /** The closing reply's text, copied verbatim. */
  copyText: string;
  /**
   * Branches the session through the reply that closes this Turn. Absent leaves the
   * cluster with copy, clock and usage only, so a caller without `session.fork` draws no
   * fork control.
   */
  onBranch?: (() => void) | undefined;
};

/**
 * One durable action row per completed Turn: the fork control, copy, the turn's own clock,
 * and — when the turn recorded tokens — the usage pill. The assistant reply prints none of
 * this itself. The fork control leads the row, as the message action row's does, so the two
 * boundary controls sit in the same seat.
 */
export function ChatTurnActions({ turn, view, copyText, onBranch }: ChatTurnActionsProps) {
  const footer = view === undefined ? "" : turnFooter(view);

  return (
    <div className={styles.turnActions} data-chat-turn-actions="" data-chat-turn={turn}>
      {copyText ? (
        <ChatCopyButton text={copyText} label="Copy turn" feedbackMs={1000} gateReclicks />
      ) : null}
      {onBranch === undefined ? null : (
        <ChatBranchButton
          label="Branch from this turn"
          hint="Branch from here"
          onBranch={onBranch}
        />
      )}
      {view === undefined ? null : <ChatTurnUsage view={view} />}
      {footer.length > 0 ? (
        <span className={styles.turnClock} data-chat-turn-footer={turn}>
          {footer}
        </span>
      ) : null}
    </div>
  );
}
