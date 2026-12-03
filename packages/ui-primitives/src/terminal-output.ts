/* eslint-disable no-control-regex -- the parser matches the C0/C1 control bytes it strips. */

/**
 * Terminal output as a reader can read it: escape sequences parsed away and
 * carriage returns applied, rather than printed as the bytes a PTY emitted.
 */

const ERASE_TO_END = "\uE000";

/**
 * Strips the escape families a PTY emits: CSI (including the private-marker
 * forms), OSC, DCS/SOS/PM/APC, two-character Fe escapes, and charset selection.
 * An erase-in-line CSI becomes the sentinel the cursor pass applies, because
 * dropping it would leave the previous, longer frame behind.
 */
function stripEscapes(text: string): string {
  return text
    .replace(/\u001b\][\s\S]*?(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b[P^_X][\s\S]*?\u001b\\/g, "")
    .replace(/\u001b\[0?K/g, ERASE_TO_END)
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b[()][0-9A-Za-z]/g, "")
    .replace(/\u001b[@-Z\\-_]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/**
 * One terminal stream, rendered linearly. A carriage return moves the cursor to
 * column 0 and the next character overwrites there, so a spinner or a progress
 * line collapses to its last frame instead of one row per redraw.
 */
export function normalizeTerminalOutput(text: string): string {
  const lines: string[] = [];
  let line: string[] = [];
  let column = 0;
  const commit = (): void => {
    lines.push(line.join(""));
    line = [];
    column = 0;
  };

  for (const char of stripEscapes(text)) {
    if (char === "\n") {
      commit();
      continue;
    }
    if (char === "\r") {
      column = 0;
      continue;
    }
    if (char === ERASE_TO_END) {
      line.length = column;
      continue;
    }
    line[column] = char;
    column += 1;
  }
  commit();
  return lines.join("\n");
}
