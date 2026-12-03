/**
 * Bounded, UTF-8-safe text retention for terminal scrollback and active output.
 *
 * Port of upstream `packages/terminal/terminal-bash/src/session.ts` lines 30-156:
 * `utf8Tail` and `BoundedTextBuffer`
 * (`TextChunk`, `COALESCED_CHUNK_UNITS`), extracted from the session so both the
 * scrollback ring and a send operation's output buffer share one bounded implementation.
 * This module stays self-contained — no local imports, only `node:buffer`.
 *
 * @module @durable-agents/host-terminal/buffer
 */

import { Buffer } from "node:buffer";

/**
 * Return the longest suffix of `text` that fits in `maxBytes` UTF-8 bytes, cutting on
 * code-point boundaries only.
 *
 * Upstream returns `{ text, truncated }` from this helper. This host's session seam asks for
 * both the truncation flag (its read result carries it) and the returned byte count, so
 * the shape is upstream flag plus the local count: `{ text, bytes, truncated }`, where
 * `bytes` is the UTF-8 length of the returned tail and `truncated` is
 * `bytes < Buffer.byteLength(text)`.
 *
 * @param text - the text to cut.
 * @param maxBytes - the maximum UTF-8 byte length of the returned tail.
 * @returns The fitting suffix, its UTF-8 byte length, and whether text was dropped.
 */
export function utf8Tail(
  text: string,
  maxBytes: number,
): { text: string; bytes: number; truncated: boolean } {
  const total = Buffer.byteLength(text);
  if (total <= maxBytes) return { text, bytes: total, truncated: false };
  const chars = Array.from(text);
  let bytes = 0;
  let start = chars.length;
  while (start > 0) {
    const next = chars[start - 1];
    if (next === undefined) break;
    const size = Buffer.byteLength(next);
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  return { text: chars.slice(start).join(""), bytes, truncated: true };
}

// Bound pending string fragments independently of deployment retention limits.
const COALESCED_CHUNK_UNITS = 4096;

interface TextChunk {
  text: string;
  start: number;
  next: TextChunk | undefined;
}

/**
 * Retention work is amortized over appended text; reads assemble the retained chunks.
 *
 * Appends count bytes and line feeds incrementally, then evict whole code units from the
 * head until both caps hold. Chunks coalesce up to `COALESCED_CHUNK_UNITS` so a flood of
 * tiny `node-pty` chunks does not become an unbounded linked list, and a discarded prefix
 * is copied out only once at least half of a chunk is gone so that work stays amortized.
 * UTF-16 code units, including lone surrogates, are preserved verbatim: this buffer never
 * decodes or re-encodes text, so it cannot introduce U+FFFD.
 */
export class BoundedTextBuffer {
  private head: TextChunk | undefined;
  private tail: TextChunk | undefined;
  private bytes = 0;
  private newlines = 0;
  private lastCodeUnit = 0;
  private dropped = false;

  constructor(
    private readonly maxBytes: number,
    private readonly maxLines?: number,
  ) {}

  /** Whether any retained byte has been dropped since the last consume. */
  get truncated(): boolean {
    return this.dropped;
  }

  /** Whether nothing is retained. */
  get isEmpty(): boolean {
    return this.head === undefined;
  }

  /**
   * Retain `text`, evicting the oldest bytes or lines past the caps.
   * @param text - decoded terminal text to append.
   */
  append(text: string): void {
    if (text.length === 0) return;
    // Sanitized text can be a slice retaining discarded controls; copy UTF-16 without
    // replacing lone surrogates.
    text = Buffer.from(text, "utf16le").toString("utf16le");
    this.bytes += Buffer.byteLength(text);
    const tail = this.tail;
    if (tail !== undefined) {
      const last = this.lastCodeUnit;
      const first = text.charCodeAt(0);
      // Concatenation can turn two three-byte lone surrogates into one four-byte code point.
      if (last >= 0xd800 && last <= 0xdbff && first >= 0xdc00 && first <= 0xdfff) {
        this.bytes -= 2;
      }
    }
    for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
      this.newlines += 1;
    }
    this.lastCodeUnit = text.charCodeAt(text.length - 1);
    // The head never grows, so eviction never rescans a growing string.
    if (
      tail !== undefined &&
      tail !== this.head &&
      tail.text.length + text.length <= COALESCED_CHUNK_UNITS
    ) {
      tail.text += text;
    } else {
      if (tail !== undefined && tail.text.length <= COALESCED_CHUNK_UNITS) {
        // Copy coalesced fragments into one string; large tails already own their storage.
        tail.text = Buffer.from(tail.text, "utf16le").toString("utf16le");
      }
      const chunk: TextChunk = { text, start: 0, next: undefined };
      if (tail === undefined) this.head = chunk;
      else tail.next = chunk;
      this.tail = chunk;
    }

    while (
      this.head !== undefined &&
      (this.bytes > this.maxBytes ||
        (this.maxLines !== undefined && this.newlines >= this.maxLines))
    ) {
      const head = this.head;
      const first = head.text.charCodeAt(head.start);
      const second =
        head.start + 1 < head.text.length
          ? head.text.charCodeAt(head.start + 1)
          : head.next?.text.charCodeAt(0);
      const paired =
        first >= 0xd800 &&
        first <= 0xdbff &&
        second !== undefined &&
        second >= 0xdc00 &&
        second <= 0xdfff;
      this.bytes -= paired ? 4 : first < 0x80 ? 1 : first < 0x800 ? 2 : 3;
      if (first === 10) this.newlines -= 1;
      this.advance(paired ? 2 : 1);
      this.dropped = true;
    }
    const head = this.head;
    if (head !== undefined && head.start >= head.text.length / 2) {
      // Copy UTF-16 verbatim so a small suffix cannot retain an oversized input's backing
      // store. Copying only after discarding at least half keeps this work amortized.
      head.text = Buffer.from(head.text.slice(head.start), "utf16le").toString("utf16le");
      head.start = 0;
    }
  }

  /**
   * Take the retained text and reset the buffer, including its truncation flag.
   * @returns The retained delta and whether anything was dropped since the last consume.
   */
  consume(): { delta: string; truncated: boolean } {
    const { text: delta, truncated } = this.snapshot();
    this.head = undefined;
    this.tail = undefined;
    this.bytes = 0;
    this.newlines = 0;
    this.dropped = false;
    return { delta, truncated };
  }

  /**
   * Assemble the retained text without consuming it.
   * @returns The retained text and whether anything was dropped since the last consume.
   */
  snapshot(): { text: string; truncated: boolean } {
    const chunks: string[] = [];
    for (let chunk = this.head; chunk !== undefined; chunk = chunk.next) {
      chunks.push(chunk.text.slice(chunk.start));
    }
    return { text: chunks.join(""), truncated: this.dropped };
  }

  private advance(units: number): void {
    while (units > 0 && this.head !== undefined) {
      const head = this.head;
      const count = Math.min(units, head.text.length - head.start);
      head.start += count;
      units -= count;
      if (head.start === head.text.length) this.head = head.next;
    }
    if (this.head === undefined) this.tail = undefined;
  }
}
