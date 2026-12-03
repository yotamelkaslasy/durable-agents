/** The head/tail split metrics for a capped list. */
export interface HeadTailCap {
  /** Rows beyond the cap (`total - maxLines`); ≤ 0 means nothing is hidden. */
  hidden: number;
  /** Over the cap and not expanded, so the list renders a head slice and a tail slice. */
  capped: boolean;
  /** Head rows: `ceil(maxLines / 2)`. */
  headLines: number;
  /** Tail rows: the remainder after the head. */
  tailLines: number;
}

/**
 * The shared geometry model of the output cards: past `maxLines` a body keeps its
 * head and its tail and drops the middle, so a long result never stretches the
 * card. Pure arithmetic — the caller slices its own rows with `headLines` and
 * `tailLines`, which is what lets a card layer its own concerns (a restored file
 * header, a search hit count) over the split.
 */
export function headTailCap(total: number, maxLines: number, expanded: boolean): HeadTailCap {
  const hidden = total - maxLines;
  const headLines = Math.ceil(maxLines / 2);
  return { hidden, capped: hidden > 0 && !expanded, headLines, tailLines: maxLines - headLines };
}
