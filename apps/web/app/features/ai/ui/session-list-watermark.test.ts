import { describe, expect, it } from "vite-plus/test";
import type { SessionSummary } from "@durable-agents/contracts";

import {
  SESSION_WATERMARK_AUTO_MAX,
  SESSION_WATERMARK_BASE,
  raiseWatermarks,
  requiredWatermark,
  sessionNeedsAttention,
  watermarkRows,
} from "./session-list-watermark.ts";

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, role: "session", createdAt: Number(id), title: `Session ${id}`, ...patch };
}

function sessions(count: number): SessionSummary[] {
  return Array.from({ length: count }, (_, index) => session(String(index + 1)));
}

describe("watermarkRows", () => {
  it("keeps the base and counts the rows after it", () => {
    const seven = sessions(7);

    expect(watermarkRows(seven, SESSION_WATERMARK_BASE)).toEqual({
      rows: seven.slice(0, 5),
      hiddenCount: 2,
    });
  });

  it("keeps every row at or past the count, including an infinite mark", () => {
    const four = sessions(4);

    expect(watermarkRows(four, SESSION_WATERMARK_BASE)).toEqual({ rows: four, hiddenCount: 0 });
    expect(watermarkRows(four, Number.POSITIVE_INFINITY)).toEqual({
      rows: four,
      hiddenCount: 0,
    });
  });

  it("keeps nothing at a zero mark", () => {
    expect(watermarkRows(sessions(3), 0)).toEqual({ rows: [], hiddenCount: 3 });
  });
});

describe("requiredWatermark", () => {
  it("is zero when no row claims attention", () => {
    expect(requiredWatermark(sessions(7), undefined)).toBe(0);
  });

  it("covers a live run, a waiting run and an unread completion at their index", () => {
    const rows = sessions(10);
    rows[5] = session("6", { runStatus: "completed", completionUnread: true });
    rows[6] = session("7", { runStatus: "interrupted" });

    expect(requiredWatermark(rows, undefined)).toBe(7);
    rows[3] = session("4", { runStatus: "running" });
    expect(requiredWatermark(rows, undefined)).toBe(7);
  });

  it("does not raise for a finished run the reader acknowledged", () => {
    const rows = sessions(7);
    rows[6] = session("7", { runStatus: "completed" });

    expect(sessionNeedsAttention(rows[6], undefined)).toBe(false);
    expect(requiredWatermark(rows, undefined)).toBe(0);
  });

  it("raises for the open session", () => {
    expect(requiredWatermark(sessions(7), "7")).toBe(7);
  });

  it("stops the automatic raise at the maximum", () => {
    const rows = sessions(SESSION_WATERMARK_AUTO_MAX + 10);
    const deep = String(SESSION_WATERMARK_AUTO_MAX + 1);
    rows[SESSION_WATERMARK_AUTO_MAX] = session(deep, { runStatus: "running" });

    expect(requiredWatermark(rows, deep)).toBe(0);
  });
});

describe("raiseWatermarks", () => {
  it("raises only above the base and returns the same record when nothing rises", () => {
    const marks = { proj: 8 };
    const raised = raiseWatermarks(
      marks,
      new Map([
        ["proj", 6],
        ["other", 7],
      ]),
    );

    expect(raised).toEqual({ proj: 8, other: 7 });
    expect(
      raiseWatermarks(
        raised,
        new Map([
          ["proj", 8],
          ["other", 3],
        ]),
      ),
    ).toBe(raised);
  });
});
