import type { CommandSource } from "@durable-agents/contracts";
import { SettingsArtworkShell, TextShimmer } from "@durable-agents/ui-primitives";
import type { TranscriptCommandRow } from "@durable-agents/client-transcript";
import { ChatAccordion } from "./chat-accordion.tsx";
import styles from "./chat-command-row.module.css";

/** Who ran the command, so a row the agent or the driver wrote is not read as the user's own. */
const SOURCE_LABEL: Readonly<Record<CommandSource, string>> = {
  command: "You",
  tool: "Agent",
  driver: "Driver",
};

/**
 * A running `/compact` attempt's own words (reference `message.compaction.running`,
 * `packages/client/ui-chat/src/client/locale.ts:338-343`; GenericCommandCard receives
 * them as `runningSummary` from CompactionCommandCard). The host writes the generic
 * "Running…" into the durable row, so the Chat surface names the specific work here.
 */
const COMPACT_RUNNING_SUMMARY = "Compacting context…";

/**
 * One durable command and its lifecycle. A running or failed `/compact` attempt is a
 * normal command card in flow (upstream's placement); the committed attempt is deduped
 * before placement and its checkpoint entry draws the inline compaction marker
 * instead (the once-only rule), so no attempt is named twice. A running compaction
 * keeps the generic card's shimmer line; a failed one keeps its own settlement words;
 * nothing offers a retry — a retry is a separate attempt with its own row. The leading
 * glyph is the settings shell artwork the committed compaction marker also uses;
 * upstream's `IconApiOutlineRegular` is not in this repo's primitives.
 */
export function ChatCommandRow({ row }: { row: TranscriptCommandRow }) {
  const running = row.state === "running";
  const compactRunning = row.command === "compact" && running;
  const summary = compactRunning ? COMPACT_RUNNING_SUMMARY : row.summary;
  // An unsettled attempt has no settlement to disclose: upstream's GenericCommandCard draws
  // no body while running (the summary line is the whole row), so the generic "Running…"
  // the host writes into the durable row never surfaces as a second line beside the
  // compact copy. A settled row falls back to its summary when it recorded no outcome.
  const settlement = row.outcome ?? (running ? null : row.summary);
  return (
    <div
      className={styles.row}
      data-chat-command-row={row.id}
      data-command-state={row.state}
      data-command-name={row.command}
      data-command-source={row.source}
    >
      <ChatAccordion
        findable
        icon={<SettingsArtworkShell />}
        className={styles.accordion}
        triggerClassName={styles.triggerRow}
        contentClassName={styles.body}
        trigger={
          <span className={styles.trigger}>
            <span className={styles.title}>/{row.command}</span>
            {row.source === undefined ? null : (
              <span className={styles.source}>{SOURCE_LABEL[row.source]}</span>
            )}
            <span className={styles.sep} aria-hidden="true" />
            <span
              className={styles.summary}
              data-command-summary=""
              data-command-failed={row.state === "failed" ? "" : undefined}
            >
              {running ? <TextShimmer active>{summary}</TextShimmer> : summary}
            </span>
          </span>
        }
      >
        {settlement === null ? null : (
          <p className={styles.outcome} data-command-outcome="">
            {settlement}
          </p>
        )}
      </ChatAccordion>
    </div>
  );
}
