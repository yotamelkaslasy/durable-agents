import assert from "node:assert/strict";
import { test } from "node:test";
import {
  terminalSessionId,
  type TerminalSendResult,
  type TerminalSessionStatus,
} from "@durable-agents/host-terminal";
import {
  boundTerminalText,
  canonicalSend,
  canonicalSession,
  canonicalSpawn,
  canonicalStatus,
  renderBackgroundSend,
  renderList,
  renderSendRead,
  renderRead,
  renderSend,
  renderSpawn,
  sendJobDetail,
  type TerminalReadDetails,
  type TerminalSendDetails,
  type TerminalSessionDetails,
  type TerminalSpawnDetails,
} from "./terminal-render.js";

const encoder = new TextEncoder();

function bytes(text: string): number {
  return encoder.encode(text).byteLength;
}

/** The truncation marker every bounded renderer appends when it cuts. */
const MARKER = "\n[output truncated]";

const RUNNING: TerminalSessionStatus = { kind: "running" };

test("canonicalStatus preserves a null exit and a null signal", () => {
  assert.deepEqual(canonicalStatus({ kind: "running" }), { kind: "running" });
  assert.deepEqual(canonicalStatus({ kind: "exited", exitCode: 0, signal: null }), {
    kind: "exited",
    exitCode: 0,
    signal: null,
  });
  assert.deepEqual(canonicalStatus({ kind: "exited", exitCode: null, signal: "SIGTERM" }), {
    kind: "exited",
    exitCode: null,
    signal: "SIGTERM",
  });
});

test("canonical snapshots omit an absent name and pid and keep a present one", () => {
  assert.deepEqual(canonicalSession({ sessionId: "pty-1", type: "shell", status: RUNNING }), {
    sessionId: "pty-1",
    type: "shell",
    status: { kind: "running" },
  });
  assert.deepEqual(
    canonicalSession({ sessionId: "pty-2", name: "main", type: "shell", pid: 42, status: RUNNING }),
    {
      sessionId: "pty-2",
      name: "main",
      type: "shell",
      pid: 42,
      status: { kind: "running" },
    },
  );
});

test("canonicalSpawn adds the bounded startup output to the snapshot", () => {
  const spawn = canonicalSpawn({
    sessionId: terminalSessionId("pty-1"),
    name: "main",
    type: "shell",
    pid: 7,
    status: RUNNING,
    motd: "da> ",
  });
  assert.deepEqual(spawn, {
    sessionId: "pty-1",
    name: "main",
    type: "shell",
    pid: 7,
    status: { kind: "running" },
    motd: "da> ",
  });
});

test("canonicalSend always reports the foreground kind", () => {
  const result: TerminalSendResult = {
    viewport: "hello",
    waitReason: "stdin_read",
    sessionStatus: RUNNING,
    truncated: false,
  };
  assert.deepEqual(canonicalSend(result), { kind: "foreground", ...result });
});

test("boundTerminalText leaves short text untouched and caps long text with the marker", () => {
  assert.equal(boundTerminalText("", 64), "");
  assert.equal(boundTerminalText("short", 64), "short");
  const long = "x".repeat(200);
  const bounded = boundTerminalText(long, 64);
  assert.ok(bytes(bounded) <= 64);
  assert.ok(bounded.startsWith("x"));
  assert.ok(bounded.endsWith(MARKER));
});

test("boundTerminalText keeps the marker whole when the cap is smaller than the marker", () => {
  const bounded = boundTerminalText("y".repeat(100), 8);
  assert.ok(bytes(bounded) <= 8);
  assert.equal(bounded.includes("\uFFFD"), false);
});

test("bounded renderers cut on a UTF-8 boundary, never a replacement character", () => {
  // 2-byte code points against an odd byte budget: a naive slice would split one.
  const motd = "é".repeat(300);
  const spawn = renderSpawn({ sessionId: "pty-1", type: "shell", status: RUNNING, motd }, 101);
  assert.ok(bytes(spawn) <= 101);
  assert.equal(spawn.includes("\uFFFD"), false);
  const capped = boundTerminalText("é".repeat(300), 101);
  assert.ok(bytes(capped) <= 101);
  assert.equal(capped.includes("\uFFFD"), false);
});

test("a tail cut of a bounded render starts on a code-point boundary", () => {
  // 4-byte code points against an odd retained-bytes budget: the tail cut must drop the
  // partial code point rather than decode a replacement character.
  const result: TerminalSendDetails = {
    kind: "foreground",
    viewport: "🙂".repeat(100),
    waitReason: "stdin_read",
    sessionStatus: RUNNING,
    truncated: true,
  };
  const rendered = renderSend(result, 60);
  assert.ok(bytes(rendered) <= 60);
  assert.equal(rendered.includes("\uFFFD"), false);
  assert.ok(rendered.includes("[wait: stdin_read]"));
});

test("renderSpawn renders the label, type and bounded startup output", () => {
  const base: TerminalSpawnDetails = {
    sessionId: "pty-1",
    name: "main",
    type: "shell",
    pid: 3,
    status: RUNNING,
    motd: "da> ",
  };
  assert.equal(
    renderSpawn(base, 1024),
    "started terminal session pty-1 (main) [type: shell]\nda> ",
  );
  assert.equal(
    renderSpawn({ sessionId: "pty-1", type: "shell", status: RUNNING, motd: "da> " }, 1024),
    "started terminal session pty-1 [type: shell]\nda> ",
  );
  assert.equal(
    renderSpawn({ ...base, motd: "" }, 1024),
    "started terminal session pty-1 (main) [type: shell]\n(no startup output)",
  );
  const huge = renderSpawn({ ...base, motd: "z".repeat(1_000) }, 96);
  assert.ok(bytes(huge) <= 96);
  assert.ok(huge.startsWith("started terminal session pty-1 (main) [type: shell]\n"));
  assert.ok(huge.endsWith(MARKER));
});

test("renderSend renders the viewport with the wait and session suffix", () => {
  const running: TerminalSendDetails = {
    kind: "foreground",
    viewport: "hello",
    waitReason: "stdin_read",
    sessionStatus: { kind: "running" },
    truncated: false,
  };
  assert.equal(renderSend(running, 1024), "hello\n[wait: stdin_read]\n[session: running]");
  assert.equal(
    renderSend({ ...running, viewport: "" }, 1024),
    "(no new output)\n[wait: stdin_read]\n[session: running]",
  );
  assert.equal(
    renderSend(
      {
        ...running,
        waitReason: "timeout",
        sessionStatus: { kind: "exited", exitCode: 0, signal: null },
      },
      1024,
    ),
    "hello\n[wait: timeout]\n[session: exited code=0 signal=null]",
  );
  assert.equal(
    renderSend(
      {
        ...running,
        sessionStatus: { kind: "exited", exitCode: null, signal: "SIGINT" },
      },
      1024,
    ),
    "hello\n[wait: stdin_read]\n[session: exited code=null signal=SIGINT]",
  );
});

test("renderSend reports upstream truncation after the metadata suffix", () => {
  const truncated = renderSend(
    {
      kind: "foreground",
      viewport: "hello",
      waitReason: "inferred_idle",
      sessionStatus: { kind: "running" },
      truncated: true,
    },
    1024,
  );
  assert.equal(truncated, "hello\n[wait: inferred_idle]\n[session: running]\n[output truncated]");
  // A too-small cap keeps the metadata and the truncation marker, tail-fitting the viewport.
  const capped = renderSend(
    {
      kind: "foreground",
      viewport: "v".repeat(500),
      waitReason: "stdin_read",
      sessionStatus: { kind: "running" },
      truncated: true,
    },
    96,
  );
  assert.ok(bytes(capped) <= 96);
  assert.ok(capped.endsWith("[output truncated]"));
  assert.ok(capped.includes("[wait: stdin_read]"));
});

test("renderSendRead marks the operation's own truncation", () => {
  assert.equal(renderSendRead({ delta: "done", truncated: false }), "done");
  assert.equal(renderSendRead({ delta: "done\n", truncated: false }), "done\n");
  assert.equal(renderSendRead({ delta: "", truncated: false }), "");
  assert.equal(
    renderSendRead({ delta: "partial", truncated: true }),
    "partial\n[output truncated]",
  );
  assert.equal(
    renderSendRead({ delta: "partial\n", truncated: true }),
    "partial\n[output truncated]",
  );
  assert.equal(renderSendRead({ delta: "", truncated: true }), "[output truncated]");
});

test("renderBackgroundSend is upstream's started-job sentence", () => {
  assert.equal(renderBackgroundSend("job-7"), "started background job job-7");
});

test("sendJobDetail states the wait while running and the exit once the session exited", () => {
  const settled = (sessionStatus: TerminalSessionStatus): TerminalSendResult => ({
    viewport: "ignored",
    waitReason: "stdin_read",
    sessionStatus,
    truncated: false,
  });
  assert.equal(sendJobDetail(settled(RUNNING)), "wait: stdin_read");
  assert.equal(
    sendJobDetail(settled({ kind: "exited", exitCode: 3, signal: null })),
    "session exited: 3",
  );
  assert.equal(
    sendJobDetail(settled({ kind: "exited", exitCode: null, signal: "SIGTERM" })),
    "session exited: SIGTERM",
  );
  assert.equal(
    sendJobDetail(settled({ kind: "exited", exitCode: null, signal: null })),
    "session exited: unknown",
  );
});

test("renderRead renders the page with its pagination line", () => {
  const page: TerminalReadDetails = {
    text: "line one\nline two",
    totalLines: 2,
    lineBegin: 0,
    lineEnd: 2,
    truncated: false,
  };
  assert.equal(renderRead(page, 1024), "line one\nline two\n[lines: 0-2 of 2]");
  assert.equal(renderRead({ ...page, text: "" }, 1024), "(no retained output)\n[lines: 0-2 of 2]");
  assert.equal(
    renderRead({ ...page, lineBegin: 3, lineEnd: 5, totalLines: 10, truncated: true }, 1024),
    "line one\nline two\n[lines: 3-5 of 10]\n[output truncated]",
  );
});

test("renderList renders one line per session, or the empty marker", () => {
  assert.equal(renderList([], 1024), "(no terminal sessions)");
  const sessions: TerminalSessionDetails[] = [
    { sessionId: "pty-1", name: "main", type: "shell", pid: 42, status: { kind: "running" } },
    { sessionId: "pty-2", type: "shell", status: { kind: "exited", exitCode: 1, signal: null } },
  ];
  assert.equal(
    renderList(sessions, 1024),
    "pty-1 (main) [shell] running pid=42\npty-2 [shell] exited code=1 signal=null",
  );
  const capped = renderList(
    Array.from({ length: 50 }, (_value, index) => ({
      sessionId: `pty-${index}`,
      type: "shell",
      pid: index,
      status: RUNNING,
    })),
    64,
  );
  assert.ok(bytes(capped) <= 64);
  assert.ok(capped.endsWith(MARKER));
});
