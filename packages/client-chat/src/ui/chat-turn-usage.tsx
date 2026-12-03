import type { TurnView } from "@durable-agents/contracts";
import {
  IconDatabaseRegular,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@durable-agents/ui-primitives";
import { cacheHitPercent, formatCompactTokens } from "@durable-agents/client-transcript";
import styles from "./chat-turn-usage.module.css";

/** A bucket the record does not carry reads this, never a zero it never measured. */
const NOT_RECORDED = "Not recorded";

type TurnUsageRow = { label: string; value: string; recorded: boolean };

/**
 * UI-34 AC2's seven rows, in upstream's order (reference `utils/turn-stats.ts:440-458`).
 * The Turn's input, output and cache buckets are recorded facts; the model route, the
 * reasoning split and a cache reading with no prompt input stay `Not recorded` rather
 * than a zero — an absent measurement must not be mistakable for a measured one.
 */
function turnUsageRows(view: TurnView): TurnUsageRow[] {
  const tokens = (value: number | undefined): string =>
    value === undefined ? NOT_RECORDED : `${formatCompactTokens(value)} tok`;
  // The Turn dialog reads one decimal place (reference `TurnUsagePanel.tsx:33-36`), with
  // the input side as the denominator: uncached input + cache read + cache write.
  const cacheHit = cacheHitPercent(
    { input: view.inputTokens, cacheRead: view.cacheRead, cacheWrite: view.cacheWrite },
    1,
  );
  return [
    { label: "Model route", value: NOT_RECORDED, recorded: false },
    {
      label: "Cache hit",
      value: cacheHit === null ? NOT_RECORDED : `${cacheHit}%`,
      recorded: cacheHit !== null,
    },
    { label: "Input", value: tokens(view.inputTokens), recorded: view.inputTokens !== undefined },
    { label: "Cache read", value: tokens(view.cacheRead), recorded: view.cacheRead !== undefined },
    {
      label: "Cache write",
      value: tokens(view.cacheWrite),
      recorded: view.cacheWrite !== undefined,
    },
    {
      label: "Output",
      value: tokens(view.outputTokens),
      recorded: view.outputTokens !== undefined,
    },
    { label: "Reasoning", value: NOT_RECORDED, recorded: false },
  ];
}

/**
 * The per-turn usage pill and its dialog, drawn only when the Turn recorded tokens: a
 * turn with no usage has nothing to read, so it renders no control at all. The reference's
 * per-Step disclosure is omitted here — its read needs a per-step record this phase does
 * not add.
 */
export function ChatTurnUsage({ view }: { view: TurnView }) {
  const recorded = (view.inputTokens ?? 0) + (view.outputTokens ?? 0);
  if (recorded <= 0) return null;

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        className={styles.pill}
        aria-haspopup="dialog"
        aria-label="Turn token usage"
        data-turn-usage=""
      >
        <IconDatabaseRegular className={styles.pillIcon} />
        <span className={styles.pillLabel}>{`Consumed ${formatCompactTokens(recorded)}`}</span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        role="dialog"
        aria-label="Turn token usage"
        className={styles.panel}
      >
        <div className={styles.panelTitle}>Turn usage</div>
        <div className={styles.panelRule} aria-hidden="true" />
        <dl className={styles.rows}>
          {turnUsageRows(view).map((row) => (
            <div key={row.label} className={styles.row}>
              <dt className={styles.rowLabel}>{row.label}</dt>
              <dd className={styles.rowValue} data-recorded={row.recorded ? "true" : "false"}>
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}
