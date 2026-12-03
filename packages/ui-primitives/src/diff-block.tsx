import { Fragment, useRef } from "react";
import type { UIEvent } from "react";
import clsx from "clsx";

import {
  oneSided,
  renderedHunks,
  splitRows,
  type DiffRow,
  type SideBySideRow,
} from "./diff-rows.ts";
import styles from "./diff-block.module.css";

export interface DiffBlockHunk {
  header: string;
  lines: string[];
}

export type DiffView = "unified" | "split";

export interface DiffBlockProps {
  /** One entry per hunk; none renders the caller's `emptyText`, or nothing at all. */
  hunks: readonly DiffBlockHunk[];
  /**
   * Localized copy for an empty diff. There is no package default: unwritten, the
   * block renders nothing and the owning surface states its own empty case.
   */
  emptyText?: string | undefined;
  /** The note a capped render shows; the caller phrases it, the package owns no copy. */
  truncatedText?: string | undefined;
  /** Unified keeps one column; side by side pairs the two (upstream's `data-review-view`). */
  view?: DiffView | undefined;
  /** Wrap instead of clipping: side by side then flows as rows, because a wrapping column cannot scroll together. */
  wrap?: boolean | undefined;
  /** Fill the parent's height and drop the card chrome, for a surface that IS the diff (the rail's review tab). */
  fill?: boolean | undefined;
  className?: string | undefined;
}

type Side = "old" | "new";

type RenderedHunk = ReturnType<typeof renderedHunks>["hunks"][number];

/**
 * A file comparison in one or two columns: both sides numbered, the marker its own
 * column, and the tone on `data-tone` so the sheet paints it. Nothing here writes
 * copy — the toolbar, the cap note and the empty case are the caller's.
 */
export function DiffBlock({
  hunks,
  emptyText,
  truncatedText,
  view = "unified",
  wrap = false,
  fill = false,
  className,
}: DiffBlockProps) {
  if (hunks.length === 0) {
    return emptyText === undefined ? null : (
      <p
        className={clsx(styles.block, styles.empty, className)}
        data-diff-block=""
        data-diff-fill={fill ? "" : undefined}
      >
        {emptyText}
      </p>
    );
  }
  const capped = renderedHunks(hunks);
  const sided = oneSided(capped.hunks.flatMap((entry) => entry.rows));
  const flow = view === "unified" || wrap;

  return (
    <div
      className={clsx(styles.block, className)}
      data-diff-block=""
      data-diff-view={view}
      data-diff-wrap={wrap ? "" : undefined}
      data-diff-fill={fill ? "" : undefined}
    >
      <div className={styles.body}>
        {flow ? (
          capped.hunks.map((entry, position) => (
            <section key={position} className={styles.hunk}>
              <p className={styles.hunkHeader} data-diff-hunk-header="">
                {entry.hunk.header}
              </p>
              {view === "split"
                ? splitRows(entry.rows).map((row, index) => (
                    <SplitLine key={index} row={row} sided={sided} />
                  ))
                : entry.rows.map((row, index) => <UnifiedLine key={index} row={row} />)}
            </section>
          ))
        ) : (
          <SplitColumns hunks={capped.hunks} sided={sided} />
        )}
        {capped.truncated && truncatedText !== undefined ? (
          <p className={styles.truncated} data-diff-truncated="">
            {truncatedText}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The unified row: old number, new number, the marker, then the line. */
function UnifiedLine({ row }: { row: DiffRow }) {
  return (
    <div className={styles.line} data-line="" data-diff-line="" data-tone={row.kind}>
      <span className={styles.number} data-diff-number="">
        {row.old ?? ""}
      </span>
      <span className={styles.number} data-diff-number="">
        {row.new ?? ""}
      </span>
      <span className={styles.sign}>
        {row.kind === "add" ? "+" : row.kind === "del" ? "-" : ""}
      </span>
      <span className={styles.text}>{row.text}</span>
    </div>
  );
}

/** The row's one tone, for `data-diff-line` on a pair: a deletion, else an addition, else context. */
function pairTone(row: SideBySideRow): DiffRow["kind"] {
  return row.left?.kind === "del" ? "del" : row.right?.kind === "add" ? "add" : "context";
}

/** One cell of a wrapping pair: the same gutter-and-line shape in half the width. */
function Cell({ row, side }: { row: DiffRow | null; side: Side }) {
  const number = row === null ? "" : side === "old" ? (row.old ?? "") : (row.new ?? "");
  return (
    <span className={styles.cell} data-tone={row?.kind ?? "empty"}>
      <span className={styles.number} data-diff-number="">
        {number}
      </span>
      {row === null ? null : <span className={styles.text}>{row.text}</span>}
    </span>
  );
}

/** The wrapping pair: two cells in one row, because a wrapping column cannot scroll with its peer. */
function SplitLine({ row, sided }: { row: SideBySideRow; sided: Side | "both" }) {
  return (
    <div
      className={styles.splitLine}
      data-diff-line={pairTone(row)}
      data-diff-sided={sided === "both" ? undefined : sided}
    >
      {sided === "both" ? (
        <>
          <Cell row={row.left} side="old" />
          <Cell row={row.right} side="new" />
        </>
      ) : (
        <Cell row={sided === "old" ? row.left : row.right} side={sided} />
      )}
    </div>
  );
}

/** One labelled line inside a paired column. */
function SideLine({ row, side }: { row: DiffRow | null; side: Side }) {
  const number = row === null ? "" : side === "old" ? (row.old ?? "") : (row.new ?? "");
  return (
    <span className={styles.sideLine} data-diff-line="" data-tone={row?.kind ?? "empty"}>
      <span className={styles.number} data-diff-number="">
        {number}
      </span>
      {row === null ? null : <span className={styles.text}>{row.text}</span>}
    </span>
  );
}

/**
 * Two columns locked on both axes: each records the offset it was scrolled to, so
 * the peer's own scroll event cannot pull the source back (upstream FileDiff.tsx:180).
 */
function SplitColumns({ hunks, sided }: { hunks: readonly RenderedHunk[]; sided: Side | "both" }) {
  const columns = useRef<Record<Side, HTMLDivElement | null>>({ old: null, new: null });
  const offsets = useRef({
    old: { scrollLeft: 0, scrollTop: 0 },
    new: { scrollLeft: 0, scrollTop: 0 },
  });

  const follow =
    (side: Side) =>
    (event: UIEvent<HTMLDivElement>): void => {
      const peer: Side = side === "old" ? "new" : "old";
      const other = columns.current[peer];
      if (other === null) return;
      for (const axis of ["scrollLeft", "scrollTop"] as const) {
        const value = event.currentTarget[axis];
        if (offsets.current[side][axis] === value) continue;
        offsets.current[side][axis] = value;
        other[axis] = value;
        offsets.current[peer][axis] = other[axis];
      }
    };

  return (
    <div className={styles.columns} data-diff-sided={sided}>
      {(sided === "both" ? (["old", "new"] as const) : [sided]).map((side) => (
        <div
          key={side}
          className={styles.column}
          data-diff-side={side}
          ref={(element) => {
            columns.current[side] = element;
          }}
          onScroll={follow(side)}
        >
          {hunks.map((entry, position) => (
            <Fragment key={position}>
              <p className={styles.hunkHeader} data-diff-hunk-header="">
                {entry.hunk.header}
              </p>
              {splitRows(entry.rows).map((row, index) => (
                <SideLine key={index} row={side === "old" ? row.left : row.right} side={side} />
              ))}
            </Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
