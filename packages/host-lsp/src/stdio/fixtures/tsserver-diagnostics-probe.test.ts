/**
 * The committed vtsls 0.3.0 probe, as a run rather than a restatement. The transcript is the
 * recorded run; the probe fixture is the two response bodies the normaliser test reads. This
 * file re-reads both, checks that the transcript's request shape and bodies match the probe
 * fixture, and pins the one-based→zero-based conversion and the disjoint-answer fact the
 * design's Stage 1 depends on.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { describe, it } from "node:test";
import { LspError } from "../../errors.js";
import { normalizeDiagnostics } from "../translate.js";

interface ProbeFrame {
  readonly direction: "send" | "receive";
  readonly message: Record<string, unknown>;
}

interface ProbeTranscript {
  readonly tool: string;
  readonly node: string;
  readonly project: {
    readonly expected: {
      readonly syntaxError: {
        readonly line: number;
        readonly offset: number;
        readonly text: string;
        readonly code: number;
      };
      readonly typeError: {
        readonly line: number;
        readonly offset: number;
        readonly text: string;
        readonly code: number;
      };
    };
  };
  readonly frames: readonly ProbeFrame[];
  readonly buffer: { readonly semantic: unknown };
}

interface ProbeFixture {
  readonly syntactic: readonly {
    readonly start: { readonly line: number; readonly offset: number };
    readonly end: { readonly line: number; readonly offset: number };
    readonly text: string;
    readonly code: number;
    readonly category: string;
  }[];
  readonly semantic: readonly {
    readonly start: { readonly line: number; readonly offset: number };
    readonly end: { readonly line: number; readonly offset: number };
    readonly text: string;
    readonly code: number;
    readonly category: string;
  }[];
  readonly expected: ProbeTranscript["project"]["expected"];
}

/** Read one committed fixture beside this test. */
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")) as T;
}

const transcript = fixture<ProbeTranscript>("tsserver-diagnostics.json");
const probe = fixture<ProbeFixture>("tsserver-diagnostics-probe.json");

/** The two client→server command requests, in order. */
function commandSends(): readonly Record<string, unknown>[] {
  return transcript.frames
    .filter((frame) => frame.direction === "send")
    .map((frame) => frame.message)
    .filter((message) => message["method"] === "workspace/executeCommand");
}

/** The two command responses, in order. */
function commandResponses(): readonly Record<string, unknown>[] {
  return transcript.frames
    .filter((frame) => frame.direction === "receive")
    .map((frame) => frame.message)
    .filter((message) => message["id"] === 2 || message["id"] === 3);
}

describe("the committed vtsls diagnostics probe", () => {
  it("was recorded against vtsls 0.3.0 and pins the tsserver request", () => {
    assert.equal(transcript.tool, "vtsls 0.3.0");
    assert.equal(transcript.frames.length > 0, true);
    const sends = commandSends();
    assert.equal(sends.length, 2);
    const commands = sends.map((message) => {
      const params = message["params"] as
        | { readonly command?: unknown; readonly arguments?: unknown }
        | undefined;
      assert.equal(params?.command, "typescript.tsserverRequest");
      const args = params?.arguments;
      assert.ok(Array.isArray(args));
      assert.equal(args.length, 2);
      assert.equal(typeof args[1], "object");
      assert.ok(isAbsolute((args[1] as { readonly file: string }).file));
      return String(args[0]);
    });
    assert.deepEqual(commands, ["syntacticDiagnosticsSync", "semanticDiagnosticsSync"]);
  });

  it("records response bodies identical to the normaliser fixture", () => {
    const bodies = commandResponses().map((message) => {
      const result = message["result"] as
        | { readonly success?: unknown; readonly body?: unknown }
        | undefined;
      assert.equal(result?.success, true);
      return result?.body;
    });
    assert.deepEqual(bodies, [probe.syntactic, probe.semantic]);
    // The buffer scenario is the same type error: the answer describes the open buffer.
    assert.deepEqual(transcript.buffer.semantic, probe.semantic);
  });

  it("normalizes the recorded answers to zero-based ranges and stringified codes", () => {
    const syntactic = normalizeDiagnostics(probe.syntactic);
    assert.deepEqual(syntactic, [
      {
        range: { start: { line: 1, character: 15 }, end: { line: 1, character: 16 } },
        severity: "error",
        message: "Expression expected.",
        code: "1109",
      },
    ]);
    const semantic = normalizeDiagnostics(probe.semantic);
    assert.deepEqual(semantic, [
      {
        range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } },
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
        code: "2322",
      },
    ]);
  });

  it("records the two answer sets as disjoint", () => {
    assert.equal(probe.syntactic.length > 0, true);
    assert.equal(probe.semantic.length > 0, true);
    const syntacticTexts = new Set(probe.syntactic.map((entry) => entry.text));
    const semanticTexts = new Set(probe.semantic.map((entry) => entry.text));
    for (const text of syntacticTexts) assert.equal(semanticTexts.has(text), false);
    for (const text of semanticTexts) assert.equal(syntacticTexts.has(text), false);
  });

  it("fails an unreadable body as malformed, never as a clean list", () => {
    assert.throws(
      () => normalizeDiagnostics({ body: [] }),
      (error: unknown) => error instanceof LspError && error.code === "LSP_MALFORMED_RESPONSE",
    );
  });
});
