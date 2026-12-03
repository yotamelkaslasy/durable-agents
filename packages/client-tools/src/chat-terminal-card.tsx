import {
  normalizeTerminalOutput,
  TerminalBlock,
  type TerminalFoldLabels,
} from "@durable-agents/ui-primitives";

import { ChatToolDetailsCard } from "./chat-tool-details-card.js";
import styles from "./chat-terminal-card.module.css";
import {
  TERMINAL_BLOCK_COPY,
  TERMINAL_FOLD_COPY,
  TERMINAL_NO_RESULTS,
  TERMINAL_OUTPUT_TRUNCATED,
  terminalListReceipts,
  terminalPendingReceipt,
  terminalReceipt,
  terminalRunState,
  terminalExitLabel,
  terminalWaitCopy,
  type TerminalCardView,
  type TerminalListView,
  type TerminalPendingView,
  type TerminalReceipt,
  type TerminalSendView,
} from "./terminal-tool-view.js";

/**
 * The committed `terminal_*` call's card.
 *
 * **`terminal_send`** is one `TerminalBlock` (`packages/ui-primitives/src/terminal-block.tsx`),
 * ported from upstream's terminal card: the typed text is the command banner's command (the empty
 * string is upstream's `(send input)` placeholder), the viewport is the body, the run-state mark and
 * its worded label come from `sessionStatus`, the status pill from the settle's own exit code or
 * signal, and `Terminal {sessionId}` is the card's one description line (`terminal.session`).
 * The wait reason is upstream's `[wait: <reason>]` model marker drawn as the card's settle-cause line:
 * the host commits the reason, and upstream's model-facing text is not this card's channel.
 *
 * **One run-state adaptation.** Upstream derives the block's `running` from the call's own stage, so
 * a settled send reads Done there even while the shell lives on. This host commits the
 * *session* status in the send result, so the card states the terminal's state (Running while
 * the shell is live, Failed/Done once it exited) — a richer, recorded fact, named as the wave-3
 * deviation rather than inferred from the call stage.
 *
 * **The other calls** are receipts in the shipped `DetailCardModel` vocabulary
 * (`ChatToolDetailsCard`): open's `Started` badge, type and startup code block; a background
 * send's upstream title "Send to terminal <id> in background" with its "started background job <id>"
 * body; read's `Lines begin–end of total` subtitle, truncation note and page block; list's count
 * caption and one row per session with type/process id/exited code/signal; signal's
 * `Signal delivered` badge with the signal and process group; close's `Closed`/`Closing` badge.
 *
 * **The name+details seam.** This repo has no `presentCall`/`presentationMeta` seam, so the card
 * renders the committed `details` alone: no byte, path or state is derived that the host did not
 * record, and the caller keeps its raw In/Out text whenever the decoder returns null or the
 * failure view.
 */

/**
 * The shipped `TerminalBlock`'s documented default height cap (`terminal-block.tsx:12`,
 * `TERMINAL_BLOCK_MAX_LINES` there is module-private). This card passes it explicitly so it can
 * decide which of the primitive's two cap markers the body needs; a drift in the primitive's
 * default is a one-line fix here, not a copy divergence.
 */
const TERMINAL_BLOCK_MAX_LINES = 16;

/**
 * The visible line count the shipped block will render, read the same way it reads its own
 * output (`terminal-block.tsx:18-23`): the normalized body without its trailing terminator.
 */
function visibleLineCount(text: string): number {
  if (text === "") return 0;
  const body = normalizeTerminalOutput(text);
  const trimmed = body.endsWith("\n") ? body.slice(0, -1) : body;
  return trimmed.split("\n").length;
}

/** The static cap marker's text: the host's upstream truncation, with no line count invented. */
function truncationCapText(): string {
  return TERMINAL_OUTPUT_TRUNCATED;
}

/**
 * The send card's body. The primitive draws one cap marker at a time — the interactive fold when
 * `foldLabels` is supplied, the static `capText` otherwise (`terminal-block.tsx:207-233`) — so
 * the card measures the body: a body past the cap gets upstream's fold copy, and the host's upstream
 * truncation is stated under the block; a body that fits gets the static truncation marker when
 * the details carried `truncated`. That keeps the fold control meaningful (it never says
 * "0 more lines") without dropping either recorded fact.
 */
function SendCard({ view }: { readonly view: TerminalSendView }) {
  const run = terminalRunState(view.sessionStatus);
  const pill = terminalExitLabel(view.sessionStatus);
  const capped = visibleLineCount(view.viewport) > TERMINAL_BLOCK_MAX_LINES;
  const foldLabels: TerminalFoldLabels | undefined = capped ? TERMINAL_FOLD_COPY : undefined;
  return (
    <div className={styles.card} data-tool-terminal="send">
      <TerminalBlock
        output={view.viewport}
        truncated={view.truncated && !capped}
        maxLines={TERMINAL_BLOCK_MAX_LINES}
        emptyText={TERMINAL_BLOCK_COPY.noOutput}
        capText={truncationCapText}
        foldLabels={foldLabels}
        head={{
          command: view.text === "" ? TERMINAL_BLOCK_COPY.sendInput : view.text,
          state: run.state,
          stateLabel: run.label,
          ...(pill === null ? {} : { pill }),
        }}
      />
      {capped && view.truncated ? (
        <p className={styles.note} data-tool-terminal-truncated="">
          {TERMINAL_OUTPUT_TRUNCATED}
        </p>
      ) : null}
      <p className={styles.description}>
        <span>{TERMINAL_BLOCK_COPY.session(view.sessionId)}</span>
        <span className={styles.wait} data-tool-terminal-wait="">
          {terminalWaitCopy(view.waitReason)}
        </span>
      </p>
    </div>
  );
}

/** A receipt card plus the recorded text it shows in its code block, when it has one. */
function ReceiptCard({
  kind,
  receipt,
}: {
  readonly kind: "open" | "background" | "read" | "signal" | "close" | "pending";
  readonly receipt: TerminalReceipt;
}) {
  return (
    <div className={styles.card} data-tool-terminal={kind}>
      <ChatToolDetailsCard model={receipt.card} />
      {receipt.code === null ? null : (
        <pre className={styles.code} data-tool-terminal-code="">
          {normalizeTerminalOutput(receipt.code)}
        </pre>
      )}
    </div>
  );
}

/** The `terminal_list` card: upstream's count caption and one recorded row per session. */
function ListCard({ view }: { readonly view: TerminalListView }) {
  const list = terminalListReceipts(view);
  return (
    <div className={styles.card} data-tool-terminal="list">
      <p className={styles.caption} data-tool-terminal-count="">
        {list.caption}
      </p>
      {list.rows.length === 0 ? (
        <p className={styles.note}>{TERMINAL_NO_RESULTS}</p>
      ) : (
        list.rows.map((row, index) => <ChatToolDetailsCard key={index} model={row} />)
      )}
    </div>
  );
}

/**
 * The running card a still-arriving call draws. A `terminal_send` in flight is the primitive's
 * banner-only running block (upstream draws the same running card with its command, no session line
 * beyond the description it knows); the other five keep the receipt vocabulary with upstream's
 * `Running…` note, because no result exists to derive a receipt from.
 */
function PendingCard({ view }: { readonly view: TerminalPendingView }) {
  if (view.tool !== "terminal_send")
    return <ReceiptCard kind="pending" receipt={terminalPendingReceipt(view)} />;
  return (
    <div className={styles.card} data-tool-terminal="pending">
      <TerminalBlock
        output=""
        running
        maxLines={TERMINAL_BLOCK_MAX_LINES}
        head={{
          command:
            view.text === "" || view.text === null ? TERMINAL_BLOCK_COPY.sendInput : view.text,
          state: "ongoing",
          stateLabel: TERMINAL_BLOCK_COPY.running,
        }}
      />
      {view.sessionId === null ? null : (
        <p className={styles.description}>
          <span>{TERMINAL_BLOCK_COPY.session(view.sessionId)}</span>
        </p>
      )}
    </div>
  );
}

/**
 * One decoded terminal call's card. The caller renders this only for a card view
 * (`isTerminalCardView`); a failure view keeps the row's own failure body instead.
 */
export function ChatTerminalCard({ model }: { readonly model: TerminalCardView }) {
  switch (model.kind) {
    case "send":
      return <SendCard view={model} />;
    case "list":
      return <ListCard view={model} />;
    case "pending":
      return <PendingCard view={model} />;
    case "open":
    case "background":
    case "read":
    case "signal":
    case "close":
      return <ReceiptCard kind={model.kind} receipt={terminalReceipt(model)} />;
  }
}
