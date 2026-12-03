import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeMessage, MessageDecoder } from "./framing.js";

const KIB = 1024;
const MIB = 1024 * 1024;

/** Frame a message the way a server would, for decoder round-trips. */
function frame(body: string): Buffer {
  return Buffer.concat([
    Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`, "ascii"),
    Buffer.from(body, "utf8"),
  ]);
}

/** A JSON wire body of exactly 16 MiB. */
function sixteenMiBBody(): string {
  const empty = '{"data":""}';
  return `{"data":"${"a".repeat(16 * MIB - empty.length)}"}`;
}

/** Split one buffer into fixed-size chunks without copying the payload. */
function split(buffer: Buffer, chunkBytes: number): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < buffer.length; offset += chunkBytes) {
    chunks.push(buffer.subarray(offset, Math.min(offset + chunkBytes, buffer.length)));
  }
  return chunks;
}

/** Feed every chunk in order and collect the decoded messages. */
function decodeChunks(chunks: readonly Buffer[], maxMessageBytes: number): unknown[] {
  const decoder = new MessageDecoder(maxMessageBytes);
  const messages: unknown[] = [];
  for (const chunk of chunks) messages.push(...decoder.push(chunk));
  return messages;
}

describe("encodeMessage", () => {
  it("prefixes a Content-Length header with the utf-8 byte length", () => {
    const buffer = encodeMessage({ jsonrpc: "2.0", method: "x", params: { s: "é" } });
    const text = buffer.toString("utf8");
    const body = '{"jsonrpc":"2.0","method":"x","params":{"s":"é"}}';
    assert.equal(text, `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  });
});

describe("MessageDecoder", () => {
  it("decodes a single framed message", () => {
    const decoder = new MessageDecoder(1_000);
    assert.deepEqual(decoder.push(frame('{"id":1,"result":42}')), [{ id: 1, result: 42 }]);
  });

  it("decodes multiple messages arriving in one chunk", () => {
    const decoder = new MessageDecoder(1_000);
    const chunk = Buffer.concat([frame('{"a":1}'), frame('{"b":2}')]);
    assert.deepEqual(decoder.push(chunk), [{ a: 1 }, { b: 2 }]);
  });

  it("decodes frames queued behind a large frame in one chunk", () => {
    const largeBody = `{"data":"${"c".repeat(512 * KIB)}"}`;
    const chunk = Buffer.concat([frame(largeBody), frame('{"after":1}'), frame('{"after":2}')]);
    const decoder = new MessageDecoder(2 * MIB);
    assert.deepEqual(decoder.push(chunk), [JSON.parse(largeBody), { after: 1 }, { after: 2 }]);
  });

  it("reassembles a message split across chunks", () => {
    const decoder = new MessageDecoder(1_000);
    const full = frame('{"hello":"world"}');
    assert.deepEqual(decoder.push(full.subarray(0, 10)), []);
    assert.deepEqual(decoder.push(full.subarray(10)), [{ hello: "world" }]);
  });

  it("handles a header split from its body", () => {
    const decoder = new MessageDecoder(1_000);
    const body = '{"x":1}';
    assert.deepEqual(
      decoder.push(Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii")),
      [],
    );
    assert.deepEqual(decoder.push(Buffer.from(body, "utf8")), [{ x: 1 }]);
  });

  it("decodes a frame split at every byte boundary", () => {
    const body = '{"id":7,"result":{"items":[1,2,3]}}';
    const wire = frame(body);
    const expected = JSON.parse(body);
    // Every split index is covered: before the header, inside `Content-Length` and the rest of the
    // header line, immediately before and after the `\r\n\r\n` terminator, and at every body byte.
    for (let split = 0; split <= wire.length; split++) {
      const messages = decodeChunks([wire.subarray(0, split), wire.subarray(split)], 1_000);
      assert.deepEqual(messages, [expected], `decoded split at byte ${split}`);
    }
  });

  it("ignores empty chunks between partial frames", () => {
    const decoder = new MessageDecoder(1_000);
    const full = frame('{"ok":true}');
    assert.deepEqual(decoder.push(Buffer.alloc(0)), []);
    assert.deepEqual(decoder.push(full.subarray(0, 5)), []);
    assert.deepEqual(decoder.push(Buffer.alloc(0)), []);
    assert.deepEqual(decoder.push(full.subarray(5)), [{ ok: true }]);
  });

  it("decodes a 16 MiB body fragmented into 4 KiB chunks", () => {
    const body = sixteenMiBBody();
    assert.equal(Buffer.byteLength(body), 16 * MIB);
    const wire = frame(body);
    const chunks = split(wire, 4 * KIB);
    const expected = JSON.parse(body) as { data: string };
    const messages = decodeChunks(chunks, 16 * MIB);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0], expected);
  });

  it("copies a bounded multiple of the wire size for a fragmented 16 MiB body", (t) => {
    const body = sixteenMiBBody();
    // Build the wire bytes and the expected value outside the measured region: only the decode runs
    // with the buffer methods patched.
    const wire = frame(body);
    const expected = JSON.parse(body) as { data: string };
    const chunks = split(wire, 4 * KIB);
    const decoder = new MessageDecoder(16 * MIB);

    const originalCopy = Buffer.prototype.copy;
    // oxlint-disable-next-line typescript/unbound-method -- kept only to restore the global method.
    const originalConcat = Buffer.concat;
    let copiedBytes = 0;
    let messages: unknown[] = [];
    Buffer.prototype.copy = function patchedCopy(
      this: Buffer,
      target: Uint8Array,
      targetStart?: number,
      sourceStart?: number,
      sourceEnd?: number,
    ): number {
      const copied = originalCopy.call(this, target, targetStart, sourceStart, sourceEnd);
      copiedBytes += copied;
      return copied;
    };
    Buffer.concat = (list, totalLength) => {
      const concatenated = originalConcat(list, totalLength);
      copiedBytes += concatenated.length;
      return concatenated;
    };
    try {
      for (const chunk of chunks) messages.push(...decoder.push(chunk));
    } finally {
      Buffer.prototype.copy = originalCopy;
      Buffer.concat = originalConcat;
    }

    assert.deepEqual(messages, [expected]);
    // The bytes copied for growth and compaction must stay a small multiple of the wire size; the
    // quadratic accumulation copied the whole prefix per chunk.
    const budget = 4 * wire.length;
    t.diagnostic(
      `copied ${copiedBytes} bytes for ${wire.length} wire bytes (${(copiedBytes / wire.length).toFixed(2)}x)`,
    );
    assert.ok(
      copiedBytes <= budget,
      `decoding copied ${copiedBytes} bytes (${(copiedBytes / wire.length).toFixed(2)}x wire), over the ${budget}-byte budget`,
    );
  });

  it("reads a case-insensitive header and ignores other headers", () => {
    const decoder = new MessageDecoder(1_000);
    const body = '{"ok":true}';
    const chunk = Buffer.from(
      `content-length: ${body.length}\r\nContent-Type: x\r\n\r\n${body}`,
      "utf8",
    );
    assert.deepEqual(decoder.push(chunk), [{ ok: true }]);
  });

  it("rejects a body over the size limit", () => {
    const decoder = new MessageDecoder(4);
    assert.throws(() => decoder.push(frame('{"big":true}')), /exceeds the 4-byte limit/);
  });

  it("rejects a missing Content-Length header", () => {
    const decoder = new MessageDecoder(1_000);
    assert.throws(
      () => decoder.push(Buffer.from("X: 1\r\n\r\n{}", "utf8")),
      /missing Content-Length/,
    );
  });

  it("rejects a non-numeric Content-Length", () => {
    const decoder = new MessageDecoder(1_000);
    assert.throws(
      () => decoder.push(Buffer.from("Content-Length: abc\r\n\r\n{}", "utf8")),
      /invalid Content-Length/,
    );
  });

  it("rejects a header block that never terminates", () => {
    const decoder = new MessageDecoder(1_000);
    const huge = Buffer.alloc((1 << 16) + 1, 0x41);
    assert.throws(() => decoder.push(huge), /exceeded .* bytes without a terminator/);
  });

  it("rejects an oversized header block that includes its terminator", () => {
    const decoder = new MessageDecoder(1_000);
    const huge = Buffer.from(
      `Content-Length: 2\r\nX-Fill: ${"a".repeat(70_000)}\r\n\r\n{}`,
      "ascii",
    );
    assert.throws(() => decoder.push(huge), /header exceeded .* bytes/);
  });

  it("rejects a non-JSON body", () => {
    const decoder = new MessageDecoder(1_000);
    assert.throws(() => decoder.push(frame("not json")), /not valid JSON/);
  });

  it("tolerates an unframed garbage line before a valid frame", () => {
    const decoder = new MessageDecoder(1_000);
    const chunk = Buffer.concat([
      Buffer.from("garbage\r\n", "ascii"),
      frame('{"id":1,"result":null}'),
    ]);
    assert.deepEqual(decoder.push(chunk), [{ id: 1, result: null }]);
  });
});
