/**
 * LSP base-protocol framing: `Content-Length`-delimited JSON-RPC over a byte stream. The encoder
 * produces one framed buffer; the decoder buffers incoming bytes and yields complete message bodies,
 * bounding the header and total message size so a hostile or broken server cannot exhaust memory.
 *
 * The decoder keeps one growable buffer with live `start`/`end` offsets. Every chunk is copied once
 * into the free tail — it is never `Buffer.concat`-ed onto the whole prefix — the buffer grows
 * geometrically while copying only the live region, and the consumed prefix is compacted away only
 * once it outgrows the live tail. Decoding therefore stays linear in the total wire bytes. A parsed
 * header's body range is cached until that message completes, so neither the separator search nor the
 * `Content-Length` parse repeats per chunk. This replaces the upstream port's quadratic re-accumulation
 * (upstream packages/lsp/lsp-stdio/src/framing.ts:8-102).
 *
 * @module @durable-agents/host-lsp/stdio/framing
 */

/** The header/body separator in the LSP base protocol. */
const HEADER_SEPARATOR = "\r\n\r\n";

/** Cap on the header section so a server that never sends the separator cannot grow the buffer forever. */
const MAX_HEADER_BYTES = 1 << 16;

/**
 * Encode one JSON-RPC message as a framed LSP buffer (`Content-Length: N\r\n\r\n<utf-8 json>`).
 * @param message - the JSON-RPC message object to serialize.
 * @returns the framed bytes ready to write to the server's stdin.
 */
export function encodeMessage(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

/**
 * A streaming decoder for `Content-Length`-framed JSON-RPC. Feed it stdout chunks; it returns any
 * whole message bodies that completed. It parses only the `Content-Length` header and ignores other
 * headers (e.g. `Content-Type`), matching the base protocol.
 */
export class MessageDecoder {
  /** Growable backing store. The live region is `[start, end)`; bytes beyond `end` are stale. */
  private buffer: Buffer = Buffer.alloc(0);
  /** First live byte in {@link buffer}; every byte before it was already consumed. */
  private start = 0;
  /** One past the last live byte in {@link buffer}. */
  private end = 0;
  /** Cached body range of the pending message, relative to {@link start}, once its header parses. */
  private header: { bodyStart: number; bodyEnd: number } | undefined;
  /** Relative offset where the next separator search resumes; earlier bytes were already scanned. */
  private scanFrom = 0;
  private readonly maxMessageBytes: number;

  /**
   * @param maxMessageBytes - reject any single framed body larger than this (guards memory).
   */
  constructor(maxMessageBytes: number) {
    this.maxMessageBytes = maxMessageBytes;
  }

  /**
   * Append a chunk and return every message body that is now complete.
   * @param chunk - raw bytes from the server's stdout.
   * @returns the parsed JSON bodies, in arrival order (possibly empty).
   * @throws Error when a header is malformed or a body exceeds `maxMessageBytes`.
   */
  push(chunk: Buffer): unknown[] {
    if (chunk.length > 0) this.append(chunk);
    const messages: unknown[] = [];
    for (;;) {
      const step = this.next();
      if (!step.ready) break;
      messages.push(step.message);
    }
    // Reclaim a consumed prefix only after it outweighs the live tail: compacting per chunk would
    // recopy the pending body on every arrival and reintroduce the quadratic cost.
    if (this.start > 0 && this.start > this.end - this.start) this.compact();
    return messages;
  }

  /** Copy one chunk into the free tail, reclaiming or growing the buffer only when it does not fit. */
  private append(chunk: Buffer): void {
    if (this.end + chunk.length > this.buffer.length) {
      const live = this.end - this.start;
      const required = live + chunk.length;
      // A consumed prefix may already free enough room; otherwise grow and copy the live tail only.
      if (required <= this.buffer.length) this.compact();
      else this.grow(required);
    }
    chunk.copy(this.buffer, this.end);
    this.end += chunk.length;
  }

  /** Grow geometrically (at least doubling) and copy only the live region to the new buffer. */
  private grow(required: number): void {
    const live = this.end - this.start;
    const grown = Buffer.allocUnsafe(Math.max(required, this.buffer.length * 2));
    this.buffer.copy(grown, 0, this.start, this.end);
    this.buffer = grown;
    this.start = 0;
    this.end = live;
  }

  /** Slide the live region to offset zero; relative cached offsets stay valid across it. */
  private compact(): void {
    if (this.start === 0) return;
    this.buffer.copy(this.buffer, 0, this.start, this.end);
    this.end -= this.start;
    this.start = 0;
  }

  /** Parse and consume the next complete message, or report that more bytes are needed. */
  private next(): { ready: false } | { ready: true; message: unknown } {
    const live = this.buffer.subarray(this.start, this.end);
    let header = this.header;
    if (header === undefined) {
      const separator = live.indexOf(HEADER_SEPARATOR, this.scanFrom);
      if (separator < 0) {
        if (live.length > MAX_HEADER_BYTES) {
          throw new Error(`LSP header exceeded ${MAX_HEADER_BYTES} bytes without a terminator`);
        }
        // Resume after the last three bytes so a separator straddling the chunk boundary is found.
        this.scanFrom = Math.max(0, live.length - (HEADER_SEPARATOR.length - 1));
        return { ready: false };
      }
      if (separator > MAX_HEADER_BYTES) {
        throw new Error(`LSP header exceeded ${MAX_HEADER_BYTES} bytes`);
      }
      const contentLength = parseContentLength(live.toString("ascii", 0, separator));
      if (contentLength > this.maxMessageBytes) {
        throw new Error(
          `LSP message length ${contentLength} exceeds the ${this.maxMessageBytes}-byte limit`,
        );
      }
      const bodyStart = separator + HEADER_SEPARATOR.length;
      header = { bodyStart, bodyEnd: bodyStart + contentLength };
      this.header = header;
      this.scanFrom = 0;
    }
    if (live.length < header.bodyEnd) return { ready: false };
    const body = live.toString("utf8", header.bodyStart, header.bodyEnd);
    this.start += header.bodyEnd;
    this.header = undefined;
    try {
      return { ready: true, message: JSON.parse(body) };
    } catch (error) {
      throw new Error(
        `LSP message body was not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Read the `Content-Length` header value (case-insensitive), rejecting a missing or non-numeric one. */
function parseContentLength(headerText: string): number {
  for (const line of headerText.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    if (line.slice(0, colon).trim().toLowerCase() !== "content-length") continue;
    const value = Number(line.slice(colon + 1).trim());
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`invalid Content-Length header: ${JSON.stringify(line)}`);
    }
    return value;
  }
  throw new Error(`LSP header block missing Content-Length: ${JSON.stringify(headerText)}`);
}
