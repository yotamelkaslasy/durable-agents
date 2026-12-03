/* eslint-disable no-control-regex -- the C0/C1 and ESC bytes are the pattern this file strips. */

/**
 * The invisible-character strip for model-facing result text.
 *
 * Unicode TAG characters (U+E0000–U+E007F) render as nothing but are tokenizer-visible,
 * so a file or a command's output can carry an instruction the reader never sees; C0/C1
 * control characters can move a cursor or rewrite a line in a terminal view. The terminal
 * capability already sanitizes its own PTY stream (`@durable-agents/host-terminal`); this
 * is every other tool's half, applied once at the result boundary before the text is
 * committed.
 *
 * Kept on purpose: tabs and newlines (the only control characters a text result needs),
 * valid emoji TAG sequences (a subdivision flag is a black-flag base, a run of tag
 * letters and a cancel tag), combining marks, RTL marks and every other printable
 * character. A text with nothing to strip comes back as the same string.
 */

/** A text with none of the stripped ranges is returned unchanged (the common case). */
const STRIPPABLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u{E0000}-\u{E007F}]/u;

/**
 * ANSI escape sequences as a whole: CSI (`ESC [ … final byte`), OSC (`ESC ] … BEL` or
 * `ESC ] … ESC \`) and the two-character forms. Stripping sequences first matters: the
 * leading `ESC` is itself a control character, so removing controls first would leave
 * the printable `[31m` body behind.
 */
const ANSI_SEQUENCE =
  /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g;

/** A valid emoji tag sequence is kept; every other TAG character is removed. */
const TAG_CHARACTERS = /(\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F})|[\u{E0000}-\u{E007F}]/gu;

/** C0 except tab and newline, DEL, and C1. Carriage returns are handled above. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** A CRLF pair becomes one newline; a lone CR becomes one, so an overwrite cannot hide text. */
const CARRIAGE_RETURNS = /\r\n?/g;

/**
 * Strip ANSI sequences, Unicode TAG characters and C0/C1 controls from one text.
 * Pure; tabs and newlines survive, a carriage return becomes a newline (so a progress
 * line's earlier text stays readable instead of being overwritten), and so does a valid
 * emoji tag sequence.
 */
export function stripInvisibleText(text: string): string {
  if (text.length === 0 || !STRIPPABLE.test(text)) return text;
  return text
    .replace(ANSI_SEQUENCE, "")
    .replace(TAG_CHARACTERS, (_match, emoji) => (typeof emoji === "string" ? emoji : ""))
    .replace(CARRIAGE_RETURNS, "\n")
    .replace(CONTROL_CHARACTERS, "");
}
