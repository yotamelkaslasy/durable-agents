/**
 * Bounded-buffer tests: byte and line caps, UTF-8/code-point boundaries, lone-surrogate
 * preservation, consume resets, coalesced-chunk rollovers, and agreement with a naive
 * reference implementation over deterministic chunk streams.
 *
 * Ported from upstream packages/terminal/terminal-bash/tests/session-buffer.spec.ts (buffer and
 * tail parts only).
 */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import { BoundedTextBuffer, utf8Tail } from "./buffer.js";

function referenceTail(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text) <= maxBytes) return { text, truncated: false };
  const chars = Array.from(text);
  let bytes = 0;
  let start = chars.length;
  while (start > 0) {
    const last = chars[start - 1];
    if (last === undefined) break;
    const size = Buffer.byteLength(last);
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= 1;
  }
  return { text: chars.slice(start).join(""), truncated: true };
}

class ReferenceBuffer {
  private text = "";
  private truncated = false;

  constructor(
    private readonly maxBytes: number,
    private readonly maxLines?: number,
  ) {}

  append(chunk: string): void {
    if (chunk.length === 0) return;
    this.text += chunk;
    if (this.maxLines !== undefined) {
      const lines = this.text.split("\n");
      if (lines.length > this.maxLines) {
        this.text = lines.slice(-this.maxLines).join("\n");
        this.truncated = true;
      }
    }
    const bounded = referenceTail(this.text, this.maxBytes);
    this.text = bounded.text;
    this.truncated = this.truncated || bounded.truncated;
  }

  snapshot(): { text: string; truncated: boolean } {
    return { text: this.text, truncated: this.truncated };
  }

  consume(): { delta: string; truncated: boolean } {
    const result = { delta: this.text, truncated: this.truncated };
    this.text = "";
    this.truncated = false;
    return result;
  }
}

function deterministicChunks(alphabet: readonly string[], count: number): string[] {
  let state = 0x12345678;
  return Array.from({ length: count }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return alphabet[state % alphabet.length] as string;
  });
}

function assertUtf8Tail(text: string, maxBytes: number): void {
  const result = utf8Tail(text, maxBytes);
  assert.equal(Buffer.byteLength(result.text), result.bytes);
  assert.equal(result.truncated, result.text !== text);
  assert.ok(result.bytes <= maxBytes, "byte cap respected");
  assert.ok(text.endsWith(result.text), "result is a suffix");
  assert.ok(!result.text.includes("\uFFFD"), "no replacement character");
  if (result.text === text) return;
  const points = Array.from(text);
  const kept = Array.from(result.text).length;
  const dropped = points[points.length - kept - 1];
  assert.notEqual(dropped, undefined);
  if (dropped === undefined) return;
  assert.ok(result.bytes + Buffer.byteLength(dropped) > maxBytes, "result is maximal");
}

function assertTail(
  text: string,
  maxBytes: number,
  expectedText: string,
  expectedBytes: number,
): void {
  assert.deepEqual(utf8Tail(text, maxBytes), {
    text: expectedText,
    bytes: expectedBytes,
    truncated: expectedText !== text,
  });
}

test("utf8Tail returns the whole text and its byte length when it fits", () => {
  assertTail("", 0, "", 0);
  assertTail("hello", 64, "hello", 5);
  assertTail("héllo", 6, "héllo", 6);
  assertTail("ab界", 5, "ab界", 5);
});

test("utf8Tail cuts on code-point boundaries without replacement characters", () => {
  const text = "a界😀éz";
  for (let maxBytes = 0; maxBytes <= 13; maxBytes += 1) assertUtf8Tail(text, maxBytes);
  assertTail(text, 8, "😀éz", 7);
  assertTail(text, 10, "界😀éz", 10);
  assertTail(text, 11, text, 11);
  assertTail("abc", 0, "", 0);
});

test("utf8Tail treats a lone surrogate as its own three-byte code point", () => {
  assertTail("\ud83d\ude00", 3, "", 0);
  assertTail("\ud83d\ude00", 4, "\ud83d\ude00", 4);
  assertTail("a\ud83d", 3, "\ud83d", 3);
  assert.ok(!utf8Tail("a\ud83d", 3).text.includes("\uFFFD"));
});

test("BoundedTextBuffer caps bytes by whole code points", () => {
  const buffer = new BoundedTextBuffer(7);
  assert.equal(buffer.isEmpty, true);
  buffer.append("ab界");
  assert.deepEqual(buffer.snapshot(), { text: "ab界", truncated: false });
  buffer.append("😀");
  assert.deepEqual(buffer.snapshot(), { text: "界😀", truncated: true });
  assert.equal(buffer.truncated, true);
});

test("BoundedTextBuffer caps lines and keeps truncation sticky", () => {
  const buffer = new BoundedTextBuffer(64, 3);
  buffer.append("a\nb\n");
  assert.deepEqual(buffer.snapshot(), { text: "a\nb\n", truncated: false });
  buffer.append("\n");
  assert.deepEqual(buffer.snapshot(), { text: "b\n\n", truncated: true });
  buffer.append("");
  buffer.append("c");
  assert.deepEqual(buffer.snapshot(), { text: "b\n\nc", truncated: true });
});

test("BoundedTextBuffer counts a split surrogate pair as one four-byte code point", () => {
  const buffer = new BoundedTextBuffer(4);
  buffer.append("\ud83d");
  assert.deepEqual(buffer.snapshot(), { text: "\ud83d", truncated: false });
  buffer.append("\ude00");
  assert.deepEqual(buffer.snapshot(), { text: "\ud83d\ude00", truncated: false });
  buffer.append("x");
  assert.deepEqual(buffer.snapshot(), { text: "x", truncated: true });
  assert.ok(!buffer.snapshot().text.includes("\uFFFD"));
});

test("BoundedTextBuffer preserves lone surrogates verbatim", () => {
  const buffer = new BoundedTextBuffer(8);
  for (const chunk of ["H", "aaaa", "\ud83d", "\ude00", "xy", "\ud800", "\udfff"]) {
    buffer.append(chunk);
  }
  const snapshot = buffer.snapshot();
  assert.equal(snapshot.text, "xy\ud800\udfff");
  assert.equal(snapshot.truncated, true);
  assert.ok(!snapshot.text.includes("\uFFFD"));
});

test("consume resets the retained text, the line count, and the truncation flag", () => {
  const buffer = new BoundedTextBuffer(4);
  buffer.append("abcdef");
  assert.deepEqual(buffer.consume(), { delta: "cdef", truncated: true });
  assert.equal(buffer.isEmpty, true);
  assert.equal(buffer.truncated, false);
  assert.deepEqual(buffer.snapshot(), { text: "", truncated: false });
  assert.deepEqual(buffer.consume(), { delta: "", truncated: false });
});

test("retains tiny chunks across coalesced-node rollovers", () => {
  const limit = 5000;
  const buffer = new BoundedTextBuffer(limit);
  const text = "0123456789".repeat(1000);
  const checkpoints = new Set([1, 4096, 4097, 5000, 5001, 8193, text.length]);
  for (let index = 0; index < text.length; index += 1) {
    buffer.append(text[index] as string);
    if (checkpoints.has(index + 1)) {
      assert.deepEqual(buffer.snapshot(), {
        text: text.slice(Math.max(0, index + 1 - limit), index + 1),
        truncated: index + 1 > limit,
      });
    }
  }
});

test("bounds an oversized multibyte chunk to the retainable tail", () => {
  const buffer = new BoundedTextBuffer(11);
  buffer.append("abc");
  buffer.append("界😀éz");
  assert.deepEqual(buffer.snapshot(), { text: "c界😀éz", truncated: true });
  buffer.append("界😀".repeat(1000) + "éEND");
  assert.deepEqual(buffer.snapshot(), { text: "😀éEND", truncated: true });
  assert.deepEqual(buffer.consume(), { delta: "😀éEND", truncated: true });
  assert.deepEqual(buffer.consume(), { delta: "", truncated: false });
  buffer.append("ok");
  assert.deepEqual(buffer.snapshot(), { text: "ok", truncated: false });
});

test("matches a naive reference across byte caps, line caps, and chunk streams", () => {
  for (const [maxBytes, maxLines] of [
    [1, 1],
    [17, 7],
    [64, 13],
    [5, 3],
  ]) {
    const buffer = new BoundedTextBuffer(maxBytes as number, maxLines as number);
    const reference = new ReferenceBuffer(maxBytes as number, maxLines as number);
    const chunks = deterministicChunks(
      ["a", "bc", "\n", "\n\n", "界", "😀", "éz", "", "long line\nend\n"],
      120,
    );
    for (const [index, chunk] of chunks.entries()) {
      buffer.append(chunk);
      reference.append(chunk);
      assert.deepEqual(buffer.snapshot(), reference.snapshot());
      assert.ok(!buffer.snapshot().text.includes("\uFFFD"));
      if (index % 7 === 0) assert.deepEqual(buffer.consume(), reference.consume());
    }
    assert.deepEqual(buffer.consume(), reference.consume());
    assert.deepEqual(buffer.consume(), reference.consume());
  }
});

test("preserves lone and split surrogates with tiny caps", () => {
  for (const maxBytes of [1, 2, 3, 4, 5, 8, 17]) {
    for (const maxLines of [3, undefined]) {
      const buffer = new BoundedTextBuffer(maxBytes, maxLines);
      const reference = new ReferenceBuffer(maxBytes, maxLines);
      const chunks = [
        "\ud83d",
        "\ude00",
        "x",
        "\ud83d",
        "",
        "\ude00",
        "\n",
        "\ud800",
        "abc",
        "\udfff",
        "prefix".repeat(20) + "\ud800",
        "\udfff",
        "\n\n\n",
        ...deterministicChunks(
          ["a", "\ud800", "\udfff", "\ud83d\ude00", "\n", "é", "界", "", "\n\n"],
          150,
        ),
      ];
      for (const [index, chunk] of chunks.entries()) {
        buffer.append(chunk);
        reference.append(chunk);
        assert.deepEqual(buffer.snapshot(), reference.snapshot());
        assert.ok(!buffer.snapshot().text.includes("\uFFFD"));
        if (index % 19 === 18) {
          assert.deepEqual(buffer.consume(), reference.consume());
          assert.deepEqual(buffer.consume(), reference.consume());
        }
      }
      assert.deepEqual(buffer.consume(), reference.consume());
      buffer.append("x");
      reference.append("x");
      assert.deepEqual(buffer.snapshot(), reference.snapshot());
    }
  }
});
