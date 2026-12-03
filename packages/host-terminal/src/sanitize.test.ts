/**
 * Terminal-sanitizer tests: split OSC/CSI carry, prompt-marker and prompt-tail tracking,
 * pending-sequence bounds, trailing-CR handling, and CR/BEL normalization.
 *
 * Ported from upstream packages/terminal/terminal-bash/tests/sanitize.spec.ts,
 * with the local controlled prompt ("da> ")
 * in place of the upstream prompt marker, plus the marker-reset and flush-reset cases.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTROLLED_PROMPT,
  PROMPT_MARKER_PREFIX,
  TerminalSanitizer,
  normalizeTerminalText,
} from "./sanitize.js";

test("declares the marker number and the local controlled prompt", () => {
  assert.equal(PROMPT_MARKER_PREFIX, "133;D;");
  assert.equal(CONTROLLED_PROMPT, "da> ");
});

test("removes split CSI and owned OSC prompt markers", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("red\x1b[3"), { text: "red", prompt: false });
  assert.deepEqual(sanitizer.push("1m text\x1b[0m\r\n"), { text: " text\n", prompt: false });
  assert.deepEqual(sanitizer.push("\x1b]133;"), { text: "", prompt: false });
  assert.deepEqual(sanitizer.push("D;0\x07" + CONTROLLED_PROMPT), {
    text: CONTROLLED_PROMPT,
    prompt: true,
    promptTail: CONTROLLED_PROMPT,
  });
});

test("drops unrelated OSC, short escapes, BEL, and incomplete trailing escape", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("a\x1b]0;title\x1b\\b\x1b7c\x07"), {
    text: "abc",
    prompt: false,
  });
  assert.deepEqual(sanitizer.push("tail\x1b"), { text: "tail", prompt: false });
  assert.equal(sanitizer.flush(), "");
  assert.equal(sanitizer.flush(), "");
  assert.deepEqual(sanitizer.push("\x1b]0;one\x07middle\x1b\\"), { text: "middle", prompt: false });
  assert.deepEqual(sanitizer.push("\x1b]0;one\x1b\\middle\x07"), { text: "middle", prompt: false });
  assert.deepEqual(sanitizer.push("\x1b]0;title\x1b\\"), { text: "", prompt: false });
});

test("normalizes CRLF and standalone carriage returns", () => {
  assert.equal(normalizeTerminalText("a\r\nb\rc\x07"), "a\nb\nc");
});

test("carries a trailing carriage return across data chunks and flushes standalone CR", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("a\r"), { text: "a", prompt: false });
  assert.deepEqual(sanitizer.push("\nb"), { text: "\nb", prompt: false });
  assert.deepEqual(sanitizer.push("\r"), { text: "", prompt: false });
  assert.equal(sanitizer.flush(), "\n");
});

test("reports printable prompt text that follows a marker in a later chunk", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("\x1b]133;D;0\x07"), { text: "", prompt: true, promptTail: "" });
  assert.deepEqual(sanitizer.push(CONTROLLED_PROMPT), {
    text: CONTROLLED_PROMPT,
    prompt: false,
    promptTail: CONTROLLED_PROMPT,
  });
});

test("tracks the prompt tail after the latest marker in one chunk", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("\x1b]133;D;0\x07one\x1b]133;D;0\x07two"), {
    text: "onetwo",
    prompt: true,
    promptTail: "two",
  });
});

test("flush drops the prompt-tail tracker and an incomplete escape", () => {
  const sanitizer = new TerminalSanitizer(64);
  assert.deepEqual(sanitizer.push("\x1b]133;D;0\x07"), { text: "", prompt: true, promptTail: "" });
  assert.equal(sanitizer.flush(), "");
  assert.deepEqual(sanitizer.push("plain"), { text: "plain", prompt: false });
  assert.equal(sanitizer.flush(), "");
});

test("bounds and discards unterminated control sequences through their terminators", () => {
  const oscBel = new TerminalSanitizer(8);
  assert.deepEqual(oscBel.push("\x1b]0;" + "x".repeat(16)), { text: "", prompt: false });
  assert.deepEqual(oscBel.push("more\x07tail"), { text: "tail", prompt: false });

  const oscSt = new TerminalSanitizer(8);
  oscSt.push("\x1b]0;" + "x".repeat(16));
  assert.deepEqual(oscSt.push("more\x1b"), { text: "", prompt: false });
  assert.deepEqual(oscSt.push("\\tail"), { text: "tail", prompt: false });

  const oscDirectSt = new TerminalSanitizer(8);
  oscDirectSt.push("\x1b]0;" + "x".repeat(16));
  assert.deepEqual(oscDirectSt.push("more\x1b\\tail"), { text: "tail", prompt: false });

  const oscFalseSt = new TerminalSanitizer(8);
  oscFalseSt.push("\x1b]0;" + "x".repeat(16));
  oscFalseSt.push("\x1b");
  assert.deepEqual(oscFalseSt.push("more"), { text: "", prompt: false });
  assert.deepEqual(oscFalseSt.push("\x07tail"), { text: "tail", prompt: false });

  const oscNonTerminatingEscape = new TerminalSanitizer(8);
  oscNonTerminatingEscape.push("\x1b]0;" + "x".repeat(16));
  assert.deepEqual(oscNonTerminatingEscape.push("more\x1bxmore\x07tail"), {
    text: "tail",
    prompt: false,
  });

  const csi = new TerminalSanitizer(8);
  assert.deepEqual(csi.push("\x1b[" + "1".repeat(16)), { text: "", prompt: false });
  assert.deepEqual(csi.push("123"), { text: "", prompt: false });
  assert.deepEqual(csi.push("mtext"), { text: "text", prompt: false });

  const flushed = new TerminalSanitizer(8);
  flushed.push("\x1b]0;" + "x".repeat(16));
  assert.equal(flushed.flush(), "");
  assert.deepEqual(flushed.push("text"), { text: "text", prompt: false });
});
