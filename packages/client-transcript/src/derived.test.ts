import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { TranscriptEntry } from "@durable-agents/contracts";
import { clearDerivedTranscript, deriveTranscript } from "./derived.js";

const entries: TranscriptEntry[] = [
  { id: "u1", kind: "pi.user", text: "hello" },
  { id: "a1", kind: "pi.assistant", text: "there" },
];

beforeEach(() => {
  clearDerivedTranscript();
});

describe("deriveTranscript turnOffset", () => {
  it("does not reuse the layout a different window offset built", () => {
    const earlier = deriveTranscript(entries, undefined, 2);
    const later = deriveTranscript(entries, undefined, 4);

    expect(earlier.layout.turns).toEqual([3, 3]);
    expect(later.layout.turns).toEqual([5, 5]);
  });

  it("reuses the layout while the offset stays the same", () => {
    const first = deriveTranscript(entries, undefined, 4);
    const second = deriveTranscript(entries, undefined, 4);

    expect(second.layout).toBe(first.layout);
  });
});
