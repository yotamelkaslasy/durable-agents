import type { CommandRowView, TranscriptEntry } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  cacheHitPercent,
  commandRows,
  compactCommandSummary,
  compactSuccessText,
  dropCheckpointDuplicates,
  formatCacheHitPercent,
  isCheckpointRow,
  placeTranscriptRows,
  type TranscriptCommandRow,
} from "./rows.js";

function command(over: Partial<CommandRowView> = {}): CommandRowView {
  return {
    id: "cmp-1",
    command: "compact",
    state: "running",
    summary: "Running…",
    createdAt: 1_000,
    ...over,
  };
}

function compactionEntry(id: string): TranscriptEntry {
  return {
    id,
    kind: "pi.compaction",
    text: "",
    compaction: { manual: true, summary: "wrapped" },
  };
}

function row(over: Partial<TranscriptCommandRow> = {}): TranscriptCommandRow {
  return { ...command(), key: "command:cmp-1", ...over };
}

describe("commandRows", () => {
  it("keys every row by its command id and orders them chronologically", () => {
    const rows = commandRows([
      command({ id: "later", createdAt: 300 }),
      command({ id: "first", createdAt: 100 }),
      command({ id: "middle", createdAt: 200 }),
    ]);

    expect(rows.map((entry) => entry.key)).toEqual([
      "command:first",
      "command:middle",
      "command:later",
    ]);
    expect(rows.map((entry) => entry.id)).toEqual(["first", "middle", "later"]);
  });

  it("renders nothing for a view that recorded no commands", () => {
    expect(commandRows()).toEqual([]);
    expect(commandRows([])).toEqual([]);
  });
});

describe("the once-only checkpoint rule", () => {
  it("drops a committed row whose id is a committed compaction entry's id", () => {
    const committed = row({
      id: "cmp-1",
      state: "done",
      summary: "Compacted 12 history items (~9400 tokens).",
    });
    const entries = [compactionEntry("cmp-1")];

    expect(isCheckpointRow(committed, entries)).toBe(true);
    expect(dropCheckpointDuplicates([committed], entries)).toEqual([]);
  });

  it("keeps an unsettled row even when the entry id matches", () => {
    const running = row({ id: "cmp-1", state: "running" });
    expect(isCheckpointRow(running, [compactionEntry("cmp-1")])).toBe(false);
    expect(dropCheckpointDuplicates([running], [compactionEntry("cmp-1")])).toHaveLength(1);
  });

  it("keeps a committed row the transcript has no checkpoint entry for", () => {
    const committed = row({ id: "cmp-2", state: "done" });
    expect(isCheckpointRow(committed, [compactionEntry("cmp-1")])).toBe(false);
    expect(dropCheckpointDuplicates([committed], [compactionEntry("cmp-1")])).toHaveLength(1);
  });

  it("keeps an entry that carries no compaction facts", () => {
    const committed = row({ id: "cmp-1", state: "done" });
    const plain: TranscriptEntry = { id: "cmp-1", kind: "pi.assistant", text: "hi" };
    expect(isCheckpointRow(committed, [plain])).toBe(false);
  });
});

describe("the Chat placement of the compaction lifecycle", () => {
  it("keeps one marker for a committed attempt: its command row is deduped", () => {
    const committed = row({ id: "cmp-1", state: "done", anchorEntryId: "e1" });
    const entries = [compactionEntry("cmp-1")];
    const drawable = dropCheckpointDuplicates(commandRows([committed]), entries);

    // The checkpoint entry keeps the layout position and draws the inline marker; no
    // command row may be drawn beside it, so the attempt is named exactly once.
    expect(drawable).toEqual([]);
    expect(entries.filter((entry) => entry.compaction !== undefined)).toHaveLength(1);
  });

  it("draws a running /compact row in flow at its recorded anchor", () => {
    const compact = command({ id: "cmp-1", state: "running", anchorEntryId: "e1" });
    const placement = placeTranscriptRows(commandRows([compact]), ["e1"]);

    expect(placement.unplaced).toEqual([]);
    expect(placement.byAnchor.get("e1")?.map((entry) => entry.key)).toEqual(["command:cmp-1"]);
  });

  it("draws a failed /compact row and an unrelated command in flow", () => {
    const compact = command({ id: "cmp-1", state: "failed", anchorEntryId: "e1", createdAt: 1 });
    const later = command({
      id: "cmp-2",
      state: "done",
      anchorEntryId: "e1",
      createdAt: 2,
    });
    const placement = placeTranscriptRows(commandRows([compact, later]), ["e1"]);

    expect(placement.byAnchor.get("e1")?.map((entry) => entry.key)).toEqual([
      "command:cmp-1",
      "command:cmp-2",
    ]);
  });
});

describe("placeTranscriptRows", () => {
  it("groups anchored rows under their entry id in chronological order", () => {
    const anchored = row({ id: "b", key: "command:b", createdAt: 200, anchorEntryId: "e2" });
    const earlier = row({ id: "a", key: "command:a", createdAt: 100, anchorEntryId: "e2" });
    const other = row({ id: "c", key: "command:c", createdAt: 300, anchorEntryId: "e1" });

    const placement = placeTranscriptRows([anchored, other, earlier], ["e1", "e2"]);

    expect([...placement.byAnchor.keys()]).toEqual(["e2", "e1"]);
    expect(placement.byAnchor.get("e2")?.map((entry) => entry.key)).toEqual([
      "command:a",
      "command:b",
    ]);
    expect(placement.byAnchor.get("e1")?.map((entry) => entry.key)).toEqual(["command:c"]);
    expect(placement.unplaced).toEqual([]);
  });

  it("lists a row with no anchor above the transcript", () => {
    const unanchored = row({ id: "x", key: "command:x", createdAt: 10 });
    const placement = placeTranscriptRows([unanchored], ["e1"]);

    expect(placement.byAnchor.size).toBe(0);
    expect(placement.unplaced.map((entry) => entry.key)).toEqual(["command:x"]);
  });

  it("lists a row whose anchor this transcript does not hold above the transcript", () => {
    const unknown = row({ id: "y", key: "command:y", createdAt: 20, anchorEntryId: "gone" });
    const anchored = row({
      id: "z",
      key: "command:z",
      createdAt: 30,
      anchorEntryId: "e1",
    });

    const placement = placeTranscriptRows([unknown, anchored], ["e1"]);

    expect(placement.unplaced.map((entry) => entry.key)).toEqual(["command:y"]);
    expect(placement.byAnchor.get("e1")?.map((entry) => entry.key)).toEqual(["command:z"]);
  });

  it("keeps the unplaced rows in their input order", () => {
    const later = row({ id: "later", key: "command:later", createdAt: 500, anchorEntryId: "gone" });
    const earlier = row({ id: "earlier", key: "command:earlier", createdAt: 100 });

    const placement = placeTranscriptRows([later, earlier], []);

    expect(placement.unplaced.map((entry) => entry.key)).toEqual([
      "command:later",
      "command:earlier",
    ]);
  });
});

describe("the compact lifecycle's vocabulary", () => {
  it("says a running attempt is running", () => {
    expect(compactCommandSummary({ state: "running" })).toBe("Running…");
  });

  it("states the committed totals in the lifecycle's own sentence", () => {
    expect(compactCommandSummary({ state: "done", shadowedCount: 12, shadowedTokens: 9400 })).toBe(
      "Compacted 12 history items (~9400 tokens).",
    );
    expect(compactSuccessText(1, 30)).toBe("Compacted 1 history item (~30 tokens).");
  });

  it("prints Not recorded for a total the record does not carry, never a zero", () => {
    expect(compactSuccessText()).toBe("Compacted Not recorded (Not recorded).");
    expect(compactSuccessText(3)).toBe("Compacted 3 history items (Not recorded).");
  });

  it("carries a failed attempt's own reason", () => {
    expect(compactCommandSummary({ state: "failed", failureReason: "summarizer timed out" })).toBe(
      "Compaction failed · summarizer timed out",
    );
    expect(compactCommandSummary({ state: "failed" })).toBe("Compaction failed");
  });

  it("carries a refusal as the failure itself, so the row is failed rather than missing", () => {
    const summary = compactCommandSummary({
      state: "failed",
      failureReason: "No goal is currently set.",
    });
    expect(summary).toBe("Compaction failed · No goal is currently set.");
    expect(
      compactCommandSummary({ state: "failed", failureReason: "No goal is currently set." }),
    ).not.toBe("Running…");
  });
});

describe("the cache-hit reading", () => {
  it("has no reading when no cache counter was recorded", () => {
    // Absent is not zero: a session or Turn that recorded no cache read states nothing.
    expect(cacheHitPercent({})).toBeNull();
    expect(cacheHitPercent({ input: 1_000, cacheWrite: 50 })).toBeNull();
  });

  it("has no reading when no prompt input was billed", () => {
    expect(formatCacheHitPercent(0, 0)).toBeNull();
    expect(cacheHitPercent({ input: 0, cacheRead: 0, cacheWrite: 0 })).toBeNull();
  });

  it("states a recorded zero cache read as 0, never a full hit, and keeps the ratio real", () => {
    expect(formatCacheHitPercent(0, 1_000)).toBe("0");
    expect(formatCacheHitPercent(0, 1_000, 1)).toBe("0");
    expect(cacheHitPercent({ input: 1_000, cacheRead: 0 })).toBe("0");
  });

  it("states a full hit as 100", () => {
    expect(formatCacheHitPercent(500, 500)).toBe("100");
    expect(cacheHitPercent({ input: 0, cacheRead: 900 })).toBe("100");
  });

  it("reads cache read over the input side: input + cacheRead + cacheWrite", () => {
    // 100 / (800 + 100 + 100) = 10%. Dropping the cache-write bucket would say 11%.
    expect(cacheHitPercent({ input: 800, cacheRead: 100, cacheWrite: 100 })).toBe("10");
    expect(formatCacheHitPercent(3_000, 103_600)).toBe("3");
    expect(formatCacheHitPercent(3_000, 103_600, 1)).toBe("2.9");
  });

  it("never rounds a partial hit up to a false 100", () => {
    expect(formatCacheHitPercent(999, 1_000)).toBe("99.9");
    // Upstream's own borrowed-precision output for a hit that rounds to 100 at one decimal.
    expect(formatCacheHitPercent(199, 200)).toBe("99.5");
    expect(formatCacheHitPercent(199, 200)).not.toBe("100");
    expect(formatCacheHitPercent(9_995, 10_000, 1)).toBe("99.95");
  });
});
