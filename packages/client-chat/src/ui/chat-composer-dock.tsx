import type { ReactElement, ReactNode } from "react";
import type {
  ContextBreakdownView,
  SessionStatsView,
  UsageSummary,
} from "@durable-agents/contracts";
import {
  IconDatabaseRegular,
  IconGaugeRegular,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@durable-agents/ui-primitives";
import { cacheHitPercent, formatCompactTokens } from "@durable-agents/client-transcript";
import { ChatContextRing } from "./chat-context-ring.tsx";
import styles from "./chat-composer-dock.module.css";

/**
 * The composer dock's readings — session statistics, token usage, and context
 * occupancy — as the reference renders them: small tertiary pills under the
 * card, each opening its own panel above the trigger. Ported from upstream
 * `StatsPills.tsx`, with the data model adapted to this host:
 *
 * - `stats` is `SessionView.sessionStats`, the host's durable whole-log fold
 *   (counts and wall times over every committed entry, not the loaded window).
 *   Absent until the first request commits; the pill is drawn only once a step
 *   is counted, so no zero is ever stated as a measurement.
 * - `usage` is `SessionView.usage` (input/output/cache read/cache write/reasoning/cost).
 *   The cache and reasoning counters are optional recorded facts: a row is drawn only
 *   for a counter the session ledger carried, never as a zero it did not measure.
 *   The cache-hit percentage uses the same recorded-only rule — an unrecorded cache
 *   counter draws no reading, never 0%.
 *   Reasoning is a subset of output, so it is labelled as such and never added to the
 *   pill's total.
 * - The context ring stays the existing `ChatContextRing`, which now also takes
 *   the host's heuristic `contextBreakdown` for its click-open panel.
 */
export type ChatComposerDockProps = {
  /** Whole-log statistics. Absent, or zero counted steps, draws no statistics pill. */
  stats?: SessionStatsView | undefined;
  /** Session usage. Absent or zero draws no usage pill. */
  usage: UsageSummary | null;
  /**
   * The context ring's numerator: `contextPressure.projectedTokens`, falling back to
   * `contextPressure.pressureTokens`, else 0 (`chat-panel.tsx` passes it). Prompt
   * pressure, never session spend — the ring's own reading, not `usage.input`.
   */
  usedTokens: number;
  /** `contextPressure.contextWindow`; the context ring's denominator, not `SessionModel`. */
  contextWindow: number;
  /** Heuristic composition of the loaded transcript. Absent draws no breakdown rows. */
  contextBreakdown?: ContextBreakdownView | undefined;
};

type DockRow = { label: string; value: string };

/** The reference's own whole-Turn duration format (reference `utils/turn-stats.ts:87-104`). */
function formatDurationMs(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) return `${Math.round(clamped / 100) / 10}s`;
  const totalSeconds = Math.round(clamped / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    if (minutes === 0 && seconds === 0) return `${hours}h`;
    if (seconds === 0) return `${hours}h${minutes}m`;
    return `${hours}h${minutes}m${seconds}s`;
  }
  return seconds === 0 ? `${minutes}m` : `${minutes}m${seconds}s`;
}

/**
 * Decode throughput: whole tokens from ten up, one decimal below (reference
 * `message-chrome.ts:71` `formatTokensPerSecond`).
 */
export function formatTokensPerSecond(tps: number): string {
  const clamped = Math.max(0, tps);
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10);
}

/**
 * Exact token counts with digit grouping from the seat, not the process locale
 * (reference `utils/token-usage.ts:148-154`).
 */
function formatExactTokens(n: number): string {
  const digits = String(Math.round(n));
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return groups.join(",");
}

/**
 * A recorded USD cost. `pi-ai` records `usage.cost.total` in dollars with the
 * provider's precision, and marks it `totalFromProvider` only when the provider billed
 * it; a total without that flag is the catalog estimate, so it reads with a `~` rather
 * than as a charge. Cents are the readable unit, and a sub-cent total keeps four
 * decimals so a real charge is never stated as `$0.00`.
 * Upstream has no cost projection or cost panel; this format is a local reading.
 */
function formatCostUsd(value: number, fromProvider: boolean): string {
  const absolute = Math.abs(value);
  const rendered =
    absolute === 0
      ? "$0.00"
      : absolute >= 0.01
        ? `$${value.toFixed(2)}`
        : absolute >= 0.0001
          ? `$${value.toFixed(4)}`
          : "<$0.0001";
  return fromProvider ? rendered : `~${rendered}`;
}

function Row({ label, value }: DockRow) {
  return (
    <>
      <dt className={styles.rowLabel}>{label}</dt>
      <dd className={styles.rowValue}>{value}</dd>
    </>
  );
}

type DockPillProps = {
  icon: ReactNode;
  label: string;
  /** A second reading joined to the label by upstream's separator glyph. */
  reading?: string | undefined;
  ariaLabel?: string;
  title: string;
  titleValue?: string;
  rows: DockRow[];
};

function DockPill({ icon, label, reading, ariaLabel, title, titleValue, rows }: DockPillProps) {
  // Upstream's `reading()`: one or two segments joined by a separator glyph
  // (`StatsPills.tsx:147-158`); the accessible name spells the join out.
  const full = reading === undefined ? label : `${label} · ${reading}`;
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        className={styles.pill}
        aria-label={ariaLabel ?? full}
        aria-haspopup="dialog"
        data-composer-stat={title}
      >
        {icon}
        <span className={styles.pillLabel}>
          {label}
          {reading === undefined ? null : (
            <>
              <span className={styles.sep} aria-hidden>
                ·
              </span>
              {reading}
            </>
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        role="dialog"
        aria-label={title}
        className={styles.panel}
      >
        <div className={styles.panelTitle}>
          <span className={styles.panelTitleLabel}>
            {icon}
            {title}
          </span>
          {titleValue === undefined ? null : (
            <span className={styles.panelTitleValue}>{titleValue}</span>
          )}
        </div>
        <div className={styles.panelRule} aria-hidden />
        <dl className={styles.rows}>
          {rows.map((row) => (
            <Row key={row.label} label={row.label} value={row.value} />
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A reading that cannot open a panel is not a control: it keeps the resting tone
 * and no hover, the same box as a pill (reference `DockReading`).
 */
function DockReading({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className={styles.reading} data-composer-stat="reading">
      {icon}
      <span className={styles.pillLabel}>{label}</span>
    </span>
  );
}

/**
 * Upstream's `ActivityPill`, detailed presentation only (reference
 * `StatsPills.tsx:247-294`). Deliberate local deviation: upstream also offers a
 * user-selectable Compact performance mode whose Activity pill is the speed
 * reading alone; this host has no performance-mode preference, so only the
 * detailed counts + speed reading and its dialog are ported.
 */
function ActivityPill({ stats }: { stats: SessionStatsView | undefined }) {
  if (stats === undefined || stats.steps === 0) return null;
  // A rate needs both a decode clock and the output tokens measured over it.
  const speed =
    stats.decodeMs > 0 && stats.decodeTokens > 0
      ? `${formatTokensPerSecond(stats.decodeTokens / (stats.decodeMs / 1000))} tok/s`
      : null;
  const counts = `${stats.turns} turns ${stats.steps} steps`;
  const label = speed === null ? counts : `${counts} · ${speed}`;
  const rows: DockRow[] = [];
  if (stats.llmMs > 0) rows.push({ label: "LLM time", value: formatDurationMs(stats.llmMs) });
  if (stats.toolMs > 0) rows.push({ label: "Tool time", value: formatDurationMs(stats.toolMs) });
  if (stats.ttftSteps > 0) {
    rows.push({
      label: "Avg time to first token (TTFT)",
      value: formatDurationMs(stats.ttftMs / stats.ttftSteps),
    });
  }
  if (speed !== null) {
    rows.push({ label: "Tokens per second (TPS)", value: speed });
  }
  const icon = <IconGaugeRegular className={styles.icon} aria-hidden />;
  // A window without one timed figure has no dialog rows to show, so the pill
  // stays a plain reading instead of a button opening an empty dialog.
  if (rows.length === 0) return <DockReading icon={icon} label={label} />;
  return (
    <DockPill
      icon={icon}
      label={label}
      ariaLabel={`Session statistics: ${label}`}
      title="Session statistics"
      titleValue={counts}
      rows={rows}
    />
  );
}

function UsagePill({ usage }: { usage: UsageSummary | null }) {
  if (usage === null) return null;
  // `pi-ai`'s prompt-side billing buckets are disjoint: uncached input, cache read
  // and cache write. The reading totals every one of them plus output, which is the
  // reference pill's own aggregate (upstream `billedInputTokens` + output).
  const cacheRead = usage.cacheRead ?? 0;
  const cacheWrite = usage.cacheWrite ?? 0;
  const total = usage.input + cacheRead + cacheWrite + usage.output;
  // A session that has not billed yet says nothing (reference gate).
  if (total === 0) return null;
  const totalText = `${formatCompactTokens(total)} tok`;
  // The reference's session ratio over the input side: cache read / (input + cache read
  // + cache write), absent until the ledger records a cache-read counter
  // (reference `StatsPills.tsx:101-120,303-330`). One decimal, like the Turn dialog, so
  // the pill states the `50.9M tok · Cache hit 99.5%` shape the user asked for
  // (2026-10-25); upstream's session default is integer-only.
  const cacheHit = cacheHitPercent(usage, 1);
  const cacheHitText = cacheHit === null ? null : `Cache hit ${cacheHit}%`;
  // The reference's session usage rows, on this host's recorded counters: Input,
  // Cache read, Cache write (the reference drops a zero bucket), Output, then the
  // recorded reasoning subset. Cost is a local addition — upstream records no cost
  // projection, so it is stated only because this host records `pi-ai`'s total, and an
  // estimate is labelled as one instead of being read as billed spend.
  const rows: DockRow[] = [
    ...(cacheHit === null ? [] : [{ label: "Cache hit", value: `${cacheHit}%` }]),
    { label: "Input", value: formatExactTokens(usage.input) },
    ...(usage.cacheRead === undefined
      ? []
      : [{ label: "Cache read", value: formatExactTokens(usage.cacheRead) }]),
    ...(usage.cacheWrite === undefined || usage.cacheWrite === 0
      ? []
      : [{ label: "Cache write", value: formatExactTokens(usage.cacheWrite) }]),
    { label: "Output", value: formatExactTokens(usage.output) },
    ...(usage.reasoning === undefined
      ? []
      : [{ label: "Reasoning (of output)", value: formatExactTokens(usage.reasoning) }]),
    {
      label: usage.costFromProvider ? "Cost" : "Cost (estimated)",
      value: formatCostUsd(usage.cost, usage.costFromProvider),
    },
  ];
  const icon = <IconDatabaseRegular className={styles.icon} aria-hidden />;
  return (
    <DockPill
      icon={icon}
      label={totalText}
      reading={cacheHitText ?? undefined}
      ariaLabel={
        cacheHitText === null
          ? `Token usage: ${totalText}`
          : `Token usage: ${totalText} · ${cacheHitText}`
      }
      title="Token usage"
      titleValue={totalText}
      rows={rows}
    />
  );
}

/**
 * The footer row under the composer card. Every reading renders only when its
 * fact exists, so a caller with nothing to read leaves the dock empty and
 * `chat-composer.module.css`'s `:empty` collapses the row.
 */
export function ChatComposerDock({
  stats,
  usage,
  usedTokens,
  contextWindow,
  contextBreakdown,
}: ChatComposerDockProps): ReactElement {
  return (
    <>
      <ActivityPill stats={stats} />
      <UsagePill usage={usage} />
      <ChatContextRing
        usedTokens={usedTokens}
        contextWindow={contextWindow}
        contextBreakdown={contextBreakdown}
      />
    </>
  );
}
