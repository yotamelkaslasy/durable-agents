import { useState } from "react";
import type { CompactionView } from "@durable-agents/contracts";
import {
  IconChevronDownRegular,
  IconChevronRightRegular,
  SettingsArtworkShell,
} from "@durable-agents/ui-primitives";

import { ChatMarkdown } from "./chat-markdown.tsx";
import styles from "./chat-compaction-item.module.css";

/**
 * The counts sentence upstream prints beside the marker title
 * (`locale.ts:338-343`, `message.compaction.completed`). The view can carry the
 * two counts; pi-durable 1.3.0 records neither, so the absent view falls through
 * to the summary line instead of inventing a number.
 */
function countsLabel(shadowedCount: number, shadowedTokens: number): string {
  return `Compacted ${shadowedCount} history items (~${shadowedTokens} tokens)`;
}

/**
 * One committed compaction, drawn inline at the checkpoint's stream position: the
 * Upstream `CompactionItem` port (`chat/CompactionItem.tsx:31-75`). The header is a
 * single flex button — leading glyph, hover/focus disclosure, title, separator and
 * an ellipsized summary — and the body is the summary markdown, revealed only when
 * the view carries a summary. The glyph is the settings shell artwork: upstream leads
 * with `IconApiOutlineRegular`, which this repo's primitives do not have.
 *
 * There is no live or failed state here: the host draws this only for a landed
 * checkpoint, and neither the marker nor this repo has a retry affordance (the
 * trajectory owns an attempt's live/failed request row).
 */
export function ChatCompactionItem({ compaction }: { compaction: CompactionView }) {
  const [expanded, setExpanded] = useState(false);
  const summary =
    compaction.summary !== undefined && compaction.summary.trim() !== ""
      ? compaction.summary
      : null;
  const expandable = summary !== null;
  const open = expandable && expanded;
  const title = compaction.manual ? "Manual Context compaction" : "Context compacted";
  const summaryLine =
    compaction.shadowedCount !== undefined && compaction.shadowedTokens !== undefined
      ? countsLabel(compaction.shadowedCount, compaction.shadowedTokens)
      : expandable
        ? "View compaction summary"
        : "Compaction summary unavailable";
  return (
    <div
      className={styles.row}
      data-chat-compaction-item=""
      data-compaction-title={compaction.manual ? "manual" : "automatic"}
    >
      <button
        type="button"
        className={styles.button}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => {
          setExpanded((value) => !value);
        }}
      >
        <span className={styles.leading} aria-hidden="true">
          <span className={styles.contextIcon} data-compaction-icon="context">
            <SettingsArtworkShell />
          </span>
          <span
            className={styles.disclosureIcon}
            data-compaction-disclosure={open ? "expanded" : "collapsed"}
          >
            {open ? <IconChevronDownRegular /> : <IconChevronRightRegular />}
          </span>
        </span>
        <span className={styles.title}>{title}</span>
        <span className={styles.separator} aria-hidden="true" />
        <span className={styles.summary} data-compaction-summary="">
          {summaryLine}
        </span>
      </button>
      {open && summary !== null ? (
        <div className={styles.body} data-compaction-body="">
          <ChatMarkdown text={summary} />
        </div>
      ) : null}
    </div>
  );
}
