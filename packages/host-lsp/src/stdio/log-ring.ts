/**
 * The bounded, process-local operational log ring one stdio provider keeps.
 *
 * Observability only: it is not durable, not model-visible, and never part of a tool result.
 * Both bounds are real: the entry cap counts entries and the byte cap counts UTF-8 bytes, so
 * a stderr chunk of non-ASCII text cannot retain more than the configured budget.
 *
 * @module @durable-agents/host-lsp/stdio/log-ring
 */

import type { LspLogEntry, LspLogLevel } from "../types.js";

/** Default number of operational log entries one server retains. */
export const DEFAULT_MAX_LOG_ENTRIES = 200;
/** Default bytes of operational log text one server retains. */
export const DEFAULT_MAX_LOG_BYTES = 64 * 1024;

/**
 * The longest UTF-8 suffix of `text` that fits in `maxBytes`, never starting in the middle
 * of a multi-byte character.
 */
function tailWithinBytes(text: string, maxBytes: number): string {
  const buffer = Buffer.from(text, "utf8");
  if (buffer.length <= maxBytes) return text;
  let start = buffer.length - maxBytes;
  while (start < buffer.length && ((buffer[start] as number) & 0xc0) === 0x80) start += 1;
  return buffer.subarray(start).toString("utf8");
}

/** A bounded, process-local operational log ring. Never durable, never model-visible. */
export class LspLogRing {
  private entries: LspLogEntry[] = [];
  private bytes = 0;

  constructor(
    private readonly maxEntries = DEFAULT_MAX_LOG_ENTRIES,
    private readonly maxBytes = DEFAULT_MAX_LOG_BYTES,
  ) {}

  /** Record one entry, truncating a single oversized message and evicting the oldest. */
  record(level: LspLogLevel, message: string): void {
    const text = tailWithinBytes(message, this.maxBytes);
    this.entries.push({ at: Date.now(), level, message: text });
    this.bytes += Buffer.byteLength(text, "utf8");
    while (this.entries.length > this.maxEntries || this.bytes > this.maxBytes) {
      const removed = this.entries.shift();
      if (removed === undefined) break;
      this.bytes -= Buffer.byteLength(removed.message, "utf8");
    }
  }

  /** The retained entries, oldest first; `limit` keeps the newest tail. */
  snapshot(limit?: number): readonly LspLogEntry[] {
    if (limit === undefined || limit >= this.entries.length) return [...this.entries];
    return this.entries.slice(this.entries.length - limit);
  }
}
