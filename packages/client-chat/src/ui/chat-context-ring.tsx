import type { ContextBreakdownView } from "@durable-agents/contracts";
import { formatCompactTokens } from "@durable-agents/client-transcript";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import styles from "./chat-context-ring.module.css";

type ChatContextRingProps = {
  /** Current provider-anchored or estimated prompt pressure. Zero draws nothing. */
  usedTokens: number;
  /** Session model window. Zero draws nothing. */
  contextWindow: number;
  /**
   * Heuristic composition of the loaded transcript. Absent draws today's single
   * occupancy bar and no legend rows; the host omits it when it has no estimate.
   */
  contextBreakdown?: ContextBreakdownView | undefined;
};

type BarSegment = {
  readonly key: string;
  readonly tint: string | undefined;
  readonly width: number;
};

/**
 * Panel legend rows in bar-segment order, with upstream `ContextMeter`'s `ROWS` and copy
 * ("System prompt", "Tool definitions", "Messages"). The tint classes are upstream
 * swatch/segment pairing mapped onto existing `--da-*` aliases. A part the record
 * does not carry stays listed and reads `Not recorded`; it contributes no width.
 */
const BREAKDOWN_PARTS: readonly {
  readonly key: "systemTokens" | "toolsTokens" | "messageTokens";
  readonly label: string;
  readonly tint: string | undefined;
}[] = [
  { key: "systemTokens", label: "System prompt", tint: styles.partSystem },
  { key: "toolsTokens", label: "Tool definitions", tint: styles.partTools },
  { key: "messageTokens", label: "Messages", tint: styles.partMessages },
];

/** A bucket the record does not carry reads this, never a zero it never measured. */
const NOT_RECORDED = "Not recorded";

/**
 * Context occupancy beside the cumulative usage reading. The numerator is
 * current prompt pressure, not session spend.
 * A zero used count or a zero window draws no ring: there is nothing to read.
 * The click-open panel keeps the existing `Popover` primitive and ports upstream's
 * `ContextMeter` content: the occupancy header, a bar whose colored parts are the
 * heuristic breakdown's proportions, and one legend row per part. Token counts use
 * the one shared compact formatter (`client-transcript`, upstream's `number.thousand` /
 * `number.million` templates, uppercase `K`/`M`); this file keeps no copy.
 */
export function ChatContextRing({
  usedTokens,
  contextWindow,
  contextBreakdown,
}: ChatContextRingProps) {
  const windowKnown = Number.isFinite(contextWindow) && contextWindow > 0;
  const used = Number.isFinite(usedTokens) && usedTokens > 0 ? usedTokens : 0;
  if (!windowKnown || used === 0) return null;

  const ratio = Math.min(1, used / contextWindow);
  const percent = Math.max(1, Math.round(ratio * 100));
  const percentLabel = ratio < 0.005 ? "<1" : String(percent);
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  const fill = circumference * (Math.max(percent, 1) / 100);
  const ariaLabel = `${percentLabel}% of context used`;
  const underOne = percentLabel === "<1";
  const fillClass =
    ratio >= 0.85 ? styles.ringCritical : ratio >= 0.6 ? styles.ringWarning : styles.ringNormal;

  // The bar's overall length stays the provider-exact percent; the heuristic
  // breakdown only proportions its colored parts. The total sums every recorded part,
  // so an absent part adds no tokens. A zero-width part is dropped instead of
  // rendered: `.usageSegment`'s min width keeps a hairline part visible, which at 0%
  // occupancy would draw a filled bar over an empty context (upstream's rule).
  const breakdownTotal =
    contextBreakdown === undefined
      ? 0
      : BREAKDOWN_PARTS.reduce((total, part) => total + (contextBreakdown[part.key] ?? 0), 0);
  const segments: readonly BarSegment[] =
    contextBreakdown === undefined || breakdownTotal === 0
      ? [{ key: "total", tint: undefined, width: percent }]
      : BREAKDOWN_PARTS.map((part) => ({
          key: part.key,
          tint: part.tint,
          width: (percent * (contextBreakdown[part.key] ?? 0)) / breakdownTotal,
        })).filter((segment) => segment.width > 0);

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        data-composer-stat="context"
        className={cn(styles.trigger, ratio >= 0.6 && styles.ringElevated)}
      >
        <svg viewBox="0 0 14 14" className={styles.ringIcon} aria-hidden>
          <circle
            cx="7"
            cy="7"
            r={radius}
            fill="none"
            className={styles.ringTrack}
            strokeWidth="2"
          />
          <circle
            cx="7"
            cy="7"
            r={radius}
            fill="none"
            className={fillClass}
            strokeWidth="2"
            strokeDasharray={`${fill} ${circumference}`}
            strokeLinecap="round"
            transform="rotate(-90 7 7)"
          />
        </svg>
        <span className={styles.ringReading}>{percentLabel}%</span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        role="dialog"
        aria-label={ariaLabel}
        className={styles.popover}
      >
        <PopoverHeader className={styles.popoverHeader}>
          <PopoverTitle className={styles.popoverTitle}>
            <span className={styles.percent}>
              {underOne ? <span className={styles.none}>&lt;</span> : null}
              {underOne ? 1 : percent}%
            </span>
            <span className={styles.note}>of context used</span>
          </PopoverTitle>
          <span className={styles.tokenCount}>
            ~{formatCompactTokens(used)} / {formatCompactTokens(contextWindow)}
          </span>
        </PopoverHeader>
        <div className={styles.usageBar}>
          {segments.map((segment) => (
            <div
              key={segment.key}
              data-slot="context-segment"
              data-context-part={segment.key}
              className={cn(styles.usageSegment, segment.tint)}
              style={{ width: `${segment.width}%` }}
            />
          ))}
        </div>
        {contextBreakdown === undefined ? null : (
          <dl className={styles.breakdownRows}>
            {BREAKDOWN_PARTS.map((part) => {
              const tokens = contextBreakdown[part.key];
              return (
                <div key={part.key} className={styles.breakdownRow}>
                  <dt className={styles.breakdownTerm}>
                    <span className={cn(styles.swatch, part.tint)} aria-hidden />
                    {part.label}
                  </dt>
                  <dd
                    className={styles.breakdownValue}
                    data-recorded={tokens === undefined ? "false" : "true"}
                  >
                    {tokens === undefined ? NOT_RECORDED : `~${formatCompactTokens(tokens)}`}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </PopoverContent>
    </Popover>
  );
}
