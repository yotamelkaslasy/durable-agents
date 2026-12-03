/**
 * The one line of a file that most nearly carries the text an edit asked for.
 *
 * Pi's edit answers a miss with "Could not find the exact text", which names no location:
 * the caller re-reads the whole file to find out where the drift is. This finds the line
 * that shares the most words with the request's first line, and refuses to guess when two
 * lines tie or when the overlap is a single common word.
 */

/** One candidate line, its 1-based number and how many request words it carries. */
export interface ClosestLine {
  readonly line: number;
  /** The line itself, trimmed and cut to {@link CLOSEST_LINE_MAX_LENGTH}. */
  readonly text: string;
  /** How many distinct significant words of the request this line carries. */
  readonly shared: number;
}

/** The longest line text the hint quotes. */
const CLOSEST_LINE_MAX_LENGTH = 160;
/** The fewest distinct words a line must share before it is worth quoting. */
const MIN_SHARED_WORDS = 2;
/** The most request words scored; a long paragraph scores its opening. */
const MAX_NEEDLE_WORDS = 16;

function significantWords(text: string): readonly string[] {
  const words = text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
  const seen = new Set<string>();
  for (const word of words) {
    if (word.length >= 3) seen.add(word);
  }
  return [...seen];
}

function lineList(content: string): readonly string[] {
  return content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
}

/**
 * The line of `content` that best matches the first meaningful line of `needle`, or
 * undefined when no line shares enough words or two lines share the same best count.
 */
export function closestLine(content: string, needle: string): ClosestLine | undefined {
  const first = lineList(needle).find((line) => line.trim().length > 0);
  if (first === undefined) return undefined;
  const wanted = significantWords(first).slice(0, MAX_NEEDLE_WORDS);
  if (wanted.length < MIN_SHARED_WORDS) return undefined;
  let best: ClosestLine | undefined;
  let tied = false;
  const lines = lineList(content);
  for (const [index, line] of lines.entries()) {
    const lowered = line.toLowerCase();
    let shared = 0;
    for (const word of wanted) {
      if (lowered.includes(word)) shared += 1;
    }
    if (shared < MIN_SHARED_WORDS) continue;
    if (best === undefined || shared > best.shared) {
      best = { line: index + 1, text: line.trim().slice(0, CLOSEST_LINE_MAX_LENGTH), shared };
      tied = false;
      continue;
    }
    if (shared === best.shared) tied = true;
  }
  return tied ? undefined : best;
}
